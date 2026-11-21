import clsx from 'clsx';
import { useEffect, useId, useRef, type KeyboardEvent, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled])';

interface DialogProps {
  title: string;
  subtitle?: ReactNode;
  onClose: () => void;
  children: ReactNode;
}

interface DialogShellProps extends DialogProps {
  backdropClassName: string;
  panelClassName: string;
  bodyClassName: string;
}

// Shared by Modal and Drawer. Dialogs are mounted only while they are open.
function DialogShell({
  title,
  subtitle,
  onClose,
  backdropClassName,
  panelClassName,
  bodyClassName,
  children,
}: DialogShellProps) {
  const titleId = useId();
  const panelRef = useRef<HTMLDivElement>(null);

  // Move focus in on open, put it back on close, and lock page scroll.
  useEffect(() => {
    const previouslyFocused = document.activeElement as HTMLElement | null;
    const panel = panelRef.current;
    (panel?.querySelector<HTMLElement>('[data-autofocus]') ?? panel)?.focus();
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'clip';
    return () => {
      document.body.style.overflow = previousOverflow;
      previouslyFocused?.focus();
    };
  }, []);

  function handleKeyDown(event: KeyboardEvent<HTMLDivElement>) {
    if (event.key === 'Escape') {
      // Stops a dialog stacked on a drawer from closing both.
      event.stopPropagation();
      onClose();
      return;
    }
    if (event.key !== 'Tab' || !panelRef.current) return;

    // Keep Tab cycling inside the panel.
    const focusable = Array.from(panelRef.current.querySelectorAll<HTMLElement>(FOCUSABLE));
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    if (event.shiftKey && (document.activeElement === first || event.target === panelRef.current)) {
      event.preventDefault();
      last.focus();
    } else if (!event.shiftKey && document.activeElement === last) {
      event.preventDefault();
      first.focus();
    }
  }

  return createPortal(
    <div
      className={clsx('fixed inset-0 z-40 flex bg-slate-900/40', backdropClassName)}
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose();
      }}
      onKeyDown={handleKeyDown}
    >
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        tabIndex={-1}
        className={clsx('w-full bg-white shadow-xl outline-none', panelClassName)}
      >
        <div className="flex items-start justify-between gap-4 border-b border-slate-200 px-5 py-4">
          <div className="min-w-0">
            <h2 id={titleId} className="truncate text-base font-semibold text-slate-900">
              {title}
            </h2>
            {subtitle && <div className="mt-0.5 text-sm text-slate-500">{subtitle}</div>}
          </div>
          <button
            type="button"
            aria-label="Close"
            onClick={onClose}
            className="rounded p-1 text-xl leading-none text-slate-400 hover:bg-slate-100 hover:text-slate-600"
          >
            ×
          </button>
        </div>
        <div className={clsx('px-5 py-4', bodyClassName)}>{children}</div>
      </div>
    </div>,
    document.body,
  );
}

const widths = { sm: 'max-w-md', md: 'max-w-lg', lg: 'max-w-2xl' };

export function Modal({ size = 'md', ...props }: DialogProps & { size?: keyof typeof widths }) {
  return (
    <DialogShell
      backdropClassName="items-start justify-center overflow-y-auto p-4 sm:items-center"
      panelClassName={clsx('rounded-lg', widths[size])}
      bodyClassName=""
      {...props}
    />
  );
}

export function Drawer(props: DialogProps) {
  return (
    <DialogShell
      backdropClassName="justify-end"
      panelClassName="flex h-full max-w-xl flex-col"
      bodyClassName="flex-1 overflow-y-auto"
      {...props}
    />
  );
}

export function ModalActions({ children }: { children: ReactNode }) {
  return (
    <div className="-mx-5 -mb-4 mt-5 flex justify-end gap-2 rounded-b-lg border-t border-slate-200 bg-slate-50 px-5 py-3">
      {children}
    </div>
  );
}
