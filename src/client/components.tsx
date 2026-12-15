import { useEffect, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';
import type { ClassNode } from '../shared/types';
import { useI18n } from './i18n';

export type Placement = { classId: number | null; subjectId: number | null; chapterId: number | null };

/**
 * Class → subject → chapter dropdowns. Picking a class clears the subject and chapter,
 * and picking a subject clears the chapter, so the three always agree.
 * classRequired drops the empty class option.
 */
export function PlacementSelect({ classes, value, onChange, classRequired = true, disabled = false }: {
  classes: ClassNode[];
  value: Placement;
  onChange: (value: Placement) => void;
  classRequired?: boolean;
  disabled?: boolean;
}) {
  const { t } = useI18n();
  const klass = classes.find((k) => k.id === value.classId);
  const subject = klass?.subjects.find((s) => s.id === value.subjectId);
  const toId = (v: string) => (v ? Number(v) : null);

  return (
    <div className="row placement">
      <label className="field">
        <span>{t('className')}</span>
        <select required={classRequired} disabled={disabled} value={value.classId ?? ''}
          onChange={(e) => onChange({ classId: toId(e.target.value), subjectId: null, chapterId: null })}>
          <option value="" disabled={classRequired}>{classRequired ? t('chooseClass') : t('allClasses')}</option>
          {classes.map((k) => <option key={k.id} value={k.id}>{k.name}</option>)}
        </select>
      </label>
      <label className="field">
        <span>{t('subjectName')}</span>
        <select disabled={disabled || !klass} value={value.subjectId ?? ''}
          onChange={(e) => onChange({ ...value, subjectId: toId(e.target.value), chapterId: null })}>
          <option value="">{t('noneOption')}</option>
          {klass?.subjects.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
      </label>
      <label className="field">
        <span>{t('chapterName')}</span>
        <select disabled={disabled || !subject} value={value.chapterId ?? ''}
          onChange={(e) => onChange({ ...value, chapterId: toId(e.target.value) })}>
          <option value="">{t('noneOption')}</option>
          {subject?.chapters.map((h) => <option key={h.id} value={h.id}>{h.name}</option>)}
        </select>
      </label>
    </div>
  );
}

/** "Class › Subject › Chapter", leaving out the levels that are empty. */
export const placementText = (...names: (string | null | undefined)[]) => names.filter(Boolean).join(' › ');

export function Modal({ title, onClose, children, wide = false }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  wide?: boolean;
}) {
  const { t } = useI18n();
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div className="modal-backdrop" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className={wide ? 'modal wide card' : 'modal card'} role="dialog" aria-modal="true" aria-label={title}>
        <div className="modal-head">
          <h2>{title}</h2>
          <button type="button" className="btn ghost small" onClick={onClose} aria-label={t('close')}>✕</button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function Pagination({ page, pageSize, total, onPage }: {
  page: number;
  pageSize: number;
  total: number;
  onPage: (page: number) => void;
}) {
  const { t } = useI18n();
  const pages = Math.max(1, Math.ceil(total / pageSize));
  if (pages <= 1) return null;
  return (
    <nav className="pagination" aria-label="pagination">
      <button type="button" className="btn ghost small" disabled={page <= 1} onClick={() => onPage(page - 1)}>
        ← {t('prev')}
      </button>
      <span className="muted small">{t('pageOf', { p: page, n: pages })}</span>
      <button type="button" className="btn ghost small" disabled={page >= pages} onClick={() => onPage(page + 1)}>
        {t('next')} →
      </button>
    </nav>
  );
}

/** Page sizes a list offers; the first is the default. The server accepts the same set for history. */
export const PAGE_SIZES = [10, 20, 50, 100];

export function PageSizeSelect({ value, onChange }: { value: number; onChange: (size: number) => void }) {
  const { t } = useI18n();
  return (
    <select className="page-size" value={value} onChange={(e) => onChange(Number(e.target.value))}>
      {PAGE_SIZES.map((n) => <option key={n} value={n}>{t('perPage', { n })}</option>)}
    </select>
  );
}

/** Pages a list that is already loaded; goes back to page 1 whenever resetKey or the page size changes. */
/** The "per page" box: a number from 1 to 100, applied with its button or Enter. */
export function PageSizeBox({ value, onChange }: { value: number; onChange: (size: number) => void }) {
  const { t } = useI18n();
  const [size, setSize] = useState(String(value));
  useEffect(() => setSize(String(value)), [value]);
  const apply = (event: FormEvent) => {
    event.preventDefault();
    const n = Math.min(100, Math.max(1, Math.round(Number(size)) || PAGE_SIZES[0]));
    setSize(String(n));
    onChange(n);
  };
  return (
    <form className="page-size-form" onSubmit={apply}>
      <label className="page-size-field">
        <span className="muted small">{t('perPageLabel')}</span>
        <input type="number" min={1} max={100} value={size} onChange={(e) => setSize(e.target.value)} />
      </label>
      <button type="submit" className="btn ghost">{t('show')}</button>
    </form>
  );
}

export function usePagedList<T>(items: T[], resetKey: string) {
  const [pageSize, setPageSize] = useState(PAGE_SIZES[0]);
  const [page, setPage] = useState(1);
  useEffect(() => setPage(1), [resetKey, pageSize]);
  const current = Math.min(page, Math.max(1, Math.ceil(items.length / pageSize)));
  return {
    pageItems: items.slice((current - 1) * pageSize, current * pageSize),
    page: current,
    pageSize,
    setPage,
    setPageSize,
  };
}

export type PickerItem = { id: number; label: string; count?: number };

/**
 * A dropdown whose panel lists searchable checkboxes. With onCreate, a search that matches
 * nothing offers to create that item and select it.
 */
export function MultiSelect({ label, allLabel, searchLabel, items, selected, onChange, buttonLabel, onCreate }: {
  label: string;
  allLabel: string;
  searchLabel: string;
  items: PickerItem[];
  selected: number[];
  onChange: (ids: number[]) => void;
  buttonLabel?: string;
  onCreate?: (name: string) => Promise<number>;
}) {
  const { t, num } = useI18n();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [creating, setCreating] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (event: MouseEvent) => {
      if (!root.current?.contains(event.target as Node)) setOpen(false);
    };
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
    };
  }, [open]);

  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((x) => x.label.toLowerCase().includes(q)) : items;
  }, [items, query]);

  const buttonText = buttonLabel ?? (selected.length === 0
    ? allLabel
    : selected.length === 1
      ? items.find((x) => x.id === selected[0])?.label ?? allLabel
      : `${label} (${num(selected.length)})`);
  const toggle = (id: number) =>
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);
  const newName = query.trim();
  const canCreate = onCreate && newName && !items.some((x) => x.label.toLowerCase() === newName.toLowerCase());
  const create = async () => {
    setCreating(true);
    try {
      const id = await onCreate!(newName);
      setQuery('');
      onChange([...selected, id]);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="multiselect" ref={root}>
      <button
        type="button"
        className={selected.length && !buttonLabel ? 'multiselect-button active' : 'multiselect-button'}
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <span className="multiselect-text">{buttonText}</span>
        <span aria-hidden="true">▾</span>
      </button>
      {open && (
        <div className="multiselect-panel card">
          <div className="multiselect-head">
            <input type="search" autoFocus placeholder={searchLabel} value={query} onChange={(e) => setQuery(e.target.value)} />
            {selected.length > 0 && (
              <button type="button" className="link small" onClick={() => onChange([])}>{t('clearSelection')}</button>
            )}
          </div>
          <ul className="picker-list">
            {visible.map((item) => (
              <li key={item.id}>
                <label className={selected.includes(item.id) ? 'on' : ''}>
                  <input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />
                  <span className="picker-label">{item.label}</span>
                  {item.count !== undefined && <span className="count">{num(item.count)}</span>}
                </label>
              </li>
            ))}
          </ul>
          {canCreate && (
            <button type="button" className="btn ghost small create-option" disabled={creating} onClick={create}>
              + {t('createTopicNamed', { name: newName })}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function Picker({ label, searchLabel, items, selected, onChange }: {
  label: string;
  searchLabel: string;
  items: PickerItem[];
  selected: number[];
  onChange: (ids: number[]) => void;
}) {
  const { t, num } = useI18n();
  const [query, setQuery] = useState('');
  const visible = useMemo(() => {
    const q = query.trim().toLowerCase();
    return q ? items.filter((x) => x.label.toLowerCase().includes(q)) : items;
  }, [items, query]);

  const toggle = (id: number) =>
    onChange(selected.includes(id) ? selected.filter((x) => x !== id) : [...selected, id]);

  return (
    <div className="picker">
      <div className="picker-head">
        <strong>{label}</strong>
        {selected.length > 0 && (
          <span className="muted small">
            {t('selectedN', { n: selected.length })}
            {' · '}
            <button type="button" className="link" onClick={() => onChange([])}>{t('clearSelection')}</button>
          </span>
        )}
      </div>
      <input type="search" placeholder={searchLabel} value={query} onChange={(e) => setQuery(e.target.value)} />
      <ul className="picker-list">
        {visible.map((item) => (
          <li key={item.id}>
            <label className={selected.includes(item.id) ? 'on' : ''}>
              <input type="checkbox" checked={selected.includes(item.id)} onChange={() => toggle(item.id)} />
              <span className="picker-label">{item.label}</span>
              {item.count !== undefined && <span className="count">{num(item.count)}</span>}
            </label>
          </li>
        ))}
      </ul>
    </div>
  );
}
