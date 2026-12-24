import type { ApplicableStickerDto } from '@shared/contract';
import { isIsoDate } from '@shared/serials';
import { Check, Pencil, ScanBarcode } from 'lucide-react';
import { type ComponentProps, useMemo, useState } from 'react';
import { AttachmentView, FileDropZone } from '@/components/file-dialog';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { cn } from '@/lib/utils';
import type { StagingSticker } from '../lib/draft';
import { proofSource } from '../lib/proof-source';
import type { QcVerdict } from '../lib/qc-form';
import type { PhotoAddTriggers } from './proof-photo-adder';
import { PhotoAddButtons } from './proof-photo-adder';
import { type BuChoice, choicesFor, RecheckBuField, useWritableBus } from './recheck-bu-field';
import { FAIL_REPORT_HINT, FailNoteField, VerdictToggle } from './row-verdict';
import { SerialLocationField } from './serial-location-field';
import { SerialNoteField } from './serial-note-field';
import {
  defaultStickerChoice,
  StickerChecklist,
  type StickerListState,
  useApplicableStickers,
} from './sticker-checklist';

/** Isian yang dapat diubah di langkah Verifikasi (berlaku untuk baris ini saja; Default halaman tak berubah). */
export interface VerifyInfoInit {
  itemId: string;
  buId: string;
  buLabel: string;
  locationId: string;
  locationLabel: string;
  testDate: string;
  sample: boolean;
  note: string;
  /** Pilihan stiker awal (jumlah per stiker); `null` = bawaan semua yang berlaku; peta kosong = tanpa stiker. */
  stickerChoice?: ReadonlyMap<string, number> | null | undefined;
  /** Nama stiker untuk pilihan awal (cadangan bila daftar stiker belum termuat/gagal saat Simpan). */
  stickerNames?: ReadonlyMap<string, string> | undefined;
  /** Id serial yang dicek ulang (stiker menurut serial itu); ada = stiker bawaan KOSONG. */
  recheckSerialId?: string | undefined;
  /** Serial yang sudah tercatat: BU dibatasi ke daftar ini (selain itu semua BU tulis pengguna). */
  recheckBuIds?: readonly string[] | undefined;
  /** BU saat ini serial (cadangan nama BU pada `recheckBuIds`). */
  currentBu?: BuChoice | undefined;
  /** Pilihan Lokasi kosong diperbolehkan (Default tanpa id lokasi). */
  locationOptional?: boolean;
  /** Bagian informasi tidak dipakai: tak ada permintaan stiker/BU. */
  disabled?: boolean;
}

export interface VerifyInfoState {
  testDate: string;
  setTestDate: (value: string) => void;
  location: { id: string; label: string };
  setLocation: (id: string, label: string) => void;
  sample: boolean;
  setSample: (value: boolean) => void;
  note: string;
  setNote: (value: string) => void;
  bu: { id: string; label: string };
  setBu: (id: string, label: string) => void;
  buChoices: BuChoice[];
  buLoading: boolean;
  stickers: {
    state: StickerListState;
    options: ApplicableStickerDto[];
    loaded: boolean;
    /** Pilihan yang tampil (bawaan = semua yang berlaku, atau kosong untuk cek ulang). */
    chosen: ReadonlyMap<string, number>;
    onChange: (next: Map<string, number>) => void;
  };
  dateOk: boolean;
  locationOk: boolean;
  /** Pilihan stiker akhir untuk baris: `null` = bawaan semua yang berlaku (diselesaikan saat Simpan). */
  resolveStickers: () => StagingSticker[] | null;
}

