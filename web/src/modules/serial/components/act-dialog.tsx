import { formatBuLabel } from '@shared/business-units';
import type { SerialActInput, SerialDto, SerialItemQcFormDto } from '@shared/contract';
import { MAX_IMAGE_BYTES } from '@shared/files';
import { extractFileRefs } from '@shared/items';
import { QC_FORM_LIMITS, type QcAnswers } from '@shared/qc-form';
import { availableActions, resolveAction } from '@shared/serial-flow';
import {
  proofMinimumOf,
  recheckBuCandidates,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  SERIAL_REPORT_LIMITS,
  type SerialAction,
  type ServiceDiagnosisStage,
} from '@shared/serials';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Check, ImagePlus, Trash2, X } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import {
  AttachmentView,
  FileDialog,
  type RejectedFile,
  RejectedList,
} from '@/components/file-dialog';
import { useBackgroundUploads } from '@/components/file-dialog/use-background-uploads';
import { Select } from '@/components/select';
import { BusyLabel } from '@/components/spinner';
import { Alert, AlertDescription } from '@/components/ui/alert';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { serialActorModules } from '@/modules/auth/permissions';
import { useMe } from '@/modules/auth/use-me';
import { createImageFileSource } from '@/modules/files/file-source';
import { useFileUrl } from '@/modules/files/queries';
import { QcFieldInput } from '@/modules/qcform/components/field-input';
import { isStaleSaveError, STALE_SAVE_MESSAGE } from '@/modules/sticker/lib/stale';
import { serialKeys } from '../keys';
import { isProofRejection } from '../lib/draft';
import { serialLabel } from '../lib/labels';
import { todayWib } from '../lib/locations';
import type { ProofPhotoRef } from '../lib/proof-source';
import {
  answersProblem,
  carryRecheckSeed,
  failNoteProblem,
  photosProblem,
  type QcVerdict,
  VERDICT_LABEL,
} from '../lib/qc-form';
import type { StampPreviewInput } from '../lib/stamp-preview';
import { useProofUploads } from '../lib/use-proof-uploads';
import { useSerialLocations } from '../lib/use-serial-locations';
import {
  discardProofPhotos,
  serialLookupManyQueryOptions,
  serialServiceLocationsQueryOptions,
  serialStickerOptionsQueryOptions,
  useActSerial,
} from '../queries';
import type { ActKind } from './act-buttons';
import { MessageField, RecheckStickerList, type RecheckStickerRow } from './act-fields';
import { ProofPhotoField } from './proof-photo-field';
import { choicesFor, RecheckBuField, useWritableBus } from './recheck-bu-field';
import { SerialLocationField } from './serial-location-field';

export interface ActDialogProps {
  serial: SerialDto;
  kind: ActKind;
  onClose: () => void;
}

const STALE_RELOAD_MESSAGE = `${STALE_SAVE_MESSAGE}. Halaman sudah dimuat ulang. Catatan Anda tetap ada; cek lagi lalu kirim ulang.`;
const PROOF_OWNER = 'recheck';
const UNIT_PHOTO_OWNER = 'unit-photos';
const actUnitPhotoSource = createImageFileSource({ key: 'serial-act-unit-photos' });

