import clsx from 'clsx';
import { useId, useState, type KeyboardEvent } from 'react';
import type { MemberListItem } from '@switchboard/shared';
import { errorMessage } from '../api/client';
import { useMember, useMembers } from '../api/members';
import { useDebouncedValue } from '../lib/useDebouncedValue';
import { Field } from './FormField';

const MAX_OPTIONS = 20;

interface MemberPickerProps {
  label: string;
  hint?: string;
  // The selected member's id, or '' for none.
  value: string;
  onChange: (memberId: string) => void;
  // What having no member selected means, such as "All members".
  emptyLabel: string;
  activeOnly?: boolean;
}

function useMemberOptions(query: string, activeOnly: boolean, enabled: boolean) {
  const search = useDebouncedValue(query.trim());
  const members = useMembers({ search, activeOnly, pageSize: MAX_OPTIONS }, enabled);
  return {
    items: members.data?.items ?? [],
    total: members.data?.total ?? 0,
    isPending: members.isPending,
    // The options on screen are still those of an earlier search.
    isSearching: members.isPlaceholderData || search !== query.trim(),
    error: members.error,
  };
}

/**
 * Finds a member by name or email. Follows the ARIA combobox pattern: focus stays in the
 * text box, the arrow keys move through the options, and nothing changes until one is chosen.
 */
export function MemberPicker({
  label,
  hint,
  value,
  onChange,
  emptyLabel,
  activeOnly = false,
}: MemberPickerProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [highlighted, setHighlighted] = useState<string | null>(null);

  // Loaded by id, because the selected member may not be among the options.
  const selected = useMember(value || null);
  const options = useMemberOptions(query, activeOnly, open);

  const ids = [...(query.trim() === '' ? [''] : []), ...options.items.map((member) => member.id)];
  // Options change while typing. A highlight that has left the list must not be selectable.
  const active = highlighted !== null && ids.includes(highlighted) ? highlighted : null;
  const optionId = (id: string) => `${listId}-${id || 'none'}`;

  const selectedName = value === '' ? '' : (selected.data?.name ?? '');
  const emptyText = value === '' ? emptyLabel : selected.isPending ? 'Loading…' : selectedName;

  function show() {
    setOpen(true);
    setHighlighted(null);
  }

  function close() {
    setOpen(false);
    setQuery('');
  }

  function choose(id: string) {
    onChange(id);
    close();
  }

  function moveHighlight(step: 1 | -1) {
    if (ids.length === 0) return;
    const current = active === null ? -1 : ids.indexOf(active);
    const next = current === -1 && step === -1 ? ids.length - 1 : current + step;
    const id = ids[(next + ids.length) % ids.length];
    setHighlighted(id);
    document.getElementById(optionId(id))?.scrollIntoView({ block: 'nearest' });
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (open) moveHighlight(event.key === 'ArrowDown' ? 1 : -1);
      else show();
    } else if (event.key === 'Enter' && open) {
      // Never submits the surrounding form while the list is open.
      event.preventDefault();
      if (active !== null) choose(active);
    } else if (event.key === 'Escape' && open) {
      event.stopPropagation();
      close();
    }
  }

  return (
    <Field
      label={label}
      hint={hint}
      error={value !== '' && selected.isError ? errorMessage(selected.error) : undefined}
    >
      {(control) => (
        <div className="relative">
          <input
            {...control}
            type="text"
            role="combobox"
            autoComplete="off"
            aria-autocomplete="list"
            aria-expanded={open}
            aria-controls={open ? listId : undefined}
            aria-activedescendant={open && active !== null ? optionId(active) : undefined}
            placeholder={emptyText}
            value={open ? query : selectedName}
            onClick={() => !open && show()}
            onChange={(event) => {
              if (!open) show();
              // The closed box holds the selected name, which is not part of a new search.
              setQuery(open ? event.target.value : event.target.value.replace(selectedName, ''));
            }}
            onKeyDown={handleKeyDown}
            onBlur={close}
          />
          {open && (
            <div
              className="absolute left-0 top-full z-10 mt-1 w-full min-w-64 rounded-md border border-slate-200 bg-white py-1 text-sm shadow-lg"
              // Keeps focus in the text box, so a click here does not close the list first.
              onMouseDown={(event) => event.preventDefault()}
            >
              <ul
                id={listId}
                role="listbox"
                aria-label={label}
                className="max-h-64 overflow-y-auto"
              >
                {ids.map((id) => (
                  <li
                    key={id}
                    id={optionId(id)}
                    role="option"
                    aria-selected={id === value}
                    onClick={() => choose(id)}
                    className={clsx(
                      'cursor-pointer px-3 py-1.5 hover:bg-slate-50',
                      id === active && 'bg-brand-50',
                      id === value && 'font-medium',
                    )}
                  >
                    <OptionText
                      member={options.items.find((member) => member.id === id)}
                      emptyLabel={emptyLabel}
                    />
                  </li>
                ))}
              </ul>
              <p role="status" className="px-3 py-1 text-xs text-slate-500">
                {statusText(options)}
              </p>
            </div>
          )}
        </div>
      )}
    </Field>
  );
}

function OptionText({ member, emptyLabel }: { member?: MemberListItem; emptyLabel: string }) {
  if (!member) return emptyLabel;
  return (
    <>
      <span className="block truncate text-slate-900">
        {member.name}
        {!member.isActive && ' (inactive)'}
      </span>
      <span className="block truncate text-xs font-normal text-slate-500">{member.email}</span>
    </>
  );
}

function statusText(options: ReturnType<typeof useMemberOptions>) {
  const { items, total } = options;
  if (options.error) return errorMessage(options.error);
  if (options.isPending) return 'Loading members…';
  if (options.isSearching) return 'Searching…';
  if (total === 0) return 'No members match';
  if (total > items.length) return `Showing ${items.length} of ${total}. Type to narrow the list.`;
  return total === 1 ? '1 member' : `${total} members`;
}
