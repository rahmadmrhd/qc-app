import type { SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import type { QcAnswers } from '@shared/qc-form';
import { QC_FORM_LIMITS } from '@shared/qc-form';
import { SERIAL_PROOF_LIMITS } from '@shared/serials';
import { Check, X } from 'lucide-react';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AttachmentView, FileDropZone } from '@/components/file-dialog';
import type { UploadEntry } from '@/components/file-dialog/use-background-uploads';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { QcFieldInput } from '@/modules/qcform/components/field-input';
import type { StagingSticker } from '../lib/draft';
import { type ProofPhotoRef, proofSource } from '../lib/proof-source';
import {
  adaptAnswers,
  answersProblem,
  carryRecheckSeed,
  failNoteProblem,
  photosProblem,
  type QcStepId,
  type QcVerdict,
  type StagingQcForm,
  stepsFor,
  VERDICT_LABEL,
} from '../lib/qc-form';
import type { StampPreviewInput } from '../lib/stamp-preview';
import type { ProofSession } from '../lib/use-proof-uploads';
import { discardProofPhotos } from '../queries';
import { PhotoAddButtons, ProofPhotoAdder } from './proof-photo-adder';
import { proofAttachmentItems } from './proof-photo-field';
import { defaultStickerChoice, StickerChecklist, useApplicableStickers } from './sticker-checklist';

/** Informasi Tipe untuk judul dialog dan untuk memuat stiker yang berlaku. */
export interface QcFormItemInfo {
  itemId: string;
  itemLabel: string;
  buId: string;
  buLabel: string;
  locationLabel: string;
}

export interface QcFormDialogResult {
  qcForm: StagingQcForm;
  /** Foto bukti yang SUDAH selesai (yang masih berjalan menyusul ke baris lewat antrean halaman). Kosong pada mode ubah. */
  photos: ProofPhotoRef[];
  /** Id foto awal yang sengaja dihapus pengguna di sesi dialog ini (agar penggabungan state induk tidak menghidupkannya lagi). */
  removedPhotoIds?: string[];
  /** `null` = bawaan semua stiker yang berlaku (diselesaikan saat Simpan). Selalu `null` pada mode ubah (tak dipakai). */
  stickers: StagingSticker[] | null;
}

interface CommonProps {
  item: QcFormItemInfo;
  /** Satu nomor, atau dua nomor untuk Tipe pair (satu form untuk satu pasangan). */
  serials: string[];
  /** Definisi form TERBARU milik Tipe ini. */
  definition: SerialItemQcFormDto;
  /** Hasil sebelumnya (mengubah isian baris draf); jawaban disesuaikan dengan definisi terbaru. */
  initial?: StagingQcForm | undefined;
  /**
   * Hasil cek terakhir (cek ulang): jawaban dicocokkan lewat `carryAnswers`, isian terbawa diberi penanda
   * "dari cek terakhir", isian yang tak terbawa diumumkan lewat Alert, dan hasil/catatan selalu diisi ulang.
   */
  recheckSeed?: SerialExistingDto['qcResult'] | undefined;
  /** Peringatan ringan bahwa versi form berubah (mis. impor `.qcsn` versi berbeda) dan perlu dikonfirmasi ulang. */
  formChangedNotice?: string | undefined;
  /** Kunci verdict ke satu hasil (dipakai cek ulang massal Laporan: lolos => 'pass', tidak lolos => 'fail'). */
  lockedVerdict?: QcVerdict | undefined;
  /** Awalan judul dialog (bawaan: "Catat Serial Number"). */
  titlePrefix?: string | undefined;
  /** Minimum foto bukti; 0 = foto opsional (Tipe yang tidak wajib foto). */
  proofMin: number;
  onDone: (result: QcFormDialogResult) => void;
  onCancel: () => void;
}

