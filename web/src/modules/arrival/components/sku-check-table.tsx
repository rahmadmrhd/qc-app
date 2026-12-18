import type { ArrivalSkuCheckDto, ArrivalSkuStatus, ItemSummaryDto } from '@shared/contract';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link2, Pencil, Plus, Unlink } from 'lucide-react';
import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { LinkField, type LinkOption } from '@/components/link-field';
import { MobileCard } from '@/components/mobile/mobile-card';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { describeError } from '@/lib/api/describe-error';
import { cn } from '@/lib/utils';
import { canEditItem, liveBuIdsWithLevelOf } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { ItemFormDialog } from '@/modules/item/components/item-form-dialog';
import {
  arrivalMapItemSearchQueryOptions,
  useMapArrivalSku,
  useUnmapArrivalSku,
} from '../import-queries';
import { renameItemModel } from '../lib/rename-item';

const STATUS_ORDER: Record<ArrivalSkuStatus, number> = {
  missing: 0,
  warn: 1,
  mapped: 2,
  match: 3,
};

const INITIAL_VISIBLE_MATCHES = 8;

export interface SkuCheckTableProps {
  brandId: string;
  buId: string;
  results: readonly ArrivalSkuCheckDto[];
  /** Jumlah serial per SKU (kunci = `sku` bersih atau `key` SKU). */
  serialCountBySku?: ReadonlyMap<string, number>;
  isLoading?: boolean;
  error?: unknown;
  /** Dipanggil setelah petakan, lepas, samakan nama, atau buat tipe agar hasil pemeriksaan diperbarui. */
  onChanged: () => void;
  /** Nonaktifkan semua tombol aksi saat impor sedang berlangsung. */
  disabled?: boolean;
}

