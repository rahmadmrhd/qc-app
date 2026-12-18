import {
  isIsoDate,
  normalizeSerial,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  serialProblem,
} from '@shared/serials';
import { Check, Pencil, ScanBarcode } from 'lucide-react';
import {
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AttachmentView, FileDropZone } from '@/components/file-dialog';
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
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { BarcodeEngine } from '../lib/barcode-engine';
import { createPayloadGate } from '../lib/camera-payload';
import { DRAFT_FULL_NOTE, type StagingSticker } from '../lib/draft';
import { type ProofPhotoRef, proofSource } from '../lib/proof-source';
import type { StagingQcForm } from '../lib/qc-form';
import { type ScanFeedback, useScanFeedback } from '../lib/scan-feedback';
import { type IsKnown, pickSingleSerial } from '../lib/scan-table';
import type { StampPreviewInput } from '../lib/stamp-preview';
import { useCameraScanner } from '../lib/use-camera-scanner';
import type { ProofSession } from '../lib/use-proof-uploads';
import { discardProofPhotos } from '../queries';
import { PhotoAddButtons, PhotoAddMenu, ProofPhotoAdder } from './proof-photo-adder';
import { proofAttachmentItems } from './proof-photo-field';
import { ScanCameraPane } from './scan-camera-pane';
import { SerialLocationField } from './serial-location-field';
import { SerialNoteField } from './serial-note-field';

