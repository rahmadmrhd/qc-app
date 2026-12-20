import { normalizeSerial, SERIAL_PROOF_LIMITS } from '@shared/serials';
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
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
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import type { BarcodeEngine } from '../lib/barcode-engine';
import { createPayloadGate } from '../lib/camera-payload';
import { DRAFT_FULL_NOTE, type StagingSticker } from '../lib/draft';
import type { ProofPhotoRef } from '../lib/proof-source';
import { failNoteProblem, type QcVerdict, type StagingQcForm } from '../lib/qc-form';
import { type ScanFeedback, useScanFeedback } from '../lib/scan-feedback';
import { type IsKnown, pickSingleSerial } from '../lib/scan-table';
import { serialFieldProblems } from '../lib/serial-fields';
import type { StampPreviewInput } from '../lib/stamp-preview';
import { useCameraScanner } from '../lib/use-camera-scanner';
import type { ProofSession } from '../lib/use-proof-uploads';
import { discardProofPhotos } from '../queries';
import { firstArrivalMessage, useArrivalGateToast } from './arrival-gate-alert';
import { PhotoAddMenu, ProofPhotoAdder } from './proof-photo-adder';
import { proofAttachmentItems } from './proof-photo-field';
import { ScanCameraPane } from './scan-camera-pane';
import { useVerifyInfo, VerificationSummary } from './verification-summary';

/** Informasi item (dari Default) yang ditampilkan di langkah konfirmasi dan dipakai pratinjau cap. */
export interface StrictInfo {
  itemLabel: string;
  /** Id Tipe dan BU Default (BU dapat diganti di langkah Verifikasi; stiker yang berlaku menurut keduanya). */
  itemId?: string | undefined;
  buId?: string | undefined;
  buLabel: string;
  /** Pilihan stiker bawaan rombongan (`null`/tak ada = semua yang berlaku) dan nama stikernya. */
  stickerChoice?: ReadonlyMap<string, number> | null | undefined;
  stickerNames?: ReadonlyMap<string, string> | undefined;
  locationLabel: string;
  /** Id lokasi Default (awal isian Lokasi di dialog; kosong = tak diperiksa). */
  locationId?: string | undefined;
  testDate: string;
  /** Isian awal Sample dan Catatan baris ini (dari Default); dapat diubah di dialog. */
  sample?: boolean | undefined;
  note?: string | undefined;
  /** Minimum foto bukti item (>= 1). */
  proofMin: number;
  /** Data pratinjau cap tanpa serial (serial diambil dari field yang sedang diedit). */
  stamp: Omit<StampPreviewInput, 'serial'>;
  /**
   * 2 = item pair: langkah 1 memindai PASANGAN serial (SN 1 lalu SN 2; kamera menyala sampai keduanya terisi) dan
   * langkah 2 memuat dua field; minimum foto berlaku per pasangan, dan cap pratinjau memuat kedua serial.
   */
  serialCount?: 2;
}

export interface StrictScanResult {
  /**
   * Kunci pemilik unggahan dialog ini (= `ownerId`); dipakai pemanggil sebagai `clientId` baris baru, sehingga
   * unggahan yang masih berjalan lanjut di bawah baris itu.
   */
  clientId: string;
  /** Serial ternormalisasi (SN 1 pada item pair). */
  serial: string;
  /** SN 2 ternormalisasi; hanya pada item pair (selalu terisi, berbeda dari `serial`). */
  serial2?: string;
  /** Informasi baris yang dapat diubah di dialog (awalnya dari Default); berlaku untuk baris ini saja. */
  testDate: string;
  locationId: string;
  locationLabel: string;
  sample: boolean;
  note: string;
  /** Hanya foto yang SUDAH selesai; yang masih berjalan menyusul ke baris lewat antrean halaman. */
  photos: ProofPhotoRef[];
  /** Hanya dari alur Tipe berform (`QcScanDialog`): hasil Form QC baris ini. */
  qcForm?: StagingQcForm;
  /** Pilihan stiker dari dialog (`null`/tak ada = bawaan semua yang berlaku). */
  stickers?: StagingSticker[] | null;
  /** BU baris (dapat diganti di langkah Verifikasi); tak ada = BU Default. */
  buId?: string;
  buLabel?: string;
  /** Hasil baris: bawaan Lolos; Tidak lolos membuat laporan rusak saat Simpan (catatan wajib). */
  verdict?: QcVerdict;
  failNote?: string;
}

