import clsx from 'clsx';
import type { ReactNode, TdHTMLAttributes } from 'react';

type Align = 'left' | 'right';

export function Table({ children }: { children: ReactNode }) {
  return (
    <div className="overflow-x-auto rounded-lg border border-slate-200 bg-white shadow-sm">
      <table className="min-w-full divide-y divide-slate-200 text-sm">{children}</table>
    </div>
  );
}

interface ThProps {
  children?: ReactNode;
  align?: Align;
  // Pass both to make the column sortable.
  sorted?: 'asc' | 'desc' | null;
  onSort?: () => void;
}

export function Th({ children, align = 'left', sorted, onSort }: ThProps) {
  const className = clsx(
    'px-4 py-2.5 text-xs font-semibold uppercase tracking-wide text-slate-500',
    align === 'right' ? 'text-right' : 'text-left',
  );
  if (!onSort) {
    return (
      <th scope="col" className={className}>
        {children}
      </th>
    );
  }

  const ariaSort = !sorted ? 'none' : sorted === 'asc' ? 'ascending' : 'descending';
  return (
    <th scope="col" aria-sort={ariaSort} className={className}>
      <button
        type="button"
        onClick={onSort}
        className={clsx(
          'inline-flex items-center gap-1 uppercase tracking-wide hover:text-slate-800',
          sorted && 'text-slate-900',
        )}
      >
        {children}
        <span role="presentation" className={clsx('text-[10px]', !sorted && 'invisible')}>
          {sorted === 'desc' ? '▼' : '▲'}
        </span>
      </button>
    </th>
  );
}

interface TdProps extends TdHTMLAttributes<HTMLTableCellElement> {
  align?: Align;
}

export function Td({ align = 'left', className, ...rest }: TdProps) {
  return (
    <td
      className={clsx(
        'px-4 py-3 align-middle text-slate-700',
        align === 'right' && 'text-right tabular-nums',
        className,
      )}
      {...rest}
    />
  );
}
