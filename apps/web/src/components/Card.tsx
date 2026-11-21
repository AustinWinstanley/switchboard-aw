import clsx from 'clsx';
import { useId, type ReactNode } from 'react';

interface CardProps {
  title?: string;
  description?: ReactNode;
  className?: string;
  children: ReactNode;
}

export function Card({ title, description, className, children }: CardProps) {
  const headingId = useId();
  return (
    <section
      aria-labelledby={title ? headingId : undefined}
      className={clsx('rounded-lg border border-slate-200 bg-white shadow-sm', className)}
    >
      {title && (
        <div className="border-b border-slate-200 px-5 py-4">
          <h2 id={headingId} className="text-base font-semibold text-slate-900">
            {title}
          </h2>
          {description && <p className="mt-0.5 text-sm text-slate-500">{description}</p>}
        </div>
      )}
      <div className="px-5 py-4">{children}</div>
    </section>
  );
}
