import type { ItemDto, SerialTypeCheckDto } from '@shared/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Plus, Unlink } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { MobileCard } from '@/components/mobile/mobile-card';
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { describeError } from '@/lib/api/describe-error';
import { serialItemCreateAccess } from '@/lib/link-access';
import { renameItemModel } from '@/modules/arrival/lib/rename-item';
import { meQueryOptions } from '@/modules/auth/queries';
import { useItemCreate } from '@/modules/item/components/item-create-host';
import { SerialItemPicker } from './serial-item-picker';

export interface PickedItem {
  itemId: string;
  itemLabel: string;
}

export interface TypeRow {
  /** `normalizeModelKey` teks Tipe; `''` = baris tanpa tipe. */
  key: string;
  text: string;
  /** Banyak baris berkas bertipe ini. */
  count: number;
  status: 'match' | 'warn' | 'mapped' | 'missing' | 'multi';
  item: PickedItem | null;
  suggestions: SerialTypeCheckDto['items'];
  canRename: boolean;
  ignored: boolean;
}

const STATUS = {
  match: { label: 'Cocok', color: 'success' },
  warn: { label: 'Beda penulisan', color: 'warning' },
  mapped: { label: 'Dipetakan', color: 'info' },
  missing: { label: 'Belum ada', color: 'destructive' },
  multi: { label: 'Ada di beberapa merk', color: 'destructive' },
} as const;

const ORDER: Record<TypeRow['status'], number> = {
  missing: 0,
  multi: 1,
  warn: 2,
  mapped: 3,
  match: 4,
};

