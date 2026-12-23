import { useEffect, useState } from 'react';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Modal } from '../../components/ui/Modal';
import { WEBSITE_CATEGORIES, WEBSITE_CATEGORY_LABELS } from '../../services/domain.service';
import type { SessionTypeDefinition, SessionTypeInput, WebsiteCategory, WebsiteRule } from '../../types';

export function SessionTypeDefinitionsPanel({ modes, websites, onSave, onDelete }: {
  modes: readonly SessionTypeDefinition[];
  websites: readonly WebsiteRule[];
  onSave: (id: string | undefined, input: SessionTypeInput) => Promise<void>;
  onDelete: (mode: SessionTypeDefinition) => Promise<void>;
}) {
  const [editing, setEditing] = useState<SessionTypeDefinition | null>(null);
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const [categories, setCategories] = useState<WebsiteCategory[]>([]);
  const [websiteIds, setWebsiteIds] = useState<string[]>([]);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!creating && !editing) return;
    setName(editing?.name ?? '');
    setCategories(editing?.allowedCategories ?? []);
    setWebsiteIds(editing?.allowedWebsiteIds ?? []);
  }, [creating, editing]);

  const openCreate = () => { setEditing(null); setCreating(true); };
  const close = () => { if (!saving) { setCreating(false); setEditing(null); } };
  const save = async () => {
    if (!name.trim()) return;
    setSaving(true);
    try {
      await onSave(editing?.id, { name: name.trim(), allowedCategories: categories, allowedWebsiteIds: websiteIds });
      setCreating(false); setEditing(null);
    } finally { setSaving(false); }
  };

  return <section className="surface space-y-3 p-4">
    <div className="flex items-center justify-between gap-3"><div><h2 className="section-title">Schedule types</h2><p className="mt-1 text-xs text-slate-500">Focus Mode cannot be deleted. Add more reusable types for other kinds of sessions.</p></div><Button size="sm" variant="secondary" onClick={openCreate}>Create type</Button></div>
    <ul className="divide-y divide-slate-100 dark:divide-white/[0.06]">{modes.map((mode) => <li key={mode.id} className="flex flex-wrap items-center gap-2 py-2 first:pt-0 last:pb-0"><strong className="mr-auto text-sm">{mode.name}</strong>{mode.builtIn === 'focus' ? <Badge tone="green">Required</Badge> : null}<Badge tone="slate">{mode.allowedCategories.length} categories open</Badge><Badge tone="slate">{mode.allowedWebsiteIds.length} sites open</Badge><Button size="sm" variant="secondary" onClick={() => { setCreating(false); setEditing(mode); }}>{mode.builtIn === 'focus' ? 'Rename' : 'Edit'}</Button>{mode.builtIn !== 'focus' ? <Button size="sm" variant="danger-ghost" onClick={() => void onDelete(mode)}>Delete</Button> : null}</li>)}</ul>
    <Modal open={creating || editing !== null} onClose={close} title={editing ? `Edit ${editing.name}` : 'Create schedule type'} description="Choose website categories and individual sites to keep open during schedules using this type." size="md" dismissible={!saving} footer={<><Button variant="ghost" onClick={close} disabled={saving}>Cancel</Button><Button variant="primary" onClick={() => void save()} loading={saving} disabled={!name.trim()}>{editing ? 'Save type' : 'Create type'}</Button></>}>
      <div className="space-y-3"><label className="label">Type name<input className="input mt-1" maxLength={60} value={name} onChange={(event) => setName(event.target.value)} placeholder="e.g. Writing" /></label>{editing?.builtIn === 'focus' ? <p className="text-xs text-slate-500">Focus Mode always blocks every configured site. You can rename it, but cannot delete it.</p> : <><fieldset className="space-y-2"><legend className="label">Keep categories open</legend><div className="grid grid-cols-2 gap-2">{WEBSITE_CATEGORIES.map((category) => <label key={category} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={categories.includes(category)} onChange={(event) => setCategories((current) => event.target.checked ? [...current, category] : current.filter((item) => item !== category))} />{WEBSITE_CATEGORY_LABELS[category]}</label>)}</div></fieldset><fieldset className="space-y-2"><legend className="label">Keep individual sites open</legend>{websites.length ? <div className="max-h-40 space-y-1 overflow-y-auto">{websites.map((website) => <label key={website.id} className="flex items-center gap-2 text-xs"><input type="checkbox" checked={websiteIds.includes(website.id)} onChange={(event) => setWebsiteIds((current) => event.target.checked ? [...current, website.id] : current.filter((id) => id !== website.id))} />{website.domain}</label>)}</div> : <p className="text-xs text-slate-500">Add website rules to choose individual sites.</p>}</fieldset><p className="text-xs text-slate-500">All configured sites stay blocked except the categories and sites selected above.</p></>}</div>
    </Modal>
  </section>;
}
