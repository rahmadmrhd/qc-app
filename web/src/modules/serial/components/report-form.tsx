import { formatBuLabel } from '@shared/business-units';
import type { SerialLookupMatchDto } from '@shared/contract';
import { extractFileRefs } from '@shared/items';
import { normalizeSerial, SERIAL_LIMITS } from '@shared/serials';
import { useQueryClient } from '@tanstack/react-query';
import { type KeyboardEvent, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { serialKeys } from '../keys';
import { STATUS_LABEL, serialLabel } from '../lib/labels';
import { todayWib, toLocationOptions } from '../lib/locations';
import { useSerialLocations } from '../lib/use-serial-locations';
import { useActSerial, useReportNewSerial } from '../queries';
import { MessageField } from './act-fields';
import { EMPTY_ITEM_BU, ItemBuField, type ItemBuValue } from './item-bu-field';
import { SerialLocationField } from './serial-location-field';

/** Field yang galat servernya tampil di bawah field-nya; sisanya pesan umum. */
function fieldError(caught: unknown, key: string): string | undefined {
  return caught instanceof ApiError ? caught.fields?.[key] : undefined;
}

/** Pesan umum: galat yang seluruhnya milik field yang tampil tidak diulang di bawah. */
function generalMessage(caught: unknown, shown: readonly string[]): string | null {
  if (caught instanceof ApiError && caught.fields) {
    const rest = Object.keys(caught.fields).filter((key) => !shown.includes(key));
    if (rest.length === 0) return null;
  }
  return describeError(caught);
}

/** Id `<form>` laporan: tombol "Lapor rusak" milik `FormPage` halaman Lapor Rusak mengirimnya lewat `form={...}`. */
export const REPORT_FORM_ID = 'serial-report-form';

/** Keadaan Simpan yang dilaporkan form ke halaman (bar judul `FormPage`); `null` = tak ada form aktif. */
export interface ReportFormState {
  pending: boolean;
  canSubmit: boolean;
}

/**
 * Enter di kolom `input` (Item, BU, Lokasi: kolom pilihan) tidak boleh mengirim laporan: pengiriman implisit form
 * terjadi karena tombol "Lapor rusak" milik `FormPage` adalah tombol kirim form ini lewat `form=`, dan laporan tak
 * dapat dibatalkan (membuka laporan, menyurel/menotifikasi). Mengirim hanya lewat tombol. Editor catatan (bukan `input`)
 * tetap memakai Enter untuk baris baru.
 */
function blockEnterSubmit(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
}

/** Melaporkan keadaan Simpan ke halaman, dan `null` saat form dilepas. */
function useReportFormState(
  onStateChange: ((state: ReportFormState | null) => void) | undefined,
  pending: boolean,
  canSubmit: boolean,
) {
  useEffect(() => {
    onStateChange?.({ pending, canSubmit });
  }, [onStateChange, pending, canSubmit]);
  useEffect(() => () => onStateChange?.(null), [onStateChange]);
}

export interface ExistingReportFormProps {
  match: SerialLookupMatchDto;
  /** Laporan terbuka: pindah ke detail serial itu. */
  onDone: (serialId: string) => void;
  onStateChange?: (state: ReportFormState | null) => void;
}

/** Serial sudah tercatat dan Lolos: ringkasan unit + catatan wajib, lalu membuka laporan (`serials.act` `report_failure`). */
export function ExistingReportForm({ match, onDone, onStateChange }: ExistingReportFormProps) {
  const queryClient = useQueryClient();
  const act = useActSerial();
  const [message, setMessage] = useState('');
  // Gambar catatan yang masih diunggah: tombol lapor ditahan agar gambarnya tidak tertinggal.
  const [messageBusy, setMessageBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [messageError, setMessageError] = useState<string | undefined>();
  const tooManyImages = extractFileRefs(message).length > SERIAL_LIMITS.messageImagesMax;
  useReportFormState(
    onStateChange,
    act.isPending,
    !messageBusy && message.trim() !== '' && !tooManyImages,
  );

  async function submit() {
    setError(null);
    setMessageError(undefined);
    try {
      const saved = await act.mutateAsync({
        id: match.id,
        expectedUpdatedAt: match.updatedAt,
        occurredOn: todayWib(),
        message,
        action: 'report_failure',
      });
      toast.success(`Laporan dibuka untuk ${saved.serial}`);
      onDone(saved.id);
    } catch (caught) {
      setMessageError(fieldError(caught, 'message'));
      setError(generalMessage(caught, ['message']));
      // Serial berubah (atau laporan aktif muncul) sejak dicari: data pencarian dimuat ulang agar status terbaru tampil.
      if (caught instanceof ApiError && caught.code === 'CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: [...serialKeys.all, 'lookup'] });
      }
    }
  }

  return (
    <section
      aria-label="Laporkan Serial Number"
      className="space-y-4 rounded-lg border p-4"
      data-tour="report-result"
    >
      <UnitSummary match={match} />
      <form
        id={REPORT_FORM_ID}
        className="space-y-4"
        onKeyDown={blockEnterSubmit}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div data-tour="report-message">
          <MessageField
            id="report-message"
            required
            value={message}
            onChange={setMessage}
            error={
              tooManyImages
                ? `Maksimal ${SERIAL_LIMITS.messageImagesMax} gambar per catatan`
                : messageError
            }
            disabled={act.isPending}
            onBusyChange={setMessageBusy}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  );
}

/** Ringkasan unit yang ditemukan (kartu pada halaman Lapor Rusak). */
export function UnitSummary({ match }: { match: SerialLookupMatchDto }) {
  return (
    <dl className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
      <div>
        <dt className="text-xs text-muted-foreground">Serial Number</dt>
        <dd className="font-mono text-sm">{serialLabel(match)}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Item</dt>
        <dd className="text-sm">{match.itemLabel}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Business Unit</dt>
        <dd className="text-sm">{formatBuLabel({ code: match.buCode, name: match.buName })}</dd>
      </div>
      <div>
        <dt className="text-xs text-muted-foreground">Status dan lokasi</dt>
        <dd className="text-sm">
          {STATUS_LABEL[match.status]} · {match.locationName}
        </dd>
      </div>
    </dl>
  );
}

export interface NewReportFormProps {
  /** Serial yang dicari dan belum tercatat (sudah ternormalisasi). */
  serial: string;
  onDone: (serialId: string) => void;
  onStateChange?: (state: ReportFormState | null) => void;
}

/**
 * Serial belum tercatat: item, BU, lokasi, dan catatan wajib; serial dibuat langsung berstatus Dilaporkan
 * dan laporannya terbuka (`serials.reportNew`). Tanggal uji = hari ini (WIB).
 */
export function NewReportForm({ serial, onDone, onStateChange }: NewReportFormProps) {
  const queryClient = useQueryClient();
  const report = useReportNewSerial();
  const [item, setItem] = useState<ItemBuValue>(EMPTY_ITEM_BU);
  const [location, setLocation] = useState({ id: '', label: '' });
  const [message, setMessage] = useState('');
  const [serial2, setSerial2] = useState('');
  const [messageBusy, setMessageBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});
  const tooManyImages = extractFileRefs(message).length > SERIAL_LIMITS.messageImagesMax;

  // Hanya satu lokasi yang dapat dipilih: jadi bawaan, sekali saja.
  const { locations } = useSerialLocations();
  const decided = useRef(false);
  useEffect(() => {
    if (decided.current || locations.length === 0) return;
    decided.current = true;
    const [only] = toLocationOptions(locations);
    if (only && locations.length === 1) {
      setLocation((current) => (current.id === '' ? { id: only.id, label: only.label } : current));
    }
  }, [locations]);

  // Item berpasangan: nomor ke-2 wajib (server menolak unit tak lengkap atau nomor yang sudah dipakai unit lain).
  const pair = item.serialCount === 2;
  const ready =
    item.itemId !== '' &&
    item.buId !== '' &&
    location.id !== '' &&
    (!pair || normalizeSerial(serial2) !== '') &&
    message.trim() !== '' &&
    !tooManyImages;
  useReportFormState(onStateChange, report.isPending, !messageBusy && ready);

  async function submit() {
    setError(null);
    setFields({});
    try {
      const saved = await report.mutateAsync({
        serial,
        ...(pair ? { serial2: normalizeSerial(serial2) } : {}),
        itemId: item.itemId,
        buId: item.buId,
        locationId: location.id,
        message,
        occurredOn: todayWib(),
      });
      toast.success(`Serial Number ${saved.serial} dilaporkan rusak`);
      onDone(saved.id);
    } catch (caught) {
      const shown = ['itemId', 'buId', 'locationId', 'message', 'serial2'];
      setFields(caught instanceof ApiError && caught.fields ? caught.fields : {});
      setError(generalMessage(caught, shown));
      // Serial ternyata sudah terdaftar (dicatat orang lain sejak dicari): pencarian diulang.
      if (caught instanceof ApiError && caught.code === 'CONFLICT') {
        void queryClient.invalidateQueries({ queryKey: [...serialKeys.all, 'lookup'] });
      }
    }
  }

  return (
    <section
      aria-label="Serial Number belum tercatat"
      className="space-y-4 rounded-lg border p-4"
      data-tour="report-result"
    >
      <p className="text-sm">
        Serial Number <span className="font-mono font-medium">{serial}</span> belum tercatat. Isi
        item, BU, dan lokasinya, lalu laporkan. Serial Number akan dicatat langsung sebagai
        Dilaporkan.
      </p>
      <form
        id={REPORT_FORM_ID}
        className="space-y-4"
        onKeyDown={blockEnterSubmit}
        onSubmit={(event) => {
          event.preventDefault();
          void submit();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2" data-tour="report-new-fields">
          <ItemBuField
            idPrefix="report"
            label="Item"
            buFieldLabel="Business Unit"
            required
            value={item}
            onChange={setItem}
            error={fields.itemId}
            buError={fields.buId}
            disabled={report.isPending}
          />
          {pair ? (
            <div className="space-y-1.5">
              <Label htmlFor="report-serial2" required>
                Serial ke-2
              </Label>
              <Input
                id="report-serial2"
                aria-required="true"
                className="font-mono"
                value={serial2}
                disabled={report.isPending}
                aria-invalid={fields.serial2 ? true : undefined}
                maxLength={SERIAL_LIMITS.serialMax * 4}
                onChange={(event) => setSerial2(event.target.value)}
              />
              {fields.serial2 ? (
                <p role="alert" className="text-xs text-destructive-text">
                  {fields.serial2}
                </p>
              ) : null}
            </div>
          ) : null}
          <div className="space-y-1.5">
            <SerialLocationField
              id="report-location"
              required
              label="Lokasi"
              value={location.id}
              valueLabel={location.label}
              onChange={(id, label) => setLocation({ id, label })}
              error={fields.locationId}
              disabled={report.isPending}
            />
          </div>
        </div>
        <div data-tour="report-message">
          <MessageField
            id="report-message"
            required
            value={message}
            onChange={setMessage}
            error={
              tooManyImages
                ? `Maksimal ${SERIAL_LIMITS.messageImagesMax} gambar per catatan`
                : fields.message
            }
            disabled={report.isPending}
            onBusyChange={setMessageBusy}
          />
        </div>
        {error ? (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
      </form>
    </section>
  );
}
