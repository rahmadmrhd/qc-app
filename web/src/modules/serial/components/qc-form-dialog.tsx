import type { SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import type { QcAnswers } from '@shared/qc-form';
import { Check } from 'lucide-react';
import { type ReactNode, type RefObject, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { UploadEntry } from '@/components/file-dialog/use-background-uploads';
import { StickyActionBar } from '@/components/page/sticky-action-bar';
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
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { useIsMobile } from '@/hooks/use-mobile';
import { cn } from '@/lib/utils';
import { QcFieldList } from '@/modules/qcform/components/field-input';
import type { StagingSticker } from '../lib/draft';
import type { ProofPhotoRef } from '../lib/proof-source';
import {
  adaptAnswers,
  answersProblem,
  carryRecheckSeed,
  type QcStepId,
  type QcVerdict,
  type StagingQcForm,
  stepsFor,
} from '../lib/qc-form';
import { unlockScanAudio } from '../lib/scan-feedback';
import type { IsKnown } from '../lib/scan-table';
import type { StampPreviewInput } from '../lib/stamp-preview';
import type { ProofSession } from '../lib/use-proof-uploads';
import { useVerificationState, VerificationStep } from './verification-step';
import { VerdictSection, type VerifyInfoInit } from './verification-summary';
import { VerifyFooterContent } from './verify-footer';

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
  /** Hanya mode penuh: nomor serial hasil Verifikasi (dapat diedit) dan isian informasi baris. */
  serials?: string[];
  info?: {
    buId: string;
    buLabel: string;
    testDate: string;
    locationId: string;
    locationLabel: string;
    sample: boolean;
    note: string;
  };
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
      /** Dua langkah: Isi Form QC, lalu Verifikasi (informasi, stiker, serial, foto bukti, hasil akhir). */
      mode?: 'full';
      /** Isian awal informasi baris di langkah Verifikasi (tanggal uji, lokasi, Sample, catatan; BU dari `item`). */
      verify?: Pick<
        VerifyInfoInit,
        | 'testDate'
        | 'locationId'
        | 'locationLabel'
        | 'sample'
        | 'note'
        | 'recheckBuIds'
        | 'currentBu'
        | 'recheckSerialId'
      >;
      /** Serial yang sudah ada di draft (SN yang diedit di Verifikasi tidak boleh bentrok). */
      isKnown?: IsKnown;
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
      /** Dua langkah (Isi Form QC, Verifikasi berisi foto bukti dan hasil): dipakai cek ulang massal Laporan (stiker ada di dialog induk). */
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
      /** Dua langkah (Isi Form QC, Verifikasi berisi hasil saja): dipakai "Ubah baris", yang sudah punya foto dan stiker sendiri. */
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
 * Dialog isian Form QC satu unit (pair = dua nomor dalam satu dialog), dua langkah: (1) Isi Form QC, (2) Verifikasi
 * (ringkasan bersama `VerificationSummary`: informasi baris, stiker, serial yang dapat diedit, foto bukti, dan keputusan
 * akhir Lolos / Tidak lolos). Tombol Lanjut ditahan sampai langkah itu beres (isian wajib terisi; foto mencapai minimum
 * bila Tipe wajib foto; catatan tidak lolos terisi). Hasil tidak otomatis mengikuti jawaban: penguji yang memutuskan.
 * Foto yang belum dikonfirmasi dibuang di server bila dialog ditutup tanpa menyimpan.
 */
export function QcFormContent(
  props: QcFormDialogProps & { closeRef: RefObject<(() => void) | null> },
) {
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
  const isFull = mode === 'full';
  const hasPhotosStep = mode === 'full' || mode === 'recheck';
  const proof = props.mode === 'edit' ? undefined : props.proof;
  const ownerId = props.mode === 'edit' ? undefined : props.ownerId;
  const stampBase = props.mode === 'edit' ? undefined : props.stamp;
  const initialPhotos = props.mode === 'recheck' ? props.initialPhotos : undefined;
  const extraPendingEntries = props.mode === 'recheck' ? (props.extraPendingEntries ?? []) : [];
  const verifyProps = props.mode === undefined || props.mode === 'full' ? props.verify : undefined;
  const isKnown: IsKnown =
    props.mode === undefined || props.mode === 'full'
      ? (props.isKnown ?? (() => false))
      : () => false;
  // Informasi baris (BU, lokasi, tanggal uji, Sample, catatan, stiker) dan serial hanya bila pemanggil memberi isian awalnya.
  const showInfo = isFull && verifyProps !== undefined;
  const steps = stepsFor();
  const isPair = serials.length === 2;
  const phone = useIsMobile();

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
  const [confirmCancel, setConfirmCancel] = useState(false);
  // Informasi baris: stiker/BU hanya dimuat bila ditampilkan (mode ubah dan cek ulang massal tak punya bagian ini).
  const initialStickers =
    props.mode === undefined || props.mode === 'full' ? (props.initialStickers ?? null) : null;
  const initialStickerNames =
    props.mode === undefined || props.mode === 'full' ? props.initialStickerNames : undefined;
  // State langkah Verifikasi dipakai bersama dialog scanner wajib foto (`useVerificationState`).
  // Nilai bawaan verdict selalu "Lolos" (keputusan pemilik 2026-12-18), kecuali aksi yang verdict-nya terkunci atau ubah isian.
  // Pada cek ulang, hasil/catatan tidak lolos dari hasil lama tidak terbawa.
  const state = useVerificationState({
    showInfo,
    itemId: item.itemId,
    verifyInit: {
      itemId: showInfo ? item.itemId : '',
      buId: item.buId,
      buLabel: item.buLabel,
      locationId: verifyProps?.locationId ?? '',
      locationLabel: verifyProps?.locationLabel ?? item.locationLabel,
      testDate: verifyProps?.testDate ?? '',
      sample: verifyProps?.sample ?? false,
      note: verifyProps?.note ?? '',
      stickerChoice: initialStickers,
      stickerNames: initialStickerNames,
      recheckSerialId: verifyProps?.recheckSerialId,
      recheckBuIds: verifyProps?.recheckBuIds,
      currentBu: verifyProps?.currentBu,
    },
    serials,
    isPair,
    isKnown,
    proofMin,
    hasPhotos: hasPhotosStep,
    proof,
    ownerId,
    initialPhotos,
    extraPendingEntries,
    stampBase,
    initialVerdict: lockedVerdict ?? (carriedSeed ? 'pass' : (initial?.verdict ?? 'pass')),
    initialFailNote: lockedVerdict === 'pass' ? '' : carriedSeed ? '' : (initial?.failNote ?? ''),
  });
  const {
    verify,
    session,
    own,
    serialProblems,
    verdict,
    setVerdict,
    failNote,
    setFailNote,
    problem: verifyProblem,
  } = state;
  const step = steps[index]?.id ?? 'form';
  const formProblem = answersProblem(definition.fields, answers);
  const problem = step === 'form' ? formProblem : verifyProblem;
  const last = index === steps.length - 1;
  const hasWork = session.addedRef.current.size > 0 || (own?.entries.length ?? 0) > 0;

  function requestCancel() {
    if (hasWork) setConfirmCancel(true);
    else onCancel();
  }
  const { closeRef } = props;
  // Cangkang (Esc, klik luar, tombol X) meminta tutup lewat sini agar foto yang belum disimpan dikonfirmasi dulu.
  useLayoutEffect(() => {
    closeRef.current = requestCancel;
    return () => {
      closeRef.current = null;
    };
  });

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
    const stickers = showInfo ? verify.resolveStickers() : null;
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
      ...(showInfo && serialProblems
        ? {
            serials: [serialProblems.serial, ...(isPair ? [serialProblems.serial2] : [])],
            info: {
              buId: verify.bu.id,
              buLabel: verify.bu.label,
              testDate: verify.testDate,
              locationId: verify.location.id,
              locationLabel: verify.location.label,
              sample: verify.sample,
              note: verify.note.trim(),
            },
          }
        : {}),
    });
  }

  function next() {
    if (problem !== null) return;
    if (last) finish();
    else setIndex(index + 1);
  }

  const idPrefix = 'qcdlg';
  const status = problem ?? (last ? 'Siap ditambahkan' : '');
  const backLabel = index === 0 ? 'Batal' : 'Kembali';
  const nextLabel = last ? (mode === 'full' ? 'Tambahkan ke draft' : 'Simpan isian') : 'Lanjut';
  const goBack = () => (index === 0 ? requestCancel() : setIndex(index - 1));

  const formBody = (
    <div className="space-y-4">
      {isPair ? (
        <Alert color="info">
          <AlertDescription>
            Tipe pair: <strong>satu form untuk satu pasangan</strong>. Hasilnya memuat kedua Serial
            Number.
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
        <QcFieldList
          fields={definition.fields}
          answers={answers}
          carriedKeys={carriedKeys}
          idPrefix={idPrefix}
          onAnswer={setAnswer}
        />
      )}
    </div>
  );

  // Pembungkus footer: ponsel = bar inline lengket, desktop = footer dialog.
  const wrapFooter = (footer: ReactNode): ReactNode =>
    phone ? (
      <StickyActionBar
        label="Aksi dialog Form QC"
        placement="inline"
        className="flex-col items-stretch p-0"
      >
        {footer}
      </StickyActionBar>
    ) : (
      <DialogFooter className="flex-col items-stretch p-0 sm:flex-col">{footer}</DialogFooter>
    );
  const stepper = <Stepper steps={steps} index={index} onStep={setIndex} />;

  function renderStep(): ReactNode {
    if (step === 'form') {
      return (
        <>
          <div className="space-y-4">
            {stepper}
            {formBody}
          </div>
          {wrapFooter(
            <VerifyFooterContent
              status={status}
              blocked={problem !== null}
              backLabel={backLabel}
              nextLabel={nextLabel}
              onBack={goBack}
              onNext={next}
            />,
          )}
        </>
      );
    }
    // Mode ubah (Ubah baris): foto dan stiker dikelola dialog induk, jadi Verifikasi hanya memuat keputusan akhir.
    if (!hasPhotosStep || !proof || !ownerId || !own) {
      return (
        <>
          <div className="space-y-4">
            {stepper}
            <VerdictSection
              idPrefix={idPrefix}
              verdict={{
                value: verdict,
                onChange: setVerdict,
                failNote,
                onFailNote: setFailNote,
                locked: lockedVerdict,
              }}
            />
          </div>
          {wrapFooter(
            <VerifyFooterContent
              status={status}
              blocked={problem !== null}
              backLabel={backLabel}
              nextLabel={nextLabel}
              onBack={goBack}
              onNext={next}
            />,
          )}
        </>
      );
    }
    return (
      <VerificationStep
        state={state}
        lockedVerdict={lockedVerdict}
        idPrefix={idPrefix}
        itemLabel={item.itemLabel}
        proofMin={proofMin}
        showInfo={showInfo}
        status={status}
        backLabel={backLabel}
        nextLabel={nextLabel}
        onBack={goBack}
        onNext={next}
        wrapBody={(summary) => (
          <div className="space-y-4">
            {stepper}
            {summary}
          </div>
        )}
        wrapFooter={wrapFooter}
      />
    );
  }

  return (
    <>
      {/* Langkah Verifikasi berkartu ringkasan (item, BU, lokasi, serial) seperti dialog scanner: header cukup untuk pembaca layar. */}
      {step !== 'form' && hasPhotosStep && proof && ownerId && own ? (
        <>
          <DialogTitle className="sr-only">
            {titlePrefix ?? 'Catat Serial Number'} · {serials.join(' + ')}
          </DialogTitle>
          <DialogDescription className="sr-only">
            Periksa informasi item dan serial, tambahkan foto bukti, lalu simpan.
          </DialogDescription>
        </>
      ) : (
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
      )}
      {renderStep()}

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
    </>
  );
}