/** State isian informasi baris di langkah Verifikasi: tanggal, lokasi, Sample, catatan, BU, dan stiker yang ditempel. */
export function useVerifyInfo(init: VerifyInfoInit): VerifyInfoState {
  const recheck = init.recheckSerialId !== undefined;
  const [testDate, setTestDate] = useState(init.testDate);
  const [location, setLocationState] = useState({ id: init.locationId, label: init.locationLabel });
  const [sample, setSample] = useState(init.sample);
  const [note, setNote] = useState(init.note);
  const [bu, setBuState] = useState({ id: init.buId, label: init.buLabel });
  const [chosen, setChosen] = useState<Map<string, number> | null>(() =>
    init.stickerChoice ? new Map(init.stickerChoice) : recheck ? new Map() : null,
  );
  const [touched, setTouched] = useState(false);
  const applicable = useApplicableStickers(init.itemId, bu.id, init.recheckSerialId);
  const { bus, loading: buLoading } = useWritableBus(init.disabled !== true);
  const buChoices = useMemo(
    () =>
      init.recheckBuIds
        ? choicesFor(init.recheckBuIds, bus, init.currentBu ? [init.currentBu] : [])
        : (bus ?? (init.buId ? [{ id: init.buId, code: init.buLabel }] : [])),
    [init.recheckBuIds, init.currentBu, bus, init.buId, init.buLabel],
  );
  const shown =
    chosen ?? (applicable.loaded ? defaultStickerChoice(applicable.options) : new Map());
  const initialChoice = init.stickerChoice ?? null;
  const dateOk = isIsoDate(testDate);
  return {
    testDate,
    setTestDate,
    location,
    setLocation: (id, label) => setLocationState({ id, label }),
    sample,
    setSample,
    note,
    setNote,
    bu,
    setBu: (id, label) => {
      if (id !== bu.id) {
        // BU diganti: stiker lama tak berlaku lagi (cek ulang = kosong, selain itu kembali ke bawaan).
        setChosen(recheck ? new Map() : null);
        setTouched(false);
      }
      setBuState({ id, label });
    },
    buChoices,
    buLoading,
    stickers: {
      state: applicable.state,
      options: applicable.options,
      loaded: applicable.loaded,
      chosen: shown,
      onChange: (next) => {
        setChosen(next);
        setTouched(true);
      },
    },
    dateOk,
    locationOk: init.locationOptional === true || location.id !== '',
    resolveStickers: () => {
      if ((touched || initialChoice !== null || recheck) && chosen !== null) {
        return applicable.loaded
          ? applicable.options.flatMap((sticker) => {
              const qty = chosen.get(sticker.id);
              return qty === undefined ? [] : [{ stickerId: sticker.id, name: sticker.name, qty }];
            })
          : // Daftar stiker belum termuat/gagal: pertahankan pilihan awal (jangan jatuhkan ke []).
            [...chosen.entries()].map(([stickerId, qty]) => ({
              stickerId,
              name: init.stickerNames?.get(stickerId) ?? stickerId,
              qty,
            }));
      }
      return null;
    },
  };
}

/** Ringkasan teks stiker terpilih untuk mode lihat. */
function stickerText(state: VerifyInfoState['stickers']): string {
  if (state.state === 'none') return '—';
  const names = state.options
    .filter((sticker) => state.chosen.has(sticker.id))
    .map((sticker) => `${sticker.name} ×${state.chosen.get(sticker.id)}`);
  if (names.length > 0) return names.join(', ');
  return state.state === 'loading' ? 'Memuat…' : 'Tanpa stiker';
}

type AttachmentItems = ComponentProps<typeof AttachmentView>['items'];
type AttachmentPending = ComponentProps<typeof AttachmentView>['pending'];

export interface VerifySerials {
  value: string;
  onChange: (value: string) => void;
  error: string | null;
  /** Item pair: SN 2 (kosong/tidak ada = item bernomor satu). */
  value2?: string | undefined;
  onChange2?: (value: string) => void;
  error2?: string | null;
  /** Tombol "Scan ulang" di samping SN 1 (hanya alur scan). */
  onRescan?: (() => void) | undefined;
}

export interface VerifyPhotos {
  triggers: PhotoAddTriggers;
  items: AttachmentItems;
  pending: AttachmentPending;
  /** Jumlah foto selesai + yang sedang berjalan (sudah dihitung terhadap kuota). */
  count: number;
  max: number;
  label: string;
  onRemove: (id: string) => void;
  onRetry: (key: string) => void;
  onCancel: (key: string) => void;
}

export interface VerifyVerdict {
  value: QcVerdict;
  onChange: (verdict: QcVerdict) => void;
  failNote: string;
  onFailNote: (note: string) => void;
  locked?: QcVerdict | undefined;
}

export interface VerificationSummaryProps {
  idPrefix: string;
  /** Tipe (item) terkunci; ditampilkan sebagai teks. */
  itemLabel: string;
  isPair: boolean;
  /** Minimum foto bukti (0 = opsional). */
  proofMin: number;
  /** Isian informasi (BU, lokasi, tanggal, Sample, catatan, stiker); tiada = bagian tak tampil. */
  info?: VerifyInfoState | undefined;
  serials?: VerifySerials | undefined;
  photos?: VerifyPhotos | undefined;
  verdict?: VerifyVerdict | undefined;
  /** Bagian atas tambahan (mis. peringatan form berubah). */
  notice?: React.ReactNode;
}

