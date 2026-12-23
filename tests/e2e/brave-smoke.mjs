#!/usr/bin/env node
/**
 * FocusGuard — real-browser smoke test.
 *
 * Loads the production build (dist/) as an unpacked extension in headless
 * Brave/Chromium, then drives the onboarding flow through the Chrome DevTools
 * Protocol using only Node built-ins (fetch + WebSocket, Node 22+).
 *
 * What it verifies in a real browser:
 *   1. Brave accepts the manifest and starts the MV3 service worker.
 *   2. The onboarding page opens inside the extension origin.
 *   3. The administrator password can be created (real WebCrypto PBKDF2 and
 *      chrome.storage.local) and only a salted hash is persisted.
 *   4. Finishing onboarding persists the flag and opens the dashboard, and
 *      the lazily loaded analytics screen renders inside the extension tab.
 *
 * It does NOT automate blocking: DNR rules need per-site optional host
 * permissions granted by a real user gesture. That behaviour is covered by the
 * runtime integration tests in tests/runtime-*.test.ts.
 *
 * Usage: npm run test:e2e   (set BRAVE_PATH to override the browser binary)
 */
import { spawn } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const DIST = path.join(ROOT, 'dist');
const MANIFEST = path.join(DIST, 'manifest.json');
const PASSWORD = 'brave smoke test password';
const STORAGE_KEY = 'focusguard:state';

function findBrave() {
  if (process.env.BRAVE_PATH) {
    if (!existsSync(process.env.BRAVE_PATH)) {
      throw new Error(`BRAVE_PATH does not exist: ${process.env.BRAVE_PATH}`);
    }
    return process.env.BRAVE_PATH;
  }
  const candidates =
    process.platform === 'darwin'
      ? ['/Applications/Brave Browser.app/Contents/MacOS/Brave Browser']
      : process.platform === 'win32'
        ? [
            path.join(process.env.PROGRAMFILES ?? '', 'BraveSoftware/Brave-Browser/Application/brave.exe'),
            path.join(process.env['PROGRAMFILES(X86)'] ?? '', 'BraveSoftware/Brave-Browser/Application/brave.exe'),
            path.join(process.env.LOCALAPPDATA ?? '', 'BraveSoftware/Brave-Browser/Application/brave.exe'),
          ]
        : ['/usr/bin/brave-browser', '/usr/bin/brave', '/snap/bin/brave', '/opt/brave.com/brave/brave-browser'];
  const found = candidates.find((candidate) => candidate && existsSync(candidate));
  if (!found) {
    throw new Error('Brave was not found. Set BRAVE_PATH to the Brave/Chromium executable and try again.');
  }
  return found;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      const port = typeof address === 'object' && address ? address.port : 0;
      server.close(() => resolve(port));
    });
  });
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor(description, check, timeoutMs = 30_000, intervalMs = 200) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    try {
      const result = await check();
      if (result) return result;
    } catch (error) {
      lastError = error;
    }
    await sleep(intervalMs);
  }
  throw new Error(
    `Timed out waiting for ${description}${lastError ? ` (last error: ${lastError.message})` : ''}`,
  );
}

class CdpSession {
  constructor(webSocketUrl) {
    this.webSocketUrl = webSocketUrl;
    this.nextId = 1;
    this.pending = new Map();
    this.socket = null;
  }

  async open() {
    const socket = new WebSocket(this.webSocketUrl);
    this.socket = socket;
    await new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('DevTools WebSocket did not open in time.')), 10_000);
      socket.addEventListener(
        'open',
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        'error',
        () => {
          clearTimeout(timer);
          reject(new Error('Could not connect to the Brave DevTools WebSocket.'));
        },
        { once: true },
      );
    });
    socket.addEventListener('message', (event) => {
      let message;
      try {
        message = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (typeof message.id !== 'number') return;
      const pending = this.pending.get(message.id);
      if (!pending) return;
      this.pending.delete(message.id);
      clearTimeout(pending.timer);
      if (message.error) pending.reject(new Error(`${pending.method}: ${message.error.message}`));
      else pending.resolve(message.result);
    });
    await this.send('Runtime.enable');
  }

  send(method, params = {}, timeoutMs = 20_000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`DevTools command ${method} timed out.`));
      }, timeoutMs);
      this.pending.set(id, { resolve, reject, timer, method });
      this.socket.send(JSON.stringify({ id, method, params }));
    });
  }

  async evaluate(expression) {
    const response = await this.send('Runtime.evaluate', {
      expression,
      awaitPromise: true,
      returnByValue: true,
      userGesture: true,
    });
    if (response.exceptionDetails) {
      const description =
        response.exceptionDetails.exception?.description ??
        response.exceptionDetails.text ??
        'unknown evaluation error';
      throw new Error(`Page script failed: ${description}`);
    }
    return response.result.value;
  }

  close() {
    try {
      this.socket?.close();
    } catch {
      // Ignore close errors while shutting down.
    }
  }
}