/**
 * Cangkang dialog Form QC: satu `Dialog` yang tetap terpasang selama alur berganti langkah (Scan -> Isi Form QC ->
 * Verifikasi), sehingga tidak ada tutup-buka dialog. `closeRef` diisi isi yang sedang tampil (Esc, klik luar, dan X
 * memanggilnya); `size="full"` dipakai langkah kamera.
 */
export function QcDialogShell({
  size,
  closeRef,
  children,
}: {
  size: 'full' | 'full-on-phone';
  closeRef: RefObject<(() => void) | null>;
  children: ReactNode;
}) {
  return (
    <Dialog open onOpenChange={(open) => !open && closeRef.current?.()}>
      <DialogContent
        size={size}
        showCloseButton={size !== 'full'}
        className="sm:max-w-3xl"
        onPointerDown={unlockScanAudio}
        onClick={unlockScanAudio}
        onTouchEnd={unlockScanAudio}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          (event.currentTarget as HTMLElement).focus({ preventScroll: true });
        }}
      >
        {children}
      </DialogContent>
    </Dialog>
  );
}

export function QcFormDialog(props: QcFormDialogProps) {
  const closeRef = useRef<(() => void) | null>(null);
  return (
    <QcDialogShell size="full-on-phone" closeRef={closeRef}>
      <QcFormContent {...props} closeRef={closeRef} />
    </QcDialogShell>
  );
}
