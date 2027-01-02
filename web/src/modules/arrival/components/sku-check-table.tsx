import type { ArrivalSkuCheckDto, ArrivalSkuStatus } from '@shared/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Pencil, Unlink } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { describeError } from '@/lib/api/describe-error';
import { cn } from '@/lib/utils';
import { liveBuIdsWithLevelOf } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { ItemFormDialog } from '@/modules/item/components/item-form-dialog';
import {
  MapItemDialog,
  MissingTypeActions,
  RenameNamePreview,
  RenameTypeDialog,
  TypeCheckCard,
  type TypeCheckRow,
  TypeCheckTable,
} from '@/modules/item/components/type-check';
import { arrivalMapItemSearchQueryOptions, arrivalWarnItemsQueryOptions } from '../import-queries';
import type { BoxSizeStat } from '../lib/column-guess';
import { renameItemModel } from '../lib/rename-item';

const STATUS_ORDER: Record<ArrivalSkuStatus, number> = {
  missing: 0,
  warn: 1,
  mapped: 2,
  match: 3,
};

export interface SkuCheckTableProps {
  brandId: string;
  buId: string;
  results: readonly ArrivalSkuCheckDto[];
  /** Jumlah serial per SKU (kunci = `sku` bersih atau `key` SKU). */
  serialCountBySku?: ReadonlyMap<string, number>;
  /** Unit per carton hasil hitung dari file, per `key` SKU (dasar `items.box_size`). */
  boxStats?: ReadonlyMap<string, BoxSizeStat>;
  isLoading?: boolean;
  error?: unknown;
  /** Dipanggil saat pengguna menekan "Coba lagi" ketika pemeriksaan SKU gagal. */
  onRetry?: () => void;
  /** Dipanggil setelah samakan nama atau buat tipe agar hasil pemeriksaan diperbarui dari server. */
  onChanged: () => void;
  /** Memetakan SKU secara lokal selama sesi impor ini (keputusan pemilik D1). */
  onMapSku: (sku: string, itemId: string) => void;
  /** Melepas pemetaan lokal satu SKU. */
  onUnmapSku: (sku: string) => void;
  /** Nonaktifkan semua tombol aksi saat impor sedang berlangsung. */
  disabled?: boolean;
}

function MapExistingItemDialog({
  open,
  onOpenChange,
  brandId,
  buId,
  target,
  onMap,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandId: string;
  buId: string;
  target: ArrivalSkuCheckDto | null;
  onMap: (sku: string, itemId: string) => void;
}) {
  const [search, setSearch] = useState('');
  const itemsQuery = useQuery({
    ...arrivalMapItemSearchQueryOptions(brandId, buId, search),
    enabled: open && brandId !== '' && buId !== '',
  });

  return (
    <MapItemDialog
      open={open}
      onOpenChange={onOpenChange}
      fieldId="arrival-map-sku-item"
      noun="SKU"
      subject={target?.sku ?? ''}
      suggestions={target?.suggestions ?? []}
      items={(itemsQuery.data?.items ?? []).map((item) => ({
        id: item.id,
        label: item.model,
        ...(!item.active ? { description: 'Nonaktif' } : {}),
      }))}
      loading={itemsQuery.isLoading}
      hasMore={Boolean(itemsQuery.data?.nextCursor)}
      search={search}
      onSearchChange={setSearch}
      onMap={(itemId) => {
        if (!target) return;
        onMap(target.sku, itemId);
        toast.success(`SKU ${target.sku} dipetakan`);
      }}
    />
  );
}

