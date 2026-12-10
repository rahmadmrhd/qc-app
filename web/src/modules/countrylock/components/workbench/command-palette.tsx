// Palet perintah ruang kerja (Ctrl+Shift+P): daftar `WorkbenchCommand` (dibangun `buildCommands`) yang dapat
// disaring lewat `filterCommands`. Mengetik menyaring; memilih butir menjalankan `run` lalu menutup palet.
// Komponen tampilan: pemanggil (Task 9) yang membuka/menutup palet dan menyuplai daftar perintahnya.

import { useEffect, useState } from 'react';
import {
  Command,
  CommandDialog,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
  CommandShortcut,
} from '@/components/ui/command';
import { filterCommands, type WorkbenchCommand } from './commands';

export interface CommandPaletteProps {
  open: boolean;
  onOpenChange(open: boolean): void;
  commands: readonly WorkbenchCommand[];
}

export function CommandPalette({ open, onOpenChange, commands }: CommandPaletteProps) {
  const [query, setQuery] = useState('');
  // Kotak cari kosong tiap palet dibuka kembali: query sebelumnya tidak boleh menempel.
  useEffect(() => {
    if (open) setQuery('');
  }, [open]);
  const filtered = filterCommands(commands, query);

  return (
    <CommandDialog
      open={open}
      onOpenChange={onOpenChange}
      title="Palet perintah"
      description="Cari perintah ruang kerja Country Lock"
    >
      {/* `shouldFilter={false}`: penyaringan dilakukan sendiri lewat `filterCommands` (dapat diuji terpisah),
          bukan oleh pencocokan fuzzy bawaan cmdk. */}
      <Command shouldFilter={false}>
        <CommandInput placeholder="Cari perintah…" value={query} onValueChange={setQuery} />
        <CommandList>
          <CommandEmpty>Tidak ada perintah yang cocok.</CommandEmpty>
          <CommandGroup>
            {filtered.map((command) => (
              <CommandItem
                key={command.id}
                value={command.id}
                onSelect={() => {
                  command.run();
                  onOpenChange(false);
                }}
              >
                <span>{command.label}</span>
                {command.hint ? <CommandShortcut>{command.hint}</CommandShortcut> : null}
              </CommandItem>
            ))}
          </CommandGroup>
        </CommandList>
      </Command>
    </CommandDialog>
  );
}
