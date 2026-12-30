import { useEffect, useState } from 'react';

const DEBOUNCE_MS = 250;

/** Follows `value`, but only once it has stopped changing for a moment. */
export function useDebouncedValue<T>(value: T): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [value]);
  return settled;
}
