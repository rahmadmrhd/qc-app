import type { SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import type { QcAnswers } from '@shared/qc-form';
import { SERIAL_PROOF_LIMITS } from '@shared/serials';
import { Check } from 'lucide-react';
import {
  type ReactNode,
  type RefObject,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
import { Button } from '@/components/ui/button';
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
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import { QcFieldList } from '@/modules/qcform/components/field-input';
import type { StagingSticker } from '../lib/draft';
import type { ProofPhotoRef } from '../lib/proof-source';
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
} from '../lib/qc-form';
import { unlockScanAudio } from '../lib/scan-feedback';
import type { IsKnown } from '../lib/scan-table';
import { serialFieldProblems } from '../lib/serial-fields';
import type { StampPreviewInput } from '../lib/stamp-preview';
import type { ProofSession } from '../lib/use-proof-uploads';
import { discardProofPhotos } from '../queries';
import { firstArrivalMessage, useArrivalGateToast } from './arrival-gate-alert';
import { type PhotoAddTriggers, ProofPhotoAdder } from './proof-photo-adder';
import { proofAttachmentItems } from './proof-photo-field';
import {
  useVerifyInfo,
  VerdictSection,
  VerificationSummary,
  type VerifyInfoInit,
} from './verification-summary';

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
  // Nilai bawaan verdict selalu "Lolos" (keputusan pemilik 2026-12-18), kecuali aksi yang verdict-nya terkunci atau ubah isian.
  // Pada cek ulang, hasil/catatan tidak lolos dari hasil lama tidak terbawa.
  const [verdict, setVerdict] = useState<QcVerdict>(
    () => lockedVerdict ?? (carriedSeed ? 'pass' : (initial?.verdict ?? 'pass')),
  );
  const [failNote, setFailNote] = useState(() =>
    lockedVerdict === 'pass' ? '' : carriedSeed ? '' : (initial?.failNote ?? ''),
  );
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [sn1, setSn1] = useState(serials[0] ?? '');
  const [sn2, setSn2] = useState(serials[1] ?? '');

  const session = useSessionPhotos(proof, ownerId, initialPhotos);
  const own = proof && ownerId ? proof.uploads.forOwner(ownerId) : undefined;
  const pendingEntries = useMemo(
    () => [...extraPendingEntries, ...(own?.entries ?? [])],
    [extraPendingEntries, own?.entries],
  );
  const running = pendingEntries.filter((entry) => entry.phase !== 'failed').length;
  const max = SERIAL_PROOF_LIMITS.perEntryMax;
  const room = Math.max(0, max - session.photos.length - running);

  // Informasi baris: stiker/BU hanya dimuat bila ditampilkan (mode ubah dan cek ulang massal tak punya bagian ini).
  const initialStickers =
    props.mode === undefined || props.mode === 'full' ? (props.initialStickers ?? null) : null;
  const initialStickerNames =
    props.mode === undefined || props.mode === 'full' ? props.initialStickerNames : undefined;
  const verify = useVerifyInfo({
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
    disabled: !showInfo,
  });
  const serialProblems = showInfo ? serialFieldProblems(sn1, sn2, isPair, isKnown) : null;

  const arrivalNumbers = [sn1, ...(isPair ? [sn2] : [])];
  const arrival = useArrivalSerialCheck(
    showInfo && item.itemId
      ? arrivalNumbers
          .filter((value) => value.trim() !== '')
          .map((value) => ({ serial: value, itemId: item.itemId }))
      : [],
  );
  const arrivalMessage = showInfo
    ? firstArrivalMessage(arrival.messageOf, arrivalNumbers, item.itemId)
    : null;
  useArrivalGateToast(arrivalMessage, 'arrival-gate-verify');
  const step = steps[index]?.id ?? 'form';
  const formProblem = answersProblem(definition.fields, answers);
  const photoProblem = hasPhotosStep
    ? photosProblem(proofMin, session.photos.length + running)
    : null;
  const resultProblem = failNoteProblem(verdict, failNote);
  const infoProblem = !showInfo
    ? null
    : (serialProblems?.error ??
      serialProblems?.error2 ??
      arrivalMessage ??
      (!verify.locationOk
        ? 'Pilih lokasi dulu.'
        : !verify.dateOk
          ? 'Isi tanggal uji dulu.'
          : verify.bu.id === ''
            ? 'Pilih Business Unit dulu.'
            : null));
  const problem = step === 'form' ? formProblem : (infoProblem ?? photoProblem ?? resultProblem);
  const last = index === steps.length - 1;
  const hasWork = session.addedRef.current.size > 0 || (own?.entries.length ?? 0) > 0;

  const stamp = useMemo<StampPreviewInput | undefined>(
    () =>
      stampBase
        ? {
            ...stampBase,
            ...(showInfo
              ? {
                  buLabel: verify.bu.label || stampBase.buLabel,
                  locationLabel: verify.location.label,
                }
              : {}),
            serial: showInfo
              ? [sn1, sn2].filter((value) => value.trim() !== '').join(' / ')
              : serials.join(' / '),
          }
        : undefined,
    [stampBase, serials, showInfo, verify.bu.label, verify.location.label, sn1, sn2],
  );
  const photoItems = useMemo(
    () => proofAttachmentItems(session.photos, serials.join(' / ')),
    [session.photos, serials],
  );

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

  function renderBody(triggers: PhotoAddTriggers | null): ReactNode {
    if (step === 'form') {
      return (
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
    }
    const verdictState = {
      value: verdict,
      onChange: setVerdict,
      failNote,
      onFailNote: setFailNote,
      locked: lockedVerdict,
    };
    // Mode ubah (Ubah baris): foto dan stiker dikelola dialog induk, jadi Verifikasi hanya memuat keputusan akhir.
    if (!hasPhotosStep || !triggers || !own) {
      return <VerdictSection idPrefix={idPrefix} verdict={verdictState} />;
    }
    return (
      <VerificationSummary
        idPrefix={idPrefix}
        itemLabel={item.itemLabel}
        isPair={isPair}
        proofMin={proofMin}
        info={showInfo ? verify : undefined}
        serials={
          showInfo && serialProblems
            ? {
                value: sn1,
                onChange: setSn1,
                error: serialProblems.error,
                ...(isPair
                  ? { value2: sn2, onChange2: setSn2, error2: serialProblems.error2 }
                  : {}),
              }
            : undefined
        }
        photos={{
          triggers,
          items: photoItems,
          pending: pendingEntries,
          count: session.photos.length + running,
          max,
          label: serials.join(' / '),
          onRemove: session.remove,
          onRetry: own.retry,
          onCancel: own.remove,
        }}
        verdict={verdictState}
      />
    );
  }

  function renderContent(triggers: PhotoAddTriggers | null): ReactNode {
    return (
      <>
        <div className="space-y-4">
          <Stepper steps={steps} index={index} onStep={setIndex} />
          {renderBody(triggers)}
        </div>
        {phone ? (
          <StickyActionBar
            label="Aksi dialog Form QC"
            placement="inline"
            className="flex-col items-stretch"
          >
            <p
              role="status"
              className={cn(
                'text-xs',
                problem === null ? 'text-muted-foreground' : 'text-warning-text',
              )}
            >
              {status}
            </p>
            <div className="grid w-full grid-cols-2 gap-2">
              <Button
                type="button"
                variant="outline"
                color="secondary"
                size="lg"
                className="h-11"
                onClick={goBack}
              >
                {backLabel}
              </Button>
              <Button
                type="button"
                color="primary"
                size="lg"
                className="h-11"
                disabled={problem !== null}
                onClick={next}
              >
                {nextLabel}
              </Button>
            </div>
          </StickyActionBar>
        ) : (
          <DialogFooter className="items-center">
            <p
              role="status"
              className={cn(
                'mr-auto text-xs',
                problem === null ? 'text-muted-foreground' : 'text-warning-text',
              )}
            >
              {status}
            </p>
            <Button type="button" variant="outline" color="secondary" onClick={goBack}>
              {backLabel}
            </Button>
            <Button type="button" color="primary" disabled={problem !== null} onClick={next}>
              {nextLabel}
            </Button>
          </DialogFooter>
        )}
      </>
    );
  }

  return (
    <>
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
      {proof && ownerId && own && hasPhotosStep ? (
        <ProofPhotoAdder room={room} stamp={stamp} onAdd={(files) => own.add(files)}>
          {(triggers) => renderContent(triggers)}
        </ProofPhotoAdder>
      ) : (
        renderContent(null)
      )}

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