/**
 * Ringkasan langkah "Verifikasi" yang dipakai bersama dialog scan wajib foto dan dialog Form QC: Tipe, BU, Lokasi,
 * Tanggal uji, Sample, stiker yang ditempel (semua dapat diubah lewat tombol Edit), nomor serial (SN 1 dan SN 2),
 * catatan, lampiran foto, dan keputusan akhir Lolos / Tidak lolos. Bagian yang tak diberi datanya tidak tampil.
 */
export function VerificationSummary({
  idPrefix,
  itemLabel,
  isPair,
  proofMin,
  info,
  serials,
  photos,
  verdict,
  notice,
}: VerificationSummaryProps) {
  const [editing, setEditing] = useState(false);
  const twoColumns = photos !== undefined;
  return (
    <div
      data-testid="verification-summary"
      className={cn(
        'grid content-start gap-4',
        twoColumns && 'md:grid-cols-2 landscape:grid-cols-2',
      )}
    >
      <div className="min-w-0 space-y-4">
        {notice}
        <section aria-label="Informasi item" className="space-y-1 rounded-lg border p-3 text-sm">
          <div className="flex items-start justify-between gap-2">
            <p className="font-medium">{itemLabel}</p>
            {info ? (
              <Button
                type="button"
                variant="ghost"
                color="primary"
                size="sm"
                className="-my-1 -mr-2 shrink-0"
                aria-expanded={editing}
                onClick={() => setEditing((value) => !value)}
              >
                {editing ? <Check aria-hidden /> : <Pencil aria-hidden />}
                {editing ? 'Selesai' : 'Edit'}
              </Button>
            ) : null}
          </div>
          {info && editing ? (
            <div className="space-y-3 pt-1">
              <RecheckBuField
                id={`${idPrefix}-bu`}
                label="Business Unit"
                required
                choices={info.buChoices}
                value={{ buId: info.bu.id, buLabel: info.bu.label }}
                loading={info.buLoading}
                onChange={(next) => info.setBu(next.buId, next.buLabel)}
              />
              <SerialLocationField
                id={`${idPrefix}-location`}
                label="Lokasi"
                required
                value={info.location.id}
                valueLabel={info.location.label}
                onChange={info.setLocation}
              />
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-test-date`} required>
                  Tanggal uji
                </Label>
                <Input
                  id={`${idPrefix}-test-date`}
                  type="date"
                  value={info.testDate}
                  aria-invalid={!info.dateOk ? true : undefined}
                  onChange={(event) => info.setTestDate(event.target.value)}
                />
              </div>
              <div className="flex items-center gap-2">
                <Checkbox
                  id={`${idPrefix}-sample`}
                  checked={info.sample}
                  onCheckedChange={(on) => info.setSample(on === true)}
                />
                <Label htmlFor={`${idPrefix}-sample`}>Sample</Label>
              </div>
              <StickerChecklist
                idPrefix={idPrefix}
                state={info.stickers.state}
                options={info.stickers.options}
                chosen={info.stickers.chosen}
                onChange={info.stickers.onChange}
              />
            </div>
          ) : info ? (
            <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-muted-foreground">
              <dt>Business Unit</dt>
              <dd className="text-foreground">{info.bu.label || '—'}</dd>
              <dt>Lokasi</dt>
              <dd className="text-foreground">{info.location.label || '—'}</dd>
              <dt>Tanggal uji</dt>
              <dd className="text-foreground">{info.testDate}</dd>
              {info.sample ? (
                <>
                  <dt>Sample</dt>
                  <dd className="text-foreground">Ya</dd>
                </>
              ) : null}
              <dt>Stiker</dt>
              <dd className="text-foreground">{stickerText(info.stickers)}</dd>
            </dl>
          ) : null}
          {proofMin > 0 ? (
            <p className="pt-1 font-medium text-warning-text">
              Wajib foto minimal {proofMin}
              {isPair ? ' per pasangan serial' : ''}
            </p>
          ) : null}
        </section>

        {serials ? (
          <>
            <div className="space-y-1.5">
              <Label htmlFor={`${idPrefix}-serial`} required>
                {isPair ? 'SN 1' : 'Serial Number'}
              </Label>
              <div className="flex items-start gap-2">
                <Input
                  id={`${idPrefix}-serial`}
                  aria-required="true"
                  value={serials.value}
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="min-w-0 flex-1 font-mono"
                  aria-invalid={serials.error !== null ? true : undefined}
                  aria-describedby={serials.error !== null ? `${idPrefix}-serial-error` : undefined}
                  onChange={(event) =>
                    serials.onChange(event.target.value.replace(/[\r\n]+/g, ' '))
                  }
                />
                {serials.onRescan ? (
                  <Button
                    type="button"
                    variant="outline"
                    color="primary"
                    className="shrink-0"
                    onClick={serials.onRescan}
                  >
                    <ScanBarcode aria-hidden />
                    Scan ulang
                  </Button>
                ) : null}
              </div>
              {serials.error !== null ? (
                <p
                  id={`${idPrefix}-serial-error`}
                  role="alert"
                  className="text-xs text-destructive-text"
                >
                  {serials.error}
                </p>
              ) : null}
            </div>
            {isPair && serials.onChange2 ? (
              <div className="space-y-1.5">
                <Label htmlFor={`${idPrefix}-serial2`} required>
                  SN 2
                </Label>
                <Input
                  id={`${idPrefix}-serial2`}
                  aria-required="true"
                  value={serials.value2 ?? ''}
                  placeholder="menunggu scan"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="font-mono"
                  aria-invalid={serials.error2 ? true : undefined}
                  aria-describedby={serials.error2 ? `${idPrefix}-serial2-error` : undefined}
                  onChange={(event) =>
                    serials.onChange2?.(event.target.value.replace(/[\r\n]+/g, ' '))
                  }
                />
                {serials.error2 ? (
                  <p
                    id={`${idPrefix}-serial2-error`}
                    role="alert"
                    className="text-xs text-destructive-text"
                  >
                    {serials.error2}
                  </p>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}

        {info ? (
          <SerialNoteField
            id={`${idPrefix}-note`}
            label="Catatan (opsional)"
            value={info.note}
            onChange={info.setNote}
          />
        ) : null}
      </div>

      {photos || verdict ? (
        <div className="min-w-0 space-y-4">
          {photos ? (
            <FileDropZone
              accept={proofSource.mimeTypes}
              disabled={photos.triggers.disabled}
              className="space-y-2"
              onFiles={(files, rejected) => photos.triggers.openFiles(files, rejected)}
            >
              <section aria-label="Lampiran foto" className="space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-medium">Lampiran foto</h3>
                  <PhotoAddButtons triggers={photos.triggers} />
                </div>
                <p className="text-xs text-muted-foreground">
                  {proofMin > 0
                    ? `${photos.count} dari minimal ${proofMin} (maks. ${photos.max})`
                    : `${photos.count} foto (maks. ${photos.max}); foto bukti opsional untuk Tipe ini`}
                </p>
                <AttachmentView
                  items={photos.items}
                  pending={photos.pending}
                  layout="grid"
                  label={photos.label}
                  onRemove={photos.onRemove}
                  onRetry={photos.onRetry}
                  onCancel={photos.onCancel}
                />
              </section>
            </FileDropZone>
          ) : null}
          {verdict ? <VerdictSection idPrefix={idPrefix} verdict={verdict} /> : null}
        </div>
      ) : null}
    </div>
  );
}

/** Keputusan akhir: Lolos / Tidak lolos (catatan wajib bila Tidak lolos, dengan penjelasan konsekuensinya). */
export function VerdictSection({
  idPrefix,
  verdict,
}: {
  idPrefix: string;
  verdict: VerifyVerdict;
}) {
  return (
    <section aria-label="Hasil pemeriksaan" className="space-y-3 rounded-xl border p-4">
      <p className="text-sm font-semibold">Hasil pemeriksaan</p>
      <VerdictToggle
        size="default"
        value={verdict.value}
        locked={verdict.locked}
        onChange={verdict.onChange}
      />
      <p className="text-xs text-muted-foreground">
        {verdict.locked
          ? 'Hasil terkunci mengikuti aksi cek ulang.'
          : 'Hasil ini tidak otomatis mengikuti jawaban form; penguji yang memutuskan.'}
      </p>
      {verdict.value === 'fail' ? (
        <div className="space-y-2">
          <FailNoteField
            id={`${idPrefix}-fail-note`}
            value={verdict.failNote}
            onChange={verdict.onFailNote}
          />
          {verdict.locked === undefined ? (
            <Alert color="warning">
              <AlertDescription>{FAIL_REPORT_HINT}</AlertDescription>
            </Alert>
          ) : null}
        </div>
      ) : null}
    </section>
  );
}
