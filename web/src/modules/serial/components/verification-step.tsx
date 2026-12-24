import { SERIAL_PROOF_LIMITS } from '@shared/serials';
import { type ReactNode, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { UploadEntry } from '@/components/file-dialog/use-background-uploads';
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import type { ProofPhotoRef } from '../lib/proof-source';
import { failNoteProblem, photosProblem, type QcVerdict } from '../lib/qc-form';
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
  VerificationSummary,
  type VerifyInfoInit,
  type VerifyInfoState,
} from './verification-summary';
import { VerifyFooterContent } from './verify-footer';

/**
 * Foto bukti milik sesi dialog: memuat `initialPhotos` (jika mengubah isian yang sudah punya foto); foto baru selesai
 * masuk ke sini, dan ditutup tanpa Simpan hanya membuang foto baru (bukan `initialPhotos`). Foto lama yang dihapus baru
 * dibuang di server saat Simpan (`commit`).
 */
export function useSessionPhotos(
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

  /** Membuang SEMUA foto baru sesi ini beserta unggahan yang berjalan (mis. Scan ulang). */
  function discardAll() {
    if (ownerId) proofRef.current?.uploads.cancelOwner(ownerId);
    if (addedRef.current.size > 0) void discardProofPhotos([...addedRef.current]);
    const next = photosRef.current.filter((photo) => !addedRef.current.has(photo.id));
    addedRef.current.clear();
    photosRef.current = next;
    setPhotos(next);
  }

  return {
    photos,
    photosRef,
    addedRef,
    removedRef,
    remove,
    discardAll,
    commit: () => {
      committedRef.current = true;
      if (removedRef.current.size > 0) {
        void discardProofPhotos([...removedRef.current]);
      }
    },
  };
}

export interface VerificationStateOptions {
  /** Informasi baris dan serial dapat diubah di langkah Verifikasi (mode ubah/cek ulang massal: tidak). */
  showInfo: boolean;
  /** Tipe terpilih (untuk gerbang Barang Masuk) dan isian awal informasi baris. */
  itemId: string;
  verifyInit: Omit<VerifyInfoInit, 'disabled'>;
  /** Pilihan BU boleh kosong (Default tanpa BU). */
  buOptional?: boolean;
  serials: readonly string[];
  /** Item pair: dua nomor (SN 1 dan SN 2). */
  isPair: boolean;
  isKnown: IsKnown;
  proofMin: number;
  /** Langkah foto ada (mode ubah tidak punya foto). */
  hasPhotos: boolean;
  proof?: ProofSession | undefined;
  ownerId?: string | undefined;
  initialPhotos?: readonly ProofPhotoRef[] | undefined;
  extraPendingEntries?: readonly UploadEntry[] | undefined;
  /** Data pratinjau cap tanpa serial. */
  stampBase?: Omit<StampPreviewInput, 'serial'> | undefined;
  initialVerdict: QcVerdict;
  initialFailNote: string;
  /** Penamaan foto di daftar lampiran (bawaan: nomor serial). */
  photoLabel?: string | undefined;
}

/**
 * State SATU-SATUNYA langkah Verifikasi (dipakai dialog scanner wajib foto dan dialog Form QC): informasi baris, nomor
 * serial (SN 1/SN 2) dan masalahnya, gerbang Barang Masuk, sesi foto, keputusan Lolos/Tidak lolos, serta masalah pertama
 * yang menahan tombol berikutnya (`problem`).
 */
export function useVerificationState(options: VerificationStateOptions) {
  const { showInfo, itemId, serials, isKnown, proofMin, hasPhotos, proof, ownerId } = options;
  const isPair = options.isPair;
  const [sn1, setSn1] = useState(serials[0] ?? '');
  const [sn2, setSn2] = useState(serials[1] ?? '');
  const [verdict, setVerdict] = useState<QcVerdict>(options.initialVerdict);
  const [failNote, setFailNote] = useState(options.initialFailNote);
  const verify = useVerifyInfo({ ...options.verifyInit, disabled: !showInfo });
  const session = useSessionPhotos(proof, ownerId, options.initialPhotos);
  const own = proof && ownerId ? proof.uploads.forOwner(ownerId) : undefined;
  const extra = options.extraPendingEntries;
  const pendingEntries = useMemo(
    () => [...(extra ?? []), ...(own?.entries ?? [])],
    [extra, own?.entries],
  );
  const running = pendingEntries.filter((entry) => entry.phase !== 'failed').length;
  const max = SERIAL_PROOF_LIMITS.perEntryMax;
  const room = Math.max(0, max - session.photos.length - running);

  const serialProblems = showInfo ? serialFieldProblems(sn1, sn2, isPair, isKnown) : null;
  const arrivalNumbers = [sn1, ...(isPair ? [sn2] : [])];
  const arrival = useArrivalSerialCheck(
    showInfo && itemId
      ? arrivalNumbers
          .filter((value) => value.trim() !== '')
          .map((value) => ({ serial: value, itemId }))
      : [],
  );
  const arrivalMessage = showInfo
    ? firstArrivalMessage(arrival.messageOf, arrivalNumbers, itemId)
    : null;
  useArrivalGateToast(arrivalMessage, 'arrival-gate-verify');

  const photoProblem = hasPhotos ? photosProblem(proofMin, session.photos.length + running) : null;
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
          : verify.bu.id === '' && options.buOptional !== true
            ? 'Pilih Business Unit dulu.'
            : null));
  const problem = infoProblem ?? photoProblem ?? resultProblem;

  const photoSerials =
    showInfo && serialProblems
      ? [serialProblems.serial, ...(isPair ? [serialProblems.serial2] : [])].filter(
          (value): value is string => !!value && value.trim() !== '',
        )
      : [...serials];
  const serialKey = photoSerials.join(' / ');
  const photoKey = options.photoLabel ?? serialKey;
  const base = options.stampBase;
  const stamp = useMemo<StampPreviewInput | undefined>(
    () =>
      base
        ? {
            ...base,
            ...(showInfo
              ? {
                  buLabel: verify.bu.label || base.buLabel,
                  locationLabel: verify.location.label,
                }
              : {}),
            serial: serialKey,
          }
        : undefined,
    [base, showInfo, verify.bu.label, verify.location.label, serialKey],
  );
  const photoItems = useMemo(
    () => proofAttachmentItems(session.photos, photoKey || 'serial ini'),
    [session.photos, photoKey],
  );

  return {
    isPair,
    sn1,
    setSn1,
    sn2,
    setSn2,
    verdict,
    setVerdict,
    failNote,
    setFailNote,
    verify,
    session,
    own,
    pendingEntries,
    running,
    max,
    room,
    serialProblems,
    arrivalMessage,
    problem,
    stamp,
    photoItems,
    photoSerials,
    photoLabel: photoKey || 'serial ini',
  };
}