function MapExistingItemDialog({
  open,
  onOpenChange,
  brandId,
  buId,
  target,
  onMapped,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  brandId: string;
  buId: string;
  target: ArrivalSkuCheckDto | null;
  onMapped: () => void;
}) {
  const [search, setSearch] = useState('');
  const [selectedItemId, setSelectedItemId] = useState<string | null>(null);
  const [errorText, setErrorText] = useState<string | null>(null);
  const mapSku = useMapArrivalSku();

  const itemsQuery = useQuery({
    ...arrivalMapItemSearchQueryOptions(brandId, buId, search),
    enabled: open && brandId !== '' && buId !== '',
  });

  const options = useMemo<LinkOption[]>(() => {
    const out: LinkOption[] = [];
    const seen = new Set<string>();
    if (search.trim() === '' && target) {
      for (const suggestion of target.suggestions) {
        if (seen.has(suggestion.itemId)) continue;
        seen.add(suggestion.itemId);
        out.push({
          id: suggestion.itemId,
          label: suggestion.name,
          description: 'Saran tipe mirip',
        });
      }
    }
    for (const item of itemsQuery.data?.items ?? []) {
      if (seen.has(item.id)) continue;
      seen.add(item.id);
      out.push({
        id: item.id,
        label: item.model,
        ...(item.status === 'inactive' ? { description: 'Nonaktif' } : {}),
      });
    }
    return out;
  }, [itemsQuery.data?.items, search, target]);

  async function handleConfirm() {
    if (!target || !selectedItemId) return;
    setErrorText(null);
    try {
      await mapSku.mutateAsync({ brandId, sku: target.sku, itemId: selectedItemId });
      toast.success(`SKU ${target.sku} dipetakan`);
      onOpenChange(false);
      setSelectedItemId(null);
      setSearch('');
      onMapped();
    } catch (error) {
      setErrorText(describeError(error));
    }
  }

  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        onOpenChange(next);
        if (!next) {
          setSelectedItemId(null);
          setSearch('');
          setErrorText(null);
        }
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Pilih tipe yang ada</DialogTitle>
          <DialogDescription>
            Petakan SKU <span className="font-mono font-medium text-foreground">{target?.sku}</span>{' '}
            ke tipe yang sudah ada di sistem. Pemetaan diingat untuk Brand ini.
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          {errorText ? (
            <Alert color="destructive">
              <AlertDescription>{errorText}</AlertDescription>
            </Alert>
          ) : null}
          <LinkField
            id="arrival-map-sku-item"
            label="Tipe di sistem"
            required
            placeholder="Cari nama tipe…"
            value={selectedItemId}
            onChange={setSelectedItemId}
            options={options}
            loading={itemsQuery.isLoading}
            hasMore={Boolean(itemsQuery.data?.nextCursor)}
            onSearchChange={setSearch}
          />
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={mapSku.isPending}
            onClick={() => onOpenChange(false)}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant="solid"
            color="primary"
            disabled={!selectedItemId || mapSku.isPending}
            onClick={() => void handleConfirm()}
          >
            {mapSku.isPending ? 'Menyimpan…' : 'Petakan'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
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
  isLoading = false,
  error = null,
  onChanged,
  disabled = false,
}: SkuCheckTableProps) {
  const desktop = useIsDesktop();
  const me = useMe();
  const queryClient = useQueryClient();
  const mapSku = useMapArrivalSku();
  const unmapSku = useUnmapArrivalSku();

  const [showAll, setShowAll] = useState(false);
  const [busySku, setBusySku] = useState<string | null>(null);
  const [createTarget, setCreateTarget] = useState<ArrivalSkuCheckDto | null>(null);
  const [mapTarget, setMapTarget] = useState<ArrivalSkuCheckDto | null>(null);
  const [renameTarget, setRenameTarget] = useState<ArrivalSkuCheckDto | null>(null);
  const [renameError, setRenameError] = useState<string | null>(null);
  const [renaming, setRenaming] = useState(false);

  const hasWarn = results.some((row) => row.status === 'warn');
  const editableBuIds = useMemo(() => liveBuIdsWithLevelOf(me, 'item', 'edit'), [me]);
  const canEditEntryBu = buId !== '' && editableBuIds.includes(buId);

  // Muat ringkasan Item milik Brand+BU saat ada status `warn` untuk mengecek hak `item: edit` pada SEMUA BU Item.
  const brandItemsQuery = useQuery({
    ...arrivalMapItemSearchQueryOptions(brandId, buId, ''),
    enabled: hasWarn && canEditEntryBu && brandId !== '' && buId !== '',
  });
  const itemSummaryById = useMemo(() => {
    const map = new Map<string, ItemSummaryDto>();
    for (const item of brandItemsQuery.data?.items ?? []) {
      map.set(item.id, item);
    }
    return map;
  }, [brandItemsQuery.data?.items]);

  const canRenameItem = (itemId: string | null): boolean => {
    if (!canEditEntryBu || !itemId) return false;
    const summary = itemSummaryById.get(itemId);
    if (!summary) return true;
    return canEditItem(me, summary);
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

  const nonMatchCount = counts.missing + counts.warn + counts.mapped;
  const visibleLimit = Math.max(INITIAL_VISIBLE_MATCHES, nonMatchCount);
  const visibleRows = showAll ? sorted : sorted.slice(0, visibleLimit);
  const hiddenCount = sorted.length - visibleRows.length;

  const serialCountOf = (row: ArrivalSkuCheckDto): number | null => {
    if (!serialCountBySku) return null;
    return serialCountBySku.get(row.key) ?? serialCountBySku.get(row.sku) ?? null;
  };

  async function handleQuickSuggestion(row: ArrivalSkuCheckDto, itemId: string, itemName: string) {
    setBusySku(row.sku);
    try {
      await mapSku.mutateAsync({ brandId, sku: row.sku, itemId });
      toast.success(`SKU ${row.sku} dipetakan ke ${itemName}`);
      onChanged();
    } catch (err) {
      toast.error(describeError(err));
    } finally {
      setBusySku(null);
    }
  }

  async function handleUnmap(row: ArrivalSkuCheckDto) {
    setBusySku(row.sku);
    try {
      await unmapSku.mutateAsync({ brandId, sku: row.sku });
      toast.success(`Pemetaan SKU ${row.sku} dilepas`);
      onChanged();
    } catch (err) {
      toast.error(describeError(err));
    } finally {
      setBusySku(null);
    }
  }

  async function handleConfirmRename() {
    if (!renameTarget?.itemId) return;
    setRenaming(true);
    setRenameError(null);
    try {
      await renameItemModel(renameTarget.itemId, renameTarget.sku, queryClient);
      toast.success(`Nama tipe disamakan menjadi ${renameTarget.sku}`);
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

  function renderActions(row: ArrivalSkuCheckDto, fullWidth = false) {
    const rowBusy = disabled || busySku === row.sku;
    if (row.status === 'missing') {
      const createDisabled = rowBusy || !canEditEntryBu;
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
                  disabled={rowBusy}
                  onClick={() =>
                    void handleQuickSuggestion(row, suggestion.itemId, suggestion.name)
                  }
                >
                  {suggestion.name}
                </Button>
              ))}
            </div>
          ) : null}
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
              color="primary"
              disabled={rowBusy}
              onClick={() => setMapTarget(row)}
            >
              <Link2 className="size-3.5" aria-hidden />
              Pilih tipe yang ada
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              color="info"
              disabled={createDisabled}
              onClick={() => setCreateTarget(row)}
            >
              <Plus className="size-3.5" aria-hidden />
              Buat tipe
            </Button>
          </div>
          {!canEditEntryBu ? (
            <p className="text-xs text-muted-foreground">
              Butuh izin ubah Item pada BU ini untuk membuat tipe baru.
            </p>
          ) : null}
        </div>
      );
    }

    if (row.status === 'warn') {
      const allowed = canRenameItem(row.itemId);
      return (
        <div className="space-y-1">
          <Button
            type="button"
            size="sm"
            variant="outline"
            color="warning"
            className={fullWidth ? 'w-full' : undefined}
            disabled={rowBusy || !allowed}
            onClick={() => {
              setRenameError(null);
              setRenameTarget(row);
            }}
          >
            <Pencil className="size-3.5" aria-hidden />
            Samakan nama
          </Button>
          {!allowed ? (
            <p className="text-xs text-muted-foreground">
              Butuh izin ubah Item pada semua BU tipe ini untuk menyamakan nama.
            </p>
          ) : null}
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
          disabled={rowBusy}
          onClick={() => void handleUnmap(row)}
        >
          <Unlink className="size-3.5" aria-hidden />
          Lepas
        </Button>
      );
    }

    return null;
  }

  return (
    <section className="rounded-lg border bg-card">
      <header className="flex flex-wrap items-center gap-2 border-b px-3 py-2.5">
        <h2 className="text-sm font-semibold">Pemeriksaan tipe</h2>
        {results.length > 0 ? (
          <>
            <Badge color="success" variant="soft">
              {counts.match} cocok
            </Badge>
            {counts.mapped > 0 ? (
              <Badge color="info" variant="soft">
                {counts.mapped} dipetakan
              </Badge>
            ) : null}
            {counts.warn > 0 ? (
              <Badge color="warning" variant="soft">
                {counts.warn} peringatan
              </Badge>
            ) : null}
            {counts.missing > 0 ? (
              <Badge color="destructive" variant="soft">
                {counts.missing} belum ada
              </Badge>
            ) : null}
          </>
        ) : null}
      </header>

      <div className="space-y-3 p-3">
        {brandId === '' || buId === '' ? (
          <p className="text-sm text-muted-foreground">
            Pilih Brand dan BU lebih dulu untuk memeriksa kecocokan SKU dengan daftar tipe.
          </p>
        ) : isLoading ? (
          <p className="text-sm text-muted-foreground">Memeriksa SKU…</p>
        ) : error ? (
          <Alert color="destructive">
            <AlertTitle>Gagal memeriksa SKU</AlertTitle>
            <AlertDescription>{describeError(error)}</AlertDescription>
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

            {desktop ? (
              <div className="overflow-x-auto rounded-lg border">
                <table className="w-full border-separate border-spacing-0 text-sm">
                  <thead>
                    <tr className="bg-muted text-xs text-muted-foreground">
                      <th className="border-b px-3 py-2 text-left font-medium">SKU di file</th>
                      {serialCountBySku ? (
                        <th className="border-b px-3 py-2 text-right font-medium">Serial</th>
                      ) : null}
                      <th className="border-b px-3 py-2 text-left font-medium">Tipe di sistem</th>
                      <th className="border-b px-3 py-2 text-left font-medium">Status</th>
                      <th className="border-b px-3 py-2 text-left font-medium">Aksi</th>
                    </tr>
                  </thead>
                  <tbody>
                    {visibleRows.map((row) => {
                      const count = serialCountOf(row);
                      return (
                        <tr
                          key={row.key}
                          className={cn(
                            row.status === 'missing' && 'bg-destructive-text/8',
                            row.status === 'warn' && 'bg-warning-text/8',
                          )}
                        >
                          <td className="border-b px-3 py-2 font-medium whitespace-nowrap">
                            {row.sku}
                          </td>
                          {serialCountBySku ? (
                            <td className="border-b px-3 py-2 text-right tabular-nums whitespace-nowrap">
                              {count ?? '—'}
                            </td>
                          ) : null}
                          <td className="border-b px-3 py-2 whitespace-nowrap">
                            {row.itemName ?? (
                              <span className="text-muted-foreground">Tidak ada</span>
                            )}
                          </td>
                          <td className="border-b px-3 py-2 whitespace-nowrap">
                            {renderStatusBadge(row)}
                          </td>
                          <td className="border-b px-3 py-2">{renderActions(row)}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            ) : (
              <ul className="space-y-2">
                {visibleRows.map((row) => {
                  const count = serialCountOf(row);
                  const subtitleParts: string[] = [];
                  if (count !== null) subtitleParts.push(`${count} serial`);
                  if (row.status === 'warn' && row.itemName) {
                    subtitleParts.push(`di sistem: ${row.itemName}`);
                  }
                  return (
                    <MobileCard
                      key={row.key}
                      title={<span className="font-semibold">{row.sku}</span>}
                      subtitle={subtitleParts.length > 0 ? subtitleParts.join(' · ') : undefined}
                      badges={[renderStatusBadge(row)]}
                      tone={
                        row.status === 'missing'
                          ? 'error'
                          : row.status === 'warn'
                            ? 'warn'
                            : undefined
                      }
                      footer={renderActions(row, true)}
                    />
                  );
                })}
              </ul>
            )}

            {hiddenCount > 0 ? (
              <div className="flex items-center justify-between text-xs text-muted-foreground">
                <span>
                  Menampilkan {visibleRows.length} dari {sorted.length} SKU · yang bermasalah di
                  atas
                </span>
                <Button
                  type="button"
                  variant="link"
                  color="info"
                  size="sm"
                  onClick={() => setShowAll(true)}
                >
                  Tampilkan semua
                </Button>
              </div>
            ) : null}
          </>
        )}
      </div>

      {/* Dialog Samakan nama (konfirmasi) */}
      <AlertDialog
        open={renameTarget !== null}
        onOpenChange={(open) => {
          if (!open && !renaming) {
            setRenameTarget(null);
            setRenameError(null);
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Samakan nama tipe?</AlertDialogTitle>
            <AlertDialogDescription>
              Nama tipe di sistem akan diubah mengikuti penulisan SKU dari brand.
            </AlertDialogDescription>
          </AlertDialogHeader>
          {renameTarget ? (
            <div className="space-y-3 text-sm">
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-lg border p-2">
                  <div className="text-xs text-muted-foreground">Sekarang</div>
                  <div className="font-medium">{renameTarget.itemName}</div>
                </div>
                <div className="rounded-lg border p-2">
                  <div className="text-xs text-muted-foreground">Menjadi</div>
                  <div className="font-semibold">{renameTarget.sku}</div>
                </div>
              </div>
              <Alert color="warning">
                <AlertDescription>
                  Nama berubah di seluruh aplikasi: daftar Item, catatan Serah Terima, stiker, dan
                  serial yang memakai tipe ini.
                </AlertDescription>
              </Alert>
              {renameError ? (
                <Alert color="destructive">
                  <AlertDescription>{renameError}</AlertDescription>
                </Alert>
              ) : null}
            </div>
          ) : null}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={renaming}>Batal</AlertDialogCancel>
            <Button
              type="button"
              variant="solid"
              color="primary"
              disabled={renaming}
              onClick={() => void handleConfirmRename()}
            >
              {renaming ? 'Menyimpan…' : 'Samakan nama'}
            </Button>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Dialog Pilih tipe yang ada */}
      <MapExistingItemDialog
        open={mapTarget !== null}
        onOpenChange={(open) => {
          if (!open) setMapTarget(null);
        }}
        brandId={brandId}
        buId={buId}
        target={mapTarget}
        onMapped={onChanged}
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
            ? { brandId, model: createTarget.sku, businessUnitIds: [buId] }
            : undefined
        }
        onCreated={() => {
          setCreateTarget(null);
          onChanged();
        }}
      />
    </section>
  );
}
