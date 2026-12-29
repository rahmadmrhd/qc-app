import { formatBuLabel } from '@shared/business-units';
import type { SerialItemQcFormDto } from '@shared/contract';
import { MAX_IMAGE_BYTES } from '@shared/files';
import {
  isIsoDate,
  normalizeSerial,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  type SerialRecordMode,
  serialProblem,
} from '@shared/serials';
import { useQuery } from '@tanstack/react-query';
import { Camera } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AttachmentView,
  FileDialog,
  FileDropZone,
  type RejectedFile,
} from '@/components/file-dialog';
import { Select } from '@/components/select';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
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
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import {
  existingProblem,
  type StagingRow,
  type StagingSticker,
  storedDifferences,
  unitHasTwo,
} from '../lib/draft';
import { serialLabel } from '../lib/labels';
import { type ProofPhotoRef, proofSource } from '../lib/proof-source';
import type { QcVerdict, StagingQcForm } from '../lib/qc-form';
import type { StampPreviewInput } from '../lib/stamp-preview';
import type { ProofSession } from '../lib/use-proof-uploads';
import { discardProofPhotos, serialItemsByIdQueryOptions } from '../queries';
import { firstArrivalMessage, useArrivalGateToast } from './arrival-gate-alert';
import { ClearSerial2Dialog } from './clear-serial2-dialog';
import { ItemBuField, type ItemBuValue } from './item-bu-field';
import { proofAttachmentItems } from './proof-photo-field';
import { QcFormBadge } from './qc-form-badge';
import { QcFormDialog } from './qc-form-dialog';
import { choicesFor, useWritableBus } from './recheck-bu-field';
import { FAIL_REPORT_HINT, RowVerdictControl } from './row-verdict';
import { SerialLocationField } from './serial-location-field';
import { SerialNoteField } from './serial-note-field';
import { proofCameraStamp } from './stamp-preview';
import { defaultStickerChoice, StickerChecklist, useApplicableStickers } from './sticker-checklist';

export interface RowEditResult {
  serial: string;
  /** Nomor ke-2 unit berpasangan ('' = belum diisi); tidak ada bila item bernomor satu. */
  serial2?: string;
  item: ItemBuValue;
  location: { id: string; label: string };
  testDate: string;
  sample: boolean;
  note: string;
  /** Mode Catat baris (`new`/`recheck`). */
  mode: SerialRecordMode;
  /** `null` = bawaan semua yang berlaku (belum termuat). */
  stickers: StagingSticker[] | null;
  proofPhotos: ProofPhotoRef[];
  /** Hasil Form QC baris ini setelah diubah; tiada = baris tanpa form (atau Tipe berganti ke Tipe tanpa form). */
  qcForm?: StagingQcForm;
  /** Tipe terpilih mewajibkan Form QC. */
  qcFormRequired?: boolean;
  /** Hasil baris tanpa Form QC (`fail` = laporan rusak saat Simpan; Lolos = bawaan). */
  verdict?: QcVerdict;
  failNote?: string;
}

export interface RowEditDialogProps {
  row: StagingRow;
  /**
   * Serial baru (ternormalisasi, dan nomor ke-2 bila unit berpasangan); mengembalikan pesan galat bila ditolak (mis.
   * sudah ada di tabel).
   */
  checkSerial(serial: string, serial2?: string): string | null;
  onClose(): void;
  /**
   * `accept` dipanggil tepat sebelum hasil ditulis ke baris (foto yang dibuang baru dihapus di situ); `false` = dialog
   * sudah ditutup, jangan tulis apa pun.
   */
  onApply(result: RowEditResult, accept: () => boolean): void;
  /** Antrean unggah bersama milik halaman; foto baru dialog ini memakai pemilik sendiri dan baru menempel saat Terapkan. */
  proof: ProofSession;
  /** Tampilkan pratinjau cap di kamera foto. */
  showStamp?: boolean;
  /** Definisi Form QC terbaru milik Tipe baris (sudah dimuat halaman); menghindari permintaan ulang. */
  qcDefinition?: SerialItemQcFormDto | undefined;
}

/**
 * Dialog "Ubah baris": semua kolom satu baris dalam satu kolom form (serial, item dan BU, lokasi, tanggal uji, sample,
 * catatan, stiker, foto). Dibuka dari kartu (ponsel) atau tombol Detail (tabel). Perubahan baru berlaku saat
 * "Terapkan"; foto yang ditambahkan lalu dibatalkan dibuang di server, dan foto lama yang dibuang baru dihapus di server
 * saat "Terapkan" (jadi Batal tidak meninggalkan baris dengan rujukan foto yang sudah hilang).
 */
