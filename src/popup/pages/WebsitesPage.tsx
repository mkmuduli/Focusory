import { useMemo, useState, type FormEvent } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { EmptyState } from '../../components/ui/EmptyState';
import { Icon } from '../../components/ui/Icon';
import { Notice } from '../../components/ui/Notice';
import { Segmented } from '../../components/ui/Segmented';
import { Toggle } from '../../components/ui/Toggle';
import { ConfirmDialog } from '../../features/common/ConfirmDialog';
import { requestAccessAndAddWebsites } from '../../features/websites/siteActions';
import {
  WEBSITE_CATEGORY_AVATAR,
  WEBSITE_CATEGORY_ICONS,
  WEBSITE_CATEGORY_TONES,
} from '../../features/websites/websiteMeta';
import { useAdminGuard } from '../../hooks/AdminGuardProvider';
import { useAppSnapshot, useExtension } from '../../hooks/ExtensionProvider';
import { useToast } from '../../hooks/ToastProvider';
import {
  DEFAULT_WEBSITE_SUGGESTIONS,
  defaultWebsiteCategory,
  normalizeDomainInput,
  siteLabelForDomain,
  WEBSITE_CATEGORIES,
  WEBSITE_CATEGORY_LABELS,
  type WebsiteSuggestion,
} from '../../services/domain.service';
import { api } from '../../services/messaging.service';
import type { WebsiteCategory, WebsiteInput, WebsiteRule } from '../../types';
import { errorMessage } from '../../utils/errors';
import { PageHeader } from './PageHeader';

type CategoryFilter = WebsiteCategory | 'all';

const FILTER_OPTIONS: { value: CategoryFilter; label: string }[] = [
  { value: 'all', label: 'All' },
  { value: 'entertainment', label: 'Entertainment' },
  { value: 'social-media', label: 'Social' },
  { value: 'job-search', label: 'Job search' },
  { value: 'other', label: 'Other' },
];

const PERMISSION_DENIED_COPY =
  'Browser access was not granted. Focusory needs your permission for this site before a redirect rule can block it. Nothing was added — click again to retry.';

