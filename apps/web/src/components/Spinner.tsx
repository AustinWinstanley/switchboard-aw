import clsx from 'clsx';

export function Spinner({ className }: { className?: string }) {
  return (
    <span
      role="presentation"
      className={clsx(
        'inline-block h-5 w-5 animate-spin rounded-full border-2 border-brand-200 border-t-brand-600',
        className,
      )}
    />
  );
}

export function PageLoader({ label = 'Loading' }: { label?: string }) {
  return (
    <div
      role="status"
      className="flex items-center justify-center gap-3 py-16 text-sm text-slate-500"
    >
      <Spinner />
      <span>{label}…</span>
    </div>
  );
}
