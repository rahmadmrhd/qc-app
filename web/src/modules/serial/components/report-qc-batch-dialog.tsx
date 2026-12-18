import { formatBuLabel } from '@shared/business-units';
import type { SerialReportUnitDto } from '@shared/contract';
import {
  extractMentionTokens,
  findUnknownMentions,
  type SerialMentionCandidate,
} from '@shared/serial-mentions';
import { normalizeSerial, SERIAL_LIMITS } from '@shared/serials';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { todayWib } from '../lib/locations';
import { createSerialMentionExtension } from '../lib/mention-extension';
import { useSerialLocations } from '../lib/use-serial-locations';
import {
  serialServiceLocationsQueryOptions,
  serialStickerOptionsQueryOptions,
  useActSerialReportBatch,
} from '../queries';
import { RecheckStickerList } from './act-fields';
import { choicesFor, RecheckBuField, useWritableBus } from './recheck-bu-field';
import { SerialLocationField } from './serial-location-field';
import { UnitChipsList } from './unit-chips-list';

export type QcBatchAction = 'send' | 'receive' | 'recheck_pass' | 'recheck_fail';

export interface ReportQcBatchDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reportId: string;
  buId: string;
  buCode: string;
  buName: string;
  action: QcBatchAction;
  units: readonly SerialReportUnitDto[];
  onDone?: () => void;
}

const ACTION_TITLE: Record<QcBatchAction, string> = {
  send: 'Kirim ke servis',
  receive: 'Terima Serial Number kembali di QC',
  recheck_pass: 'Cek ulang — Lolos',
  recheck_fail: 'Cek ulang — Tidak lolos',
};

const ACTION_DESC: Record<QcBatchAction, string> = {
  send: 'Serial Number terpilih dikirim ke tim servis (Dalam pengiriman sampai diterima).',
  receive: 'Konfirmasi Serial Number terpilih sudah kembali ke QC.',
  recheck_pass: 'Serial Number terpilih dinyatakan Lolos dan kasusnya ditutup.',
  recheck_fail: 'Serial Number tetap berstatus Dilaporkan dan siap dikirim ulang ke servis.',
};

const FORM_ID = 'serial-report-qc-batch-form';

interface ItemGroup {
  itemId: string;
  itemLabel: string;
  sampleSerialId: string;
  serials: string[];
}

function ItemStickerSection({
  group,
  buId,
  checked,
  disabled,
  onToggle,
}: {
  group: ItemGroup;
  buId: string;
  checked: ReadonlySet<string>;
  disabled: boolean;
  onToggle: (stickerId: string, on: boolean) => void;
}) {
  const query = useQuery({
    ...serialStickerOptionsQueryOptions(group.itemId, buId, group.sampleSerialId),
    enabled: buId !== '',
  });
  const stickers = query.data?.stickers ?? [];
  if (query.isPending) {
    return <p className="text-xs text-muted-foreground">Memuat stiker {group.itemLabel}…</p>;
  }
  if (stickers.length === 0) return null;
  return (
    <section
      aria-label={`Stiker ${group.itemLabel}`}
      className="space-y-2 rounded-lg border bg-muted/20 p-3"
    >
      <p className="text-xs font-medium">
        {group.itemLabel} <span className="text-muted-foreground">({group.serials.length})</span>
      </p>
      <RecheckStickerList
        idPrefix={`qc-batch-st-${group.itemId}`}
        rows={stickers.map((s) => ({
          stickerId: s.id,
          name: s.name,
          qty: 0,
          inactive: false,
          hint: '',
        }))}
        checked={checked}
        onToggle={onToggle}
        disabled={disabled}
      />
    </section>
  );
}

/**
 * Dialog Aksi Massal QC (`serial: edit`): menampilkan chip `Tipe · Serial` dengan tombol `×`, tanggal, tujuan/stiker
 * per tipe item, catatan opsional, dan submit atomik lewat `serialReports.actBatch`.
 */