/** Informasi item (dari Default) yang ditampilkan di langkah konfirmasi dan dipakai pratinjau cap. */
export interface StrictInfo {
  itemLabel: string;
  buLabel: string;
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
  /** Hanya dari alur Tipe berform: pilihan stiker dari dialog (`null`/tak ada = bawaan semua yang berlaku). */
  stickers?: StagingSticker[] | null;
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
  const [editing, setEditing] = useState(false);
  const [testDate, setTestDate] = useState(info.testDate);
  const [location, setLocation] = useState({
    id: info.locationId ?? '',
    label: info.locationLabel,
  });
  const [sample, setSample] = useState(info.sample ?? false);
  const [note, setNote] = useState(info.note ?? '');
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
  const normalized = normalizeSerial(serialText);
  const problem = serialProblem(normalized);
  const serialError =
    problem === 'empty'
      ? 'Isi serial dulu.'
      : problem === 'too_long'
        ? `Terlalu panjang (maks. ${SERIAL_LIMITS.serialMax} karakter).`
        : problem === 'control_chars'
          ? 'Ada karakter yang tidak boleh dipakai.'
          : isKnown(normalized)
            ? 'Sudah ada di draft.'
            : null;
  // Item pair: SN 2 wajib terisi, sah, berbeda dari SN 1, dan belum dipakai.
  const normalized2 = normalizeSerial(serialText2);
  const problem2 = serialProblem(normalized2);
  const serialError2 = !isPair
    ? null
    : problem2 === 'empty'
      ? 'Isi SN 2 dulu.'
      : problem2 === 'too_long'
        ? `SN 2 terlalu panjang (maks. ${SERIAL_LIMITS.serialMax} karakter).`
        : problem2 === 'control_chars'
          ? 'SN 2 memuat karakter yang tidak boleh dipakai.'
          : normalized2 === normalized
            ? 'SN 2 tidak boleh sama dengan SN 1.'
            : isKnown(normalized2)
              ? 'SN 2 sudah ada di draft.'
              : null;
  const missingPhotos = Math.max(0, info.proofMin - photos.length - running);
  const room = Math.max(0, max - photos.length - running);
  const dateOk = isIsoDate(testDate);
  // Lokasi hanya diperiksa bila Default menyebut id-nya (kosong = isian tak dapat dikosongkan di sini).
  const locationOk = info.locationId === undefined || location.id !== '';
  const canSave =
    serialError === null && serialError2 === null && dateOk && locationOk && missingPhotos === 0;
  const hint =
    serialError !== null
      ? serialError
      : serialError2 !== null
        ? serialError2
        : !locationOk
          ? 'Pilih lokasi dulu.'
          : !dateOk
            ? 'Isi tanggal uji dulu.'
            : missingPhotos > 0
              ? `Butuh ${missingPhotos} foto lagi`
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
    onConfirm({
      clientId: ownerId,
      serial: normalized,
      ...(isPair ? { serial2: normalized2 } : {}),
      testDate,
      locationId: location.id,
      locationLabel: location.label,
      sample,
      note: note.trim(),
      photos: photosRef.current,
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
    () => ({ ...info.stamp, locationLabel: location.label, serial: stampSerial }),
    [info.stamp, location.label, stampSerial],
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
          ? 'Arahkan kamera ke satu QR atau barcode. Setelah terbaca, lanjut ke konfirmasi dan foto bukti.'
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
        />
      ) : (
        <ProofPhotoAdder room={room} stamp={stamp} onAdd={(files) => own.add(files)}>
          {(triggers) => (
            <>
              <div
                data-testid="strict-confirm"
                className="grid min-h-0 flex-1 content-start gap-4 overflow-y-auto p-4 md:grid-cols-2 landscape:grid-cols-2"
              >
                <div className="space-y-4">
                  <section
                    aria-label="Informasi item"
                    className="space-y-1 rounded-lg border p-3 text-sm"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-medium">{info.itemLabel}</p>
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
                    </div>
                    {editing ? (
                      <div className="space-y-3 pt-1">
                        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-muted-foreground">
                          <dt>Business Unit</dt>
                          <dd className="text-foreground">{info.buLabel}</dd>
                        </dl>
                        <SerialLocationField
                          id="strict-location"
                          label="Lokasi"
                          required
                          value={location.id}
                          valueLabel={location.label}
                          onChange={(id, label) => setLocation({ id, label })}
                        />
                        <div className="space-y-1.5">
                          <Label htmlFor="strict-test-date" required>
                            Tanggal uji
                          </Label>
                          <Input
                            id="strict-test-date"
                            type="date"
                            value={testDate}
                            aria-invalid={!dateOk ? true : undefined}
                            onChange={(event) => setTestDate(event.target.value)}
                          />
                        </div>
                        <div className="flex items-center gap-2">
                          <Checkbox
                            id="strict-sample"
                            checked={sample}
                            onCheckedChange={(on) => setSample(on === true)}
                          />
                          <Label htmlFor="strict-sample">Sample</Label>
                        </div>
                      </div>
                    ) : (
                      <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-muted-foreground">
                        <dt>Business Unit</dt>
                        <dd className="text-foreground">{info.buLabel}</dd>
                        <dt>Lokasi</dt>
                        <dd className="text-foreground">{location.label}</dd>
                        <dt>Tanggal uji</dt>
                        <dd className="text-foreground">{testDate}</dd>
                        {sample ? (
                          <>
                            <dt>Sample</dt>
                            <dd className="text-foreground">Ya</dd>
                          </>
                        ) : null}
                      </dl>
                    )}
                    <p className="pt-1 font-medium text-warning-text">
                      Wajib foto minimal {info.proofMin}
                      {isPair ? ' per pasangan serial' : ''}
                    </p>
                  </section>
                  <div className="space-y-1.5">
                    <Label htmlFor="strict-serial" required>
                      {isPair ? 'SN 1' : 'Serial Number'}
                    </Label>
                    <div className="flex items-start gap-2">
                      <Input
                        id="strict-serial"
                        aria-required="true"
                        value={serialText}
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        className="min-w-0 flex-1 font-mono"
                        aria-invalid={serialError !== null ? true : undefined}
                        aria-describedby={serialError !== null ? 'strict-serial-error' : undefined}
                        onChange={(event) =>
                          setSerialText(event.target.value.replace(/[\r\n]+/g, ' '))
                        }
                      />
                      <Button
                        type="button"
                        variant="outline"
                        color="primary"
                        className="shrink-0"
                        onClick={requestRescan}
                      >
                        <ScanBarcode aria-hidden />
                        Scan ulang
                      </Button>
                    </div>
                    {serialError !== null ? (
                      <p
                        id="strict-serial-error"
                        role="alert"
                        className="text-xs text-destructive-text"
                      >
                        {serialError}
                      </p>
                    ) : null}
                  </div>
                  {isPair ? (
                    <div className="space-y-1.5">
                      <Label htmlFor="strict-serial2" required>
                        SN 2
                      </Label>
                      <Input
                        id="strict-serial2"
                        aria-required="true"
                        value={serialText2}
                        placeholder="menunggu scan"
                        autoComplete="off"
                        autoCapitalize="characters"
                        spellCheck={false}
                        className="font-mono"
                        aria-invalid={serialError2 !== null ? true : undefined}
                        aria-describedby={
                          serialError2 !== null ? 'strict-serial2-error' : undefined
                        }
                        onChange={(event) =>
                          setSerialText2(event.target.value.replace(/[\r\n]+/g, ' '))
                        }
                      />
                      {serialError2 !== null ? (
                        <p
                          id="strict-serial2-error"
                          role="alert"
                          className="text-xs text-destructive-text"
                        >
                          {serialError2}
                        </p>
                      ) : null}
                    </div>
                  ) : null}
                  <SerialNoteField
                    id="strict-note"
                    label="Catatan (opsional)"
                    value={note}
                    onChange={setNote}
                  />
                </div>
                <FileDropZone
                  accept={proofSource.mimeTypes}
                  disabled={triggers.disabled}
                  className="space-y-2"
                  onFiles={(files, rejected) => triggers.openFiles(files, rejected)}
                >
                  <section aria-label="Lampiran foto" className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <h3 className="text-sm font-medium">Lampiran foto</h3>
                      <PhotoAddButtons triggers={triggers} />
                    </div>
                    <p className="text-xs text-muted-foreground">
                      {photos.length + running} dari minimal {info.proofMin} (maks. {max})
                    </p>
                    <AttachmentView
                      items={items}
                      pending={own.entries}
                      layout="grid"
                      label="serial ini"
                      onRemove={removePhoto}
                      onRetry={own.retry}
                      onCancel={own.remove}
                    />
                  </section>
                </FileDropZone>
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

/** Penanda dua langkah item pair: "Pasangan serial" lalu "Foto bukti". */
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
      {item(2, 'Foto bukti')}
    </ol>
  );
}

/**
 * Langkah 1: kamera layar penuh tanpa tabel. Item biasa: bacaan sah pertama (belum ada di draft) membawa ke langkah
 * konfirmasi. Item pair: kamera tetap menyala sampai SN 1 dan SN 2 terisi (serial yang sama, atau yang sudah dipakai
 * di draft, ditolak); baru lalu pindah ke langkah konfirmasi.
 */
export function ScanStep({
  pair,
  isKnownRef,
  onScanned,
  onCancel,
  createEngine,
  now,
}: {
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
  // Item pair: SN 1 yang sudah terbaca (kamera menunggu SN 2).
  const [first, setFirst] = useState<string | null>(null);
  const firstRef = useRef<string | null>(null);
  // Sesudah serial diterima, bacaan berikutnya (sebelum render ulang) diabaikan.
  const doneRef = useRef(false);
  const onScannedRef = useRef(onScanned);
  onScannedRef.current = onScanned;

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
      if (isKnownRef.current?.(pick.serial)) {
        setNote('sudah ada di draft');
        announce('duplicate');
        return;
      }
      if (pair) {
        const firstSerial = firstRef.current;
        if (firstSerial === null) {
          firstRef.current = pick.serial;
          setFirst(pick.serial);
          setNote(null);
          announce('added');
          return;
        }
        if (pick.serial === firstSerial) {
          setNote('sama dengan SN 1');
          announce('duplicate');
          return;
        }
        doneRef.current = true;
        setNote(null);
        announce('added');
        onScannedRef.current(firstSerial, pick.serial);
        return;
      }
      doneRef.current = true;
      setNote(null);
      announce('added');
      onScannedRef.current(pick.serial);
    },
  });

  // Efek (bukan nilai awal): StrictMode memasang ulang efek.
  useEffect(() => {
    doneRef.current = false;
  }, []);

  function restartPair() {
    firstRef.current = null;
    setFirst(null);
    setNote(null);
  }

  const resultFeedback: ScanFeedback | null = feedback;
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
        {pair ? (
          <section
            aria-label="Pasangan serial"
            className="grid shrink-0 gap-2 border-t bg-popover p-3 md:w-72 md:border-t-0 md:border-l landscape:w-72 landscape:border-t-0 landscape:border-l"
          >
            <p aria-live="polite" className="text-sm">
              {first === null
                ? 'Scan SN 1 untuk pasangan ini. Satu serial per kali.'
                : 'Scan SN 2 untuk pasangan ini. Satu serial per kali.'}
            </p>
            <div className="grid grid-cols-2 gap-2 text-sm">
              <div>
                <p className="text-[10px] text-muted-foreground">SN 1</p>
                <p
                  data-testid="pair-slot-1"
                  className={`h-8 truncate rounded-md border px-2 font-mono leading-8 ${first === null ? 'border-primary/60 ring-2 ring-primary/40' : ''}`}
                >
                  {first ?? ''}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-muted-foreground">SN 2</p>
                <p
                  data-testid="pair-slot-2"
                  className={`h-8 truncate rounded-md border border-dashed px-2 leading-8 text-muted-foreground ${first !== null ? 'ring-2 ring-primary/40' : ''}`}
                >
                  menunggu scan
                </p>
              </div>
            </div>
            {first !== null ? (
              <Button
                type="button"
                variant="outline"
                color="primary"
                size="sm"
                onClick={restartPair}
              >
                Ulangi dari SN 1
              </Button>
            ) : null}
          </section>
        ) : null}
      </div>
      <AlertDialogFooter className="bottom-0 mx-0 mb-0 shrink-0 flex-row rounded-none p-0">
        <div className="grid w-full grid-cols-1 p-4">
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
        </div>
      </AlertDialogFooter>
    </>
  );
}