/** Pilihan nilai Qty/Unit per carton: nilai dari file (per jumlah carton) dan nilai di sistem saat ini. */
function BoxChoice({
  row,
  stat,
  value,
  onChange,
}: {
  row: ArrivalSkuCheckDto;
  stat: BoxSizeStat | undefined;
  value: number;
  onChange: (value: number) => void;
}) {
  const itemBox = row.itemBoxSize ?? 0;
  const options = new Map<number, string[]>();
  for (const candidate of stat?.candidates ?? []) {
    options.set(candidate.value, [`file: ${candidate.cartons} carton`]);
  }
  if (itemBox > 0) options.set(itemBox, [...(options.get(itemBox) ?? []), 'nilai di sistem']);
  return (
    <fieldset className="space-y-2 rounded-lg border p-2">
      <legend className="px-1 text-xs text-muted-foreground">
        Qty/Unit per carton (sekarang di sistem: {itemBox === 0 ? 'belum diisi' : itemBox})
      </legend>
      {options.size > 1 ? (
        <p className="text-xs text-muted-foreground">
          Ada nilai berbeda. Pilih nilai yang benar untuk tipe ini.
        </p>
      ) : null}
      {[...options].map(([optionValue, sources]) => (
        <label key={optionValue} className="flex cursor-pointer items-center gap-2">
          <input
            type="radio"
            name={`arrival-box-${row.key}`}
            checked={value === optionValue}
            onChange={() => onChange(optionValue)}
          />
          <span className="font-medium tabular-nums">{optionValue} unit/carton</span>
          <span className="text-xs text-muted-foreground">({sources.join(', ')})</span>
        </label>
      ))}
    </fieldset>
  );
}

/**
 * Daftar hasil pemeriksaan SKU terhadap Item Brand & BU entry dengan aksi cepat:
 * Buat tipe, Pilih tipe yang ada (+ saran satu klik), Samakan nama (dengan konfirmasi), dan Lepas.
 */