export type QcFormDialogProps =
  | (CommonProps & {
      /** Empat langkah: Form QC, Foto bukti, Stiker, Hasil. */
      mode?: 'full';
      /** Antrean unggah milik halaman dan kunci pemilik unggahan sesi ini (kelak `clientId` baris). */
      proof: ProofSession;
      ownerId: string;
      /** Pilihan stiker bawaan rombongan; `null` = semua yang berlaku. */
      initialStickers?: ReadonlyMap<string, number> | null;
      /** Nama stiker untuk pilihan awal (cadangan bila daftar stiker belum termuat/gagal saat Simpan). */
      initialStickerNames?: ReadonlyMap<string, string>;
      /** Data cap foto kamera (tanpa serial; serial diambil dari `serials`). */
      stamp?: Omit<StampPreviewInput, 'serial'>;
    })
  | (CommonProps & {
      /** Tiga langkah (Form QC, Foto bukti, Hasil): dipakai cek ulang massal Laporan (stiker ada di dialog induk). */
      mode: 'recheck';
      /** Antrean unggah milik dialog induk dan kunci pemilik sesi edit ini. */
      proof: ProofSession;
      ownerId: string;
      /** Foto bukti yang sudah menempel pada unit sebelumnya (saat "Ubah form"). */
      initialPhotos?: readonly ProofPhotoRef[];
      /** Unggahan latar milik unit yang masih berjalan/gagal dari pembukaan sebelumnya (ikut dihitung ke kuota). */
      extraPendingEntries?: readonly UploadEntry[];
      /** Data cap foto kamera (tanpa serial; serial diambil dari `serials`). */
      stamp?: Omit<StampPreviewInput, 'serial'>;
    })
  | (CommonProps & {
      /** Dua langkah (Form QC, Hasil): dipakai "Ubah baris", yang sudah punya foto dan stiker sendiri. */
      mode: 'edit';
    });

function Stepper({
  steps,
  index,
  onStep,
}: {
  steps: readonly { id: QcStepId; label: string }[];
  index: number;
  onStep: (next: number) => void;
}) {
  return (
    <ol aria-label="Langkah" className="flex flex-wrap items-center gap-1 text-xs">
      {steps.map((step, i) => (
        <li key={step.id} className="flex items-center gap-1">
          <button
            type="button"
            disabled={i > index}
            aria-current={i === index ? 'step' : undefined}
            onClick={() => onStep(i)}
            className={cn(
              'flex items-center gap-1.5 rounded-full border px-2.5 py-1 disabled:cursor-default',
              i === index
                ? 'border-primary bg-primary text-primary-foreground'
                : i < index
                  ? 'border-success-text/40 text-success-text'
                  : 'text-muted-foreground',
            )}
          >
            {i < index ? <Check className="size-3" aria-hidden /> : <span>{i + 1}</span>}
            {step.label}
          </button>
          {i < steps.length - 1 ? <span className="h-px w-3 bg-border" /> : null}
        </li>
      ))}
    </ol>
  );
}

/**
 * Foto bukti milik sesi dialog: memuat `initialPhotos` (jika mengubah isian yang sudah punya foto); foto baru selesai
 * masuk ke sini, dan ditutup tanpa Simpan hanya membuang foto baru (bukan `initialPhotos`). Foto lama yang dihapus baru
 * dibuang di server saat Simpan (`commit`).
 */