export function ReportQcBatchDialog({
  open,
  onOpenChange,
  reportId,
  buId,
  buCode,
  buName,
  action,
  units,
  onDone,
}: ReportQcBatchDialogProps) {
  const today = todayWib();
  const actBatch = useActSerialReportBatch();
  const { locations: activeLocations } = useSerialLocations();
  const serviceLocations = useQuery({
    ...serialServiceLocationsQueryOptions(),
    enabled: open && action === 'send',
  });
  const { bus, loading: busLoading } = useWritableBus(open && action === 'recheck_pass');

  const [clientId, setClientId] = useState(() => newUuid());
  const [selectedUnits, setSelectedUnits] = useState<SerialReportUnitDto[]>([]);
  const [occurredOn, setOccurredOn] = useState(today);
  const [message, setMessage] = useState('');
  const [toLocation, setToLocation] = useState({ id: '', label: '' });
  const [shipmentNote, setShipmentNote] = useState('');
  const [targetBu, setTargetBu] = useState({
    buId,
    buLabel: formatBuLabel({ code: buCode, name: buName }),
  });
  const [stickersByItem, setStickersByItem] = useState<Record<string, Set<string>>>({});
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  useEffect(() => {
    if (!open) return;
    setClientId(newUuid());
    setSelectedUnits([...units]);
    setOccurredOn(todayWib());
    setMessage('');
    setToLocation({ id: '', label: '' });
    setShipmentNote('');
    setTargetBu({ buId, buLabel: formatBuLabel({ code: buCode, name: buName }) });
    setStickersByItem({});
    setError(null);
    setFieldErrors({});
  }, [open, units, buId, buCode, buName]);

  const serviceList = serviceLocations.data?.locations ?? [];
  const needsServiceChoice = action === 'send' && serviceList.length > 1;
  const onlyService = action === 'send' && serviceList.length === 1 ? serviceList[0] : undefined;

  const originInactive =
    action === 'receive' &&
    activeLocations.length > 0 &&
    selectedUnits.some(
      (u) =>
        u.transitToLocationId !== null &&
        !activeLocations.some((loc) => loc.id === u.transitToLocationId),
    );
  const needsQcLocation = originInactive || fieldErrors.toLocationId !== undefined;
  const showLocationField = needsServiceChoice || needsQcLocation;

  const minDate = useMemo(() => {
    if (action === 'send') return undefined;
    let min: string | undefined;
    for (const u of selectedUnits) {
      if (u.custody === 'transit' && u.transitOn) {
        if (!min || u.transitOn > min) min = u.transitOn;
      }
    }
    return min;
  }, [action, selectedUnits]);

  const buChoices = useMemo(() => {
    const allowed = bus ? bus.map((b) => b.id) : [buId];
    return choicesFor(allowed, bus, [{ id: buId, code: buCode, name: buName }]);
  }, [bus, buId, buCode, buName]);

  const itemGroups = useMemo<ItemGroup[]>(() => {
    if (action !== 'recheck_pass' && action !== 'recheck_fail') return [];
    const byItem = new Map<string, ItemGroup>();
    for (const u of selectedUnits) {
      const existing = byItem.get(u.itemId);
      if (existing) {
        existing.serials.push(u.serial);
      } else {
        byItem.set(u.itemId, {
          itemId: u.itemId,
          itemLabel: u.itemLabel,
          sampleSerialId: u.serialId,
          serials: [u.serial],
        });
      }
    }
    return [...byItem.values()];
  }, [action, selectedUnits]);

  const candidatesRef = useRef<SerialMentionCandidate[]>([]);
  candidatesRef.current = selectedUnits.map((u) => ({
    serial: u.serial,
    ...(u.serial2 ? { serial2: u.serial2 } : {}),
    itemLabel: u.itemLabel,
  }));
  const mentionExt = useMemo(
    () =>
      createSerialMentionExtension({
        getCandidates: () => candidatesRef.current,
        placement: 'top',
      }),
    [],
  );
  const knownSerials = useMemo(() => {
    const set = new Set<string>();
    for (const u of selectedUnits) {
      set.add(normalizeSerial(u.serial));
      if (u.serial2) set.add(normalizeSerial(u.serial2));
    }
    return set;
  }, [selectedUnits]);
  const unknownMentions = useMemo(() => {
    if (extractMentionTokens(message).length === 0) return [];
    return findUnknownMentions(message, knownSerials);
  }, [message, knownSerials]);

  const dateError =
    occurredOn === ''
      ? 'Wajib diisi'
      : occurredOn > today
        ? 'Tanggal tidak boleh di masa depan'
        : minDate !== undefined && occurredOn < minDate
          ? `Tanggal tidak boleh sebelum tanggal kirim (${minDate})`
          : undefined;

  const submitDisabled =
    actBatch.isPending ||
    selectedUnits.length === 0 ||
    Boolean(dateError) ||
    [...message].length > SERIAL_LIMITS.messageMax ||
    unknownMentions.length > 0 ||
    (action === 'send' && serviceLocations.isPending) ||
    ((needsServiceChoice || originInactive) && toLocation.id === '') ||
    (action === 'recheck_pass' && targetBu.buId === '');

  const stickerBuId = action === 'recheck_pass' ? targetBu.buId : buId;

  function toggleSticker(itemId: string, stickerId: string, on: boolean) {
    setStickersByItem((prev) => {
      const next = new Set(prev[itemId] ?? []);
      if (on) next.add(stickerId);
      else next.delete(stickerId);
      return { ...prev, [itemId]: next };
    });
  }

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) return;
    setError(null);
    setFieldErrors({});
    try {
      await actBatch.mutateAsync({
        id: reportId,
        clientId,
        action,
        occurredOn,
        message,
        ...(showLocationField && toLocation.id !== '' ? { toLocationId: toLocation.id } : {}),
        ...(action === 'send' && shipmentNote.trim() !== ''
          ? { shipmentNote: shipmentNote.trim() }
          : {}),
        ...(action === 'recheck_pass' && targetBu.buId !== '' && targetBu.buId !== buId
          ? { buId: targetBu.buId }
          : {}),
        rows: selectedUnits.map((u) => {
          const picked = [...(stickersByItem[u.itemId] ?? [])];
          return picked.length > 0
            ? { serialId: u.serialId, stickerIds: picked }
            : { serialId: u.serialId };
        }),
      });
      setClientId(newUuid());
      toast.success(`${ACTION_TITLE[action]} berhasil (${selectedUnits.length} Serial Number)`);
      onOpenChange(false);
      onDone?.();
    } catch (caught) {
      if (caught instanceof ApiError && caught.fields) {
        setFieldErrors(caught.fields);
      }
      setError(describeError(caught));
    }
  }

  return (
    <FormDialogShell
      open={open}
      onOpenChange={(next) => {
        if (!actBatch.isPending) onOpenChange(next);
      }}
      formId={FORM_ID}
      size="lg"
      title={ACTION_TITLE[action]}
      description={ACTION_DESC[action]}
      submitting={actBatch.isPending}
      submitLabel={ACTION_TITLE[action]}
      submitDisabled={submitDisabled}
    >
      <form id={FORM_ID} onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <Label>Serial Number terpilih ({selectedUnits.length})</Label>
          <UnitChipsList
            units={selectedUnits.map((u) => ({
              serialId: u.serialId,
              serial: u.serial,
              serial2: u.serial2 ?? null,
              itemLabel: u.itemLabel,
            }))}
            minRemaining={0}
            disabled={actBatch.isPending}
            onRemove={(serialId) =>
              setSelectedUnits((prev) => prev.filter((u) => u.serialId !== serialId))
            }
          />
          {selectedUnits.length === 0 ? (
            <p role="alert" className="text-xs text-destructive-text">
              Pilih minimal satu unit untuk melanjutkan.
            </p>
          ) : null}
        </div>

        <div className="space-y-1.5">
          <Label htmlFor="qc-batch-date" required>
            Tanggal
          </Label>
          <Input
            id="qc-batch-date"
            type="date"
            required
            aria-required="true"
            max={today}
            {...(minDate !== undefined ? { min: minDate } : {})}
            value={occurredOn}
            disabled={actBatch.isPending}
            onChange={(e) => setOccurredOn(e.target.value)}
          />
          <FieldError errors={[dateError ?? fieldErrors.occurredOn]} />
        </div>

        {onlyService ? (
          <p className="text-sm">
            Dikirim ke <span className="font-medium">{onlyService.name}</span>.
          </p>
        ) : null}

        {showLocationField ? (
          <SerialLocationField
            id="qc-batch-to-location"
            required
            label={needsServiceChoice ? 'Lokasi servis' : 'Lokasi penerimaan'}
            placeholder={needsServiceChoice ? 'Pilih lokasi servis…' : 'Pilih lokasi…'}
            value={toLocation.id}
            valueLabel={toLocation.label}
            onChange={(id, label) => setToLocation({ id, label })}
            error={fieldErrors.toLocationId}
            disabled={actBatch.isPending}
            {...(needsServiceChoice ? { locations: serviceList } : {})}
          />
        ) : null}

        {action === 'send' ? (
          <div className="space-y-1.5">
            <Label htmlFor="qc-batch-shipment">Catatan pengiriman (opsional)</Label>
            <Input
              id="qc-batch-shipment"
              value={shipmentNote}
              maxLength={SERIAL_LIMITS.shipmentNoteMax}
              placeholder="Kurir, nomor resi, atau pengantar"
              disabled={actBatch.isPending}
              onChange={(e) => setShipmentNote(e.target.value.replace(/[\r\n]+/g, ' '))}
            />
            <FieldError errors={[fieldErrors.shipmentNote]} />
          </div>
        ) : null}

        {action === 'recheck_pass' ? (
          <RecheckBuField
            id="qc-batch-bu"
            required
            label="Business Unit"
            choices={buChoices}
            value={targetBu}
            loading={bus === null && busLoading}
            disabled={actBatch.isPending}
            error={fieldErrors.buId}
            onChange={(next) => {
              setTargetBu(next);
              setStickersByItem({});
            }}
          />
        ) : null}

        {itemGroups.map((group) => (
          <ItemStickerSection
            key={`${group.itemId}-${stickerBuId}`}
            group={group}
            buId={stickerBuId}
            checked={stickersByItem[group.itemId] ?? new Set()}
            disabled={actBatch.isPending}
            onToggle={(stickerId, on) => toggleSticker(group.itemId, stickerId, on)}
          />
        ))}

        <div className="space-y-1.5">
          <Label id="qc-batch-note-label">Catatan (opsional)</Label>
          <WysiwygEditor
            id="qc-batch-note"
            labelledBy="qc-batch-note-label"
            mode="message"
            allowImages={false}
            value={message}
            onChange={setMessage}
            maxLength={SERIAL_LIMITS.messageMax}
            maxImages={0}
            extraExtensions={[mentionExt]}
            disabled={actBatch.isPending}
            editorClassName="min-h-24"
          />
          {unknownMentions.length > 0 ? (
            <p role="alert" className="text-xs text-warning-text">
              Sebutan tidak ada dalam unit terpilih:{' '}
              {unknownMentions.map((m) => `@${m}`).join(', ')}
            </p>
          ) : null}
          <FieldError errors={[fieldErrors.message]} />
        </div>

        {error ? (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}
      </form>
    </FormDialogShell>
  );
}
