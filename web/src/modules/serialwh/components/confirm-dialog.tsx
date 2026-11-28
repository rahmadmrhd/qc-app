import type {
  SerialStickerPick,
  WarehouseHandoverCandidateDto,
  WarehouseHandoverContextDto,
  WarehouseItemOptionDto,
} from '@shared/contract';
import { WAREHOUSE_BOX_LIMITS, WAREHOUSE_LIMITS } from '@shared/serial-warehouse';
import { isIsoDate } from '@shared/serials';
import { useQuery } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { LinkField, type LinkOption } from '@/components/link-field';
import { Alert, AlertDescription } from '@/components/ui/alert';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { HandoverStatusBadge } from '@/modules/handover/components/handover-status-badge';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import {
  StickerChecklist,
  type StickerListState,
} from '@/modules/serial/components/sticker-checklist';
import { todayWib } from '@/modules/serial/lib/locations';
import { serialStickerOptionsQueryOptions } from '@/modules/serial/queries';
import {
  defaultBuId as pickDefaultBu,
  defaultLocationId as pickDefaultLocation,
} from '../lib/defaults';
import { summarizeRows } from '../lib/draft';
import type { WarehouseDraftRow } from '../lib/draft-store';
import { boxPlanSummary, parsePositiveInt } from '../lib/ready-box';
import { countWarnings } from '../lib/warnings';
import { CandidateNote, MarkLegend } from './candidate-note';
import { HandoverLinkPicker } from './handover-link-picker';
import { WarningBanners } from './warning-banners';

export interface ConfirmValues {
  /** Satu-satunya tujuan yang ditawarkan: catatan saja (tanpa SO dan customer). */
  mode: 'note';
  dispatchedOn: string;
  buId: string;
  /** Markdown. */
  note: string;
  handoverIds: string[];
  /**
   * Lokasi dialog: wajib selalu; melengkapi serial baru dan memotong stok stiker yang belum tertempel pada serial
   * yang sudah ada.
   */
  locationId: string;
  boxStart: number;
  boxSize: number;
  stickers?: SerialStickerPick[];
}

export interface ConfirmDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  rows: readonly WarehouseDraftRow[];
  item: WarehouseItemOptionDto | null;
  /** BU form saat ini (chip BU). */
  formBuId: string;
  buOptions: readonly LinkOption[];
  locationOptions: readonly LinkOption[];
  /** Nilai awal dari chip Lokasi form (boleh kosong; bila terisi menang atas data serial dan lokasi aktif). */
  defaultLocationId: string;
  /** Lokasi aktif pengguna (cadangan Lokasi bila tepat satu). */
  activeLocationIds?: readonly string[];
  /** Konteks task asal (`?handover`). */
  handoverContext?: WarehouseHandoverContextDto | undefined;
  originHandoverId?: string | undefined;
  /** Dipanggil SINKRON dari klik "Simpan & salin" (gestur untuk clipboard). */
  onConfirm: (values: ConfirmValues) => void;
  /** Galat server pada nomor kardus awal dari kiriman sebelumnya. */
  boxStartError?: string | undefined;
}

/** Dialog simpan Catat Serial WH (hanya catatan): state direset tiap dibuka (isi hanya dipasang saat terbuka). */
export function ConfirmDialog(props: ConfirmDialogProps) {
  return (
    <Dialog open={props.open} onOpenChange={props.onOpenChange}>
      <DialogContent size="full-on-phone" className="sm:max-w-3xl md:max-w-4xl">
        {props.open ? <ConfirmBody {...props} /> : null}
      </DialogContent>
    </Dialog>
  );
}