function useSessionPhotos(
  proof: ProofSession | undefined,
  ownerId: string | undefined,
  initialPhotos: readonly ProofPhotoRef[] | undefined,
) {
  const [photos, setPhotos] = useState<ProofPhotoRef[]>(() => [...(initialPhotos ?? [])]);
  const photosRef = useRef<ProofPhotoRef[]>(photos);
  photosRef.current = photos;
  const knownRef = useRef(new Set((initialPhotos ?? []).map((photo) => photo.id)));
  const addedRef = useRef(new Set<string>());
  const removedRef = useRef(new Set<string>());
  const committedRef = useRef(false);
  const proofRef = useRef(proof);
  proofRef.current = proof;

  // Foto latar milik unit (dari pembukaan sebelumnya) yang baru selesai selagi dialog terbuka ikut masuk daftar.
  useEffect(() => {
    if (!initialPhotos || initialPhotos.length === 0) return;
    const fresh = initialPhotos.filter((photo) => !knownRef.current.has(photo.id));
    if (fresh.length === 0) return;
    for (const photo of fresh) knownRef.current.add(photo.id);
    setPhotos((list) => {
      const next = [...list, ...fresh.filter((photo) => !list.some((x) => x.id === photo.id))];
      photosRef.current = next;
      return next;
    });
  }, [initialPhotos]);

  useLayoutEffect(() => {
    if (!ownerId) return;
    return proofRef.current?.attach(ownerId, (photo) => {
      if (photosRef.current.length >= SERIAL_PROOF_LIMITS.perEntryMax) return false;
      addedRef.current.add(photo.id);
      knownRef.current.add(photo.id);
      const next = [...photosRef.current, photo];
      photosRef.current = next;
      setPhotos(next);
      return true;
    });
  }, [ownerId]);

  // Ditutup dengan cara apa pun selain Simpan: unggahan sesi ini dibatalkan, foto BARU yang belum dikonfirmasi dibuang.
  useLayoutEffect(() => {
    if (!ownerId) return;
    committedRef.current = false;
    return () => {
      if (committedRef.current) return;
      proofRef.current?.uploads.cancelOwner(ownerId);
      if (addedRef.current.size > 0) {
        void discardProofPhotos([...addedRef.current]);
      }
    };
  }, [ownerId]);

  function remove(id: string) {
    if (addedRef.current.has(id)) {
      addedRef.current.delete(id);
      void discardProofPhotos([id]);
    } else {
      removedRef.current.add(id);
    }
    const next = photosRef.current.filter((photo) => photo.id !== id);
    photosRef.current = next;
    setPhotos(next);
  }

  return {
    photos,
    photosRef,
    addedRef,
    removedRef,
    remove,
    commit: () => {
      committedRef.current = true;
      if (removedRef.current.size > 0) {
        void discardProofPhotos([...removedRef.current]);
      }
    },
  };
}

/**
 * Dialog isian Form QC satu unit (pair = dua nomor dalam satu dialog): Form QC, Foto bukti, Stiker, lalu Hasil
 * (Lolos / Tidak lolos). Tombol Lanjut ditahan sampai langkah itu beres (isian wajib terisi; foto mencapai minimum
 * bila Tipe wajib foto; catatan tidak lolos terisi). Hasil tidak otomatis mengikuti jawaban: penguji yang memutuskan.
 * Foto yang belum dikonfirmasi dibuang di server bila dialog ditutup tanpa menyimpan.
 */
