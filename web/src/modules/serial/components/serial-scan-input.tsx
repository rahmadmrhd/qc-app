import { splitSerialPairInput } from '@shared/serials';
import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import { api } from '@/lib/api';
import { cn } from '@/lib/utils';
import { DRAFT_FULL_NOTE } from '../lib/draft';
import {
  FEEDBACK_FLASH,
  FEEDBACK_TEXT,
  FEEDBACK_TEXT_COLOR,
  type ScanFeedback,
  useScanFeedback,
} from '../lib/scan-feedback';
import type { IsKnown } from '../lib/scan-table';
import { pickSingleSerial } from '../lib/scan-table';
import {
  CameraScanButton,
  type CameraScanButtonProps,
  type StrictScan,
} from './camera-scan-button';
import { StrictScanHost } from './strict-scan-host';

const STRICT_MANY_NOTE = 'Item ini wajib foto: satu serial per kali';
const PAIR_BOTH_NOTE =
  'Tipe pair: isi SN 1 dan SN 2 sekaligus (pisahkan dengan tab), atau pindai dengan kamera';

export type { ScanFeedback };

export interface SerialScanInputProps {
  id: string;
  label: string;
  /** Dipanggil dengan isi yang dikirim (satu serial, atau banyak baris dari tempelan); mengembalikan hasilnya. */
  onSubmit(text: string): ScanFeedback;
  disabled?: boolean;
  autoFocus?: boolean;
  /** Teks umpan balik pengganti (mis. "Dicari" bagi pencarian, bukan "Ditambahkan"). */
  feedbackText?: Partial<Record<ScanFeedback, string>>;
  /** Serial (ternormalisasi) yang sudah dimiliki halaman (mis. di draft): pemindai kamera tidak menambahkannya lagi. */
  isKnown?: IsKnown;
  /** Halaman satu-serial (Lapor Rusak): dialog kamera tanpa tabel, serial sah pertama langsung dipakai. */
  cameraSingle?: boolean;
  /** Sisa kapasitas draft halaman (jumlah baris yang masih boleh ditambah), dibaca tiap bacaan kamera. */
  cameraCapacity?: () => number;
  /** Hasil semua baris sesudah Simpan di dialog kamera (menggantikan toast ringkasan dialog). */
  onCameraSaved?: CameraScanButtonProps['onSaved'];
  /**
   * Item wajib foto: satu serial per kali lewat dialog dua langkah. Tempel, ketik, dan pemindai fisik (satu serial sah
   * yang belum ada di draft) membuka dialog langsung di langkah konfirmasi; tempelan banyak serial ditolak.
   */
  strict?: StrictScan | undefined;
  /** Item pair (tidak wajib foto): dialog kamera memuat dua field serial per baris dan Simpan menghitung unit. */
  cameraPair?: CameraScanButtonProps['pair'];
}