/** Kartu "Pemeriksaan tipe" di langkah 2 impor Serial Number. */
export function ImportTypeCard({
  rows,
  disabled,
  onPick,
  onIgnore,
  onChanged,
}: {
  rows: readonly TypeRow[];
  disabled: boolean;
  /** `null` = lepas pemetaan. */
  onPick: (key: string, item: PickedItem | null) => void;
  onIgnore: (key: string, ignored: boolean) => void;
  /** Data Tipe di server berubah (samakan nama atau buat tipe). */
  onChanged: () => void;
}) {
  const desktop = useIsDesktop();
  const queryClient = useQueryClient();
  const me = useQuery(meQueryOptions()).data;
  const create = serialItemCreateAccess(me);
  const itemCreate = useItemCreate();
  const [renaming, setRenaming] = useState<TypeRow | null>(null);
  const [busy, setBusy] = useState(false);
  const [renameError, setRenameError] = useState<string | null>(null);
  // Dialog "Tambah tipe" hidup di luar form; jawabannya memakai pemanggil terbaru.
  const latest = useRef({ onPick, onChanged });
  latest.current = { onPick, onChanged };

  const sorted = [...rows].sort((a, b) => ORDER[a.status] - ORDER[b.status]);
  const count = (status: TypeRow['status']) =>
    rows.filter((row) => !row.ignored && row.status === status).length;
  const nameOf = (row: TypeRow) => row.text || '(tanpa tipe)';

  async function rename() {
    if (!renaming?.item) return;
    setBusy(true);
    setRenameError(null);
    try {
      await renameItemModel(renaming.item.itemId, renaming.text, queryClient);
      toast.success(`Nama tipe disamakan menjadi ${renaming.text}`);
      setRenaming(null);
      onChanged();
    } catch (error) {
      setRenameError(describeError(error));
    } finally {
      setBusy(false);
    }
  }

  const badge = (row: TypeRow) =>
    row.ignored ? (
      <Badge color="secondary" variant="soft">
        Diabaikan
      </Badge>
    ) : (
      <Badge color={STATUS[row.status].color} variant="soft">
        {STATUS[row.status].label}
      </Badge>
    );

  function actions(row: TypeRow) {
    const name = nameOf(row);
    if (row.ignored) {
      return (
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="secondary"
          disabled={disabled}
          aria-label={`Batal abaikan ${name}`}
          onClick={() => onIgnore(row.key, false)}
        >
          Batal abaikan
        </Button>
      );
    }
    if (row.status === 'warn') {
      return (
        <div className="space-y-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="warning"
            disabled={disabled || !row.canRename}
            aria-label={`Samakan nama ${name}`}
            onClick={() => {
              setRenameError(null);
              setRenaming(row);
            }}
          >
            <Pencil className="size-3.5" aria-hidden />
            Samakan nama
          </Button>
          {row.canRename ? null : (
            <p className="text-xs text-muted-foreground">Anda tidak berhak mengubah tipe ini</p>
          )}
        </div>
      );
    }
    if (row.status === 'mapped') {
      return (
        <Button
          type="button"
          size="sm"
          variant="outline"
          color="secondary"
          disabled={disabled}
          aria-label={`Lepas ${name}`}
          onClick={() => onPick(row.key, null)}
        >
          <Unlink className="size-3.5" aria-hidden />
          Lepas
        </Button>
      );
    }
    if (row.status === 'match') return null;
    return (
      <div className="space-y-2">
        {row.suggestions.length > 0 ? (
          <div className="flex flex-wrap items-center gap-1.5">
            <span className="text-xs text-muted-foreground">Saran:</span>
            {row.suggestions.map((suggestion) => (
              <Button
                key={suggestion.itemId}
                type="button"
                size="sm"
                variant="soft"
                color="info"
                disabled={disabled}
                onClick={() =>
                  onPick(row.key, { itemId: suggestion.itemId, itemLabel: suggestion.label })
                }
              >
                {suggestion.label}
              </Button>
            ))}
          </div>
        ) : null}
        <SerialItemPicker
          id={`serial-import-item-${row.key}`}
          label={`Tipe untuk "${name}"`}
          hideLabel
          disabled={disabled}
          value={{ itemId: '', itemLabel: '' }}
          onChange={(value) => value && onPick(row.key, value)}
        />
        <div className="flex flex-wrap gap-1.5">
          {row.status === 'missing' &&
          row.key !== '' &&
          create.canCreate &&
          itemCreate.available ? (
            <Button
              type="button"
              size="sm"
              variant="outline"
              color="info"
              disabled={disabled}
              aria-label={`Buat tipe ${name}`}
              onClick={() =>
                itemCreate.open({
                  allowedBuIds: create.allowedBuIds,
                  onCreated: (item: ItemDto) => {
                    latest.current.onPick(row.key, {
                      itemId: item.id,
                      itemLabel: `${item.brand} ${item.model}`,
                    });
                    latest.current.onChanged();
                  },
                })
              }
            >
              <Plus className="size-3.5" aria-hidden />
              Buat tipe
            </Button>
          ) : null}
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="secondary"
            disabled={disabled}
            aria-label={`Abaikan ${name}`}
            onClick={() => onIgnore(row.key, true)}
          >
            Abaikan
          </Button>
        </div>
      </div>
    );
  }

  return (
    <section aria-label="Pemeriksaan tipe" className="rounded-lg border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <h2 className="text-sm font-semibold">Pemeriksaan tipe</h2>
        <Badge color="success" variant="soft">
          {count('match')} cocok
        </Badge>
        {count('mapped') > 0 ? (
          <Badge color="info" variant="soft">
            {count('mapped')} dipetakan
          </Badge>
        ) : null}
        {count('warn') > 0 ? (
          <Badge color="warning" variant="soft">
            {count('warn')} peringatan
          </Badge>
        ) : null}
        {count('missing') + count('multi') > 0 ? (
          <Badge color="destructive" variant="soft">
            {count('missing') + count('multi')} perlu dipilih
          </Badge>
        ) : null}
      </header>

      {desktop ? (
        <div className="overflow-x-auto p-3">
          <table className="w-full border-separate border-spacing-0 text-sm">
            <thead>
              <tr className="text-left text-xs text-muted-foreground">
                {['Tipe di file', 'Serial', 'Tipe di sistem', 'Status', 'Aksi'].map((title) => (
                  <th key={title} className="border-b px-2.5 py-2 font-medium">
                    {title}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {sorted.map((row) => (
                <tr key={row.key} className="align-top">
                  <td className="border-b px-2.5 py-2 break-all">{nameOf(row)}</td>
                  <td className="border-b px-2.5 py-2 tabular-nums">{row.count}</td>
                  <td className="border-b px-2.5 py-2">{row.item?.itemLabel ?? '—'}</td>
                  <td className="border-b px-2.5 py-2">{badge(row)}</td>
                  <td className="border-b px-2.5 py-2">{actions(row)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <ul className="space-y-2 p-3">
          {sorted.map((row) => (
            <MobileCard
              key={row.key}
              title={nameOf(row)}
              badges={[<span key="status">{badge(row)}</span>]}
              meta={[
                { id: 'count', label: 'Serial', value: row.count },
                { id: 'item', label: 'Tipe di sistem', value: row.item?.itemLabel ?? '—' },
              ]}
              footer={actions(row)}
            />
          ))}
        </ul>
      )}

      <AlertDialog
        open={renaming !== null}
        onOpenChange={(open) => {
          if (!open && !busy) setRenaming(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Samakan nama tipe?</AlertDialogTitle>
            <AlertDialogDescription>
              Nama {renaming?.item?.itemLabel} diubah menjadi "{renaming?.text}" di seluruh sistem,
              bukan hanya untuk impor ini.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {renameError ? (
            <p role="alert" className="text-sm text-destructive-text">
              {renameError}
            </p>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={busy}>Batal</AlertDialogCancel>
            <Button type="button" color="warning" disabled={busy} onClick={() => void rename()}>
              Samakan nama
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </section>
  );
}
