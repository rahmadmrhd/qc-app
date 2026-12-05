import { Keyboard, Search } from 'lucide-react';
import { useId, useState } from 'react';
import { Button } from '@/components/ui/button';
import { EDITOR_SHORTCUTS } from '../lib/editor-shortcuts';

/**
 * Tombol di atas editor dan perbandingan: "Cari" untuk layar sentuh, "Pintasan" untuk daftar tombol papan ketik. Daftar
 * tampil di tempat (bukan popover) agar tak menumpuk lapisan di dalam dialog pada ponsel.
 */
export function EditorToolbar({ onSearch }: { onSearch: () => void }) {
  const [listed, setListed] = useState(false);
  const listId = useId();
  return (
    <div className="space-y-1.5">
      <div className="flex justify-end gap-1">
        <Button type="button" size="sm" variant="ghost" color="secondary" onClick={onSearch}>
          <Search aria-hidden="true" />
          Cari
        </Button>
        <Button
          type="button"
          size="sm"
          variant="ghost"
          color="secondary"
          aria-expanded={listed}
          aria-controls={listed ? listId : undefined}
          onClick={() => setListed((previous) => !previous)}
        >
          <Keyboard aria-hidden="true" />
          Pintasan
        </Button>
      </div>
      {listed ? (
        <div id={listId} className="space-y-1.5 rounded-lg border bg-muted/50 p-3 text-sm">
          <ul aria-label="Daftar pintasan editor" className="space-y-1">
            {EDITOR_SHORTCUTS.map(({ keys, use }) => (
              <li key={keys} className="flex flex-wrap justify-between gap-x-4">
                <kbd className="font-mono text-xs">{keys}</kbd>
                <span>{use}</span>
              </li>
            ))}
          </ul>
          <p className="text-xs text-muted-foreground">Di macOS, Ctrl dibaca Cmd.</p>
        </div>
      ) : null}
    </div>
  );
}
