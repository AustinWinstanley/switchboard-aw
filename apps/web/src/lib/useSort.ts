import { useMemo, useState } from 'react';

export interface SortState<K extends string> {
  key: K;
  direction: 'asc' | 'desc';
}

type SortValue = string | number | boolean | null;

export type SortAccessors<T, K extends string> = Record<K, (row: T) => SortValue>;

function compare(a: SortValue, b: SortValue): number {
  if (typeof a === 'string' && typeof b === 'string') {
    return a.localeCompare(b, undefined, { sensitivity: 'base' });
  }
  return Number(a) - Number(b);
}

// `accessors` must be a stable reference (declare it at module scope).
export function useSort<T, K extends string>(
  rows: T[],
  accessors: SortAccessors<T, K>,
  initial: SortState<NoInfer<K>>,
) {
  const [sort, setSort] = useState<SortState<K>>(initial);

  const sorted = useMemo(() => {
    const read = accessors[sort.key];
    const factor = sort.direction === 'asc' ? 1 : -1;
    return [...rows].sort((left, right) => {
      const a = read(left);
      const b = read(right);
      // Empty cells sink to the bottom in both directions.
      if (a === null || b === null) {
        if (a === b) return 0;
        return a === null ? 1 : -1;
      }
      return compare(a, b) * factor;
    });
  }, [rows, accessors, sort]);

  function toggleSort(key: K) {
    setSort((current) =>
      current.key === key
        ? { key, direction: current.direction === 'asc' ? 'desc' : 'asc' }
        : { key, direction: 'asc' },
    );
  }

  return { sorted, sort, toggleSort };
}