export function QcFormDialog(props: QcFormDialogProps) {
  const {
    item,
    serials,
    definition,
    initial,
    recheckSeed,
    formChangedNotice,
    lockedVerdict,
    titlePrefix,
    proofMin,
    onDone,
    onCancel,
  } = props;
  const mode = props.mode ?? 'full';
  const hasPhotosStep = mode === 'full' || mode === 'recheck';
  const hasStickersStep = mode === 'full';
  const proof = props.mode === 'edit' ? undefined : props.proof;
  const ownerId = props.mode === 'edit' ? undefined : props.ownerId;
  const stampBase = props.mode === 'edit' ? undefined : props.stamp;
  const initialPhotos = props.mode === 'recheck' ? props.initialPhotos : undefined;
  const extraPendingEntries = props.mode === 'recheck' ? (props.extraPendingEntries ?? []) : [];
  const steps = stepsFor(mode);
  const isPair = serials.length === 2;

  const carriedSeed = useMemo(
    () =>
      initial === undefined && recheckSeed
        ? carryRecheckSeed(recheckSeed, definition.fields)
        : null,
    [initial, recheckSeed, definition.fields],
  );

  const [index, setIndex] = useState(0);
  const [answers, setAnswers] = useState<QcAnswers>(() =>
    initial ? adaptAnswers(initial, definition) : carriedSeed ? { ...carriedSeed.answers } : {},
  );
  const [carriedKeys, setCarriedKeys] = useState<ReadonlySet<string>>(() =>
    carriedSeed ? new Set(carriedSeed.carriedKeys) : new Set(),
  );
  // Nilai bawaan verdict selalu "Lolos" (keputusan pemilik 2026-12-18), kecuali aksi yang verdict-nya terkunci atau ubah isian.
  // Pada cek ulang, hasil/catatan tidak lolos dari hasil lama tidak terbawa.
  const [verdict, setVerdict] = useState<QcVerdict>(
    () => lockedVerdict ?? (carriedSeed ? 'pass' : (initial?.verdict ?? 'pass')),
  );
  const [failNote, setFailNote] = useState(() =>
    lockedVerdict === 'pass' ? '' : carriedSeed ? '' : (initial?.failNote ?? ''),
  );
  const [confirmCancel, setConfirmCancel] = useState(false);

  const session = useSessionPhotos(proof, ownerId, initialPhotos);
  const own = proof && ownerId ? proof.uploads.forOwner(ownerId) : undefined;
  const pendingEntries = useMemo(
    () => [...extraPendingEntries, ...(own?.entries ?? [])],
    [extraPendingEntries, own?.entries],
  );
  const running = pendingEntries.filter((entry) => entry.phase !== 'failed').length;
  const max = SERIAL_PROOF_LIMITS.perEntryMax;
  const room = Math.max(0, max - session.photos.length - running);

  // Stiker: pilihan eksplisit hanya terbentuk setelah daftar termuat; mode edit/recheck tak punya langkah stiker.
  const applicable = useApplicableStickers(
    hasStickersStep ? item.itemId : '',
    hasStickersStep ? item.buId : '',
  );
  const initialStickers =
    props.mode === 'full' || props.mode === undefined ? (props.initialStickers ?? null) : null;
  const initialStickerNames =
    props.mode === 'full' || props.mode === undefined ? props.initialStickerNames : undefined;
  const [chosen, setChosen] = useState<Map<string, number> | null>(() =>
    initialStickers ? new Map(initialStickers) : null,
  );
  const [stickersTouched, setStickersTouched] = useState(false);
  const shownChoice =
    chosen ?? (applicable.loaded ? defaultStickerChoice(applicable.options) : new Map());

  const step = steps[index]?.id ?? 'form';
  const formProblem = answersProblem(definition.fields, answers);
  const photoProblem = hasPhotosStep
    ? photosProblem(proofMin, session.photos.length + running)
    : null;
  const resultProblem = failNoteProblem(verdict, failNote);
  const problem =
    step === 'form'
      ? formProblem
      : step === 'photos'
        ? photoProblem
        : step === 'result'
          ? resultProblem
          : null;
  const last = index === steps.length - 1;
  const hasWork = session.addedRef.current.size > 0 || (own?.entries.length ?? 0) > 0;

  const stamp = useMemo<StampPreviewInput | undefined>(
    () => (stampBase ? { ...stampBase, serial: serials.join(' / ') } : undefined),
    [stampBase, serials],
  );
  const photoItems = useMemo(
    () => proofAttachmentItems(session.photos, serials.join(' / ')),
    [session.photos, serials],
  );

  function requestCancel() {
    if (hasWork) setConfirmCancel(true);
    else onCancel();
  }

  function setAnswer(key: string, value: string | string[]) {
    setCarriedKeys((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    setAnswers((current) => {
      const next = { ...current };
      if (value === '' || (Array.isArray(value) && value.length === 0)) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  function finish() {
    if (problem !== null) return;
    session.commit();
    let stickers: StagingSticker[] | null = null;
    if ((stickersTouched || initialStickers !== null) && chosen !== null) {
      stickers = applicable.loaded
        ? applicable.options.flatMap((sticker) => {
            const qty = chosen.get(sticker.id);
            return qty === undefined ? [] : [{ stickerId: sticker.id, name: sticker.name, qty }];
          })
        : // Daftar stiker belum termuat/gagal: pertahankan pilihan awal (jangan jatuhkan ke []).
          [...chosen.entries()].map(([stickerId, qty]) => ({
            stickerId,
            name: initialStickerNames?.get(stickerId) ?? stickerId,
            qty,
          }));
    }
    const removedPhotoIds = [...session.removedRef.current];
    onDone({
      qcForm: {
        formId: definition.formId,
        versionId: definition.versionId,
        version: definition.version,
        formName: definition.name,
        answers,
        verdict,
        failNote: verdict === 'fail' ? failNote.trim() : '',
      },
      photos: session.photosRef.current,
      ...(removedPhotoIds.length > 0 ? { removedPhotoIds } : {}),
      stickers,
    });
  }

  function next() {
    if (problem !== null) return;
    if (last) finish();
    else setIndex(index + 1);
  }

  const idPrefix = 'qcdlg';
  let body: ReactNode;
  if (step === 'form') {
    body = (
      <div className="space-y-4">
        {isPair ? (
          <Alert color="info">
            <AlertDescription>
              Tipe pair: <strong>satu form untuk satu pasangan</strong>. Hasilnya memuat kedua
              Serial Number.
            </AlertDescription>
          </Alert>
        ) : null}
        {formChangedNotice ? (
          <Alert color="warning">
            <AlertDescription>{formChangedNotice}</AlertDescription>
          </Alert>
        ) : null}
        {carriedSeed && carriedSeed.droppedLabels.length > 0 ? (
          <Alert color="info">
            <AlertDescription>
              Sebagian isian dari cek terakhir tidak terbawa karena form berubah:{' '}
              {carriedSeed.droppedLabels.join(', ')}.
            </AlertDescription>
          </Alert>
        ) : null}
        {definition.fields.length === 0 ? (
          <p className="text-sm text-muted-foreground">Form ini belum punya isian.</p>
        ) : (
          definition.fields.map((field) => (
            <QcFieldInput
              key={field.key}
              field={field}
              value={answers[field.key]}
              carried={carriedKeys.has(field.key)}
              idPrefix={idPrefix}
              onChange={(value) => setAnswer(field.key, value)}
            />
          ))
        )}
      </div>
    );
  } else if (step === 'photos' && proof && ownerId && own) {
    body = (
      <ProofPhotoAdder room={room} stamp={stamp} onAdd={(files) => own.add(files)}>
        {(triggers) => (
          <FileDropZone
            accept={proofSource.mimeTypes}
            disabled={triggers.disabled}
            className="space-y-3"
            onFiles={(files, rejected) => triggers.openFiles(files, rejected)}
          >
            <section aria-label="Foto bukti" className="space-y-3">
              <p
                className={cn(
                  'text-sm font-medium',
                  proofMin > 0 ? 'text-warning-text' : 'text-muted-foreground',
                )}
              >
                {proofMin > 0
                  ? `Wajib foto minimal ${proofMin}${isPair ? ' per pasangan serial' : ''}`
                  : 'Foto bukti opsional untuk Tipe ini'}
              </p>
              <p className="text-xs text-muted-foreground">
                {session.photos.length + running} foto (maks. {max})
              </p>
              <PhotoAddButtons triggers={triggers} />
              <AttachmentView
                items={photoItems}
                pending={pendingEntries}
                layout="grid"
                label={serials.join(' / ')}
                onRemove={session.remove}
                onRetry={own.retry}
                onCancel={own.remove}
              />
            </section>
          </FileDropZone>
        )}
      </ProofPhotoAdder>
    );
  } else if (step === 'stickers') {
    body = (
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">
          Stiker yang ditempel pada unit ini (jumlahnya memotong stok lokasi saat disimpan).
        </p>
        <StickerChecklist
          idPrefix={idPrefix}
          state={applicable.state}
          options={applicable.options}
          chosen={shownChoice}
          onChange={(next) => {
            setChosen(next);
            setStickersTouched(true);
          }}
        />
      </div>
    );
  } else {
    body = (
      <div className="space-y-4">
        <div className="rounded-xl border p-4">
          <p className="mb-2 text-sm font-semibold">Hasil pemeriksaan</p>
          <div className="flex gap-2">
            <Button
              type="button"
              color="success"
              variant={verdict === 'pass' ? 'solid' : 'outline'}
              aria-pressed={verdict === 'pass'}
              disabled={lockedVerdict !== undefined}
              onClick={() => setVerdict('pass')}
            >
              <Check aria-hidden /> {VERDICT_LABEL.pass}
            </Button>
            <Button
              type="button"
              color="destructive"
              variant={verdict === 'fail' ? 'solid' : 'outline'}
              aria-pressed={verdict === 'fail'}
              disabled={lockedVerdict !== undefined}
              onClick={() => setVerdict('fail')}
            >
              <X aria-hidden /> {VERDICT_LABEL.fail}
            </Button>
          </div>
          <p className="mt-2 text-xs text-muted-foreground">
            {lockedVerdict
              ? `Hasil terkunci ke ${VERDICT_LABEL[lockedVerdict]} mengikuti aksi cek ulang.`
              : 'Hasil ini tidak otomatis mengikuti jawaban form; penguji yang memutuskan.'}
          </p>
        </div>
        {verdict === 'fail' ? (
          <div className="space-y-1.5">
            <Label htmlFor={`${idPrefix}-fail-note`} required>
              Catatan tidak lolos
            </Label>
            <Textarea
              id={`${idPrefix}-fail-note`}
              rows={3}
              value={failNote}
              maxLength={QC_FORM_LIMITS.failNoteMax}
              aria-required="true"
              onChange={(event) => setFailNote(event.target.value)}
            />
            {lockedVerdict === undefined ? (
              <Alert color="warning">
                <AlertDescription>
                  Laporan rusak dibuat saat Anda menyimpan seluruh draft.
                </AlertDescription>
              </Alert>
            ) : null}
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <Dialog open onOpenChange={(open) => !open && requestCancel()}>
      <DialogContent
        size="full-on-phone"
        className="sm:max-w-3xl"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
      >
        <DialogHeader>
          <DialogTitle>
            {titlePrefix ?? 'Catat Serial Number'} · {serials.join(' + ')}
          </DialogTitle>
          <DialogDescription>
            {[item.itemLabel, item.buLabel, item.locationLabel]
              .filter((part) => part !== '')
              .join(' · ')}
            {' · '}Form:{' '}
            <strong>
              {definition.name} v{definition.version}
            </strong>
          </DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <Stepper steps={steps} index={index} onStep={setIndex} />
          {body}
        </div>
        <DialogFooter className="items-center">
          <p
            role="status"
            className={cn(
              'mr-auto text-xs',
              problem === null ? 'text-muted-foreground' : 'text-warning-text',
            )}
          >
            {problem ?? (last ? 'Siap ditambahkan' : '')}
          </p>
          <Button
            type="button"
            variant="outline"
            color="secondary"
            onClick={() => (index === 0 ? requestCancel() : setIndex(index - 1))}
          >
            {index === 0 ? 'Batal' : 'Kembali'}
          </Button>
          <Button type="button" color="primary" disabled={problem !== null} onClick={next}>
            {last ? (mode === 'full' ? 'Tambahkan ke draft' : 'Simpan isian') : 'Lanjut'}
          </Button>
        </DialogFooter>

        <AlertDialog open={confirmCancel} onOpenChange={(open) => !open && setConfirmCancel(false)}>
          <AlertDialogContent size="sm">
            <AlertDialogTitle>Buang foto?</AlertDialogTitle>
            <AlertDialogDescription>
              Foto yang sudah ditambahkan belum disimpan dan akan hilang.
            </AlertDialogDescription>
            <AlertDialogFooter>
              <AlertDialogCancel>Kembali</AlertDialogCancel>
              <AlertDialogAction variant="soft" color="destructive" onClick={onCancel}>
                Buang
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </DialogContent>
    </Dialog>
  );
}