export function SerialScanInput({
  id,
  label,
  onSubmit,
  disabled = false,
  autoFocus = false,
  feedbackText,
  isKnown,
  cameraSingle,
  cameraCapacity,
  onCameraSaved,
  strict,
  cameraPair,
}: SerialScanInputProps) {
  const [value, setValue] = useState('');
  const { feedback, announce } = useScanFeedback();
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const [strictSerial, setStrictSerial] = useState<string | null>(null);
  const [strictSerial2, setStrictSerial2] = useState('');
  const [strictOwner, setStrictOwner] = useState('');
  const [strictNote, setStrictNote] = useState<string | null>(null);

  function submit(text: string) {
    if (strict) {
      submitStrict(text, strict);
      return;
    }
    announce(onSubmit(text));
    inputRef.current?.focus();
  }

  function submitStrict(text: string, context: StrictScan) {
    // Item pair: satu unit per kali; baris dua sel (SN 1 dan SN 2) membuka dialog dengan kedua serial terisi, satu
    // sel hanya SN 1 (SN 2 diisi di langkah konfirmasi).
    const pair = context.info.serialCount === 2;
    let serial2 = '';
    let pick: { serial: string } | { serial: null; reason: 'many' | 'invalid' };
    if (pair) {
      const units = splitSerialPairInput(text, 2).units;
      const unit = units[0];
      pick =
        units.length > 1
          ? { serial: null, reason: 'many' }
          : unit === undefined
            ? { serial: null, reason: 'invalid' }
            : { serial: unit.serial };
      serial2 = unit?.serial2 ?? '';
    } else {
      pick = pickSingleSerial(text);
    }
    if (pick.serial === null) {
      setStrictNote(pick.reason === 'many' ? STRICT_MANY_NOTE : null);
      announce('rejected');
      inputRef.current?.focus();
      return;
    }
    if (context.isKnown(pick.serial) || (serial2 !== '' && context.isKnown(serial2))) {
      setStrictNote(null);
      announce('duplicate');
      inputRef.current?.focus();
      return;
    }
    // Draft penuh: jangan buka dialog (pengguna akan memotret lalu kehilangan fotonya).
    if (context.capacity && context.capacity() <= 0) {
      setStrictNote(DRAFT_FULL_NOTE);
      announce('rejected');
      inputRef.current?.focus();
      return;
    }
    // Tipe berform pair: satu form untuk satu pasangan, jadi kedua nomor harus sudah ada sebelum form dibuka.
    if (pair && context.qc && serial2 === '') {
      setStrictNote(PAIR_BOTH_NOTE);
      announce('rejected');
      inputRef.current?.focus();
      return;
    }
    setStrictNote(null);
    void openIfArrivalOk(context, pick.serial, serial2);
  }

  /**
   * Gerbang tipe Barang Masuk SEBELUM dialog wajib foto/Form QC terbuka: serial salah tipe ditolak dengan toast saja,
   * tanpa dialog (galat jaringan tidak memblokir; server tetap penegak saat simpan).
   */
  async function openIfArrivalOk(context: StrictScan, serial: string, serial2: string) {
    const itemId = context.info.itemId ?? '';
    const numbers = [serial, serial2].filter((entry) => entry.trim() !== '');
    if (itemId !== '' && numbers.length > 0) {
      try {
        const results = await api('arrivals.checkSerials', {
          items: numbers.map((entry) => ({ serial: entry, itemId })),
        });
        const bad = results.find((result) => !result.ok);
        if (bad) {
          toast.error(`${bad.message ?? 'Tipe tidak cocok'} Serial tidak ditambahkan.`, {
            id: 'arrival-gate-scan',
            duration: 10_000,
          });
          announce('rejected');
          inputRef.current?.focus();
          return;
        }
      } catch {
        // Cek gagal (jaringan): lanjut, server menegakkan saat simpan.
      }
    }
    const recorded = await context.info.rejectRecorded?.(numbers);
    if (recorded) {
      toast.error(recorded, { id: 'serial-recorded-scan', duration: 10_000 });
      announce('rejected');
      inputRef.current?.focus();
      return;
    }
    setStrictOwner(context.newOwnerId());
    setStrictSerial2(serial2);
    setStrictSerial(serial);
  }

  function submitTyped() {
    if (value.trim() === '') return false;
    const text = value;
    setValue('');
    submit(text);
    return true;
  }

  return (
    <div className="space-y-1.5">
      <div className="flex items-center justify-between gap-2">
        <Label htmlFor={id}>{label}</Label>
        <CameraScanButton
          onScan={onSubmit}
          isKnown={isKnown}
          single={cameraSingle}
          onSaved={onCameraSaved}
          draftCapacity={cameraCapacity}
          strict={strict}
          pair={cameraPair}
          disabled={disabled}
        />
      </div>
      <Textarea
        id={id}
        ref={inputRef}
        rows={1}
        value={value}
        disabled={disabled}
        autoFocus={autoFocus}
        autoComplete="off"
        autoCapitalize="characters"
        spellCheck={false}
        className={cn(
          'min-h-9 max-h-40 font-mono transition-colors',
          feedback !== null && FEEDBACK_FLASH[feedback],
        )}
        onChange={(event) => setValue(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'Enter' && !event.shiftKey) {
            event.preventDefault();
            submitTyped();
            return;
          }
          // Banyak pemindai menutup pembacaan dengan Tab: dianggap terminator (kolom kosong = Tab biasa).
          if (event.key === 'Tab' && !event.shiftKey && value.trim() !== '') {
            event.preventDefault();
            submitTyped();
          }
        }}
        onPaste={(event) => {
          const pasted = event.clipboardData.getData('text');
          if (!/[\r\n]/.test(pasted)) return;
          event.preventDefault();
          // Teks yang sudah diketik ikut terkirim (tempelan disisipkan di kursor), lalu kolom dikosongkan.
          const field = event.currentTarget;
          const start = field.selectionStart ?? value.length;
          const end = field.selectionEnd ?? start;
          const text = `${value.slice(0, start)}${pasted}${value.slice(end)}`;
          setValue('');
          submit(text);
        }}
      />
      <p
        aria-live="polite"
        className={cn('min-h-4 text-xs', feedback ? FEEDBACK_TEXT_COLOR[feedback] : '')}
      >
        {feedback
          ? feedback === 'rejected' && strictNote !== null
            ? `${FEEDBACK_TEXT.rejected}: ${strictNote}`
            : (feedbackText?.[feedback] ?? FEEDBACK_TEXT[feedback])
          : ''}
      </p>
      {strict && strictSerial !== null ? (
        <StrictScanHost
          strict={strict}
          ownerId={strictOwner}
          initialSerial={strictSerial}
          initialSerial2={strictSerial2}
          onClose={() => {
            setStrictSerial(null);
            inputRef.current?.focus();
          }}
        />
      ) : null}
    </div>
  );
}