function ConfirmBody({
  onOpenChange,
  rows,
  item,
  formBuId,
  buOptions,
  locationOptions,
  defaultLocationId,
  activeLocationIds = [],
  handoverContext,
  originHandoverId,
  onConfirm,
  boxStartError,
}: ConfirmDialogProps) {
  const today = todayWib();
  const [dispatchedOn, setDispatchedOn] = useState(today);
  const [note, setNote] = useState('');
  const [handoverIds, setHandoverIds] = useState<string[]>(
    originHandoverId ? [originHandoverId] : [],
  );
  const [touched, setTouched] = useState(false);
  // BU dan Lokasi awal: chip form, lalu data serial yang sudah ada, lalu cadangan (satu BU Item, lokasi aktif tunggal).
  // Keduanya tetap dapat diubah; BU baru menggantikan chip BU form saat disimpan (batal tidak mengubah apa pun).
  const [pickedBuId, setPickedBuId] = useState(() =>
    pickDefaultBu({
      rows,
      chipBuId: formBuId,
      itemBuIds: item?.buIds ?? [],
      buOptionIds: buOptions.map((option) => option.id),
    }),
  );
  const [pickedLocationId, setPickedLocationId] = useState(() =>
    pickDefaultLocation({
      rows,
      chipLocationId: defaultLocationId,
      activeLocationIds,
      locationOptionIds: locationOptions.map((option) => option.id),
    }),
  );
  const buId = pickedBuId;
  const itemId = item?.id ?? '';
  const stickerQuery = useQuery(serialStickerOptionsQueryOptions(itemId, buId));
  const stickerOptions = stickerQuery.data?.stickers ?? [];
  const stickerState: StickerListState =
    itemId === '' || buId === ''
      ? 'none'
      : stickerQuery.isError
        ? 'error'
        : stickerQuery.isFetching && stickerQuery.data === undefined
          ? 'loading'
          : stickerOptions.length === 0
            ? 'empty'
            : 'ready';
  const [stickerChoice, setStickerChoice] = useState<Map<string, number> | null>(null);
  // Tanpa jumlah: setiap stiker yang dicentang berjumlah 1 (tidak mengikuti defaultQty).
  const chosenStickers =
    stickerChoice ?? new Map(stickerOptions.map((sticker) => [sticker.id, 1] as const));
  // Task tertaut yang pernah dimuat pemilih (untuk konfirmasi kecocokan sebelum simpan).
  const candidateRegistry = useRef(new Map<string, WarehouseHandoverCandidateDto>());
  const [mismatch, setMismatch] = useState<WarehouseHandoverCandidateDto[] | null>(null);
  // Langkah konfirmasi di dalam dialog yang sama (tanpa dialog bersarang): ringkasan + ketidaksesuaian Serah Terima.
  const [confirming, setConfirming] = useState(false);
  // Pemilih memberi tahu bila `candidateRegistry` terisi, supaya tanda "belum diperiksa" ikut menyegar.
  const [, bumpRegistry] = useState(0);

  const summary = summarizeRows(rows);
  const { counts } = countWarnings(rows, buId);
  const needsPhotoBanner = rows.some((row) => row.kind === 'new') && item?.proofRequired === true;

  const [boxStartText, setBoxStartText] = useState<string | null>(null);
  const [boxSizeText, setBoxSizeText] = useState<string | null>(null);
  const boxStartShown = boxStartText ?? '1';
  const boxSizeShown = boxSizeText ?? (item && item.boxSize > 0 ? String(item.boxSize) : '');
  const boxStart = parsePositiveInt(boxStartShown);
  const boxSize = parsePositiveInt(boxSizeShown);
  const boxSummary =
    boxStart !== null && boxSize !== null
      ? boxPlanSummary({ startNumber: boxStart, size: boxSize, count: rows.length })
      : null;

  const needsItemBu = rows.some((row) => row.kind === 'new');
  const errors = {
    date:
      !isIsoDate(dispatchedOn) || dispatchedOn > today
        ? 'Tanggal catat tidak boleh setelah hari ini'
        : undefined,
    bu:
      buId === ''
        ? 'BU wajib dipilih'
        : needsItemBu && item && item.buIds.length > 0 && !item.buIds.includes(buId)
          ? 'Item ini bukan milik BU tersebut; serial baru tidak dapat dibuat'
          : undefined,
    location: pickedLocationId === '' ? 'Lokasi wajib dipilih' : undefined,
    boxStart:
      boxStart === null || boxStart > WAREHOUSE_BOX_LIMITS.numberMax
        ? `Nomor kardus awal harus 1 sampai ${WAREHOUSE_BOX_LIMITS.numberMax}`
        : undefined,
    boxSize:
      boxSize === null || boxSize > WAREHOUSE_BOX_LIMITS.sizeMax
        ? boxSize === null
          ? 'Isi per kardus harus lebih dari 0'
          : `Isi per kardus maksimal ${WAREHOUSE_BOX_LIMITS.sizeMax}`
        : undefined,
    note: [...note].length > WAREHOUSE_LIMITS.noteMax ? 'Catatan terlalu panjang' : undefined,
  };
  const blocked = Object.values(errors).some((message) => message !== undefined);

  function submit() {
    setTouched(true);
    if (blocked) return;
    // Ketidaksesuaian: hanya bila TIDAK ada satu pun task tertaut yang menyebut Item ini (keputusan pemilik 2026-11-28).
    let mismatchList: WarehouseHandoverCandidateDto[] = [];
    if (item) {
      const linked = handoverIds.flatMap((id) => {
        const candidate = candidateRegistry.current.get(id);
        return candidate ? [candidate] : [];
      });
      if (linked.length > 0 && !linked.some((candidate) => candidate.mentionsItem)) {
        mismatchList = linked;
      }
    }
    setMismatch(mismatchList.length > 0 ? mismatchList : null);
    setConfirming(true);
  }

  // Task tertaut (mis. task asal di lokasi lain dari Lokasi dialog) yang tak pernah dimuat pemilih: kecocokannya belum
  // diperiksa. Hanya tanda; tidak memblokir simpan.
  const uncheckedIds = item ? handoverIds.filter((id) => !candidateRegistry.current.has(id)) : [];

  /** Memanggil `onConfirm` SINKRON dari klik (tombol Simpan, atau tombol konfirmasi kecocokan). */
  function proceed() {
    if (boxStart === null || boxSize === null) return;
    const stickers =
      stickerQuery.data !== undefined
        ? [...chosenStickers.entries()].map(([stickerId, qty]) => ({ stickerId, qty }))
        : undefined;
    onConfirm({
      mode: 'note',
      dispatchedOn,
      buId,
      note: note.trim(),
      handoverIds,
      boxStart,
      boxSize,
      locationId: pickedLocationId,
      ...(stickers !== undefined ? { stickers } : {}),
    });
  }

  return (
    <>
      <DialogHeader>
        <DialogTitle>Simpan Catat Serial WH</DialogTitle>
        <DialogDescription>
          {summary.total} Serial Number
          {summary.newCount > 0 ? `, ${summary.newCount} baru` : ''}
          {item ? ` · ${item.label}` : ''}
          {summary.testDateFrom !== ''
            ? ` · uji ${summary.testDateFrom}${
                summary.testDateTo !== summary.testDateFrom ? ` s.d. ${summary.testDateTo}` : ''
              }`
            : ''}
        </DialogDescription>
      </DialogHeader>
      {confirming ? (
        <ConfirmSummary
          summary={summary}
          itemLabel={item?.label ?? ''}
          buLabel={buOptions.find((option) => option.id === buId)?.label ?? ''}
          locationLabel={
            locationOptions.find((option) => option.id === pickedLocationId)?.label ?? ''
          }
          stickerCount={[...chosenStickers.values()].filter((qty) => qty > 0).length}
          stickerQty={[...chosenStickers.values()].reduce((sum, qty) => sum + qty, 0)}
          mismatch={mismatch ?? []}
          item={item}
          onBack={() => {
            setConfirming(false);
            setMismatch(null);
          }}
          onSave={() => {
            setConfirming(false);
            setMismatch(null);
            // Keadaan dapat berubah selama konfirmasi terbuka (mis. pemeriksaan SO selesai): periksa ulang.
            if (blocked) {
              setTouched(true);
              return;
            }
            proceed();
          }}
        />
      ) : null}
      {confirming ? null : (
        <>
          <form
            id="warehouse-confirm-form"
            className="grid grid-cols-1 gap-6 md:grid-cols-2"
            onSubmit={(event) => {
              event.preventDefault();
              submit();
            }}
          >
            {(needsPhotoBanner ||
              Object.values(counts).some((n) => n > 0) ||
              summary.newCount > 0) && (
              <div className="space-y-3 md:col-span-2">
                {needsPhotoBanner ? (
                  <Alert color="warning">
                    <AlertDescription>
                      Serial baru untuk item tersebut wajib foto bukti. Ingatkan tim QC untuk
                      melampirkan foto bukti QC.
                    </AlertDescription>
                  </Alert>
                ) : null}
                <WarningBanners counts={counts} />
                {summary.newCount > 0 ? (
                  <p className="text-xs text-muted-foreground">
                    <Badge color="info" variant="soft">
                      {summary.newCount} baru
                    </Badge>{' '}
                    Serial baru dibuat saat disimpan dan stok stiker bawaannya terpotong sekali.
                  </p>
                ) : null}
              </div>
            )}
            <div className="space-y-4">
              <div className="space-y-1.5">
                <Label htmlFor="wh-dispatched-on" required>
                  Tanggal catat
                </Label>
                <Input
                  id="wh-dispatched-on"
                  type="date"
                  max={today}
                  aria-required="true"
                  value={dispatchedOn}
                  onChange={(event) => setDispatchedOn(event.target.value)}
                />
                {touched && errors.date ? (
                  <p role="alert" className="text-xs text-destructive-text">
                    {errors.date}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <LinkField
                  id="wh-bu"
                  label="BU"
                  required
                  value={buId === '' ? null : buId}
                  onChange={(next) => {
                    setPickedBuId(next ?? '');
                    setStickerChoice(null);
                  }}
                  options={buOptions}
                  localFilter
                  highlight
                  keyboardless
                  placeholder="Pilih BU"
                  {...(touched && errors.bu ? { error: errors.bu } : {})}
                />
              </div>

              <div className="space-y-1.5">
                <LinkField
                  id="wh-location"
                  label="Lokasi"
                  required
                  value={pickedLocationId === '' ? null : pickedLocationId}
                  onChange={(next) => setPickedLocationId(next ?? '')}
                  options={locationOptions}
                  localFilter
                  highlight
                  keyboardless
                  placeholder="Pilih lokasi"
                  {...(touched && errors.location ? { error: errors.location } : {})}
                />
                <p className="text-xs text-muted-foreground">
                  Dipakai untuk serial baru dan pengurangan stok stiker yang belum tertempel.
                </p>
              </div>

              <div className="space-y-1.5">
                <StickerChecklist
                  idPrefix="wh-confirm"
                  state={stickerState}
                  options={stickerOptions}
                  chosen={chosenStickers}
                  showQty={false}
                  onChange={setStickerChoice}
                />
                {stickerState === 'ready' ? (
                  <p className="text-xs text-muted-foreground">
                    Jika stiker sudah tertempel pada serial, stok tidak dikurangi lagi.
                  </p>
                ) : null}
              </div>

              <div className="space-y-3">
                <div className="grid grid-cols-2 gap-3">
                  <div className="space-y-1.5">
                    <Label htmlFor="wh-box-start" required>
                      Nomor kardus awal
                    </Label>
                    <Input
                      id="wh-box-start"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={WAREHOUSE_BOX_LIMITS.numberMax}
                      aria-required="true"
                      value={boxStartShown}
                      onChange={(event) => setBoxStartText(event.target.value)}
                    />
                  </div>
                  <div className="space-y-1.5">
                    <Label htmlFor="wh-box-size" required>
                      Isi per kardus
                    </Label>
                    <Input
                      id="wh-box-size"
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={WAREHOUSE_BOX_LIMITS.sizeMax}
                      aria-required="true"
                      value={boxSizeShown}
                      onChange={(event) => setBoxSizeText(event.target.value)}
                    />
                  </div>
                </div>
                {boxStartError && boxStartText === null ? (
                  <p role="alert" className="text-xs text-destructive-text">
                    {boxStartError}
                  </p>
                ) : null}
                {touched && errors.boxStart ? (
                  <p role="alert" className="text-xs text-destructive-text">
                    {errors.boxStart}
                  </p>
                ) : null}
                {touched && errors.boxSize ? (
                  <p role="alert" className="text-xs text-destructive-text">
                    {errors.boxSize}
                  </p>
                ) : null}
                {boxSummary ? (
                  <p className="text-xs text-muted-foreground" role="status">
                    {boxSummary}
                  </p>
                ) : null}
              </div>

              <div className="space-y-1.5">
                <Label id="wh-note-label">Catatan</Label>
                <WysiwygEditor
                  id="wh-note"
                  mode="note"
                  value={note}
                  onChange={setNote}
                  labelledBy="wh-note-label"
                  maxLength={WAREHOUSE_LIMITS.noteMax}
                />
                {touched && errors.note ? (
                  <p role="alert" className="text-xs text-destructive-text">
                    {errors.note}
                  </p>
                ) : null}
              </div>
            </div>

            <div className="flex flex-col md:relative md:min-h-0">
              <div className="space-y-2 md:absolute md:inset-0 md:flex md:flex-col md:overflow-hidden">
                <Label className="shrink-0">Link Serah Terima (opsional)</Label>
                <div className="min-h-0 flex-1 space-y-2 md:overflow-y-auto md:pr-1">
                  <HandoverLinkPicker
                    locationId={pickedLocationId}
                    registry={candidateRegistry}
                    onRegistryChange={() => bumpRegistry((n) => n + 1)}
                    {...(item ? { itemId: item.id } : {})}
                    value={handoverIds}
                    onChange={setHandoverIds}
                    {...(originHandoverId ? { lockedIds: [originHandoverId] } : {})}
                  />
                  {uncheckedIds.length > 0 ? (
                    <p className="text-xs text-warning-text" role="status">
                      Task asal belum diperiksa kecocokannya dengan Item (daftar belum memuat task
                      ini).
                    </p>
                  ) : null}
                  {originHandoverId && handoverContext ? (
                    <p className="text-xs text-muted-foreground">
                      Catatan ini akan ditautkan ke task {handoverContext.handover.number}.
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          </form>
          <DialogFooter>
            <Button
              type="button"
              variant="outline"
              color="secondary"
              onClick={() => onOpenChange(false)}
            >
              Batal
            </Button>
            <Button type="button" onClick={submit} disabled={touched && blocked}>
              Simpan & salin
            </Button>
          </DialogFooter>
        </>
      )}
    </>
  );
}

interface ConfirmSummaryProps {
  summary: ReturnType<typeof summarizeRows>;
  itemLabel: string;
  buLabel: string;
  locationLabel: string;
  stickerCount: number;
  stickerQty: number;
  mismatch: WarehouseHandoverCandidateDto[];
  item: WarehouseItemOptionDto | null;
  onBack: () => void;
  onSave: () => void;
}

/** Langkah konfirmasi simpan: ringkasan isian, lalu ketidaksesuaian Item dengan task Serah Terima bila ada (satu langkah). */
function ConfirmSummary({
  summary,
  itemLabel,
  buLabel,
  locationLabel,
  stickerCount,
  stickerQty,
  mismatch,
  item,
  onBack,
  onSave,
}: ConfirmSummaryProps) {
  const testDate =
    summary.testDateFrom === ''
      ? '-'
      : summary.testDateFrom === summary.testDateTo
        ? summary.testDateFrom
        : `${summary.testDateFrom} s.d. ${summary.testDateTo}`;
  return (
    <>
      <div className="space-y-4">
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1.5 text-sm">
          <dt className="text-muted-foreground">Serial Number</dt>
          <dd>
            {summary.total}
            {summary.newCount > 0 ? ` (${summary.newCount} baru)` : ''}
          </dd>
          <dt className="text-muted-foreground">BU</dt>
          <dd>{buLabel || '-'}</dd>
          <dt className="text-muted-foreground">Item</dt>
          <dd>{itemLabel || '-'}</dd>
          <dt className="text-muted-foreground">Lokasi</dt>
          <dd>{locationLabel || '-'}</dd>
          <dt className="text-muted-foreground">Tanggal uji</dt>
          <dd>{testDate}</dd>
          <dt className="text-muted-foreground">Stiker</dt>
          <dd>{stickerCount > 0 ? `${stickerCount} jenis, ${stickerQty} pcs` : 'Tidak ada'}</dd>
        </dl>
        {mismatch.length > 0 ? (
          <div className="space-y-3">
            <p className="font-medium">Apakah daftar permintaan item ini sudah sesuai?</p>
            <p className="text-sm text-muted-foreground">
              {item ? `Item: ${item.label}. ` : ''}Periksa task di bawah sebelum disimpan.
            </p>
            <MarkLegend />
            <ul className="space-y-3" aria-label="Task yang perlu diperiksa">
              {mismatch.map((candidate) => (
                <li key={candidate.id} className="space-y-2 rounded-md border p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium">{candidate.number}</span>
                    <HandoverStatusBadge status={candidate.status} />
                  </div>
                  {candidate.mentionsItem ? null : (
                    <p className="text-sm text-warning-text">
                      Catatan task ini tidak menyebut Item ini.
                    </p>
                  )}
                  {candidate.mismatchLines.length > 0 ? (
                    <p className="text-sm text-warning-text">
                      Ada baris yang mungkin tidak cocok (menyebut Item lain).
                    </p>
                  ) : null}
                  <CandidateNote candidate={candidate} className="max-h-60" />
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
      <DialogFooter>
        <Button type="button" variant="outline" color="secondary" onClick={onBack}>
          Kembali
        </Button>
        <Button type="button" onClick={onSave}>
          Simpan
        </Button>
      </DialogFooter>
    </>
  );
}
