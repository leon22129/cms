import { useEffect, useId, useRef, type ReactNode, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  ArrowUpRight,
  Search,
  X,
  LoaderCircle,
  Inbox,
  AlertCircle,
  SlidersHorizontal,
} from 'lucide-react';
import type { Options } from '../shared/types';
import { labels } from '../shared/types';
import { adminTeamId } from '../shared/ownership';
import { useAuth } from './hooks';

export function Logo({ compact = false }: { compact?: boolean }) {
  return (
    <div className="brand">
      <span className="brand-icon">
        <i />
        <i />
        <i />
        <i />
      </span>
      {!compact && (
        <span>
          Workspace<span className="brand-dot">.</span>
        </span>
      )}
    </div>
  );
}
export function Avatar({
  name,
  photo,
  size = 'normal',
}: {
  name: string;
  photo?: string;
  size?: 'small' | 'normal' | 'large';
}) {
  const initial = name
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((n) => n[0])
    .join('')
    .toUpperCase();
  const color = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 6;
  return (
    <span className={`avatar avatar-${size} avatar-color-${color}`}>
      {photo ? <img src={photo} alt={name} /> : initial}
    </span>
  );
}
export function Badge({ value }: { value: string | null }) {
  if (value === null)
    return (
      <span className="muted" aria-label="No status">
        —
      </span>
    );
  return (
    <span className={`badge badge-${value.toLowerCase()}`}>
      <i />
      {labels[value] || value}
    </span>
  );
}
export function PageHeader({
  eyebrow,
  title,
  description,
  actions,
}: {
  eyebrow?: string;
  title: string;
  description: string;
  actions?: ReactNode;
}) {
  return (
    <div className="page-heading">
      <div>
        {eyebrow && <div className="eyebrow">{eyebrow}</div>}
        <h1>{title}</h1>
        <p>{description}</p>
      </div>
      <div className="page-actions">{actions}</div>
    </div>
  );
}
export function Empty({
  title,
  description,
  action,
}: {
  title: string;
  description: string;
  action?: ReactNode;
}) {
  return (
    <div className="empty-state">
      <span className="empty-icon">
        <Inbox size={27} />
      </span>
      <h3>{title}</h3>
      <p>{description}</p>
      {action}
    </div>
  );
}
export function Loading() {
  return (
    <div className="loading" role="status">
      <LoaderCircle className="spin" size={24} />
      <span>Loading your workspace…</span>
    </div>
  );
}
export function ErrorState({ message, retry }: { message: string; retry?: () => void }) {
  return (
    <div className="error-state" role="alert">
      <AlertCircle size={22} />
      <p>{message}</p>
      {retry && (
        <button className="btn btn-secondary" onClick={retry}>
          Try again
        </button>
      )}
    </div>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder = 'Search…',
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
}) {
  return (
    <div className="search-field">
      <Search size={17} />
      <input
        aria-label={placeholder}
        placeholder={placeholder}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
      {value && (
        <button className="icon-button" aria-label="Clear search" onClick={() => onChange('')}>
          <X size={14} />
        </button>
      )}
    </div>
  );
}
export function Field({
  label,
  children,
  hint,
  className = '',
}: {
  label: string;
  children: ReactNode;
  hint?: string;
  className?: string;
}) {
  return (
    <label className={`field ${className}`}>
      <span>{label}</span>
      {children}
      {hint && <small>{hint}</small>}
    </label>
  );
}
export function SelectOptions({ values }: { values: readonly string[] }) {
  return (
    <>
      {values.map((v) => (
        <option key={v} value={v}>
          {labels[v] || v}
        </option>
      ))}
    </>
  );
}
let openModals = 0;
let bodyOverflowBeforeModals = '';
export function Modal({
  title,
  subtitle,
  children,
  onClose,
  wide = false,
  className = '',
  role = 'dialog',
}: {
  title: string;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  className?: string;
  role?: 'dialog' | 'alertdialog';
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const id = useId();
  useEffect(() => {
    const dialog = ref.current;
    const previous = document.activeElement as HTMLElement | null;
    dialog?.showModal();
    if (openModals++ === 0) bodyOverflowBeforeModals = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      dialog?.close();
      if (--openModals === 0) document.body.style.overflow = bodyOverflowBeforeModals;
      if (previous?.isConnected) previous.focus();
    };
  }, []);
  return (
    <dialog
      ref={ref}
      role={role}
      className={`modal ${wide ? 'modal-wide' : ''} ${className}`}
      aria-labelledby={id}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onClick={(e) => {
        if (e.target === ref.current) {
          const rect = ref.current!.getBoundingClientRect();
          if (
            e.clientX < rect.left ||
            e.clientX > rect.right ||
            e.clientY < rect.top ||
            e.clientY > rect.bottom
          )
            onClose();
        }
      }}
    >
      <div className="modal-heading">
        <div>
          <h2 id={id}>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        <button className="icon-button" aria-label="Close dialog" onClick={onClose}>
          <X size={20} />
        </button>
      </div>
      {children}
    </dialog>
  );
}
export function FormFooter({
  onClose,
  saving,
  disabled = false,
  label = 'Save changes',
  onDelete,
}: {
  onClose: () => void;
  saving: boolean;
  disabled?: boolean;
  label?: string;
  onDelete?: () => void;
}) {
  return (
    <div className="form-footer">
      {onDelete && (
        <button type="button" className="btn btn-danger-text" disabled={saving} onClick={onDelete}>
          Delete record
        </button>
      )}
      <div className="footer-spacer" />
      <button type="button" className="btn btn-secondary" disabled={saving} onClick={onClose}>
        Cancel
      </button>
      <button className="btn btn-primary" disabled={saving || disabled} type="submit">
        {saving && <LoaderCircle size={16} className="spin" />}
        {saving ? 'Saving…' : label}
      </button>
    </div>
  );
}
export function ScopeFilters({ options }: { options: Options | null }) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  if (user?.role === 'USER' || !options) return null;
  const adminId = params.get('adminId') || '';
  const ownerId = params.get('ownerId') || '';
  const users = [...options.admins, ...options.users].filter(
    (u) => !adminId || adminTeamId(u) === adminId,
  );
  const change = (key: string, value: string) => {
    const next = new URLSearchParams(params);
    next.delete('page');
    value ? next.set(key, value) : next.delete(key);
    if (key === 'adminId') next.delete('ownerId');
    setParams(next);
  };
  return (
    <div className="scope-filters">
      <SlidersHorizontal size={15} />
      {user?.role === 'SUPER_ADMIN' && (
        <select
          aria-label="Filter by admin"
          value={adminId}
          onChange={(e) => change('adminId', e.target.value)}
        >
          <option value="">All admins</option>
          {options.admins.map((a) => (
            <option key={a.id} value={a.id}>
              {a.name}
            </option>
          ))}
        </select>
      )}
      <select
        aria-label="Filter by owner"
        value={ownerId}
        onChange={(e) => change('ownerId', e.target.value)}
      >
        <option value="">All owners</option>
        {users.map((u) => (
          <option key={u.id} value={u.id}>
            {u.name}
            {u.role === 'ADMIN' && ' · Admin'}
          </option>
        ))}
      </select>
      {(adminId || ownerId) && (
        <button
          className="text-button"
          onClick={() => {
            const next = new URLSearchParams(params);
            next.delete('adminId');
            next.delete('ownerId');
            next.delete('page');
            setParams(next);
          }}
        >
          Reset
        </button>
      )}
    </div>
  );
}
export function MeetingLink({ url }: { url: string }) {
  return url ? (
    <a
      className="meeting-link"
      href={url}
      target="_blank"
      rel="noopener noreferrer"
      onClick={(e) => e.stopPropagation()}
    >
      Join meeting <ArrowUpRight size={14} />
    </a>
  ) : (
    <span className="muted">No meeting link</span>
  );
}
export function exportCsv(filename: string, headers: string[], rows: unknown[][]) {
  const cell = (value: unknown) => {
    let s = String(value ?? '');
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replaceAll('"', '""')}"`;
  };
  const content = '\uFEFF' + [headers, ...rows].map((r) => r.map(cell).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8;' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function submitHandler(handler: () => Promise<void>) {
  return (e: FormEvent) => {
    e.preventDefault();
    void handler();
  };
}