export interface StrictScanDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Ada = mulai di langkah konfirmasi (serial sudah diketik/ditempel/dipindai fisik); tidak ada = mulai di langkah scan. */
  initialSerial?: string | undefined;
  /** Item pair: SN 2 yang sudah diketik/ditempel bersama `initialSerial` (kosong = diisi di langkah konfirmasi). */
  initialSerial2?: string | undefined;
  info: StrictInfo;
  /** Kunci pemilik unggahan sesi dialog ini (dibuat halaman tiap dibuka; kelak `clientId` baris). */
  ownerId: string;
  /** Antrean unggah bersama milik halaman, dan pemasangan penerima foto selesai selama baris belum ada. */
  proof: ProofSession;
  /** Serial (ternormalisasi) yang sudah ada di draft. */
  isKnown: IsKnown;
  /** Dipanggil SAAT Simpan; pemanggil memasukkan baris ke draft. Foto sudah milik baris itu (tidak dibuang dialog). */
  onConfirm: (result: StrictScanResult) => void;
  /**
   * Sisa kapasitas draft (jumlah baris yang masih boleh ditambah). Habis (<= 0) saat dibuka atau saat serial diterima =
   * dialog hanya menampilkan pemberitahuan batas, supaya pengguna tidak memotret lalu kehilangan fotonya.
   */
  capacity?: () => number;
  /** Disuntik tes. */
  createEngine?: () => Promise<BarcodeEngine>;
  now?: () => number;
}

const NOTE_MANY = 'Item ini wajib foto: satu serial per kali, arahkan ke satu kode';
const NOTE_SAME_1 = 'sama dengan SN 1';

/** Tindakan yang dibuka isi dialog bagi cangkangnya (Escape = Batal; ketukan pertama menyiapkan bunyi). */
interface BodyActions {
  cancel: () => void;
  unlock: () => void;
}

/**
 * Dialog scan untuk item wajib foto (AlertDialog layar penuh, dua langkah): langkah 1 = scan SATU kode lewat kamera,
 * langkah 2 = konfirmasi (informasi item, serial yang dapat diedit, lampiran foto lewat dialog Foto bukti). Simpan baru
 * aktif bila foto mencapai minimum. Kamera hanya menyala di langkah 1 dan dilepas begitu pindah ke langkah 2 atau
 * dialog ditutup. Foto yang belum dikonfirmasi dibuang di server saat dialog ditutup dengan cara apa pun selain Simpan.
 */
export function StrictScanDialog({ open, onOpenChange, ...rest }: StrictScanDialogProps) {
  const contentRef = useRef<HTMLDivElement>(null);
  const actionsRef = useRef<BodyActions | null>(null);
  return (
    <AlertDialog open={open} onOpenChange={onOpenChange}>
      <AlertDialogContent
        ref={contentRef}
        size="full"
        // Fokus awal ke cangkang dialog (bukan kolom): papan ketik ponsel tidak muncul dan fokus tetap di dalam dialog.
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          contentRef.current?.focus();
        }}
        // Escape = Batal (ada konfirmasi bila sudah ada foto), bukan langsung menutup dan membuang foto.
        onEscapeKeyDown={(event) => {
          event.preventDefault();
          if (actionsRef.current) actionsRef.current.cancel();
          else onOpenChange(false);
        }}
        onPointerDown={() => actionsRef.current?.unlock()}
        onClick={() => actionsRef.current?.unlock()}
        onTouchEnd={() => actionsRef.current?.unlock()}
      >
        {/* Isi hanya dipasang selama dialog terbuka: unmount = kamera dilepas dan foto yatim dibuang. */}
        <StrictBody onClose={() => onOpenChange(false)} actionsRef={actionsRef} {...rest} />
      </AlertDialogContent>
    </AlertDialog>
  );
}