async function readTargets(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/list`, {
    signal: AbortSignal.timeout(2500),
  });
  if (!response.ok) throw new Error(`DevTools target list returned HTTP ${response.status}`);
  return response.json();
}

async function readBrowserVersion(port) {
  const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
    signal: AbortSignal.timeout(2500),
  });
  if (!response.ok) return 'unknown version';
  const info = await response.json();
  return info.Browser ?? 'unknown version';
}

async function stopBrowser(child) {
  if (!child || child.exitCode !== null) return;
  const exited = new Promise((resolve) => child.once('exit', resolve));
  child.kill('SIGTERM');
  const stopped = await Promise.race([exited.then(() => true), sleep(5000).then(() => false)]);
  if (!stopped) {
    child.kill('SIGKILL');
    await Promise.race([exited, sleep(2000)]);
  }
}

function removeDirectory(directory) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      rmSync(directory, { recursive: true, force: true });
      return;
    } catch {
      // Brave helpers can hold files briefly after the main process exits.
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 250);
    }
  }
}

async function main() {
  if (typeof WebSocket !== 'function' || typeof fetch !== 'function') {
    throw new Error('This smoke test needs Node 22+ (global fetch and WebSocket).');
  }
  if (!existsSync(MANIFEST)) {
    throw new Error('dist/manifest.json is missing. Run "npm run build" before "npm run test:e2e".');
  }
  const manifest = JSON.parse(readFileSync(MANIFEST, 'utf8'));
  if (manifest.manifest_version !== 3) throw new Error('dist/manifest.json is not Manifest V3.');

  const bravePath = findBrave();
  const port = await getFreePort();
  const userDataDir = mkdtempSync(path.join(os.tmpdir(), 'focusguard-brave-'));
  const browserLog = [];
  let child = null;
  let session = null;

  try {
    const extensionPath = DIST;
    child = spawn(
      bravePath,
      [
        '--headless=new',
        '--disable-gpu',
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-background-networking',
        `--user-data-dir=${userDataDir}`,
        `--load-extension=${extensionPath}`,
        `--disable-extensions-except=${extensionPath}`,
        `--remote-debugging-port=${port}`,
        'about:blank',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] },
    );
    child.stderr.on('data', (chunk) => {
      browserLog.push(String(chunk));
      if (browserLog.length > 40) browserLog.shift();
    });
    const earlyExit = new Promise((_, reject) => {
      child.once('exit', (code) => {
        reject(new Error(`Brave exited early with code ${code}.\n${browserLog.join('')}`));
      });
    });
    // Avoid unhandled rejections if the browser exits after the checks finish.
    earlyExit.catch(() => undefined);

    await waitFor('Brave DevTools endpoint', async () => {
      const response = await fetch(`http://127.0.0.1:${port}/json/version`, {
        signal: AbortSignal.timeout(1500),
      });
      return response.ok;
    }, 20_000).catch((error) => {
      throw new Error(`${error.message}\n${browserLog.join('')}`);
    });
    const browserVersion = await readBrowserVersion(port);

    const targets = await waitFor('the FocusGuard extension to load', async () => {
      const list = await readTargets(port);
      const page = list.find(
        (target) =>
          target.type === 'page' &&
          typeof target.url === 'string' &&
          target.url.startsWith('chrome-extension://') &&
          target.url.includes('/index.html'),
      );
      const worker = list.find(
        (target) =>
          target.type === 'service_worker' &&
          typeof target.url === 'string' &&
          target.url.startsWith('chrome-extension://') &&
          target.url.endsWith('/service-worker.js'),
      );
      return page && worker ? { page, worker } : null;
    });
    const extensionId = new URL(targets.page.url).host;
    if (new URL(targets.worker.url).host !== extensionId) {
      throw new Error('The service worker and onboarding page belong to different extensions.');
    }
    if (!targets.page.url.includes('#onboarding')) {
      throw new Error(`Expected the onboarding view to open, got: ${targets.page.url}`);
    }
    console.log(`✓ Brave loaded FocusGuard (${extensionId}) and started its MV3 service worker`);
    console.log(`  browser: ${browserVersion}`);

    session = new CdpSession(targets.page.webSocketDebuggerUrl);
    await session.open();

    const readBody = () => session.evaluate('document.body ? document.body.innerText : ""');
    let text = await waitFor('the password step to render', async () => {
      const current = await readBody();
      return current.includes('Protect your focus rules') ? current : null;
    });
    for (const expected of [
      'Protect your focus rules',
      'Step 1 of 2',
      'There is no password recovery.',
      'Administrator password',
      'Set password & continue',
    ]) {
      if (!text.includes(expected)) throw new Error(`Onboarding step 1 is missing: ${expected}`);
    }
    console.log('✓ Onboarding step 1 rendered with the no-recovery notice');

    const fillResult = await session.evaluate(`(() => {
      const setValue = (input, value) => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
        setter.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      };
      const inputFor = (labelText) => {
        const label = [...document.querySelectorAll('label')].find((node) => node.textContent.includes(labelText));
        if (!label) throw new Error('Missing label: ' + labelText);
        const input = document.getElementById(label.htmlFor);
        if (!input) throw new Error('Missing input for label: ' + labelText);
        return input;
      };
      setValue(inputFor('Administrator password'), ${JSON.stringify(PASSWORD)});
      setValue(inputFor('Confirm password'), ${JSON.stringify(PASSWORD)});
      const button = [...document.querySelectorAll('button[type="submit"]')].find((node) =>
        node.textContent.includes('Set password'),
      );
      if (!button) throw new Error('Set password button not found');
      button.click();
      return { inputsFilled: 2 };
    })()`);
    if (fillResult?.inputsFilled !== 2) throw new Error('Could not fill the password form.');

    await waitFor('onboarding step 2 after PBKDF2 hashing', async () => {
      const current = await readBody();
      return current.includes('Set up your first restrictions') && current.includes('Step 2 of 2');
    }, 45_000);
    console.log('✓ Password created and initial configuration step rendered');

    const storedAfterSetup = await session.evaluate(
      `(async () => (await chrome.storage.local.get(${JSON.stringify(STORAGE_KEY)}))[${JSON.stringify(STORAGE_KEY)}])()`,
    );
    if (!storedAfterSetup) throw new Error('focusguard:state was not written to chrome.storage.local.');
    const { settings, meta } = storedAfterSetup;
    if (typeof settings?.passwordHash !== 'string' || settings.passwordHash.length < 32) {
      throw new Error('No password hash was persisted.');
    }
    if (typeof settings.passwordSalt !== 'string' || settings.passwordSalt.length < 16) {
      throw new Error('No password salt was persisted.');
    }
    if (!String(settings.passwordAlgorithm).toUpperCase().includes('PBKDF2')) {
      throw new Error(`Unexpected password algorithm: ${settings.passwordAlgorithm}`);
    }
    if (!(settings.passwordIterations >= 100_000)) {
      throw new Error(`PBKDF2 iteration count is unexpectedly low: ${settings.passwordIterations}`);
    }
    if (JSON.stringify(storedAfterSetup).includes(PASSWORD)) {
      throw new Error('The plaintext password was found in chrome.storage.local!');
    }
    if (meta?.onboardingComplete !== false) {
      throw new Error('Onboarding should not be complete yet.');
    }
    console.log(
      `✓ Only a salted PBKDF2 hash was stored (${settings.passwordIterations} iterations, no plaintext)`,
    );

    const clickedFinish = await session.evaluate(`(() => {
      const button = [...document.querySelectorAll('button')].find((node) =>
        node.textContent.includes('Finish setup'),
      );
      if (!button) return false;
      button.click();
      return true;
    })()`);
    if (!clickedFinish) throw new Error('Finish setup button not found.');

    text = await waitFor('the dashboard after finishing onboarding', async () => {
      const current = await readBody();
      return current.includes('Dashboard') && !current.includes('Set up your first restrictions')
        ? current
        : null;
    });
    const storedAfterFinish = await session.evaluate(
      `(async () => (await chrome.storage.local.get(${JSON.stringify(STORAGE_KEY)}))[${JSON.stringify(STORAGE_KEY)}])()`,
    );
    if (storedAfterFinish?.meta?.onboardingComplete !== true) {
      throw new Error('Completing onboarding was not persisted.');
    }
    if (!text.includes('FocusGuard')) throw new Error('The dashboard shell did not render.');
    console.log('✓ Finishing onboarding persisted the flag and opened the dashboard');

    await session.evaluate("window.location.hash = '#analytics'; true");
    text = await waitFor('the lazily loaded analytics screen', async () => {
      const current = await readBody();
      return current.includes(
        'How restrictions, protected time, breaks, and captured tasks add up on this device.',
      )
        ? current
        : null;
    });
    if (text.includes('Loading analytics…')) {
      throw new Error('The analytics screen is still showing its loading fallback.');
    }
    console.log('✓ Analytics chunk loaded on demand inside the extension tab');

    const remainingTargets = await readTargets(port);
    if (!remainingTargets.some((target) => target.type === 'service_worker' && target.url.includes(extensionId))) {
      throw new Error('The service worker stopped unexpectedly during the flow.');
    }
    console.log('✓ MV3 service worker stayed alive through the flow');
    console.log('\nBrave smoke test passed.');
  } catch (error) {
    const details = browserLog.length > 0 ? `\n--- Brave log tail ---\n${browserLog.join('').slice(-4000)}` : '';
    throw new Error(`${error instanceof Error ? error.message : String(error)}${details}`);
  } finally {
    session?.close();
    await stopBrowser(child);
    removeDirectory(userDataDir);
  }
}

main().catch((error) => {
  console.error(`\nBrave smoke test failed: ${error.message}`);
  process.exitCode = 1;
});