export type VerificationState = ReturnType<typeof useVerificationState>;

export interface VerificationStepProps {
  state: VerificationState;
  /** Keputusan terkunci (cek ulang lolos/tidak lolos): tombol Lolos/Tidak lolos tak dapat diubah. */
  lockedVerdict?: QcVerdict | undefined;
  idPrefix: string;
  itemLabel: string;
  proofMin: number;
  /** Tombol "Scan ulang" di samping SN 1 (hanya alur scan). */
  onRescan?: (() => void) | undefined;
  /** Informasi baris dan serial tampil (mode ubah/cek ulang massal: tidak). */
  showInfo: boolean;
  notice?: ReactNode;
  /** Petunjuk di atas tombol. */
  status: ReactNode;
  backLabel: string;
  nextLabel: string;
  onBack: () => void;
  onNext: () => void;
  /** Pembungkus isi (mis. wadah gulir) dan footer (mis. AlertDialogFooter/DialogFooter) milik tiap dialog. */
  wrapBody: (summary: ReactNode) => ReactNode;
  wrapFooter: (footer: ReactNode) => ReactNode;
}

/**
 * Langkah Verifikasi SATU-SATUNYA: pengait foto, ringkasan (`VerificationSummary`), dan footer [Batal/Kembali]
 * [Tambah foto] [Simpan/Lanjut]. Dipakai dialog scanner wajib foto dan dialog Form QC, jadi tampilannya sama persis.
 */
export function VerificationStep({
  state,
  lockedVerdict,
  idPrefix,
  itemLabel,
  proofMin,
  onRescan,
  showInfo,
  notice,
  status,
  backLabel,
  nextLabel,
  onBack,
  onNext,
  wrapBody,
  wrapFooter,
}: VerificationStepProps) {
  const { session, own, serialProblems } = state;
  const stamp = state.stamp;
  return (
    <ProofPhotoAdder room={state.room} stamp={stamp} onAdd={(files) => own?.add(files)}>
      {(triggers: PhotoAddTriggers) => (
        <>
          {wrapBody(
            <VerificationSummary
              idPrefix={idPrefix}
              itemLabel={itemLabel}
              isPair={state.isPair}
              proofMin={proofMin}
              notice={notice}
              info={showInfo ? (state.verify as VerifyInfoState) : undefined}
              serials={
                showInfo && serialProblems
                  ? {
                      value: state.sn1,
                      onChange: state.setSn1,
                      error: serialProblems.error,
                      ...(state.isPair
                        ? {
                            value2: state.sn2,
                            onChange2: state.setSn2,
                            error2: serialProblems.error2,
                          }
                        : {}),
                      ...(onRescan ? { onRescan } : {}),
                    }
                  : undefined
              }
              photos={{
                triggers,
                items: state.photoItems,
                pending: state.pendingEntries,
                count: session.photos.length + state.running,
                max: state.max,
                label: state.photoLabel,
                onRemove: session.remove,
                onRetry: (key) => own?.retry(key),
                onCancel: (key) => own?.remove(key),
              }}
              verdict={{
                value: state.verdict,
                onChange: state.setVerdict,
                failNote: state.failNote,
                onFailNote: state.setFailNote,
                locked: lockedVerdict,
              }}
            />,
          )}
          {wrapFooter(
            <VerifyFooterContent
              status={status}
              blocked={state.problem !== null}
              backLabel={backLabel}
              nextLabel={nextLabel}
              onBack={onBack}
              onNext={onNext}
              photoTriggers={triggers}
            />,
          )}
        </>
      )}
    </ProofPhotoAdder>
  );
}