function StrictBody({
  initialSerial,
  initialSerial2,
  info,
  ownerId,
  proof,
  isKnown,
  onConfirm,
  capacity,
  createEngine,
  now,
  onClose,
  actionsRef,
}: Omit<StrictScanDialogProps, 'open' | 'onOpenChange'> & {
  onClose: () => void;
  actionsRef: RefObject<BodyActions | null>;
}) {
  const { unlock } = useScanFeedback();
  const [step, setStep] = useState<1 | 2>(initialSerial === undefined ? 1 : 2);
  const [serialText, setSerialText] = useState(initialSerial ?? '');
  const [serialText2, setSerialText2] = useState(initialSerial2 ?? '');
  const isPair = info.serialCount === 2;
  const [photos, setPhotos] = useState<ProofPhotoRef[]>([]);
  // Informasi baris yang dapat diubah di sini (tak mengubah Default halaman).
  const verify = useVerifyInfo({
    itemId: info.itemId ?? '',
    buId: info.buId ?? '',
    buLabel: info.buLabel,
    locationId: info.locationId ?? '',
    locationLabel: info.locationLabel,
    testDate: info.testDate,
    sample: info.sample ?? false,
    note: info.note ?? '',
    stickerChoice: info.stickerChoice,
    stickerNames: info.stickerNames,
    // Lokasi hanya diperiksa bila Default menyebut id-nya (kosong = isian tak dapat dikosongkan di sini).
    locationOptional: info.locationId === undefined,
  });
  const [verdict, setVerdict] = useState<QcVerdict>('pass');
  const [failNote, setFailNote] = useState('');
  const [confirm, setConfirm] = useState<'cancel' | 'rescan' | null>(null);
  const photosRef = useRef<ProofPhotoRef[]>([]);
  const committedRef = useRef(false);
  const proofRef = useRef(proof);
  proofRef.current = proof;
  const own = proof.uploads.forOwner(ownerId);
  // Foto yang masih menunggu/berjalan sudah dihitung terhadap minimum dan batas; yang gagal tidak.
  const running = own.entries.filter((entry) => entry.phase !== 'failed').length;
  const isKnownRef = useRef(isKnown);
  isKnownRef.current = isKnown;
  const capacityRef = useRef(capacity);
  capacityRef.current = capacity;
  const [full, setFull] = useState(() => capacity !== undefined && capacity() <= 0);

  const max = SERIAL_PROOF_LIMITS.perEntryMax;
  const {
    serial: normalized,
    serial2: normalized2,
    error: serialError,
    error2: serialError2,
  } = serialFieldProblems(serialText, serialText2, isPair, isKnown);
  const missingPhotos = Math.max(0, info.proofMin - photos.length - running);
  const room = Math.max(0, max - photos.length - running);
  const failProblem = failNoteProblem(verdict, failNote);
  const arrival = useArrivalSerialCheck(
    info.itemId
      ? [serialText, ...(isPair ? [serialText2] : [])]
          .filter((value) => value.trim() !== '')
          .map((value) => ({ serial: value, itemId: info.itemId ?? '' }))
      : [],
  );
  const arrivalMessage = firstArrivalMessage(
    arrival.messageOf,
    [serialText, ...(isPair ? [serialText2] : [])],
    info.itemId ?? '',
  );
  useArrivalGateToast(arrivalMessage, 'arrival-gate-verify');
  const canSave =
    arrivalMessage === null &&
    serialError === null &&
    serialError2 === null &&
    verify.dateOk &&
    verify.locationOk &&
    (verify.bu.id !== '' || info.buId === undefined) &&
    failProblem === null &&
    missingPhotos === 0;
  const hint =
    arrivalMessage !== null
      ? arrivalMessage
      : serialError !== null
        ? serialError
        : serialError2 !== null
          ? serialError2
          : !verify.locationOk
            ? 'Pilih lokasi dulu.'
            : !verify.dateOk
              ? 'Isi tanggal uji dulu.'
              : verify.bu.id === '' && info.buId !== undefined
                ? 'Pilih Business Unit dulu.'
                : missingPhotos > 0
                  ? `Butuh ${missingPhotos} foto lagi`
                  : failProblem !== null
                    ? failProblem
                    : 'Siap disimpan';

  function setPhotoList(next: ProofPhotoRef[]) {
    photosRef.current = next;
    setPhotos(next);
  }

  // Foto selesai milik sesi ini masuk ke dialog (bukan ke baris, yang belum ada); penuh = ditolak dan dibuang.
  useLayoutEffect(
    () =>
      proofRef.current.attach(ownerId, (photo) => {
        if (photosRef.current.length >= max) return false;
        const next = [...photosRef.current, photo];
        photosRef.current = next;
        setPhotos(next);
        return true;
      }),
    [ownerId],
  );

  // Dialog ditutup dengan cara apa pun selain Simpan (Batal, Esc, unmount): unggahan dibatalkan dan foto yang sudah
  // selesai tetapi belum dikonfirmasi dibuang di server.
  useLayoutEffect(() => {
    return () => {
      if (committedRef.current) return;
      proofRef.current.uploads.cancelOwner(ownerId);
      if (photosRef.current.length > 0) {
        void discardProofPhotos(photosRef.current.map((photo) => photo.id));
      }
    };
  }, [ownerId]);

  function discardAllPhotos() {
    proofRef.current.uploads.cancelOwner(ownerId);
    if (photosRef.current.length > 0) void discardProofPhotos(photosRef.current.map((p) => p.id));
    setPhotoList([]);
  }

  /** Ada yang akan hilang bila ditutup: foto selesai atau unggahan yang masih berjalan/gagal. */
  const hasWork = () => photosRef.current.length > 0 || own.entries.length > 0;

  function requestCancel() {
    if (hasWork()) setConfirm('cancel');
    else onClose();
  }

  // Dipasang di efek (bukan saat render): aman bagi StrictMode dan render yang dibatalkan.
  useLayoutEffect(() => {
    actionsRef.current = { cancel: requestCancel, unlock };
    return () => {
      actionsRef.current = null;
    };
  });

  function rescan() {
    discardAllPhotos();
    setSerialText('');
    setSerialText2('');
    setConfirm(null);
    setStep(1);
  }

  function requestRescan() {
    if (hasWork()) setConfirm('rescan');
    else rescan();
  }

  function save() {
    if (!canSave) return;
    committedRef.current = true;
    const stickers = verify.resolveStickers();
    onConfirm({
      clientId: ownerId,
      serial: normalized,
      ...(isPair ? { serial2: normalized2 } : {}),
      testDate: verify.testDate,
      locationId: verify.location.id,
      locationLabel: verify.location.label,
      sample: verify.sample,
      note: verify.note.trim(),
      photos: photosRef.current,
      buId: verify.bu.id,
      buLabel: verify.bu.label,
      stickers,
      verdict,
      failNote: verdict === 'fail' ? failNote.trim() : '',
    });
    onClose();
  }

  function removePhoto(id: string) {
    void discardProofPhotos([id]);
    setPhotoList(photosRef.current.filter((item) => item.id !== id));
  }

  const items = useMemo(() => proofAttachmentItems(photos, 'serial ini'), [photos]);

  // Item pair: cap memuat kedua serial ("SN: A / B"); SN 2 yang belum terisi tidak ikut.
  const stampSerial = isPair
    ? [normalized, normalized2].filter((value) => value !== '').join(' / ')
    : normalized;
  const stamp = useMemo<StampPreviewInput>(
    () => ({
      ...info.stamp,
      buLabel: verify.bu.label || info.stamp.buLabel,
      locationLabel: verify.location.label,
      serial: stampSerial,
    }),
    [info.stamp, verify.bu.label, verify.location.label, stampSerial],
  );

  const onScanned = useCallback((serial: string, serial2?: string) => {
    // Draft penuh: tolak sebelum pengguna sempat memotret (foto yang dibuang setelahnya = usaha sia-sia).
    if (capacityRef.current && capacityRef.current() <= 0) {
      setFull(true);
      return;
    }
    setSerialText(serial);
    setSerialText2(serial2 ?? '');
    setStep(2);
  }, []);

  if (full) {
    return (
      <>
        <div className="space-y-2 p-4">
          <AlertDialogTitle>Draft penuh</AlertDialogTitle>
          <AlertDialogDescription data-testid="strict-full">
            {DRAFT_FULL_NOTE}
          </AlertDialogDescription>
        </div>
        <AlertDialogFooter>
          <Button type="button" onClick={onClose}>
            Tutup
          </Button>
        </AlertDialogFooter>
      </>
    );
  }

  return (
    <>
      <AlertDialogTitle className="sr-only">Scan serial item wajib foto</AlertDialogTitle>
      <AlertDialogDescription className="sr-only">
        {step === 1
          ? 'Arahkan kamera ke satu QR atau barcode, atau ketik serialnya. Setelah itu lanjut ke verifikasi dan foto bukti.'
          : 'Periksa informasi item dan serial, tambahkan foto bukti, lalu Simpan.'}
      </AlertDialogDescription>

      {isPair ? <PairSteps step={step} /> : null}

      {step === 1 ? (
        <ScanStep
          pair={isPair}
          isKnownRef={isKnownRef}
          onScanned={onScanned}
          onCancel={onClose}
          createEngine={createEngine}
          now={now}
          itemId={info.itemId ?? ''}
        />
      ) : (
        <ProofPhotoAdder room={room} stamp={stamp} onAdd={(files) => own.add(files)}>
          {(triggers) => (
            <>
              <div data-testid="strict-confirm" className="min-h-0 flex-1 overflow-y-auto p-4">
                <VerificationSummary
                  idPrefix="strict"
                  itemLabel={info.itemLabel}
                  isPair={isPair}
                  proofMin={info.proofMin}
                  info={verify}
                  serials={{
                    value: serialText,
                    onChange: setSerialText,
                    error: serialError,
                    value2: serialText2,
                    onChange2: setSerialText2,
                    error2: serialError2,
                    onRescan: requestRescan,
                  }}
                  photos={{
                    triggers,
                    items,
                    pending: own.entries,
                    count: photos.length + running,
                    max,
                    label: 'serial ini',
                    onRemove: removePhoto,
                    onRetry: own.retry,
                    onCancel: own.remove,
                  }}
                  verdict={{
                    value: verdict,
                    onChange: setVerdict,
                    failNote,
                    onFailNote: setFailNote,
                  }}
                />
              </div>

              <AlertDialogFooter className="bottom-0 mx-0 mb-0 shrink-0 flex-col items-stretch rounded-none p-0 sm:flex-col">
                <p
                  role="status"
                  className={`px-4 pt-3 text-xs ${canSave ? 'text-muted-foreground' : 'text-warning-text'}`}
                >
                  {hint}
                </p>
                <div className="grid w-full grid-cols-3 gap-2 p-4">
                  <Button
                    type="button"
                    variant="outline"
                    color="primary"
                    size="lg"
                    className="h-11"
                    onClick={requestCancel}
                  >
                    Batal
                  </Button>
                  <PhotoAddMenu triggers={triggers} size="lg" className="h-11 px-2" />
                  <Button
                    type="button"
                    size="lg"
                    className="h-11"
                    disabled={!canSave}
                    onClick={save}
                  >
                    Simpan
                  </Button>
                </div>
              </AlertDialogFooter>
            </>
          )}
        </ProofPhotoAdder>
      )}

      {/* Konfirmasi bertumpuk: foto yang sudah ditambahkan tidak dibuang diam-diam. */}
      <AlertDialog open={confirm !== null} onOpenChange={(next) => !next && setConfirm(null)}>
        <AlertDialogContent size="sm">
          <AlertDialogTitle>
            {confirm === 'rescan'
              ? 'Scan ulang dan buang foto?'
              : `Buang ${photos.length + own.entries.length} foto?`}
          </AlertDialogTitle>
          <AlertDialogDescription>
            {confirm === 'rescan'
              ? 'Foto yang sudah ditambahkan akan dibuang supaya tidak menempel ke serial lain.'
              : 'Foto yang sudah ditambahkan belum disimpan dan akan hilang.'}
          </AlertDialogDescription>
          <AlertDialogFooter>
            <AlertDialogCancel>Kembali</AlertDialogCancel>
            <AlertDialogAction
              variant="soft"
              color="destructive"
              onClick={() => (confirm === 'rescan' ? rescan() : onClose())}
            >
              {confirm === 'rescan' ? 'Scan ulang' : 'Buang'}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** Penanda dua langkah item pair: "Pasangan serial" lalu "Verifikasi". */
function PairSteps({ step }: { step: 1 | 2 }) {
  const item = (current: 1 | 2, label: string) => (
    <li
      aria-current={step === current ? 'step' : undefined}
      className={step === current ? 'font-medium text-foreground' : 'text-muted-foreground'}
    >
      {current}. {label}
    </li>
  );
  return (
    <ol
      data-testid="strict-steps"
      aria-label="Langkah"
      className="flex shrink-0 items-center gap-3 border-b px-4 py-2 text-xs"
    >
      {item(1, 'Pasangan serial')}
      {item(2, 'Verifikasi')}
    </ol>
  );
}

/**
 * Langkah 1: kamera layar penuh dan kolom SN yang dapat diketik/ditempel. Bacaan kamera mengisi kolom kosong pertama;
 * item biasa langsung lanjut ke Verifikasi, item pair lanjut setelah SN 1 dan SN 2 sah (serial sama atau yang sudah ada
 * di draft ditolak). Serial yang diketik manual lanjut lewat tombol "Lanjut" (atau Enter) bila sah.
 */
export function ScanStep({
  pair,
  isKnownRef,
  onScanned,
  onCancel,
  createEngine,
  now,
  itemId,
}: {
  itemId: string;
  pair: boolean;
  isKnownRef: RefObject<IsKnown>;
  onScanned: (serial: string, serial2?: string) => void;
  onCancel: () => void;
  createEngine?: (() => Promise<BarcodeEngine>) | undefined;
  now?: (() => number) | undefined;
}) {
  const gate = useMemo(() => createPayloadGate(undefined, now), [now]);
  const { feedback, announce } = useScanFeedback();
  const [deviceId, setDeviceId] = useState('');
  const [last, setLast] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const [text1, setText1] = useState('');
  const [text2, setText2] = useState('');
  const text1Ref = useRef('');
  const text2Ref = useRef('');
  // Sesudah serial diterima, bacaan berikutnya (sebelum render ulang) diabaikan.
  const doneRef = useRef(false);
  const onScannedRef = useRef(onScanned);
  onScannedRef.current = onScanned;
  const known: IsKnown = (serial) => isKnownRef.current?.(serial) ?? false;

  function set1(value: string) {
    text1Ref.current = value;
    setText1(value);
  }
  function set2(value: string) {
    text2Ref.current = value;
    setText2(value);
  }

  const problems = serialFieldProblems(text1, text2, pair, known);
  const arrival = useArrivalSerialCheck(
    itemId
      ? [text1, ...(pair ? [text2] : [])]
          .filter((value) => value.trim() !== '')
          .map((value) => ({ serial: value, itemId }))
      : [],
  );
  const arrivalMessage = firstArrivalMessage(
    arrival.messageOf,
    [text1, ...(pair ? [text2] : [])],
    itemId,
  );
  useArrivalGateToast(arrivalMessage, 'arrival-gate-scan');
  const arrivalMessageRef = useRef<string | null>(null);
  arrivalMessageRef.current = arrivalMessage;
  // Menunggu cek Barang Masuk selesai sebelum pindah ke langkah 2 (serial terbaca kamera atau diketik lalu Lanjut).
  const [waiting, setWaiting] = useState(false);
  const waitingRef = useRef(false);
  const arrivalRef = useRef(arrival);
  arrivalRef.current = arrival;
  const canContinue =
    problems.error === null && problems.error2 === null && arrivalMessage === null && !waiting;

  function setWait(value: boolean) {
    waitingRef.current = value;
    setWaiting(value);
  }

  function proceed() {
    const now1 = serialFieldProblems(text1Ref.current, text2Ref.current, pair, known);
    if (now1.error !== null || now1.error2 !== null || doneRef.current) return false;
    const numbers = [now1.serial, ...(pair ? [now1.serial2] : [])].filter(
      (value): value is string => !!value && value.trim() !== '',
    );
    if (itemId && numbers.some((value) => !arrivalRef.current.settled(value, itemId))) {
      setWait(true);
      return false;
    }
    setWait(false);
    if (arrivalMessageRef.current !== null) return false;
    doneRef.current = true;
    onScannedRef.current(now1.serial, pair ? now1.serial2 : undefined);
    return true;
  }

  const camera = useCameraScanner({
    open: true,
    deviceId,
    createEngine,
    now,
    onPayload: (payload) => {
      if (doneRef.current) return;
      const text = gate.accept(payload);
      if (text === null) return;
      setLast(text.replace(/\r?\n/g, ', '));
      const pick = pickSingleSerial(text);
      if (pick.serial === null) {
        setNote(pick.reason === 'many' ? NOTE_MANY : null);
        announce('rejected');
        return;
      }
      if (known(pick.serial)) {
        setNote('sudah ada di draft');
        announce('duplicate');
        return;
      }
      if (!pair) {
        set1(pick.serial);
        setNote(null);
        announce('added');
        proceed();
        return;
      }
      const cur1 = normalizeSerial(text1Ref.current);
      const cur2 = normalizeSerial(text2Ref.current);
      if (cur1 === '') {
        if (pick.serial === cur2) {
          setNote('sama dengan SN 2');
          announce('duplicate');
          return;
        }
        set1(pick.serial);
      } else if (cur2 === '') {
        if (pick.serial === cur1) {
          setNote(NOTE_SAME_1);
          announce('duplicate');
          return;
        }
        set2(pick.serial);
      } else {
        setNote('SN 1 dan SN 2 sudah terisi; kosongkan salah satu dulu');
        announce('rejected');
        return;
      }
      setNote(null);
      announce('added');
      proceed();
    },
  });

  // Setelah cek Barang Masuk selesai, lanjutkan yang tertahan (kena gerbang = tetap di langkah 1 dengan peringatan).
  useEffect(() => {
    if (waitingRef.current) proceed();
  });

  // Efek (bukan nilai awal): StrictMode memasang ulang efek.
  useEffect(() => {
    doneRef.current = false;
  }, []);

  function clearPair() {
    set1('');
    set2('');
    setNote(null);
  }

  function onKeyDown(event: React.KeyboardEvent<HTMLInputElement>) {
    if (event.key !== 'Enter' || event.nativeEvent.isComposing) return;
    event.preventDefault();
    proceed();
  }

  const resultFeedback: ScanFeedback | null = feedback;
  const showError1 = problems.error !== null && normalizeSerial(text1) !== '';
  const showError2 = problems.error2 !== null && normalizeSerial(text2) !== '';
  return (
    <>
      <div
        data-testid="scan-layout"
        className="flex min-h-0 flex-1 flex-col bg-black md:flex-row landscape:flex-row"
      >
        <div className="flex min-h-0 flex-1 bg-black">
          <ScanCameraPane
            camera={camera}
            deviceId={deviceId}
            onDeviceChange={setDeviceId}
            feedback={resultFeedback}
            resultText={note ?? last}
            fill
          />
        </div>
        <section
          aria-label={pair ? 'Pasangan serial' : 'Serial Number'}
          className="grid shrink-0 gap-2 border-t bg-popover p-3 md:w-72 md:border-t-0 md:border-l landscape:w-72 landscape:border-t-0 landscape:border-l"
        >
          <p aria-live="polite" className="text-sm">
            {pair
              ? text1 === ''
                ? 'Scan atau ketik SN 1 dan SN 2 untuk pasangan ini. Satu serial per kali scan.'
                : 'Scan atau ketik SN 2 untuk pasangan ini.'
              : 'Scan satu kode, atau ketik serialnya lalu Lanjut.'}
          </p>
          <div className={pair ? 'grid grid-cols-2 gap-2 text-sm' : 'text-sm'}>
            <div className="space-y-1">
              <Label htmlFor="scan-sn1" className="text-[10px] text-muted-foreground">
                {pair ? 'SN 1' : 'Serial (ketik atau scan)'}
              </Label>
              <Input
                id="scan-sn1"
                data-testid="pair-slot-1"
                value={text1}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                className="h-9 font-mono"
                aria-invalid={showError1 ? true : undefined}
                aria-describedby={showError1 ? 'scan-sn1-error' : undefined}
                onChange={(event) => set1(event.target.value.replace(/[\r\n]+/g, ' '))}
                onKeyDown={onKeyDown}
              />
            </div>
            {pair ? (
              <div className="space-y-1">
                <Label htmlFor="scan-sn2" className="text-[10px] text-muted-foreground">
                  SN 2
                </Label>
                <Input
                  id="scan-sn2"
                  data-testid="pair-slot-2"
                  value={text2}
                  placeholder="menunggu scan"
                  autoComplete="off"
                  autoCapitalize="characters"
                  spellCheck={false}
                  className="h-9 font-mono"
                  aria-invalid={showError2 ? true : undefined}
                  aria-describedby={showError2 ? 'scan-sn2-error' : undefined}
                  onChange={(event) => set2(event.target.value.replace(/[\r\n]+/g, ' '))}
                  onKeyDown={onKeyDown}
                />
              </div>
            ) : null}
          </div>
          {showError1 ? (
            <p id="scan-sn1-error" role="alert" className="text-xs text-destructive-text">
              {problems.error}
            </p>
          ) : null}
          {showError2 ? (
            <p id="scan-sn2-error" role="alert" className="text-xs text-destructive-text">
              {problems.error2}
            </p>
          ) : null}
          {waiting ? (
            <p
              role="status"
              data-testid="arrival-checking"
              className="text-xs text-muted-foreground"
            >
              Memeriksa Barang Masuk...
            </p>
          ) : null}
          {arrivalMessage !== null && !pair ? (
            <Button type="button" variant="outline" color="primary" size="sm" onClick={clearPair}>
              Scan ulang
            </Button>
          ) : null}
          {pair && (text1 !== '' || text2 !== '') ? (
            <Button type="button" variant="outline" color="primary" size="sm" onClick={clearPair}>
              Kosongkan SN 1 dan SN 2
            </Button>
          ) : null}
        </section>
      </div>
      <AlertDialogFooter className="bottom-0 mx-0 mb-0 shrink-0 flex-row rounded-none p-0">
        <div className="grid w-full grid-cols-2 gap-2 p-4">
          <Button
            type="button"
            variant="outline"
            color="primary"
            size="lg"
            className="h-11"
            onClick={onCancel}
          >
            Batal
          </Button>
          <Button
            type="button"
            size="lg"
            className="h-11"
            disabled={!canContinue}
            onClick={proceed}
          >
            Lanjut
          </Button>
        </div>
      </AlertDialogFooter>
    </>
  );
}