export function WebsitesPage() {
  const snapshot = useAppSnapshot();
  const { refresh } = useExtension();
  const { runProtected } = useAdminGuard();
  const toast = useToast();

  const [domain, setDomain] = useState('');
  const [category, setCategory] = useState<WebsiteCategory>('other');
  const [categoryTouched, setCategoryTouched] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [addingSuggestions, setAddingSuggestions] = useState(false);
  const [filter, setFilter] = useState<CategoryFilter>('all');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [removing, setRemoving] = useState<WebsiteRule | null>(null);
  const [removingBusy, setRemovingBusy] = useState(false);

  const existingDomains = useMemo(
    () => new Set(snapshot.websites.map((website) => website.domain)),
    [snapshot.websites],
  );
  const availableSuggestions = useMemo(
    () => DEFAULT_WEBSITE_SUGGESTIONS.filter((suggestion) => !existingDomains.has(suggestion.domain)),
    [existingDomains],
  );
  const filtered = useMemo(() => {
    const list = snapshot.websites.filter((website) => filter === 'all' || website.category === filter);
    return [...list].sort(
      (a, b) => Number(b.enabled) - Number(a.enabled) || a.domain.localeCompare(b.domain),
    );
  }, [snapshot.websites, filter]);
  const missingAccessCount = snapshot.websites.filter(
    (website) => website.enabled && snapshot.hostPermissions[website.domain] === false,
  ).length;

  const handleDomainChange = (value: string) => {
    setDomain(value);
    setAddError(null);
    if (categoryTouched) return;
    try {
      const normalized = normalizeDomainInput(value);
      setCategory(defaultWebsiteCategory(normalized));
    } catch {
      // Keep the current category while the user is still typing.
    }
  };

  const addItems = async (
    items: readonly WebsiteInput[],
    options: { clearForm?: boolean; suggestions?: boolean } = {},
  ): Promise<boolean> => {
    const setBusy = options.suggestions ? setAddingSuggestions : setAdding;
    setBusy(true);
    setAddError(null);
    try {
      const outcome = await requestAccessAndAddWebsites(items);
      if (outcome.status === 'permission-denied') {
        setAddError(PERMISSION_DENIED_COPY);
        return false;
      }
      await refresh();
      if (options.clearForm) {
        setDomain('');
        setCategoryTouched(false);
        setCategory('other');
      }
      const count = outcome.added.length;
      if (count === 0) {
        toast.info('Those websites are already in your blocklist.');
      } else {
        toast.success(
          count === 1
            ? `Added ${outcome.added[0]?.domain}. It will be blocked whenever restrictions are active.`
            : `Added ${count} websites. They will be blocked whenever restrictions are active.`,
        );
      }
      return true;
    } catch (error) {
      setAddError(errorMessage(error));
      return false;
    } finally {
      setBusy(false);
    }
  };

  const handleAddSubmit = (event: FormEvent) => {
    event.preventDefault();
    if (adding) return;
    // The permission prompt must be requested directly from this submit gesture.
    void addItems([{ domain, category }], { clearForm: true });
  };

  const handleSuggestion = (suggestion: WebsiteSuggestion) => {
    if (adding || addingSuggestions) return;
    void addItems([{ domain: suggestion.domain, category: suggestion.category }], { suggestions: true });
  };

  const handleAddAllSuggestions = () => {
    if (adding || addingSuggestions || availableSuggestions.length === 0) return;
    void addItems(
      availableSuggestions.map((suggestion) => ({
        domain: suggestion.domain,
        category: suggestion.category,
      })),
      { suggestions: true },
    );
  };

  const handleToggle = async (website: WebsiteRule, next: boolean) => {
    setBusyId(website.id);
    const result = await runProtected(() => api.setWebsiteEnabled(website.id, next));
    setBusyId(null);
    if (result.status === 'success') {
      await refresh();
      toast.success(`${siteLabelForDomain(website.domain)} ${next ? 'enabled' : 'paused'}.`);
    } else if (result.status === 'error') {
      await refresh();
      toast.error(errorMessage(result.error));
    }
  };

  const handleCategoryChange = async (website: WebsiteRule, next: WebsiteCategory) => {
    if (next === website.category) return;
    setBusyId(website.id);
    const result = await runProtected(() => api.updateWebsiteCategory(website.id, next));
    setBusyId(null);
    if (result.status === 'success') {
      await refresh();
      toast.success(`${siteLabelForDomain(website.domain)} moved to ${WEBSITE_CATEGORY_LABELS[next]}.`);
    } else {
      // Refresh so the controlled select snaps back when the unlock was cancelled.
      await refresh();
      if (result.status === 'error') toast.error(errorMessage(result.error));
    }
  };

  const handleRemove = async () => {
    const target = removing;
    if (!target) return;
    setRemovingBusy(true);
    const result = await runProtected(() => api.removeWebsite(target.id));
    setRemovingBusy(false);
    setRemoving(null);
    if (result.status === 'success') {
      await refresh();
      toast.success(`Removed ${target.domain}. Browser access for this site was released.`);
    } else if (result.status === 'error') {
      toast.error(errorMessage(result.error));
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Websites"
        subtitle="Sites restricted during protected hours. Add freely; changing or removing needs the admin password."
      />

      {missingAccessCount > 0 ? (
        <Notice tone="danger" icon="shieldOff">
          {missingAccessCount === 1
            ? '1 enabled website is missing browser access and cannot be blocked. Remove and re-add it, or grant access from the dashboard.'
            : `${missingAccessCount} enabled websites are missing browser access and cannot be blocked. Remove and re-add them, or grant access from the dashboard.`}
        </Notice>
      ) : null}

      <form onSubmit={handleAddSubmit} className="surface space-y-3 p-3.5" noValidate>
        <div>
          <label htmlFor="website-domain" className="label">
            Add a website
          </label>
          <div className="flex gap-2">
            <input
              id="website-domain"
              className="input min-w-0 flex-1"
              value={domain}
              onChange={(event) => handleDomainChange(event.target.value)}
              placeholder="youtube.com or a full URL"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              inputMode="url"
              disabled={adding}
              aria-invalid={addError ? true : undefined}
              aria-describedby={addError ? 'website-add-error' : 'website-add-hint'}
            />
            <Button type="submit" variant="primary" loading={adding} disabled={addingSuggestions || domain.trim() === ''}>
              Add
            </Button>
          </div>
          {addError ? (
            <p id="website-add-error" className="field-error" role="alert">
              {addError}
            </p>
          ) : (
            <p id="website-add-hint" className="field-hint">
              Subdomains like m.youtube.com and music.youtube.com are covered automatically. Brave will ask you
              to allow access to this site.
            </p>
          )}
        </div>
        <div>
          <label htmlFor="website-category" className="label">
            Category
          </label>
          <select
            id="website-category"
            className="input"
            value={category}
            onChange={(event) => {
              setCategoryTouched(true);
              setCategory(event.target.value as WebsiteCategory);
            }}
            disabled={adding}
          >
            {WEBSITE_CATEGORIES.map((value) => (
              <option key={value} value={value}>
                {WEBSITE_CATEGORY_LABELS[value]}
              </option>
            ))}
          </select>
          <p className="field-hint">
            Job-search windows keep Job Searching sites open while blocking the other categories.
          </p>
        </div>
      </form>

      {availableSuggestions.length > 0 ? (
        <section className="surface p-3.5" aria-label="Suggested websites">
          <div className="flex items-start justify-between gap-2">
            <div>
              <h2 className="section-title">Common distractions</h2>
              <p className="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                Tap a site to request access and add it, or add all at once.
              </p>
            </div>
            <Button
              size="sm"
              variant="secondary"
              loading={addingSuggestions}
              disabled={adding}
              onClick={handleAddAllSuggestions}
            >
              Add all ({availableSuggestions.length})
            </Button>
          </div>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {availableSuggestions.map((suggestion) => (
              <button
                key={suggestion.domain}
                type="button"
                className="chip transition hover:border-emerald-400/60 hover:text-emerald-700 disabled:cursor-not-allowed disabled:opacity-50 dark:hover:text-emerald-300"
                disabled={adding || addingSuggestions}
                onClick={() => handleSuggestion(suggestion)}
                aria-label={`Add ${suggestion.label} (${suggestion.domain})`}
              >
                <Icon name="plus" size={12} strokeWidth={2.2} />
                {suggestion.label}
                <span className="ml-0.5 text-[10px] font-medium text-slate-400 dark:text-slate-500">
                  {WEBSITE_CATEGORY_LABELS[suggestion.category]}
                </span>
              </button>
            ))}
          </div>
        </section>
      ) : null}

      <div className="space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <h2 className="section-title">
            Your blocklist <span className="ml-1 text-xs font-semibold text-slate-400">{snapshot.websites.length}</span>
          </h2>
        </div>
        <Segmented<CategoryFilter>
          ariaLabel="Filter websites by category"
          size="sm"
          options={FILTER_OPTIONS}
          value={filter}
          onChange={setFilter}
        />

        {snapshot.websites.length === 0 ? (
          <div className="surface">
            <EmptyState
              icon="globe"
              title="No websites restricted yet"
              description="Add the sites that usually pull you away. They are blocked during Focus Mode, strict free time, or other protected windows unless a schedule type allows them."
            />
          </div>
        ) : filtered.length === 0 ? (
          <div className="surface">
            <EmptyState
              icon="search"
              title="Nothing in this category"
              description="Try another category filter or add a website to this group."
            />
          </div>
        ) : (
          <ul className="space-y-2">
            {filtered.map((website) => {
              const hasAccess = snapshot.hostPermissions[website.domain] !== false;
              const label = siteLabelForDomain(website.domain);
              const icon = WEBSITE_CATEGORY_ICONS[website.category];
              const busy = busyId === website.id;
              return (
                <li
                  key={website.id}
                  className={`surface p-3 transition ${website.enabled ? '' : 'opacity-70'}`}
                >
                  <div className="flex items-start gap-2.5">
                    <span
                      className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${WEBSITE_CATEGORY_AVATAR[website.category]}`}
                      aria-hidden="true"
                    >
                      <Icon name={icon} size={17} />
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="truncate text-sm font-bold text-slate-900 dark:text-white">{label}</span>
                        <Badge tone={WEBSITE_CATEGORY_TONES[website.category]}>
                          {WEBSITE_CATEGORY_LABELS[website.category]}
                        </Badge>
                        {!website.enabled ? <Badge tone="slate">Paused</Badge> : null}
                        {!hasAccess ? <Badge tone="red">No browser access</Badge> : null}
                      </div>
                      <p className="mono mt-0.5 truncate text-[11px] text-slate-500 dark:text-slate-400">
                        {website.domain}
                      </p>
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      <Toggle
                        checked={website.enabled}
                        onChange={(next) => void handleToggle(website, next)}
                        disabled={busy}
                        label={`${website.enabled ? 'Pause' : 'Enable'} restrictions for ${website.domain}`}
                        size="sm"
                      />
                      <button
                        type="button"
                        className="btn-icon h-8 w-8 text-slate-400 hover:text-rose-600 dark:text-slate-500 dark:hover:text-rose-300"
                        onClick={() => setRemoving(website)}
                        disabled={busy}
                        aria-label={`Remove ${website.domain}`}
                        title="Remove website"
                      >
                        <Icon name="trash" size={15} />
                      </button>
                    </div>
                  </div>
                  <div className="mt-2.5 flex items-center gap-2 pl-[46px]">
                    <label
                      htmlFor={`category-${website.id}`}
                      className="text-[11px] font-medium text-slate-500 dark:text-slate-400"
                    >
                      Category
                    </label>
                    <select
                      id={`category-${website.id}`}
                      className="input input-sm w-auto min-w-0 flex-1 py-1"
                      value={website.category}
                      disabled={busy}
                      onChange={(event) =>
                        void handleCategoryChange(website, event.target.value as WebsiteCategory)
                      }
                    >
                      {WEBSITE_CATEGORIES.map((value) => (
                        <option key={value} value={value}>
                          {WEBSITE_CATEGORY_LABELS[value]}
                        </option>
                      ))}
                    </select>
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <p className="px-1 text-[11px] leading-relaxed text-slate-500 dark:text-slate-400">
        Adding a website is open to anyone using this browser profile. Pausing, recategorizing, or removing a
        website requires the administrator password. Removing a site also releases its browser access.
      </p>

      <ConfirmDialog
        open={removing !== null}
        title={removing ? `Remove ${siteLabelForDomain(removing.domain)}?` : 'Remove website?'}
        description="You will be asked for the administrator password. Browser access for the site is released and its rule is deleted."
        confirmLabel="Remove website"
        busy={removingBusy}
        onClose={() => setRemoving(null)}
        onConfirm={() => void handleRemove()}
      >
        {removing ? (
          <div className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs dark:border-white/10 dark:bg-white/[0.03]">
            <span className="mono font-semibold text-slate-700 dark:text-slate-200">{removing.domain}</span>
            <span className="text-slate-500 dark:text-slate-400"> · {WEBSITE_CATEGORY_LABELS[removing.category]}</span>
          </div>
        ) : null}
      </ConfirmDialog>
    </div>
  );
}