export function SkuCheckTable({
  brandId,
  buId,
  results,
  serialCountBySku,
  boxStats,
  isLoading = false,
  error = null,
  onRetry,
  onChanged,
  onMapSku,
  onUnmapSku,
  disabled = false,
}: SkuCheckTableProps) {
  const me = useMe();
  const queryClient = useQueryClient();

  const [createTarget, setCreateTarget] = useState<ArrivalSkuCheckDto | null>(null);
  const [mapTarget, setMapTarget] = useState<ArrivalSkuCheckDto | null>(null);
  const [renameTarget, setRenameTarget] = useState<{
    row: ArrivalSkuCheckDto;
    withName: boolean;
    withBox: boolean;
  } | null>(null);
  const [chosenBox, setChosenBox] = useState(0);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);

  // Qty/Unit per carton perlu disesuaikan bila Item sudah ada dan nilainya beda dengan nilai dominan dari file.
  const boxNeeded = (row: ArrivalSkuCheckDto): boolean => {
    const stat = boxStats?.get(row.key);
    return Boolean(row.itemId && stat && (row.itemBoxSize ?? 0) !== stat.dominant);
  };

  const warnItemIds = useMemo(() => {
    const ids = new Set<string>();
    for (const row of results) {
      if (!row.itemId) continue;
      const stat = boxStats?.get(row.key);
      const boxIssue = Boolean(stat && (row.itemBoxSize ?? 0) !== stat.dominant);
      if (row.status === 'warn' || boxIssue) ids.add(row.itemId);
    }
    return [...ids].sort();
  }, [results, boxStats]);
  const editableBuIds = useMemo(() => liveBuIdsWithLevelOf(me, 'item', 'edit'), [me]);
  const canEditEntryBu = buId !== '' && editableBuIds.includes(buId);

  // Muat ringkasan Item yang dirujuk baris `warn` untuk mengecek hak `item: edit` pada SEMUA BU Item (fail-closed).
  const warnItemsQuery = useQuery({
    ...arrivalWarnItemsQueryOptions(brandId, buId, warnItemIds),
    enabled: canEditEntryBu && brandId !== '' && buId !== '' && warnItemIds.length > 0,
  });

  const renameStateOf = (
    itemId: string | null,
  ): { allowed: true } | { allowed: false; reason: string } => {
    if (!canEditEntryBu || !itemId) {
      return { allowed: false, reason: 'Anda tidak berhak mengubah tipe ini' };
    }
    if (warnItemsQuery.isPending) {
      return { allowed: false, reason: 'Memeriksa hak ubah tipe…' };
    }
    if (warnItemsQuery.isError) {
      return { allowed: false, reason: 'Gagal memeriksa hak ubah tipe ini' };
    }
    const summary = warnItemsQuery.data?.[itemId];
    if (!summary) {
      if (warnItemsQuery.isFetching) {
        return { allowed: false, reason: 'Memeriksa hak ubah tipe…' };
      }
      return { allowed: false, reason: 'Anda tidak berhak mengubah tipe ini' };
    }
    if (!summary.canEdit) {
      return { allowed: false, reason: 'Anda tidak berhak mengubah tipe ini' };
    }
    return { allowed: true };
  };

  const sorted = useMemo(
    () => [...results].sort((a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status]),
    [results],
  );

  const counts = useMemo(() => {
    let match = 0;
    let warn = 0;
    let mapped = 0;
    let missing = 0;
    for (const row of results) {
      if (row.status === 'match') match++;
      else if (row.status === 'warn') warn++;
      else if (row.status === 'mapped') mapped++;
      else missing++;
    }
    return { match, warn, mapped, missing };
  }, [results]);

  const serialCountOf = (row: ArrivalSkuCheckDto): number | null => {
    if (!serialCountBySku) return null;
    return serialCountBySku.get(row.key) ?? serialCountBySku.get(row.sku) ?? null;
  };

  function handleQuickSuggestion(row: ArrivalSkuCheckDto, itemId: string, itemName: string) {
    onMapSku(row.sku, itemId);
    toast.success(`SKU ${row.sku} dipetakan ke ${itemName}`);
  }

  function handleUnmap(row: ArrivalSkuCheckDto) {
    onUnmapSku(row.sku);
    toast.success(`Pemetaan SKU ${row.sku} dilepas`);
  }

  function openAdjust(row: ArrivalSkuCheckDto) {
    setRenameError(null);
    setChosenBox(boxStats?.get(row.key)?.dominant ?? 0);
    setRenameTarget({ row, withName: row.status === 'warn', withBox: boxNeeded(row) });
  }

  async function handleConfirmRename() {
    if (!renameTarget?.row.itemId) return;
    const { row, withName, withBox } = renameTarget;
    setRenaming(true);
    setRenameError(null);
    try {
      await renameItemModel(
        row.itemId as string,
        withName ? row.sku : (row.itemName ?? row.sku),
        queryClient,
        withBox ? chosenBox : undefined,
      );
      toast.success(
        withName && withBox
          ? `Tipe disamakan menjadi ${row.sku} dengan ${chosenBox} unit/carton`
          : withName
            ? `Nama tipe disamakan menjadi ${row.sku}`
            : `Qty/Unit per carton ${row.itemName ?? row.sku} diubah menjadi ${chosenBox}`,
      );
      setRenameTarget(null);
      onChanged();
    } catch (err) {
      const msg = describeError(err);
      setRenameError(msg);
      toast.error(msg);
    } finally {
      setRenaming(false);
    }
  }

  function renderStatusBadge(row: ArrivalSkuCheckDto) {
    switch (row.status) {
      case 'missing':
        return (
          <Badge color="destructive" variant="soft">
            Belum ada
          </Badge>
        );
      case 'warn':
        return (
          <Badge color="warning" variant="soft">
            Beda penulisan
          </Badge>
        );
      case 'mapped':
        return (
          <Badge color="info" variant="soft">
            Dipetakan ke {row.itemName}
          </Badge>
        );
      case 'match':
        return (
          <Badge color="success" variant="soft">
            Cocok
          </Badge>
        );
    }
  }

  function unmapButton(row: ArrivalSkuCheckDto, fullWidth: boolean, rowBusy: boolean) {
    return (
      <Button
        type="button"
        size="sm"
        variant="outline"
        color="secondary"
        className={fullWidth ? 'w-full' : undefined}
        disabled={rowBusy}
        onClick={() => handleUnmap(row)}
      >
        <Unlink className="size-3.5" aria-hidden />
        Lepas
      </Button>
    );
  }

  /** Teks Qty/Unit per carton dari file (nilai dominan) dan peringatan bila beragam atau beda dengan sistem. */
  function renderBox(row: ArrivalSkuCheckDto) {
    const stat = boxStats?.get(row.key);
    if (!stat) return <span className="text-muted-foreground">—</span>;
    const mixed = stat.candidates.length > 1;
    const itemBox = row.itemBoxSize ?? 0;
    return (
      <div className="space-y-0.5">
        <div className="font-medium tabular-nums">{stat.dominant} unit/carton</div>
        {mixed ? (
          <div className="text-xs text-warning-text">
            Beragam antar carton:{' '}
            {stat.candidates.map((c) => `${c.value} (${c.cartons} carton)`).join(', ')}
          </div>
        ) : null}
        {row.itemId && itemBox !== stat.dominant ? (
          <div className="text-xs text-warning-text">
            {itemBox === 0 ? 'Di sistem belum diisi' : `Di sistem ${itemBox} unit/carton`}
          </div>
        ) : null}
      </div>
    );
  }

  function renderActions(row: ArrivalSkuCheckDto, fullWidth = false) {
    const rowBusy = disabled;
    if (row.status === 'missing') {
      return (
        <MissingTypeActions
          suggestions={row.suggestions}
          onSuggestion={(itemId, name) => handleQuickSuggestion(row, itemId, name)}
          onChoose={() => setMapTarget(row)}
          onCreate={() => setCreateTarget(row)}
          createDisabled={!canEditEntryBu}
          createReason="Butuh izin ubah Tipe pada BU ini untuk membuat tipe baru."
          disabled={rowBusy}
          fullWidth={fullWidth}
        />
      );
    }

    const needsBox = boxNeeded(row);
    if (row.status === 'warn' || needsBox) {
      const state = renameStateOf(row.itemId);
      const label =
        row.status === 'warn'
          ? needsBox
            ? 'Sesuaikan Nama dan Qty/Unit'
            : 'Samakan nama'
          : 'Sesuaikan Qty/Unit';
      return (
        <div className="space-y-1">
          <div
            className={cn(
              'flex flex-wrap items-center gap-1.5',
              fullWidth && 'flex-col items-stretch',
            )}
          >
            <Button
              type="button"
              size="sm"
              variant="outline"
              color="warning"
              className={fullWidth ? 'w-full' : undefined}
              disabled={rowBusy || !state.allowed}
              onClick={() => openAdjust(row)}
            >
              <Pencil className="size-3.5" aria-hidden />
              {label}
            </Button>
            {row.status === 'mapped' ? unmapButton(row, fullWidth, rowBusy) : null}
          </div>
          {!state.allowed ? <p className="text-xs text-muted-foreground">{state.reason}</p> : null}
        </div>
      );
    }

    if (row.status === 'mapped') return unmapButton(row, fullWidth, rowBusy);

    return null;
  }

  function tableRow(row: ArrivalSkuCheckDto): TypeCheckRow {
    const count = serialCountOf(row);
    const subtitleParts: string[] = [];
    if (count !== null) subtitleParts.push(`${count} serial`);
    if (row.status === 'warn' && row.itemName) subtitleParts.push(`di sistem: ${row.itemName}`);
    const boxStat = boxStats?.get(row.key);
    if (boxStat) {
      subtitleParts.push(
        `${boxStat.dominant} unit/carton${boxStat.candidates.length > 1 ? ' (beragam)' : ''}`,
      );
      if (row.itemId && (row.itemBoxSize ?? 0) !== boxStat.dominant) {
        subtitleParts.push(
          (row.itemBoxSize ?? 0) === 0
            ? 'Qty/Unit sistem belum diisi'
            : `Qty/Unit sistem ${row.itemBoxSize}`,
        );
      }
    }
    return {
      key: row.key,
      name: row.sku,
      cells: [...(serialCountBySku ? [count ?? '—'] : []), ...(boxStats ? [renderBox(row)] : [])],
      itemName: row.itemName ?? null,
      badge: <span key="status">{renderStatusBadge(row)}</span>,
      tone: row.status === 'missing' ? 'error' : row.status === 'warn' ? 'warn' : undefined,
      actions: (fullWidth) => renderActions(row, fullWidth),
      subtitle: subtitleParts.length > 0 ? subtitleParts.join(' · ') : undefined,
    };
  }

  return (
    <>
      <TypeCheckCard counts={results.length > 0 ? counts : undefined} missingLabel="belum ada">
        {brandId === '' || buId === '' ? (
          <p className="text-sm text-muted-foreground">
            Pilih Brand dan BU lebih dulu untuk memeriksa kecocokan SKU dengan daftar tipe.
          </p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Memeriksa SKU…</p>
        ) : error ? (
          <Alert color="destructive">
            <AlertTitle>Gagal memeriksa SKU</AlertTitle>
            <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
              <span>{describeError(error)}</span>
              {onRetry ? (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  color="primary"
                  disabled={disabled}
                  onClick={onRetry}
                >
                  Coba lagi
                </Button>
              ) : null}
            </AlertDescription>
          </Alert>
        ) : results.length === 0 ? (
          <p className="text-sm text-muted-foreground">Tidak ada SKU untuk diperiksa.</p>
        ) : (
          <>
            {counts.missing > 0 ? (
              <Alert color="destructive">
                <AlertTitle>{counts.missing} SKU belum ada sebagai tipe</AlertTitle>
                <AlertDescription>
                  Impor belum bisa disimpan. Pilih tipe yang sudah ada atau buat tipe baru lewat
                  tombol di bawah.
                </AlertDescription>
              </Alert>
            ) : null}
            {counts.warn > 0 ? (
              <Alert color="warning">
                <AlertTitle>{counts.warn} SKU berbeda penulisan dengan tipe di sistem</AlertTitle>
                <AlertDescription>
                  Tetap bisa disimpan. Gunakan &ldquo;Samakan nama&rdquo; agar penulisan tipe
                  mengikuti SKU dari brand.
                </AlertDescription>
              </Alert>
            ) : null}

            <TypeCheckTable
              nameTitle="SKU di file"
              columns={[
                ...(serialCountBySku
                  ? [{ id: 'serial', title: 'Serial', align: 'right' as const }]
                  : []),
                ...(boxStats ? [{ id: 'box', title: 'Qty/Unit' }] : []),
              ]}
              rows={sorted.map(tableRow)}
              pinned={counts.missing + counts.warn + counts.mapped}
              noun="SKU"
            />
          </>
        )}
      </TypeCheckCard>

      {/* Dialog Samakan nama (konfirmasi) */}
      <RenameTypeDialog
        open={renameTarget !== null}
        title={
          renameTarget?.withName && renameTarget.withBox
            ? 'Sesuaikan nama dan Qty/Unit tipe?'
            : renameTarget?.withBox
              ? 'Sesuaikan Qty/Unit per carton?'
              : 'Samakan nama tipe?'
        }
        description={
          renameTarget?.withName
            ? 'Nama tipe di sistem akan diubah mengikuti penulisan SKU dari brand.'
            : 'Pcs per kardus tipe di sistem akan diubah mengikuti file kedatangan.'
        }
        busy={renaming}
        confirmLabel={renameTarget?.withName ? 'Terapkan' : 'Sesuaikan'}
        onClose={() => {
          setRenameTarget(null);
          setRenameError(null);
        }}
        onConfirm={() => void handleConfirmRename()}
      >
        {renameTarget ? (
          <div className="space-y-3 text-sm">
            {renameTarget.withName ? (
              <RenameNamePreview from={renameTarget.row.itemName ?? ''} to={renameTarget.row.sku} />
            ) : null}
            {renameTarget.withBox ? (
              <BoxChoice
                row={renameTarget.row}
                stat={boxStats?.get(renameTarget.row.key)}
                value={chosenBox}
                onChange={setChosenBox}
              />
            ) : null}
            {renameError ? (
              <Alert color="destructive">
                <AlertDescription>{renameError}</AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </RenameTypeDialog>

      {/* Dialog Pilih tipe yang ada */}
      <MapExistingItemDialog
        open={mapTarget !== null}
        onOpenChange={(open) => {
          if (!open) setMapTarget(null);
        }}
        brandId={brandId}
        buId={buId}
        target={mapTarget}
        onMap={onMapSku}
      />

      {/* Dialog Buat tipe (ItemFormDialog dengan initialValues Brand & BU terkunci) */}
      <ItemFormDialog
        open={createTarget !== null}
        onOpenChange={(open) => {
          if (!open) setCreateTarget(null);
        }}
        allowedBuIds={buId !== '' ? [buId] : undefined}
        initialValues={
          createTarget && brandId !== '' && buId !== ''
            ? {
                brandId,
                model: createTarget.sku,
                businessUnitIds: [buId],
                ...(boxStats?.get(createTarget.key)
                  ? { boxSize: boxStats.get(createTarget.key)?.dominant }
                  : {}),
              }
            : undefined
        }
        onCreated={() => {
          setCreateTarget(null);
          onChanged();
        }}
      />
    </>
  );
}
