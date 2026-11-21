import { useState } from 'react';
import type { ZodError, ZodIssue, ZodType, ZodTypeDef } from 'zod';

export type FieldErrors = Record<string, string>;

function describeIssue(issue: ZodIssue): string {
  switch (issue.code) {
    case 'too_small':
      if (issue.type !== 'string') return `Must be at least ${issue.minimum}`;
      return issue.minimum <= 1
        ? 'This field is required'
        : `Must be at least ${issue.minimum} characters`;
    case 'too_big':
      return issue.type === 'string'
        ? `Must be ${issue.maximum} characters or fewer`
        : `Must be at most ${issue.maximum}`;
    case 'invalid_type':
      if (issue.expected === 'integer') return 'Enter a whole number';
      return issue.expected === 'number' ? 'Enter a number' : 'This field is required';
    case 'invalid_string':
      return issue.validation === 'email' ? 'Enter a valid email address' : issue.message;
    default:
      return issue.message;
  }
}

// One message per top-level field, first issue wins.
export function fieldErrors(error: ZodError): FieldErrors {
  const result: FieldErrors = {};
  for (const issue of error.issues) {
    const key = String(issue.path[0] ?? 'form');
    if (!(key in result)) result[key] = describeIssue(issue);
  }
  return result;
}

export function blankToNull(text: string): string | null {
  const trimmed = text.trim();
  return trimmed === '' ? null : trimmed;
}

// Number inputs are kept as strings in form state; blank becomes NaN so the
// schema reports it instead of silently reading it as zero.
export function toNumber(text: string): number {
  return text.trim() === '' ? Number.NaN : Number(text);
}

type KeysOfType<T, V> = { [K in keyof T]: T[K] extends V ? K : never }[keyof T] & string;

export function useForm<T extends Record<string, string | boolean>>(initial: T) {
  const [values, setValues] = useState(initial);
  const [errors, setErrors] = useState<FieldErrors>({});

  // Spread onto a TextField, SelectField or TextAreaField.
  function field<K extends KeysOfType<T, string>>(key: K) {
    return {
      value: values[key],
      error: errors[key],
      onChange: (event: { target: { value: string } }) =>
        setValues((current) => ({ ...current, [key]: event.target.value })),
    };
  }

  function checkbox(key: KeysOfType<T, boolean>) {
    return {
      checked: values[key] as boolean,
      onChange: (event: { target: { checked: boolean } }) =>
        setValues((current) => ({ ...current, [key]: event.target.checked })),
    };
  }

  // Returns the parsed payload, or null after recording the field errors.
  function validate<Output>(schema: ZodType<Output, ZodTypeDef, unknown>, input: unknown) {
    const parsed = schema.safeParse(input);
    setErrors(parsed.success ? {} : fieldErrors(parsed.error));
    return parsed.success ? parsed.data : null;
  }

  return { values, errors, field, checkbox, validate, setErrors, reset: () => setValues(initial) };
}