function ActUnitPhotoThumb({
  id,
  disabled,
  onRemove,
}: {
  id: string;
  disabled: boolean;
  onRemove: () => void;
}) {
  const { url, isLoading } = useFileUrl(id, 160);
  return (
    <div className="relative size-16 overflow-hidden rounded-md border bg-muted/30">
      {isLoading ? (
        <div className="size-full animate-pulse bg-muted" />
      ) : url ? (
        <img src={url} alt="Foto unit" className="size-full object-cover" />
      ) : (
        <span className="flex size-full items-center justify-center text-[10px] text-muted-foreground">
          Gagal
        </span>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={onRemove}
        aria-label="Hapus foto"
        className="absolute right-0.5 top-0.5 rounded bg-background/85 p-0.5 text-destructive-text shadow hover:bg-background"
      >
        <Trash2 className="size-3" aria-hidden="true" />
      </button>
    </div>
  );
}

/** Field yang galat servernya tampil di bawah field-nya sendiri. */
type FieldKey =
  | 'occurredOn'
  | 'message'
  | 'photoIds'
  | 'toLocationId'
  | 'stickerIds'
  | 'shipmentNote'
  | 'proofPhotoIds'
  | 'buId'
  | 'qcForm';
type FieldErrors = Partial<Record<FieldKey, string>>;

type Stage = ServiceDiagnosisStage | 'broken';

const STAGE_LABEL: Record<Stage, string> = {
  diagnosis: 'Diagnosis',
  repairing: 'Sedang diperbaiki',
  done: 'Selesai, kembalikan ke QC',
  broken: 'Rusak',
};

const RESULT_OPTIONS = [
  { value: 'pass', label: 'Lolos' },
  { value: 'fail', label: 'Tidak lolos' },
];

const TITLE: Record<ActKind, string> = {
  report: 'Lapor rusak',
  send: 'Kirim ke servis',
  receive: 'Terima unit',
  diagnosis: 'Diagnosis',
  recheck: 'Cek ulang',
  stickers: 'Tempel stiker',
  note: 'Tambah catatan',
};

/**
 * Pisahkan galat server: field yang tampil (`visible`) muncul di bawah field-nya, sisanya jadi pesan umum
 * (jalur galat yang sama dengan aksi lain).
 */
function splitError(
  caught: unknown,
  visible: readonly FieldKey[],
): { fields: FieldErrors; general: string | null } {
  if (caught instanceof ApiError && caught.fields) {
    const fields: FieldErrors = {};
    const rest: Record<string, string> = {};
    for (const [key, value] of Object.entries(caught.fields)) {
      if ((visible as readonly string[]).includes(key)) fields[key as FieldKey] = value;
      else rest[key] = value;
    }
    if (Object.keys(fields).length > 0) {
      const general =
        Object.keys(rest).length > 0
          ? describeError(new ApiError(caught.code, caught.message, caught.requestId, rest))
          : null;
      return { fields, general };
    }
  }
  return { fields: {}, general: describeError(caught) };
}

function descriptionOf(kind: ActKind, receivingAtQc: boolean, noOpenReport: boolean): string {
  switch (kind) {
    case 'report':
      return 'Buka laporan baru untuk Serial Number ini. Ceritakan masalahnya di catatan.';
    case 'send':
      return 'Unit dikirim ke tim servis dan berstatus Dalam pengiriman sampai servis menerimanya.';
    case 'receive':
      return receivingAtQc
        ? 'Konfirmasi unit sudah kembali di QC.'
        : 'Konfirmasi unit sudah sampai di servis.';
    case 'diagnosis':
      return 'Perbarui penanganan di servis. Unit yang belum ditandai diterima otomatis tercatat diterima.';
    case 'recheck':
      // Serial Lolos tidak punya laporan terbuka: hasil gagal MEMBUKA laporan baru (tabel transisi baris recheck).
      return noOpenReport
        ? 'Cek ulang unit ini. Kalau tidak lolos, laporan baru dibuka.'
        : 'Cek ulang unit ini. Kalau lolos, laporan ditutup; kalau tidak, laporan tetap terbuka.';
    case 'stickers':
      return 'Catat stiker yang baru ditempel pada unit ini. Status dan laporan tidak berubah.';
    default:
      return 'Tambahkan catatan ke riwayat Serial Number ini.';
  }
}

/**
 * Dialog aksi alur (dibuka dari header detail Serial/Laporan atau aksi baris daftar): catatan Markdown (gambar maks. `messageImagesMax`), tanggal kejadian, dan isian khas
 * tiap aksi (tujuan servis, tahap diagnosis, hasil cek ulang + stiker yang dicentang). Aksi yang dikirim mengikuti
 * tabel transisi (`resolveAction`, sumber yang sama dengan server), jadi dialog tidak menyimpan aturan sendiri.
 */
export function ActDialog({ serial, kind, onClose }: ActDialogProps) {
  const me = useMe();
  const queryClient = useQueryClient();
  const act = useActSerial();
  const actor = serialActorModules(me, serial.buId);
  const state = { status: serial.status, custody: serial.custody };
  const today = todayWib();

  const [message, setMessage] = useState('');
  const [occurredOn, setOccurredOn] = useState(today);
  // Status diagnosis sengaja dikosongkan: tim servis harus memilihnya dengan sadar (keputusan pemilik 2026-11-15).
  const [stage, setStage] = useState<Stage | ''>('');
  const [shipmentNote, setShipmentNote] = useState('');
  const [result, setResult] = useState<'pass' | 'fail'>('pass');
  const [toLocation, setToLocation] = useState({ id: '', label: '' });
  const [checked, setChecked] = useState<ReadonlySet<string>>(new Set());
  // Foto bukti QC (hanya Cek ulang): `draft` di server sampai Simpan menautkannya ke entri.
  const [proofPhotos, setProofPhotos] = useState<ProofPhotoRef[]>([]);
  // Unggah latar foto bukti milik dialog ini (pemilik form): menahan tombol kirim selama berjalan/gagal, dan ditutup
  // bersama dialog (unggahan dibatalkan, foto selesai yang belum terkirim dibuang).
  const proofCountRef = useRef(0);
  proofCountRef.current = proofPhotos.length;
  const proofUploads = useProofUploads({
    onAdd: (_owner, photo) => {
      if (proofCountRef.current >= SERIAL_PROOF_LIMITS.perEntryMax) return false;
      proofCountRef.current += 1;
      setProofPhotos((current) => [...current, photo]);
      return true;
    },
  });
  const ownProofUploads = proofUploads.forOwner(PROOF_OWNER);
  const proofUploadsBlocked = proofUploads.busy || proofUploads.hasFailed;
  // Lampiran foto unit terpisah untuk Lapor rusak & Diagnosis / Rusak (catatan tidak memuat gambar).
  const separateUnitPhotos = kind === 'report' || kind === 'diagnosis';
  const [unitPhotoIds, setUnitPhotoIds] = useState<string[]>([]);
  const [unitPickerOpen, setUnitPickerOpen] = useState(false);
  const [unitPhotoRejected, setUnitPhotoRejected] = useState<RejectedFile[]>([]);
  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const unitUploads = useBackgroundUploads({
    source: actUnitPhotoSource,
    concurrency: 2,
    onUploaded: (_owner, item) => {
      if (!mountedRef.current) return false;
      let accepted = false;
      setUnitPhotoIds((prev) => {
        if (prev.length >= SERIAL_REPORT_LIMITS.unitPhotosMax || prev.includes(item.id))
          return prev;
        accepted = true;
        return [...prev, item.id];
      });
      return accepted;
    },
  });
  const ownUnitUploads = unitUploads.forOwner(UNIT_PHOTO_OWNER);
  const unitPhotoRoom = Math.max(
    0,
    SERIAL_REPORT_LIMITS.unitPhotosMax -
      unitPhotoIds.length -
      ownUnitUploads.entries.filter((e) => e.phase !== 'failed').length,
  );
  // Gambar catatan yang masih diunggah: tombol kirim ditahan agar gambarnya tidak tertinggal.
  const [messageBusy, setMessageBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [confirming, setConfirming] = useState(false);
  // BU tujuan cek ulang lolos: bawaan BU saat ini (kosong di kiriman = BU saat ini).
  const [targetBu, setTargetBu] = useState({
    buId: serial.buId,
    buLabel: formatBuLabel({ code: serial.buCode, name: serial.buName }),
  });

  const serviceLocations = useQuery({
    ...serialServiceLocationsQueryOptions(),
    enabled: kind === 'send',
  });
  // Cek ulang: muat definisi Form QC aktif terbaru dan aturan wajib foto lewat `serials.lookupMany` (bukan
  // `serials.itemOptions`) agar Tipe nonaktif atau di luar cakupan BU item tetap memuat Form QC; dibekukan setelah
  // termuat supaya pemuatan ulang latar tidak menghapus ketikan pengguna.
  const serialLookup = useQuery({
    ...serialLookupManyQueryOptions([serial.serial]),
    enabled: kind === 'recheck' && serial.serial !== '',
  });
  const lookupMatch = serialLookup.data?.found.find(
    (entry) => entry.id === serial.id || entry.serial === serial.serial,
  );
  const recheckSeed = serial.qcResult ?? lookupMatch?.qcResult;
  const initialForm =
    kind === 'recheck' && lookupMatch?.qcForm
      ? {
          definition: lookupMatch.qcForm,
          proofMin: proofMinimumOf(lookupMatch),
          carried: recheckSeed ? carryRecheckSeed(recheckSeed, lookupMatch.qcForm.fields) : null,
        }
      : null;
  const [frozenForm, setFrozenForm] = useState<{
    definition: SerialItemQcFormDto;
    proofMin: number;
  } | null>(() =>
    initialForm ? { definition: initialForm.definition, proofMin: initialForm.proofMin } : null,
  );
  const [qcAnswers, setQcAnswers] = useState<QcAnswers>(() =>
    initialForm?.carried ? { ...initialForm.carried.answers } : {},
  );
  const [qcCarriedKeys, setQcCarriedKeys] = useState<ReadonlySet<string>>(() =>
    initialForm?.carried ? new Set(initialForm.carried.carriedKeys) : new Set(),
  );
  const [qcDroppedLabels, setQcDroppedLabels] = useState<string[]>(
    () => initialForm?.carried?.droppedLabels ?? [],
  );
  // Item berform: verdict menggantikan pilihan "Hasil cek ulang"; nilai bawaan "Lolos" (keputusan pemilik 2026-12-18).
  const [qcVerdict, setQcVerdict] = useState<QcVerdict>('pass');
  const [qcFailNote, setQcFailNote] = useState('');

  useEffect(() => {
    if (kind !== 'recheck' || frozenForm !== null || !lookupMatch?.qcForm) return;
    const definition = lookupMatch.qcForm;
    setFrozenForm({ definition, proofMin: proofMinimumOf(lookupMatch) });
    const seed = serial.qcResult ?? lookupMatch.qcResult;
    if (seed) {
      const carried = carryRecheckSeed(seed, definition.fields);
      setQcAnswers({ ...carried.answers });
      setQcCarriedKeys(new Set(carried.carriedKeys));
      setQcDroppedLabels(carried.droppedLabels);
    }
  }, [kind, frozenForm, lookupMatch, serial.qcResult]);

  const qcFormDef = kind === 'recheck' ? frozenForm?.definition : undefined;
  const proofMin = qcFormDef ? (frozenForm?.proofMin ?? 0) : 0;
  const itemLoading = kind === 'recheck' && frozenForm === null && serialLookup.isPending;
  const itemFailed = kind === 'recheck' && frozenForm === null && serialLookup.isError;
  const effectiveResult: 'pass' | 'fail' = qcFormDef ? qcVerdict : result;

  function setQcAnswer(key: string, value: string | string[]) {
    setQcCarriedKeys((current) => {
      if (!current.has(key)) return current;
      const next = new Set(current);
      next.delete(key);
      return next;
    });
    setQcAnswers((current) => {
      const next = { ...current };
      if (value === '' || (Array.isArray(value) && value.length === 0)) delete next[key];
      else next[key] = value;
      return next;
    });
  }

  const { locations: activeLocations } = useSerialLocations();
  // Stiker yang berlaku mengikuti BU tujuan (hasil lolos boleh memindahkan BU).
  const stickerBuId =
    kind === 'recheck' && effectiveResult === 'pass' ? targetBu.buId : serial.buId;
  const withStickers = kind === 'recheck' || kind === 'stickers';
  const stickerOptions = useQuery({
    ...serialStickerOptionsQueryOptions(serial.itemId, stickerBuId, serial.id),
    enabled: withStickers && stickerBuId !== '',
  });
  const { bus, loading: busLoading } = useWritableBus(kind === 'recheck');

  // Aksi tabel transisi yang dipilih dialog ini.
  const hasRecheckRow = availableActions(state, actor).some((row) => row.action === 'recheck');
  const canDeclareBroken = 'row' in resolveAction('declare_broken', state, actor);
  const action: SerialAction =
    kind === 'report'
      ? 'report_failure'
      : kind === 'diagnosis'
        ? stage === 'broken'
          ? 'declare_broken'
          : 'service_diagnosis'
        : kind === 'recheck'
          ? hasRecheckRow
            ? 'recheck'
            : effectiveResult === 'pass'
              ? 'recheck_pass'
              : 'recheck_fail'
          : kind === 'stickers'
            ? 'apply_stickers'
            : kind;
  const resolved = resolveAction(
    action,
    state,
    actor,
    kind === 'recheck' ? effectiveResult : undefined,
    action === 'service_diagnosis' && stage !== '' && stage !== 'broken' ? stage : undefined,
  );
  const messageRequired = 'row' in resolved && resolved.row.required.includes('message');
  // Pindah BU hanya pada hasil lolos (`recheck` lolos dan `recheck_pass`); gagal tak menerima `buId`.
  const showBuField = kind === 'recheck' && effectiveResult === 'pass';
  const buChoices = useMemo(
    () =>
      choicesFor(
        recheckBuCandidates({
          currentBuId: serial.buId,
          involvedBuIds: serial.buHistory.map((entry) => entry.buId),
          writableBuIds: bus ? bus.map((bu) => bu.id) : [serial.buId],
        }),
        bus,
        [{ id: serial.buId, code: serial.buCode, name: serial.buName }],
      ),
    [serial.buId, serial.buCode, serial.buName, serial.buHistory, bus],
  );

  // Tujuan Kirim ke servis: field hanya bila konfigurasi servis punya lebih dari satu lokasi aktif.
  const serviceList = serviceLocations.data?.locations ?? [];
  const needsServiceChoice = kind === 'send' && serviceList.length > 1;
  const onlyService = kind === 'send' && serviceList.length === 1 ? serviceList[0] : undefined;
  // Terima (QC): field lokasi hanya bila lokasi QC asal (tujuan pengiriman) sudah tidak aktif.
  const isReceiveAtQc = kind === 'receive' && serial.status === 'recheck';
  const originInactive =
    isReceiveAtQc &&
    serial.transitToLocationId !== null &&
    activeLocations.length > 0 &&
    !activeLocations.some((location) => location.id === serial.transitToLocationId);
  const needsQcLocation =
    originInactive || (isReceiveAtQc && fieldErrors.toLocationId !== undefined);
  const showLocationField = needsServiceChoice || needsQcLocation;
  const locationRequired = needsServiceChoice || originInactive;

  const minDate =
    serial.custody === 'transit' &&
    serial.transitOn !== null &&
    (kind === 'receive' || kind === 'diagnosis' || kind === 'recheck')
      ? serial.transitOn
      : undefined;
  const tooManyImages =
    !separateUnitPhotos && extractFileRefs(message).length > SERIAL_LIMITS.messageImagesMax;
  const clientErrors: FieldErrors = {
    ...(tooManyImages
      ? { message: `Maksimal ${SERIAL_LIMITS.messageImagesMax} gambar per catatan` }
      : {}),
    ...(occurredOn > today ? { occurredOn: 'Tanggal tidak boleh di masa depan' } : {}),
    ...(minDate !== undefined && occurredOn !== '' && occurredOn < minDate
      ? { occurredOn: 'Tanggal tidak boleh sebelum tanggal kirim' }
      : {}),
  };
  const errorOf = (key: FieldKey) => clientErrors[key] ?? fieldErrors[key];

  const qcAnswersErr = qcFormDef ? answersProblem(qcFormDef.fields, qcAnswers) : null;
  const qcProofErr = qcFormDef && proofMin > 0 ? photosProblem(proofMin, proofPhotos.length) : null;
  const qcFailNoteErr = qcFormDef ? failNoteProblem(qcVerdict, qcFailNote) : null;
  const qcProblem = qcAnswersErr ?? qcProofErr ?? qcFailNoteErr;
  const hideMessageField = qcFormDef !== undefined && qcVerdict === 'fail';

  const submitDisabled =
    act.isPending ||
    // Foto bukti belum beres: masih diunggah atau gagal (diulang atau dibuang dulu).
    proofUploadsBlocked ||
    (separateUnitPhotos && ownUnitUploads.blocking) ||
    messageBusy ||
    // Cek ulang: tunggu aturan Tipe (apakah berform / wajib foto) sebelum mengizinkan simpan.
    itemLoading ||
    itemFailed ||
    // Kirim: pilihan lokasi servis belum dimuat (field-nya baru tampil bila ada lebih dari satu).
    (kind === 'send' && serviceLocations.isPending) ||
    (!qcFormDef && messageRequired && message.trim() === '') ||
    qcProblem !== null ||
    // Diagnosis: status wajib dipilih (tidak ada nilai bawaan).
    (kind === 'diagnosis' && stage === '') ||
    // Tempel stiker: minimal satu stiker dicentang.
    (kind === 'stickers' && checked.size === 0) ||
    occurredOn === '' ||
    (locationRequired && toLocation.id === '') ||
    (showBuField && targetBu.buId === '') ||
    Object.keys(clientErrors).length > 0;

  // Pratinjau cap di kamera foto (Cek ulang): lokasi = tempat cek ulang dilakukan (tujuan pengiriman bila unit masih
  // dalam perjalanan, selain itu lokasi serial), sama dengan yang dipakai cap resmi server.
  const stampLocation = serial.transitToLocationName ?? serial.locationName;
  const stampSerial = serialLabel(serial);
  const recheckStamp = useMemo<StampPreviewInput | undefined>(
    () =>
      stampLocation === ''
        ? undefined
        : {
            serial: stampSerial,
            itemLabel: serial.itemLabel,
            buLabel: serial.buCode,
            locationLabel: stampLocation,
            actorName: me.name,
            actorTeam: 'QC',
          },
    [stampSerial, serial.itemLabel, serial.buCode, stampLocation, me.name],
  );

  const stickerRows: RecheckStickerRow[] = withStickers
    ? [
        ...serial.stickers.map((sticker) => ({
          stickerId: sticker.stickerId,
          name: sticker.name,
          qty: sticker.qty,
          inactive: sticker.stickerStatus === 'inactive',
        })),
        ...(stickerOptions.data?.stickers ?? [])
          .filter((sticker) => !serial.stickers.some((entry) => entry.stickerId === sticker.id))
          .map((sticker) => ({
            stickerId: sticker.id,
            name: sticker.name,
            qty: 0,
            inactive: false,
          })),
      ]
    : [];

  function buildInput(): SerialActInput {
    const qcFormPart = qcFormDef
      ? {
          qcForm: {
            versionId: qcFormDef.versionId,
            answers: qcAnswers,
            verdict: qcVerdict,
            failNote: qcVerdict === 'fail' ? qcFailNote.trim() : '',
          },
        }
      : {};
    const effectiveMessage = qcFormDef && qcVerdict === 'fail' ? qcFailNote.trim() : message;
    const common = {
      id: serial.id,
      expectedUpdatedAt: serial.updatedAt,
      occurredOn,
      message: effectiveMessage,
    };
    const stickerIds = stickerRows
      .map((row) => row.stickerId)
      .filter((stickerId) => checked.has(stickerId));
    const stickerPart = stickerIds.length > 0 ? { stickerIds } : {};
    const proofPart =
      proofPhotos.length > 0 ? { proofPhotoIds: proofPhotos.map((photo) => photo.id) } : {};
    const shipmentPart = shipmentNote.trim() !== '' ? { shipmentNote: shipmentNote.trim() } : {};
    // `buId` kosong = BU saat ini: hanya dikirim bila BU tujuan berbeda.
    const buPart =
      targetBu.buId !== '' && targetBu.buId !== serial.buId ? { buId: targetBu.buId } : {};
    const locationPart =
      toLocation.id !== '' && showLocationField ? { toLocationId: toLocation.id } : {};
    const unitPhotoPart = unitPhotoIds.length > 0 ? { photoIds: unitPhotoIds } : {};
    switch (action) {
      case 'send':
        return { ...common, action, ...locationPart, ...shipmentPart };
      case 'receive':
        return { ...common, action, ...locationPart };
      case 'service_diagnosis':
        // `broken` memakai aksi `declare_broken` dan kosong tak dapat dikirim (tombol nonaktif); cadangan demi tipe.
        return {
          ...common,
          action,
          stage: stage === '' || stage === 'broken' ? 'diagnosis' : stage,
          ...unitPhotoPart,
        };
      case 'recheck':
        return {
          ...common,
          action,
          result: effectiveResult,
          ...stickerPart,
          ...proofPart,
          ...qcFormPart,
          ...(effectiveResult === 'pass' ? buPart : {}),
        };
      case 'recheck_pass':
        return { ...common, action, ...stickerPart, ...proofPart, ...qcFormPart, ...buPart };
      case 'recheck_fail':
        return { ...common, action, ...stickerPart, ...proofPart, ...qcFormPart };
      case 'apply_stickers':
        // Tombol kirim nonaktif tanpa centang; `stickerIds` wajib di tipe, jadi daftar kosong tak pernah terkirim.
        return { ...common, action, stickerIds };
      case 'declare_broken':
      case 'report_failure':
        return { ...common, action, ...unitPhotoPart };
      default:
        return { ...common, action: 'note' };
    }
  }

  async function submit() {
    setError(null);
    setFieldErrors({});
    try {
      await act.mutateAsync(buildInput());
      toast.success(kind === 'stickers' ? 'Stiker ditempel' : 'Update disimpan');
      // Foto sudah tertaut ke entri: tidak dibuang.
      onClose();
    } catch (caught) {
      if (isStaleSaveError(caught)) {
        setError(STALE_RELOAD_MESSAGE);
        // Kepala DAN riwayat dimuat ulang: entri orang lain yang membuat versi usang harus terlihat.
        void queryClient.invalidateQueries({ queryKey: serialKeys.one(serial.id) });
        void queryClient.invalidateQueries({ queryKey: serialKeys.history(serial.id) });
        return;
      }
      const visible: FieldKey[] = ['occurredOn', 'message'];
      if (separateUnitPhotos) visible.push('photoIds');
      if (kind === 'send' || kind === 'receive') visible.push('toLocationId');
      if (kind === 'send') visible.push('shipmentNote');
      if (kind === 'recheck') visible.push('stickerIds', 'proofPhotoIds', 'buId', 'qcForm');
      if (kind === 'stickers') visible.push('stickerIds');
      const split = splitError(caught, visible);
      setFieldErrors(split.fields);
      setError(split.general);
      // Foto yang ditolak server (kedaluwarsa, milik orang lain, atau sudah dipakai) tak berguna lagi: unggah ulang.
      if (isProofRejection(split.fields.proofPhotoIds ?? '')) setProofPhotos([]);
    }
  }

  // Menutup tanpa menyimpan: foto draft yang sudah diunggah dibuang (upaya terbaik; sisanya disapu penjadwal).
  function cancel() {
    if (act.isPending) return;
    proofUploads.cancelOwner(PROOF_OWNER);
    unitUploads.cancelOwner(UNIT_PHOTO_OWNER);
    void discardProofPhotos(proofPhotos.map((photo) => photo.id));
    onClose();
  }

  const declaring = action === 'declare_broken';
  const submitLabel =
    kind === 'report'
      ? 'Lapor rusak'
      : kind === 'send'
        ? 'Kirim ke servis'
        : kind === 'receive'
          ? 'Terima'
          : kind === 'diagnosis'
            ? declaring
              ? 'Nyatakan rusak'
              : 'Simpan diagnosis'
            : kind === 'recheck'
              ? 'Simpan cek ulang'
              : kind === 'stickers'
                ? 'Tempel stiker'
                : 'Kirim catatan';
  const receiveTarget = serial.transitToLocationName ?? serial.locationName;

  return (
    <Dialog open onOpenChange={(open) => !open && cancel()}>
      <DialogContent size="full-on-phone" className={qcFormDef ? 'sm:max-w-2xl' : undefined}>
        <DialogHeader>
          <DialogTitle>{TITLE[kind]}</DialogTitle>
          <DialogDescription>{descriptionOf(kind, isReceiveAtQc, hasRecheckRow)}</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="act-date" required>
              Tanggal
            </Label>
            <Input
              id="act-date"
              aria-required="true"
              type="date"
              max={today}
              {...(minDate !== undefined ? { min: minDate } : {})}
              value={occurredOn}
              aria-invalid={errorOf('occurredOn') ? true : undefined}
              onChange={(event) => setOccurredOn(event.target.value)}
            />
            <FieldError errors={[errorOf('occurredOn')]} />
          </div>
          {onlyService ? (
            <p className="text-sm">
              Dikirim ke <span className="font-medium">{onlyService.name}</span>.
            </p>
          ) : null}
          {kind === 'receive' && !showLocationField ? (
            <p className="text-sm">
              Diterima di <span className="font-medium">{receiveTarget}</span>
              {isReceiveAtQc
                ? ', lokasi QC saat unit dilaporkan.'
                : '. Lokasi Serial Number pindah ke sana setelah diterima.'}
            </p>
          ) : null}
          {showLocationField ? (
            <div className="space-y-1.5">
              <SerialLocationField
                id="act-to-location"
                required
                label={needsServiceChoice ? 'Lokasi servis' : 'Lokasi penerimaan'}
                placeholder={needsServiceChoice ? 'Pilih lokasi servis…' : 'Pilih lokasi…'}
                value={toLocation.id}
                valueLabel={toLocation.label}
                onChange={(id, label) => setToLocation({ id, label })}
                error={errorOf('toLocationId')}
                {...(needsServiceChoice ? { locations: serviceList } : {})}
              />
              {needsQcLocation ? (
                <p className="text-xs text-muted-foreground">
                  Lokasi QC asal sudah tidak aktif, jadi pilih lokasi aktif lain untuk menerima
                  unit.
                </p>
              ) : null}
            </div>
          ) : null}
          {kind === 'send' ? (
            <div className="space-y-1.5">
              <Label htmlFor="act-shipment-note">Catatan pengiriman (opsional)</Label>
              <Input
                id="act-shipment-note"
                value={shipmentNote}
                maxLength={SERIAL_LIMITS.shipmentNoteMax}
                placeholder="Kurir, nomor resi, atau nama karyawan pengantar"
                aria-invalid={errorOf('shipmentNote') ? true : undefined}
                disabled={act.isPending}
                onChange={(event) => setShipmentNote(event.target.value.replace(/[\r\n]+/g, ' '))}
              />
              <FieldError errors={[errorOf('shipmentNote')]} />
            </div>
          ) : null}
          {kind === 'diagnosis' ? (
            <div className="space-y-1.5">
              <Select
                id="act-stage"
                label="Status"
                placeholder="Pilih status…"
                value={stage}
                options={(canDeclareBroken
                  ? (['diagnosis', 'repairing', 'done', 'broken'] as const)
                  : (['diagnosis', 'repairing', 'done'] as const)
                ).map((value) => ({ value, label: STAGE_LABEL[value] }))}
                onValueChange={(next) => setStage(next as Stage)}
              />
              {stage === 'done' ? (
                <p className="text-xs text-muted-foreground">
                  Unit dikirim kembali ke lokasi QC asal untuk dicek ulang.
                </p>
              ) : null}
              {declaring ? (
                <p
                  role="status"
                  className="rounded-md border border-destructive/40 bg-destructive/10 p-2 text-xs"
                >
                  Status Rusak bersifat final dan tidak bisa dibuka lagi. Email dikirim ke penerima
                  peringatan, berisi catatan ini dan tautan baca-saja ke laporan. Catatan wajib
                  diisi.
                </p>
              ) : null}
            </div>
          ) : null}
          {kind === 'recheck' ? (
            <>
              {itemLoading ? (
                <p role="status" className="text-sm text-muted-foreground">
                  Memuat detail tipe dan Form QC…
                </p>
              ) : null}
              {itemFailed ? (
                <Alert color="destructive">
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>{describeError(serialLookup.error)}</span>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      color="destructive"
                      onClick={() => void serialLookup.refetch()}
                    >
                      Coba lagi
                    </Button>
                  </AlertDescription>
                </Alert>
              ) : null}
              {qcFormDef ? (
                <section aria-label="Form QC" className="space-y-4 rounded-xl border p-4">
                  <div className="space-y-1">
                    <h3 className="text-sm font-semibold">
                      Form QC: {qcFormDef.name}{' '}
                      <span className="font-normal text-muted-foreground">
                        · versi {qcFormDef.version}
                      </span>
                    </h3>
                    {serial.serial2 ? (
                      <p className="text-xs text-muted-foreground">
                        Tipe pair: satu form untuk satu pasangan ({serialLabel(serial)}).
                      </p>
                    ) : null}
                  </div>
                  {qcDroppedLabels.length > 0 ? (
                    <Alert color="info">
                      <AlertDescription>
                        Sebagian isian dari cek terakhir tidak terbawa karena form berubah:{' '}
                        {qcDroppedLabels.join(', ')}.
                      </AlertDescription>
                    </Alert>
                  ) : null}
                  {qcFormDef.fields.length === 0 ? (
                    <p className="text-sm text-muted-foreground">Form ini belum punya isian.</p>
                  ) : (
                    qcFormDef.fields.map((field) => (
                      <QcFieldInput
                        key={field.key}
                        field={field}
                        value={qcAnswers[field.key]}
                        carried={qcCarriedKeys.has(field.key)}
                        disabled={act.isPending}
                        idPrefix="act-qc"
                        onChange={(value) => setQcAnswer(field.key, value)}
                      />
                    ))
                  )}
                </section>
              ) : (
                <Select
                  id="act-result"
                  label="Hasil cek ulang"
                  value={result}
                  options={RESULT_OPTIONS}
                  onValueChange={(next) => setResult(next === 'fail' ? 'fail' : 'pass')}
                />
              )}
              {!qcFormDef && showBuField ? (
                <div className="space-y-1.5">
                  <RecheckBuField
                    id="act-bu"
                    required
                    label="Business Unit"
                    choices={buChoices}
                    value={targetBu}
                    loading={bus === null && busLoading}
                    disabled={act.isPending}
                    error={errorOf('buId')}
                    onChange={setTargetBu}
                  />
                  <p className="text-xs text-muted-foreground">
                    Bawaannya BU saat ini (
                    {formatBuLabel({ code: serial.buCode, name: serial.buName })}). Pilih BU lain
                    untuk sekalian memindahkan serial ini; BU yang pernah ditinggalkan tidak bisa
                    dipilih lagi.
                  </p>
                </div>
              ) : null}
              <RecheckStickerList
                rows={stickerRows}
                checked={checked}
                onToggle={(stickerId, on) => {
                  const next = new Set(checked);
                  if (on) next.add(stickerId);
                  else next.delete(stickerId);
                  setChecked(next);
                }}
                error={errorOf('stickerIds')}
                disabled={act.isPending}
              />
              {!qcFormDef ? <FieldError errors={[errorOf('qcForm')]} /> : null}
            </>
          ) : null}
          {kind === 'stickers' ? (
            stickerOptions.isPending ? (
              <p className="text-sm text-muted-foreground">Memuat stiker…</p>
            ) : stickerOptions.isError ? (
              <p role="alert" className="text-sm text-destructive-text">
                {describeError(stickerOptions.error)}
              </p>
            ) : stickerRows.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Tidak ada stiker yang berlaku bagi item ini.
              </p>
            ) : (
              <RecheckStickerList
                rows={stickerRows}
                checked={checked}
                legend="Stiker yang ditempel"
                description="Centang stiker yang baru ditempel pada unit ini. Tiap centang menambah satu stiker dan memotong stok satu di lokasi unit ini."
                onToggle={(stickerId, on) => {
                  const next = new Set(checked);
                  if (on) next.add(stickerId);
                  else next.delete(stickerId);
                  setChecked(next);
                }}
                error={errorOf('stickerIds')}
                disabled={act.isPending}
              />
            )
          ) : null}
          {kind === 'recheck' ? (
            <div className="space-y-1.5">
              <Label id="act-proof-label" required={proofMin > 0}>
                {proofMin > 0 ? `Bukti foto (minimal ${proofMin})` : 'Bukti foto (opsional)'}
              </Label>
              <ProofPhotoField
                value={proofPhotos}
                uploads={ownProofUploads}
                max={SERIAL_PROOF_LIMITS.perEntryMax}
                disabled={act.isPending}
                stamp={recheckStamp}
                onChange={setProofPhotos}
              />
              <p className="text-xs text-muted-foreground">
                Foto otomatis diberi cap (serial, tipe, lokasi, waktu simpan) dan tidak bisa diubah
                atau dihapus setelah disimpan.
              </p>
              <FieldError errors={[errorOf('proofPhotoIds')]} />
            </div>
          ) : null}
          {qcFormDef ? (
            <>
              <div className="space-y-3 rounded-xl border p-4">
                <div className="space-y-1">
                  <p className="text-sm font-semibold">Hasil pemeriksaan</p>
                  <p className="text-xs text-muted-foreground">
                    Hasil ini tidak otomatis mengikuti jawaban form; penguji yang memutuskan.
                  </p>
                </div>
                <div className="flex gap-2">
                  <Button
                    type="button"
                    color="success"
                    variant={qcVerdict === 'pass' ? 'solid' : 'outline'}
                    aria-pressed={qcVerdict === 'pass'}
                    disabled={act.isPending}
                    onClick={() => setQcVerdict('pass')}
                  >
                    <Check aria-hidden="true" /> {VERDICT_LABEL.pass}
                  </Button>
                  <Button
                    type="button"
                    color="destructive"
                    variant={qcVerdict === 'fail' ? 'solid' : 'outline'}
                    aria-pressed={qcVerdict === 'fail'}
                    disabled={act.isPending}
                    onClick={() => setQcVerdict('fail')}
                  >
                    <X aria-hidden="true" /> {VERDICT_LABEL.fail}
                  </Button>
                </div>
                {qcVerdict === 'fail' ? (
                  <div className="space-y-1.5">
                    <Label htmlFor="act-qc-fail-note" required>
                      Catatan tidak lolos
                    </Label>
                    <Textarea
                      id="act-qc-fail-note"
                      rows={3}
                      value={qcFailNote}
                      maxLength={QC_FORM_LIMITS.failNoteMax}
                      aria-required="true"
                      aria-invalid={errorOf('message') || errorOf('qcForm') ? true : undefined}
                      disabled={act.isPending}
                      onChange={(event) => setQcFailNote(event.target.value)}
                    />
                    <FieldError errors={[errorOf('message')]} />
                  </div>
                ) : null}
                <FieldError errors={[errorOf('qcForm')]} />
              </div>
              {showBuField ? (
                <div className="space-y-1.5">
                  <RecheckBuField
                    id="act-bu"
                    required
                    label="Business Unit"
                    choices={buChoices}
                    value={targetBu}
                    loading={bus === null && busLoading}
                    disabled={act.isPending}
                    error={errorOf('buId')}
                    onChange={setTargetBu}
                  />
                  <p className="text-xs text-muted-foreground">
                    Bawaannya BU saat ini (
                    {formatBuLabel({ code: serial.buCode, name: serial.buName })}). Pilih BU lain
                    untuk sekalian memindahkan serial ini; BU yang pernah ditinggalkan tidak bisa
                    dipilih lagi.
                  </p>
                </div>
              ) : null}
            </>
          ) : null}
          {!hideMessageField ? (
            <MessageField
              id="act-message"
              required={messageRequired}
              allowImages={!separateUnitPhotos}
              value={message}
              onChange={setMessage}
              error={errorOf('message')}
              disabled={act.isPending}
              onBusyChange={setMessageBusy}
            />
          ) : null}
          {separateUnitPhotos ? (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label id="act-unit-photos-label">
                  Foto lampiran (opsional, {unitPhotoIds.length}/
                  {SERIAL_REPORT_LIMITS.unitPhotosMax})
                </Label>
                <Button
                  type="button"
                  size="sm"
                  color="secondary"
                  variant="outline"
                  disabled={act.isPending || unitPhotoRoom <= 0}
                  onClick={() => setUnitPickerOpen(true)}
                >
                  <ImagePlus className="mr-1.5 size-4" aria-hidden="true" />
                  Lampirkan foto
                </Button>
              </div>
              {unitPhotoIds.length > 0 ? (
                <div className="flex flex-wrap gap-2">
                  {unitPhotoIds.map((id) => (
                    <ActUnitPhotoThumb
                      key={id}
                      id={id}
                      disabled={act.isPending}
                      onRemove={() => setUnitPhotoIds((prev) => prev.filter((x) => x !== id))}
                    />
                  ))}
                </div>
              ) : null}
              <RejectedList items={unitPhotoRejected} onClear={() => setUnitPhotoRejected([])} />
              <AttachmentView
                items={[]}
                pending={ownUnitUploads.entries}
                layout="list"
                label="foto lampiran"
                onRetry={ownUnitUploads.retry}
                onCancel={ownUnitUploads.remove}
              />
              <FieldError errors={[errorOf('photoIds')]} />
            </div>
          ) : null}
          {error ? (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          ) : null}
          {proofUploadsBlocked ? (
            <p role="status" className="text-xs text-muted-foreground">
              {ownProofUploads.entries.length} foto masih diunggah atau gagal; selesaikan, ulangi,
              atau buang dulu sebelum menyimpan.
            </p>
          ) : qcFormDef && qcProblem !== null ? (
            <p role="status" className="text-xs text-warning-text">
              {qcProblem}
            </p>
          ) : null}
        </div>
        <DialogFooter>
          <Button
            type="button"
            variant="outline"
            color="primary"
            disabled={act.isPending}
            onClick={cancel}
          >
            Batal
          </Button>
          <Button
            type="button"
            variant={declaring || kind === 'report' ? 'soft' : 'solid'}
            color={declaring || kind === 'report' ? 'destructive' : 'primary'}
            disabled={submitDisabled}
            onClick={() => (declaring ? setConfirming(true) : void submit())}
          >
            {act.isPending ? <BusyLabel>Menyimpan…</BusyLabel> : submitLabel}
          </Button>
        </DialogFooter>
      </DialogContent>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Nyatakan Serial Number ini rusak?</AlertDialogTitle>
            <AlertDialogDescription>
              Serial Number ini ditandai Rusak dan laporannya ditutup. Email dikirim ke penerima.
              Status Rusak final dan tidak bisa dibuka lagi.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Batal</AlertDialogCancel>
            <AlertDialogAction
              variant="soft"
              color="destructive"
              onClick={() => {
                setConfirming(false);
                void submit();
              }}
            >
              Ya, nyatakan rusak
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {separateUnitPhotos && unitPickerOpen ? (
        <FileDialog
          open
          onOpenChange={setUnitPickerOpen}
          source={actUnitPhotoSource}
          mode="multiple"
          accept={['image']}
          maxBytes={MAX_IMAGE_BYTES}
          maxFiles={Math.max(1, unitPhotoRoom)}
          showLibrary={false}
          hideNames
          title="Lampirkan foto"
          confirmLabel="Unggah"
          onConfirm={(result) => {
            setUnitPhotoRejected([]);
            ownUnitUploads.add(result.files);
          }}
        />
      ) : null}
    </Dialog>
  );
}
