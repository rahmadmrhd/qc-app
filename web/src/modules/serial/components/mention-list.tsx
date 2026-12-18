import type { SerialMentionCandidate } from '@shared/serial-mentions';
import { forwardRef, useImperativeHandle, useState } from 'react';
import { cn } from '@/lib/utils';

export interface MentionListHandle {
  onKeyDown: (props: { event: KeyboardEvent }) => boolean;
}

export interface MentionListProps {
  items: readonly SerialMentionCandidate[];
  command: (item: SerialMentionCandidate) => void;
  placement?: 'top' | 'bottom';
}

export const MentionList = forwardRef<MentionListHandle, MentionListProps>(function MentionList(
  { items, command, placement = 'top' },
  ref,
) {
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [prevItems, setPrevItems] = useState(items);

  if (prevItems !== items) {
    setPrevItems(items);
    setSelectedIndex(0);
  }

  function selectItem(index: number) {
    const item = items[index];
    if (item) command(item);
  }

  useImperativeHandle(ref, () => ({
    onKeyDown({ event }) {
      if (items.length === 0) return false;
      if (event.key === 'ArrowUp') {
        event.preventDefault();
        setSelectedIndex((prev) => (prev + items.length - 1) % items.length);
        return true;
      }
      if (event.key === 'ArrowDown') {
        event.preventDefault();
        setSelectedIndex((prev) => (prev + 1) % items.length);
        return true;
      }
      if (event.key === 'Enter' || event.key === 'Tab') {
        event.preventDefault();
        selectItem(selectedIndex);
        return true;
      }
      return false;
    },
  }));

  if (items.length === 0) return null;

  return (
    <div
      role="listbox"
      aria-label="Pilih Serial Number"
      className={cn(
        'z-50 max-h-56 w-72 overflow-y-auto rounded-md border bg-popover p-1 text-popover-foreground shadow-lg',
        placement === 'top' ? 'origin-bottom' : 'origin-top',
      )}
    >
      {items.map((item, index) => {
        const active = index === selectedIndex;
        return (
          <button
            key={item.serial}
            type="button"
            role="option"
            aria-selected={active}
            onMouseDown={(event) => {
              event.preventDefault();
              command(item);
            }}
            className={cn(
              'flex w-full items-center justify-between gap-2 rounded-sm px-2.5 py-1.5 text-left text-xs transition-colors',
              active ? 'bg-accent text-accent-foreground' : 'hover:bg-accent/60',
            )}
          >
            <div className="min-w-0">
              <div className="truncate font-mono font-semibold">
                {item.serial}
                {item.serial2 ? ` / ${item.serial2}` : ''}
              </div>
              <div className="truncate text-[11px] text-muted-foreground">{item.itemLabel}</div>
            </div>
          </button>
        );
      })}
    </div>
  );
});
