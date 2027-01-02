import type { ItemDto, SerialTypeCheckDto } from '@shared/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Unlink } from 'lucide-react';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api/describe-error';
import { serialItemCreateAccess } from '@/lib/link-access';
import { renameItemModel } from '@/modules/arrival/lib/rename-item';
import { meQueryOptions } from '@/modules/auth/queries';
import { useItemCreate } from '@/modules/item/components/item-create-host';
import {
  MapItemDialog,
  MissingTypeActions,
  RenameNamePreview,
  RenameTypeDialog,
  TypeCheckCard,
  type TypeCheckRow,
  TypeCheckTable,
} from '@/modules/item/components/type-check';
import { serialItemOptionsQueryOptions } from '../queries';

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
  /** Nama Tipe tanpa merk, untuk pratinjau "Samakan nama". */
  model?: string;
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

/** Isi dialog "Pilih tipe yang ada": pencarian Tipe dari `serials.itemOptions`. */
function MapExistingTypeDialog({
  row,
  name,
  onClose,
  onMap,
}: {
  row: TypeRow | null;
  name: string;
  onClose: () => void;
  onMap: (row: TypeRow, item: PickedItem) => void;
}) {
  const [search, setSearch] = useState('');
  const { data, isFetching } = useQuery({
    ...serialItemOptionsQueryOptions(search.trim()),
    enabled: row !== null,
  });

  return (
    <MapItemDialog
      open={row !== null}
      onOpenChange={(open) => {
        if (!open) onClose();
      }}
      fieldId="serial-import-map-item"
      noun="tipe"
      subject={name}
      suggestions={(row?.suggestions ?? []).map((s) => ({ itemId: s.itemId, name: s.label }))}
      items={(data?.items ?? []).map((item) => ({ id: item.id, label: item.label }))}
      loading={isFetching && data === undefined}
      hasMore={data?.nextCursor != null}
      search={search}
      onSearchChange={setSearch}
      onMap={(itemId, itemLabel) => {
        if (row) onMap(row, { itemId, itemLabel });
      }}
    />
  );
}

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
  const queryClient = useQueryClient();
  const me = useQuery(meQueryOptions()).data;
  const create = serialItemCreateAccess(me);
  const itemCreate = useItemCreate();
  const [renaming, setRenaming] = useState<TypeRow | null>(null);
  const [mapping, setMapping] = useState<TypeRow | null>(null);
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
        {row.status === 'mapped' && row.item
          ? `Dipetakan ke ${row.item.itemLabel}`
          : STATUS[row.status].label}
      </Badge>
    );

  function pick(row: TypeRow, item: PickedItem) {
    onPick(row.key, item);
    toast.success(`Tipe ${nameOf(row)} dipetakan ke ${item.itemLabel}`);
  }

  function createItem(row: TypeRow) {
    itemCreate.open({
      allowedBuIds: create.allowedBuIds,
      initialValues: { model: row.text },
      onCreated: (item: ItemDto) => {
        latest.current.onPick(row.key, {
          itemId: item.id,
          itemLabel: `${item.brand} ${item.model}`,
        });
        latest.current.onChanged();
      },
    });
  }

  function actions(row: TypeRow, fullWidth: boolean) {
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
            className={fullWidth ? 'w-full' : undefined}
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
          className={fullWidth ? 'w-full' : undefined}
          disabled={disabled}
          aria-label={`Lepas ${name}`}
          onClick={() => {
            onPick(row.key, null);
            toast.success(`Pemetaan tipe ${name} dilepas`);
          }}
        >
          <Unlink className="size-3.5" aria-hidden />
          Lepas
        </Button>
      );
    }
    if (row.status === 'match') return null;
    return (
      <MissingTypeActions
        suggestions={row.suggestions.map((s) => ({ itemId: s.itemId, name: s.label }))}
        onSuggestion={(itemId, itemLabel) => pick(row, { itemId, itemLabel })}
        onChoose={() => setMapping(row)}
        onCreate={row.status === 'missing' && row.key !== '' ? () => createItem(row) : undefined}
        createDisabled={!create.canCreate || !itemCreate.available}
        createReason="Butuh izin ubah Tipe untuk membuat tipe baru."
        disabled={disabled}
        fullWidth={fullWidth}
        nameFor={name}
        extra={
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
        }
      />
    );
  }

  const missing = count('missing') + count('multi');
  const warn = count('warn');
  const tableRows: TypeCheckRow[] = sorted.map((row) => ({
    key: row.key,
    name: nameOf(row),
    cells: [row.count],
    itemName: row.item?.itemLabel ?? (row.status === 'multi' ? 'Beberapa merk' : null),
    badge: <span key="status">{badge(row)}</span>,
    tone: row.ignored
      ? undefined
      : row.status === 'missing' || row.status === 'multi'
        ? 'error'
        : row.status === 'warn'
          ? 'warn'
          : undefined,
    actions: (fullWidth) => actions(row, fullWidth),
    subtitle: [
      `${row.count} serial`,
      ...(row.item ? [`di sistem: ${row.item.itemLabel}`] : []),
    ].join(' · '),
  }));

  return (
    <>
      <TypeCheckCard
        counts={{ match: count('match'), mapped: count('mapped'), warn, missing }}
        missingLabel="perlu dipilih"
      >
        {missing > 0 ? (
          <Alert color="destructive">
            <AlertTitle>{missing} tipe belum ada atau belum dipilih</AlertTitle>
            <AlertDescription>
              Impor belum bisa disimpan. Pilih tipe yang sudah ada, buat tipe baru, atau abaikan
              lewat tombol di bawah.
            </AlertDescription>
          </Alert>
        ) : null}
        {warn > 0 ? (
          <Alert color="warning">
            <AlertTitle>{warn} tipe berbeda penulisan dengan tipe di sistem</AlertTitle>
            <AlertDescription>
              Tetap bisa disimpan. Gunakan &ldquo;Samakan nama&rdquo; agar penulisan tipe mengikuti
              file.
            </AlertDescription>
          </Alert>
        ) : null}
        <TypeCheckTable
          nameTitle="Tipe di file"
          columns={[{ id: 'serial', title: 'Serial', align: 'right' }]}
          rows={tableRows}
          pinned={rows.filter((row) => row.status !== 'match').length}
          noun="tipe"
        />
      </TypeCheckCard>

      <MapExistingTypeDialog
        row={mapping}
        name={mapping ? nameOf(mapping) : ''}
        onClose={() => setMapping(null)}
        onMap={pick}
      />

      <RenameTypeDialog
        open={renaming !== null}
        title="Samakan nama tipe?"
        description="Nama tipe di sistem akan diubah mengikuti penulisan di file."
        busy={busy}
        confirmLabel="Terapkan"
        onClose={() => setRenaming(null)}
        onConfirm={() => void rename()}
      >
        {renaming ? (
          <div className="space-y-3 text-sm">
            <RenameNamePreview
              from={renaming.model ?? renaming.item?.itemLabel ?? ''}
              to={renaming.text}
            />
            {renameError ? (
              <Alert color="destructive">
                <AlertDescription>{renameError}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </RenameTypeDialog>
    </>
  );
}