export function RowEditDialog({
  row,
  checkSerial,
  onClose,
  onApply,
  proof,
  showStamp = false,
  qcDefinition,
}: RowEditDialogProps) {
  const [serial, setSerial] = useState(row.serial);
  const [serial2, setSerial2] = useState(row.serial2 ?? '');
  // Serial hasil inject Country Lock berasal dari perangkat: tidak dapat diubah.
  const serialLocked = row.source === 'countrylock';
  const [serialError, setSerialError] = useState<string | null>(null);
  const [serial2Error, setSerial2Error] = useState<string | null>(null);
  const [pendingItem, setPendingItem] = useState<ItemBuValue | null>(null);
  // Item berpasangan yang baru saja dikosongkan pilihannya (SN 2 terisi masih tersimpan, field-nya tersembunyi).
  const pairBeforeClear = useRef(false);
  const [item, setItem] = useState<ItemBuValue>({
    itemId: row.itemId,
    itemLabel: row.itemLabel,
    buId: row.buId,
    buLabel: row.buLabel,
    proofMin: row.proofMin ?? 0,
    ...(row.serialCount === 2 ? { serialCount: 2 as const } : {}),
  });
  const [location, setLocation] = useState({ id: row.locationId, label: row.locationLabel });
  const [testDate, setTestDate] = useState(row.testDate);
  const [sample, setSample] = useState(row.sample);
  const [note, setNote] = useState(row.note);
  // Hasil Form QC baris (Tipe berform): jawaban diubah lewat dialog Form QC; Tipe diganti = hasil lama dibuang.
  const [qcForm, setQcForm] = useState<StagingQcForm | null>(row.qcForm ?? null);
  const [needsFormRefill, setNeedsFormRefill] = useState(row.needsFormRefill === true);
  const [qcOpen, setQcOpen] = useState(false);
  // Hasil baris TANPA Form QC (tombol Lolos/Tidak lolos); baris berform memakai `qcForm.verdict` (sumber tunggal).
  const [rowResult, setRowResult] = useState<{ verdict: QcVerdict; failNote: string }>({
    verdict: row.verdict ?? 'pass',
    failNote: row.failNote ?? '',
  });
  const effectiveVerdict: QcVerdict = qcForm ? qcForm.verdict : rowResult.verdict;
  const [mode, setMode] = useState<SerialRecordMode>(row.mode ?? 'new');
  // Baris Cek ulang atas unit tercatat: BU dibatasi, serial dari catatan; isian lain menimpa data tersimpan.
  const existing = mode === 'recheck' ? row.existing : undefined;
  // Cek ulang Tidak lolos tidak memindahkan BU: BU terkunci di BU serial saat ini dan stiker mengikuti BU itu.
  const recheckFailLock = existing !== undefined && effectiveVerdict === 'fail';
  const effectiveBuId = recheckFailLock ? existing.buId : item.buId;
  const effectiveBuLabel = recheckFailLock
    ? formatBuLabel({ code: existing.buCode, name: existing.buName })
    : item.buLabel;
  // Jumlah per stiker yang tercentang; stiker yang tak ada di peta = tak dicentang.
  const [chosen, setChosen] = useState<Map<string, number> | null>(() =>
    row.stickers === null ? null : new Map(row.stickers.map((s) => [s.stickerId, s.qty])),
  );
  const { options, state, loaded } = useApplicableStickers(
    item.itemId,
    effectiveBuId,
    // Item catatan boleh nonaktif/tak terlihat: daftar stikernya lewat jalur cek ulang (`serialId`).
    existing?.itemId === item.itemId ? existing.id : undefined,
  );
  const { bus } = useWritableBus();
  const buChoices = useMemo(
    () =>
      existing
        ? choicesFor(existing.recheckBuIds, bus, [
            { id: existing.buId, code: existing.buCode, name: existing.buName },
          ])
        : [],
    [existing, bus],
  );
  const blocked = existingProblem({ ...row, mode });
  const differences = storedDifferences({
    ...row,
    mode,
    itemId: item.itemId,
    buId: effectiveBuId,
    locationId: location.id,
    testDate,
    sample,
  });

  // Definisi Form QC Tipe baris ini: dari pilihan Tipe di dialog, dari cache halaman, atau dari server.
  const sameItem = item.itemId === row.itemId;
  const definitionQueryEnabled =
    sameItem && item.itemId !== '' && item.qcForm === undefined && qcDefinition === undefined;
  const definitionQuery = useQuery({
    ...serialItemsByIdQueryOptions([item.itemId]),
    enabled: definitionQueryEnabled,
  });
  const queriedItem = definitionQuery.data?.items.find((entry) => entry.id === item.itemId);
  // Urutan definisi: pilihan item di dialog > cache halaman > serials.itemOptions > cadangan lookupMany (cek ulang item nonaktif/di luar BU).
  const definition =
    item.qcForm ??
    (sameItem ? (qcDefinition ?? queriedItem?.qcForm) : undefined) ??
    (item.itemId === existing?.itemId ? existing.qcForm : undefined);
  // Server sudah mengonfirmasi item yang sama ini tidak lagi memakai Form QC aktif.
  const confirmedNoForm =
    sameItem && definition === undefined && definitionQuery.isSuccess && queriedItem !== undefined;
  const rowHasForm =
    sameItem &&
    (row.qcForm !== undefined || row.qcFormRequired === true || row.needsFormRefill === true);
  // Baris berform/wajib form tetapi definisi belum tersedia (pending, gagal, atau item tak kembali dari server):
  // tahan tombol Terapkan supaya isian/kewajiban form lama tidak terbuang.
  const formDefinitionMissing = rowHasForm && definition === undefined && !confirmedNoForm;
  const [photos, setPhotos] = useState<ProofPhotoRef[]>(row.proofPhotos);
  const photosRef = useRef(photos);
  photosRef.current = photos;
  const [photoDialog, setPhotoDialog] = useState<{
    open: boolean;
    files: File[];
    rejected: RejectedFile[];
  }>({ open: false, files: [], rejected: [] });
  // Foto baru dialog ini diunggah di latar dengan pemilik sendiri (bukan baris: Batal harus membuangnya).
  const ownerId = `edit:${row.clientId}`;
  const proofRef = useRef(proof);
  proofRef.current = proof;
  const own = proof.uploads.forOwner(ownerId);
  // Unggahan milik BARIS ini (mis. dari dialog scan wajib foto atau kolom foto tabel) bisa masih berjalan atau gagal
  // selagi dialog terbuka: ditampilkan di sini, ikut mengisi kuota, dan menahan Terapkan.
  const rowOwn = proof.uploads.forOwner(row.clientId);
  const pendingEntries = useMemo(
    () => [...rowOwn.entries, ...own.entries],
    [rowOwn.entries, own.entries],
  );
  const running = pendingEntries.filter((entry) => entry.phase !== 'failed').length;
  // Berjalan ATAU gagal menahan Terapkan: entri gagal tak boleh dibuang diam-diam (diulang atau dibuang pengguna).
  const uploadsHeld = pendingEntries.length > 0;
  // Foto yang ditambahkan selama dialog terbuka (dibuang bila tidak jadi) dan foto lama yang dibuang (dihapus saat Terapkan).
  const addedRef = useRef(new Set<string>());
  // Foto baris yang sudah dikenal dialog; foto baru yang menempel pada baris selagi dialog terbuka (unggahan latar
  // baris yang selesai) ikut masuk daftar dialog supaya Terapkan tidak menimpanya.
  const knownRef = useRef(new Set(row.proofPhotos.map((photo) => photo.id)));
  const removedRef = useRef(new Set<string>());
  const settledRef = useRef(false);

  // Dialog dilepas (Batal, Esc, atau induk berhenti merendernya) tanpa Terapkan: foto yang baru diunggah dibuang.
  // Penanda diturunkan lagi di setup efek: StrictMode (dev) memasang ulang efek, dan cleanup simulasinya tidak boleh
  // meninggalkan penanda "selesai" yang membuat Batal tidak membuang foto.
  useEffect(() => {
    settledRef.current = false;
    return () => {
      proofRef.current.uploads.cancelOwner(ownerId);
      if (settledRef.current) return;
      settledRef.current = true;
      void discardProofPhotos([...addedRef.current]);
    };
  }, [ownerId]);

  useEffect(() => {
    const fresh = row.proofPhotos.filter((photo) => !knownRef.current.has(photo.id));
    if (fresh.length === 0) return;
    for (const photo of fresh) knownRef.current.add(photo.id);
    setPhotos((list) => [
      ...list,
      ...fresh.filter((photo) => !list.some((x) => x.id === photo.id)),
    ]);
  }, [row.proofPhotos]);

  // Foto selesai milik dialog ini masuk ke daftar dialog (dan dicatat sebagai baru); penuh = ditolak dan dibuang.
  useEffect(
    () =>
      proofRef.current.attach(ownerId, (photo) => {
        if (photosRef.current.length >= SERIAL_PROOF_LIMITS.perEntryMax) return false;
        addedRef.current.add(photo.id);
        setPhotos([...photosRef.current, photo]);
        return true;
      }),
    [ownerId],
  );

  function close() {
    proofRef.current.uploads.cancelOwner(ownerId);
    if (!settledRef.current) {
      settledRef.current = true;
      void discardProofPhotos([...addedRef.current]);
    }
    onClose();
  }

  // Item/BU diganti: pilihan lama tidak berlaku lagi, kembali ke bawaan (semua tercentang).
  function changeItem(next: ItemBuValue) {
    // Mengosongkan pilihan Item belum membuang apa pun: tak ada konfirmasi, tetapi ingat bahwa item sebelumnya
    // berpasangan agar pilihan berikutnya ke item bernomor satu tetap meminta konfirmasi (SN 2 disembunyikan di sela itu).
    if (next.itemId === '') {
      if (item.serialCount === 2) pairBeforeClear.current = true;
      applyItem(next);
      return;
    }
    // Dari item berpasangan ke item bernomor satu sementara SN 2 terisi: minta konfirmasi dulu (Batal = tetap item lama).
    if (
      next.itemId !== item.itemId &&
      !unitHasTwo(existing) &&
      (item.serialCount === 2 || pairBeforeClear.current) &&
      next.serialCount !== 2 &&
      serial2.trim() !== ''
    ) {
      setPendingItem(next);
      return;
    }
    applyItem(next);
  }

  function applyItem(next: ItemBuValue) {
    if (next.serialCount === 2 || next.itemId !== '') pairBeforeClear.current = false;
    if (next.itemId !== item.itemId) {
      setQcForm(null);
      setNeedsFormRefill(false);
    }
    if (next.itemId !== item.itemId || next.buId !== item.buId) {
      setChosen(null);
    }
    setItem(next);
  }

  // Bawaan (belum ada pilihan eksplisit): semua stiker yang berlaku tercentang dengan jumlah awalnya.
  useEffect(() => {
    if (chosen === null && loaded) setChosen(defaultStickerChoice(options));
  }, [chosen, loaded, options]);

  const current = chosen ?? new Map<string, number>();
  const normalizedSerial = normalizeSerial(serial);
  // Unit berpasangan baru, atau Cek ulang yang memindah unit bernomor satu ke Item pair: nomor ke-2 dapat diisi; boleh
  // kosong sementara (baris tertahan).
  const pair =
    item.serialCount === 2 &&
    (existing === undefined || (!unitHasTwo(existing) && item.itemId !== existing.itemId));
  const normalizedSerial2 = pair ? normalizeSerial(serial2) : '';
  const stamp = useMemo<StampPreviewInput | undefined>(
    () =>
      !showStamp
        ? undefined
        : {
            serial: serialLabel({ serial: normalizedSerial, serial2: normalizedSerial2 }),
            itemLabel: item.itemLabel,
            buLabel: effectiveBuLabel,
            locationLabel: location.label,
            actorTeam: 'QC',
          },
    [
      normalizedSerial,
      normalizedSerial2,
      item.itemLabel,
      effectiveBuLabel,
      location.label,
      showStamp,
    ],
  );

  const buAllowed = !existing || recheckFailLock || buChoices.some((bu) => bu.id === item.buId);
  const incomplete =
    item.itemId === '' ||
    (!recheckFailLock && item.buId === '') ||
    !buAllowed ||
    location.id === '' ||
    !isIsoDate(testDate);
  const arrivalTargets = useMemo(
    () =>
      item.itemId === ''
        ? []
        : [serial, ...(pair ? [serial2] : [])]
            .filter((value) => value.trim() !== '')
            .map((value) => ({ serial: value, itemId: item.itemId })),
    [item.itemId, serial, serial2, pair],
  );
  const arrival = useArrivalSerialCheck(arrivalTargets);
  const arrivalMessage = firstArrivalMessage(
    arrival.messageOf,
    [serial, ...(pair ? [serial2] : [])],
    item.itemId,
  );
  useArrivalGateToast(arrivalMessage, 'arrival-gate-edit');
  const ready =
    !incomplete &&
    arrivalMessage === null &&
    // Cek ulang tidak menunggu daftar stiker yang gagal dimuat (bawaan diselesaikan saat Simpan).
    ((loaded && chosen !== null) || (existing !== undefined && state !== 'loading')) &&
    normalizedSerial !== '' &&
    blocked === null &&
    !uploadsHeld &&
    !formDefinitionMissing &&
    // Tipe berform: hasil form wajib ada dan sudah dikonfirmasi bila versinya berubah.
    (definition === undefined || (qcForm !== null && !needsFormRefill));
  const room = Math.max(0, SERIAL_PROOF_LIMITS.perEntryMax - photos.length - running);
  const items = useMemo(() => proofAttachmentItems(photos, row.serial), [photos, row.serial]);

  function removePhoto(id: string) {
    if (addedRef.current.has(id)) {
      addedRef.current.delete(id);
      void discardProofPhotos([id]);
    } else {
      removedRef.current.add(id);
    }
    setPhotos((list) => list.filter((entry) => entry.id !== id));
  }

  function apply() {
    if (pair && normalizedSerial2 !== '') {
      if (serialProblem(normalizedSerial2) !== null) {
        setSerial2Error('Serial ke-2 tidak sah');
        return;
      }
      if (normalizedSerial2 === normalizedSerial) {
        setSerial2Error('Kedua serial dalam satu unit tidak boleh sama');
        return;
      }
    }
    const serialChanged = !serialLocked && normalizedSerial !== row.serial;
    const serial2Changed = pair && normalizedSerial2 !== (row.serial2 ?? '');
    if (serialChanged || serial2Changed) {
      const problem = serialProblem(normalizedSerial);
      const message =
        problem === 'empty'
          ? 'Serial tidak boleh kosong'
          : problem !== null
            ? 'Serial tidak sah'
            : pair
              ? checkSerial(normalizedSerial, normalizedSerial2)
              : checkSerial(normalizedSerial);
      if (message !== null) {
        setSerialError(message);
        return;
      }
    }
    const computed: StagingSticker[] = options.flatMap((sticker) => {
      const qty = current.get(sticker.id);
      return qty === undefined ? [] : [{ stickerId: sticker.id, name: sticker.name, qty }];
    });
    // Cek ulang dengan daftar stiker yang tak termuat: pilihan lama baris dipertahankan selama BU-nya tak diganti.
    const stickers = loaded
      ? computed
      : effectiveBuId === row.buId && item.itemId === row.itemId
        ? row.stickers
        : null;
    const appliedItem: ItemBuValue =
      recheckFailLock &&
      existing.recheckBuIds.includes(existing.buId) &&
      item.buId !== existing.buId
        ? { ...item, buId: existing.buId, buLabel: effectiveBuLabel }
        : item;
    const accept = () => {
      if (settledRef.current) return false;
      settledRef.current = true;
      // Tak ada unggahan tersisa (berjalan atau gagal menahan Terapkan); pemilik dialog dilepaskan.
      proofRef.current.uploads.cancelOwner(ownerId);
      void discardProofPhotos([...removedRef.current]);
      return true;
    };
    // Pada item yang sama, definisi yang tak tersedia atau form yang baru dinonaktifkan tidak boleh membuang qcForm
    // lama (kecuali baris impor .qcsn `needsFormRefill` yang servernya mengonfirmasi Tipe tak lagi berform).
    const keepExistingForm =
      sameItem && definition === undefined && !(confirmedNoForm && needsFormRefill);
    const nextQcForm = definition !== undefined ? qcForm : keepExistingForm ? qcForm : null;
    const nextQcFormRequired =
      definition !== undefined
        ? true
        : sameItem && !confirmedNoForm
          ? row.qcFormRequired === true
          : false;
    onApply(
      {
        mode,
        serial: serialLocked ? row.serial : normalizedSerial,
        ...(pair ? { serial2: normalizedSerial2 } : {}),
        item: appliedItem,
        location,
        testDate,
        sample,
        // Catatan yang tak disentuh dikembalikan persis seperti semula (tanpa pangkas atau normalisasi diam-diam).
        note: note === row.note ? row.note : note.trim(),
        stickers,
        proofPhotos: photos,
        ...(nextQcForm !== null ? { qcForm: nextQcForm } : {}),
        qcFormRequired: nextQcFormRequired,
        ...(nextQcForm === null && rowResult.verdict === 'fail'
          ? { verdict: 'fail' as const, failNote: rowResult.failNote }
          : {}),
      },
      accept,
    );
  }

  return (
    <>
      <ClearSerial2Dialog
        open={pendingItem !== null}
        count={1}
        onConfirm={() => {
          if (pendingItem) {
            setSerial2('');
            applyItem(pendingItem);
          }
          setPendingItem(null);
        }}
        onCancel={() => setPendingItem(null)}
      />
      <Dialog open onOpenChange={(open) => !open && close()}>
        <DialogContent
          size="full-on-phone"
          className="sm:max-w-lg"
          // Form ubah: jangan langsung memfokus isian pertama (kebijakan form ubah, 2026-12-17).
          onOpenAutoFocus={(event) => {
            event.preventDefault();
            (event.currentTarget as HTMLElement).focus({ preventScroll: true });
          }}
        >
          <DialogHeader>
            <DialogTitle>Ubah baris {row.serial}</DialogTitle>
            <DialogDescription>
              Serial, tipe, lokasi, stiker, dan foto bukti baris ini. Stok stiker dipotong sebanyak
              jumlah yang dicentang saat disimpan.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-4">
            <div className="space-y-1.5">
              <Label htmlFor="edit-serial" required>
                {pair ? 'Serial ke-1' : 'Serial baris'}
              </Label>
              <Input
                id="edit-serial"
                aria-required="true"
                className="font-mono"
                value={serial}
                readOnly={existing !== undefined}
                disabled={serialLocked}
                aria-invalid={serialError ? true : undefined}
                maxLength={SERIAL_LIMITS.serialMax * 4}
                onChange={(event) => {
                  setSerial(event.target.value);
                  setSerialError(null);
                }}
              />
              {serialLocked ? (
                <p className="text-xs text-muted-foreground">
                  Serial dari perangkat, tidak dapat diubah.
                </p>
              ) : null}
              {serialError ? (
                <p role="alert" className="text-xs text-destructive-text">
                  {serialError}
                </p>
              ) : null}
            </div>
            {pair ? (
              <div className="space-y-1.5">
                <Label htmlFor="edit-serial2">Serial ke-2</Label>
                <Input
                  id="edit-serial2"
                  className="font-mono"
                  value={serial2}
                  placeholder="menunggu scan"
                  aria-invalid={serial2Error ? true : undefined}
                  maxLength={SERIAL_LIMITS.serialMax * 4}
                  onChange={(event) => {
                    setSerial2(event.target.value);
                    setSerial2Error(null);
                    setSerialError(null);
                  }}
                />
                {serial2Error ? (
                  <p role="alert" className="text-xs text-destructive-text">
                    {serial2Error}
                  </p>
                ) : null}
              </div>
            ) : null}
            <Select
              id="detail-mode"
              label="Mode catat baris"
              value={mode}
              options={[
                { value: 'new', label: 'Catat Baru' },
                { value: 'recheck', label: 'Cek Ulang' },
              ]}
              onValueChange={(next) => {
                setMode(next === 'recheck' ? 'recheck' : 'new');
                setSerialError(null);
              }}
            />
            {existing ? (
              <>
                <p
                  role="status"
                  className="rounded-md border border-primary/40 bg-primary/5 px-3 py-2 text-sm"
                >
                  Cek ulang: serial ini sudah tercatat di{' '}
                  {formatBuLabel({ code: existing.buCode, name: existing.buName })} dengan item{' '}
                  {existing.itemLabel}.{' '}
                  {recheckFailLock
                    ? 'Hasil Tidak lolos akan dibuatkan laporan rusak di BU saat ini; pindah BU hanya untuk hasil Lolos.'
                    : 'Isian di bawah menimpa data tersimpan saat disimpan.'}
                </p>
                {differences.length > 0 ? (
                  <p role="status" className="text-sm text-warning-text">
                    Beda dari data tersimpan: {differences.join(', ')}
                  </p>
                ) : null}
                {blocked !== null ? (
                  <p role="alert" className="text-sm text-destructive-text">
                    {blocked}
                  </p>
                ) : null}
              </>
            ) : null}
            <ItemBuField
              idPrefix="detail"
              label="Tipe baris"
              buFieldLabel="Business Unit baris"
              required
              value={
                recheckFailLock ? { ...item, buId: effectiveBuId, buLabel: effectiveBuLabel } : item
              }
              onChange={changeItem}
              buOverride={existing ? buChoices : undefined}
              buReadOnly={recheckFailLock}
              buError={
                existing && item.buId !== '' && !buAllowed
                  ? 'Business Unit ini tidak bisa dipakai untuk cek ulang serial ini'
                  : undefined
              }
            />
            <SerialLocationField
              id="detail-location"
              required
              label="Lokasi baris"
              value={location.id}
              valueLabel={location.label}
              onChange={(id, label) => setLocation({ id, label })}
            />
            <div className="space-y-1.5">
              <Label htmlFor="edit-date" required>
                Tanggal uji baris
              </Label>
              <Input
                id="edit-date"
                aria-required="true"
                type="date"
                value={testDate}
                onChange={(event) => setTestDate(event.target.value)}
              />
            </div>
            <div className="flex items-center gap-2">
              <Checkbox
                id="edit-sample"
                checked={sample}
                onCheckedChange={(on) => setSample(on === true)}
              />
              <Label htmlFor="edit-sample">Sample</Label>
            </div>
            <SerialNoteField id="edit-note" label="Catatan baris" value={note} onChange={setNote} />
            <section aria-label="Hasil pemeriksaan" className="space-y-2 rounded-lg border p-3">
              <p className="text-sm font-medium">Hasil pemeriksaan</p>
              <RowVerdictControl
                row={{
                  ...row,
                  ...(qcForm ? { qcForm } : {}),
                  verdict: rowResult.verdict,
                  failNote: rowResult.failNote,
                }}
                size="default"
                formPending={definition !== undefined && qcForm === null}
                onChange={(verdict, failNote) => {
                  if (qcForm) setQcForm({ ...qcForm, verdict, failNote });
                  else setRowResult({ verdict, failNote });
                  if (verdict === 'fail' && existing && item.buId !== existing.buId) {
                    setChosen(new Map());
                    if (existing.recheckBuIds.includes(existing.buId)) {
                      setItem((prev) => ({
                        ...prev,
                        buId: existing.buId,
                        buLabel: formatBuLabel({ code: existing.buCode, name: existing.buName }),
                      }));
                    }
                  }
                }}
              />
              <p className="text-xs text-muted-foreground">
                {effectiveVerdict === 'fail'
                  ? `${FAIL_REPORT_HINT} Catatan: ${qcForm ? qcForm.failNote : rowResult.failNote}`
                  : FAIL_REPORT_HINT}
              </p>
            </section>
            {definition ? (
              <section aria-label="Form QC" className="space-y-2 rounded-lg border p-3">
                <div className="flex items-center justify-between gap-2">
                  <p className="text-sm font-medium">
                    Form QC: {definition.name} v{definition.version}
                  </p>
                  <Button
                    type="button"
                    variant="outline"
                    color="primary"
                    size="sm"
                    onClick={() => setQcOpen(true)}
                  >
                    {needsFormRefill ? 'Isi ulang Form QC' : qcForm ? 'Ubah isian' : 'Isi Form QC'}
                  </Button>
                </div>
                {needsFormRefill ? (
                  <Badge variant="soft" color="warning">
                    Form berubah, isi ulang
                  </Badge>
                ) : qcForm ? (
                  <QcFormBadge qcForm={qcForm} />
                ) : (
                  <p className="text-xs text-warning-text">Form belum diisi.</p>
                )}
              </section>
            ) : formDefinitionMissing ? (
              definitionQueryEnabled && definitionQuery.isPending ? (
                <p role="status" className="text-xs text-muted-foreground">
                  Memuat definisi Form QC…
                </p>
              ) : (
                <Alert color="warning">
                  <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                    <span>
                      {definitionQuery.isError
                        ? 'Definisi Form QC gagal dimuat. Coba lagi sebelum menerapkan perubahan.'
                        : 'Definisi Form QC untuk Tipe ini belum tersedia.'}
                    </span>
                    {definitionQuery.isError ? (
                      <Button
                        type="button"
                        variant="outline"
                        color="primary"
                        size="sm"
                        onClick={() => void definitionQuery.refetch()}
                      >
                        Coba lagi
                      </Button>
                    ) : null}
                  </AlertDescription>
                </Alert>
              )
            ) : needsFormRefill && confirmedNoForm ? (
              <Alert color="warning">
                <AlertDescription>
                  Tipe ini tidak lagi memakai Form QC. Klik Terapkan untuk melanjutkan tanpa form.
                </AlertDescription>
              </Alert>
            ) : null}
            <StickerChecklist
              idPrefix="detail"
              state={state}
              options={options}
              chosen={current}
              onChange={setChosen}
            />
            <div className="space-y-2">
              <p className="text-sm font-medium">Foto bukti ({photos.length})</p>
              <FileDropZone
                accept={proofSource.mimeTypes}
                disabled={room === 0}
                className="space-y-2"
                onFiles={(files, rejected) => {
                  if (room > 0) setPhotoDialog({ open: true, files, rejected });
                }}
              >
                <AttachmentView
                  items={items}
                  pending={pendingEntries}
                  layout="grid"
                  label={row.serial}
                  onRemove={removePhoto}
                  onRetry={own.retry}
                  onCancel={own.remove}
                />
                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    type="button"
                    variant="outline"
                    color="primary"
                    size="sm"
                    disabled={room === 0}
                    onClick={() => setPhotoDialog({ open: true, files: [], rejected: [] })}
                  >
                    <Camera aria-hidden />
                    Tambah foto
                  </Button>
                  {room === 0 ? (
                    <span className="text-xs text-muted-foreground">
                      Batas {SERIAL_PROOF_LIMITS.perEntryMax} foto tercapai.
                    </span>
                  ) : null}
                </div>
              </FileDropZone>
            </div>
          </div>
          <DialogFooter>
            <Button type="button" variant="outline" color="primary" onClick={close}>
              Batal
            </Button>
            {running > 0 ? (
              <span role="status" className="self-center text-xs text-muted-foreground">
                Menunggu {running} foto selesai diunggah
              </span>
            ) : uploadsHeld ? (
              <span role="status" className="self-center text-xs text-destructive-text">
                Ada foto yang gagal diunggah. Ulangi atau buang dulu.
              </span>
            ) : null}
            <Button type="button" disabled={!ready} onClick={apply}>
              Terapkan
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
      {qcOpen && definition ? (
        <QcFormDialog
          mode="edit"
          item={{
            itemId: item.itemId,
            itemLabel: item.itemLabel,
            buId: item.buId,
            buLabel: item.buLabel,
            locationLabel: location.label,
          }}
          serials={
            pair && normalizedSerial2 !== ''
              ? [normalizedSerial, normalizedSerial2]
              : [normalizedSerial]
          }
          definition={definition}
          initial={qcForm ?? undefined}
          recheckSeed={qcForm === null && sameItem ? existing?.qcResult : undefined}
          formChangedNotice={
            needsFormRefill
              ? 'Form QC berubah sejak berkas dibuat. Periksa jawaban yang terbawa lalu simpan ulang.'
              : undefined
          }
          proofMin={item.proofMin}
          onCancel={() => setQcOpen(false)}
          onDone={(result) => {
            if (existing && result.qcForm.verdict === 'fail' && item.buId !== existing.buId) {
              setChosen(new Map());
              if (existing.recheckBuIds.includes(existing.buId)) {
                setItem((prev) => ({
                  ...prev,
                  buId: existing.buId,
                  buLabel: formatBuLabel({ code: existing.buCode, name: existing.buName }),
                }));
              }
            }
            setQcForm(result.qcForm);
            setNeedsFormRefill(false);
            setQcOpen(false);
          }}
        />
      ) : null}
      {photoDialog.open ? (
        <FileDialog
          open
          onOpenChange={(open) => {
            if (!open) setPhotoDialog({ open: false, files: [], rejected: [] });
          }}
          source={proofSource}
          mode="multiple"
          accept={['image']}
          maxBytes={MAX_IMAGE_BYTES}
          maxFiles={Math.max(1, room)}
          hideNames
          title="Foto bukti"
          confirmLabel="Tambahkan"
          camera={stamp ? { stamp: proofCameraStamp(stamp) } : true}
          initialFiles={photoDialog.files.length > 0 ? photoDialog.files : undefined}
          initialRejected={photoDialog.rejected.length > 0 ? photoDialog.rejected : undefined}
          onConfirm={(result) => own.add(result.files)}
        />
      ) : null}
    </>
  );
}
