import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  Copy,
  Loader2,
  Package,
  Search,
  X,
} from 'lucide-react';
import { type ReactNode, type Ref, useEffect, useRef, useState } from 'react';
import { t } from './i18n';
import { ModalPresence, useModalPresence } from './ModalPresence';

const MODAL_EXIT_MS = 160;
const COPY_FEEDBACK_MS = 1500;

export const focusOnMount = (node: HTMLElement | null): void => node?.focus();

export function Button({
  ref,
  children,
  onClick,
  type = 'button',
  variant = 'primary',
  disabled,
  title,
  className = '',
  'aria-label': ariaLabel,
  'aria-description': ariaDescription,
}: {
  ref?: Ref<HTMLButtonElement>;
  children: ReactNode;
  onClick?: () => void;
  type?: 'button' | 'submit';
  variant?: 'primary' | 'secondary' | 'ghost' | 'danger';
  disabled?: boolean;
  title?: string;
  className?: string;
  'aria-label'?: string;
  'aria-description'?: string;
}): ReactNode {
  return (
    <button
      ref={ref}
      type={type}
      onClick={onClick}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      aria-description={ariaDescription}
      className={`button ${variant} ${className}`}
    >
      {children}
    </button>
  );
}
export function Badge({
  children,
  tone = 'neutral',
}: {
  children: ReactNode;
  tone?: 'neutral' | 'green' | 'amber' | 'red';
}): ReactNode {
  return <span className={`badge ${tone}`}>{children}</span>;
}
export function Modal({
  title,
  leading,
  subtitle,
  children,
  onClose,
  wide = false,
  closeDisabled = false,
  className = '',
}: {
  title: string;
  leading?: ReactNode;
  subtitle?: string;
  children: ReactNode;
  onClose: () => void;
  wide?: boolean;
  closeDisabled?: boolean;
  className?: string;
}): ReactNode {
  const dialog = useRef<HTMLDialogElement>(null);
  const presence = useModalPresence();
  const requestClose = () => {
    if (!presence?.exiting && !closeDisabled) onClose();
  };
  useEffect(() => {
    if (!presence?.exiting) return;
    const finish = () => {
      dialog.current?.close();
      presence.finish();
    };
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) {
      finish();
      return;
    }
    const timer = setTimeout(finish, MODAL_EXIT_MS);
    return () => clearTimeout(timer);
  }, [presence]);
  useEffect(() => {
    dialog.current?.showModal();
    dialog.current?.querySelector<HTMLElement>('[data-autofocus]')?.focus();
    return () => dialog.current?.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      data-exiting={presence?.exiting || undefined}
      data-block-navigation={closeDisabled || undefined}
      aria-busy={closeDisabled || undefined}
      inert={presence?.exiting || undefined}
      className={`modal ${wide ? 'wide' : ''} ${className}`}
      onCancel={(event) => {
        event.preventDefault();
        requestClose();
      }}
      onClick={(event) => {
        if (event.target === dialog.current) requestClose();
      }}
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !event.defaultPrevented) {
          event.preventDefault();
          requestClose();
        }
      }}
      aria-label={title}
    >
      <div className="modal-head">
        {leading}
        <div>
          <h2 title={title}>{title}</h2>
          {subtitle && <p className="muted">{subtitle}</p>}
        </div>
        <button
          type="button"
          className="icon-button"
          onClick={requestClose}
          aria-label={t('Close dialog')}
          disabled={closeDisabled}
        >
          <X size={20} />
        </button>
      </div>
      <div className="modal-body">{children}</div>
    </dialog>
  );
}
export function Empty({
  title,
  text,
  children,
}: {
  title: string;
  text: string;
  children?: ReactNode;
}): ReactNode {
  return (
    <div className="empty">
      <div className="empty-icon">
        <Package size={25} strokeWidth={1.4} />
      </div>
      <h3>{title}</h3>
      <p>{text}</p>
      {children}
    </div>
  );
}
export function SearchBox({
  value,
  onChange,
  placeholder = t('Search the library…'),
  label = t('Search'),
  autoFocus = false,
}: {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  label?: string;
  /** Takes the focus when its dialog opens, ahead of the Close button. */
  autoFocus?: boolean;
}): ReactNode {
  return (
    <label className="search-box">
      <Search size={17} />
      <input
        data-autofocus={autoFocus || undefined}
        type="search"
        autoComplete="off"
        spellCheck={false}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        placeholder={placeholder}
        aria-label={label}
      />
      {value && (
        <button type="button" onClick={() => onChange('')} aria-label={t('Clear search')}>
          <X size={14} />
        </button>
      )}
    </label>
  );
}
export function CopyButton({
  text,
  label = t('Copy'),
  'aria-label': ariaLabel,
}: {
  text: string;
  label?: string;
  'aria-label'?: string;
}): ReactNode {
  const [copied, setCopied] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), COPY_FEEDBACK_MS);
    return () => clearTimeout(timer);
  }, [copied]);
  async function copy(): Promise<void> {
    try {
      if (!navigator.clipboard?.writeText) throw new Error('Clipboard unavailable');
      await navigator.clipboard.writeText(text);
      setCopied(true);
    } catch {
      setFailed(true);
    }
  }
  return (
    <>
      <Button variant="secondary" onClick={() => void copy()} aria-label={ariaLabel}>
        {copied ? <Check size={14} /> : <Copy size={14} />} {copied ? t('Copied') : label}
      </Button>
      <ModalPresence>
        {failed && <ManualCopyDialog text={text} onClose={() => setFailed(false)} />}
      </ModalPresence>
    </>
  );
}
function ManualCopyDialog({ text, onClose }: { text: string; onClose: () => void }): ReactNode {
  const manualText = useRef<HTMLTextAreaElement>(null);
  return (
    <Modal title={t('Copy this text')} onClose={onClose}>
      <p>
        {t(
          'Your browser could not access the clipboard. Select the text, then copy it with your keyboard.',
        )}
      </p>
      <textarea
        ref={manualText}
        className="code-editor manual-copy-text"
        aria-label={t('Text to copy')}
        value={text}
        readOnly
        rows={10}
      />
      <div className="modal-actions">
        <Button
          variant="secondary"
          onClick={() => {
            manualText.current?.focus();
            manualText.current?.select();
          }}
        >
          {t('Select text')}
        </Button>
        <Button onClick={onClose}>{t('Done')}</Button>
      </div>
    </Modal>
  );
}
export function Notice({
  children,
  tone = 'info',
}: {
  children: ReactNode;
  tone?: 'info' | 'warning';
}): ReactNode {
  return (
    <div className={`notice ${tone}`}>
      {tone === 'warning' ? <AlertTriangle size={17} /> : <span className="notice-dot" />}
      <div>{children}</div>
    </div>
  );
}
export function Spinner({ text = t('Working…') }: { text?: string }): ReactNode {
  return (
    <span className="loading-inline" role="status">
      <Loader2 size={16} className="spin" />
      {text}
    </span>
  );
}
export function PageHeader({
  title,
  description,
  action,
}: {
  title: string;
  description?: string;
  action?: ReactNode;
}): ReactNode {
  return (
    <header className="page-header">
      <div>
        <h1>{title}</h1>
        {description && <p className="page-description">{description}</p>}
      </div>
      {action}
    </header>
  );
}
export function ExternalLink({ href, children }: { href: string; children: ReactNode }): ReactNode {
  return /^https:\/\//.test(href) ? (
    <a href={href} target="_blank" rel="noopener noreferrer" className="text-link">
      {children}
      <ArrowUpRight size={13} />
    </a>
  ) : (
    <span>{children}</span>
  );
}
