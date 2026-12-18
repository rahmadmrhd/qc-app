import { formatBuLabel } from '@shared/business-units';
import type { SerialExistingDto, SerialReportUnitDto } from '@shared/contract';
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
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { serialKeys } from '../keys';
import { serialLabel } from '../lib/labels';
import { todayWib } from '../lib/locations';
import { createSerialMentionExtension } from '../lib/mention-extension';
import { type QcVerdict, type StagingQcForm, toRowQcForm } from '../lib/qc-form';
import { useSerialLocations } from '../lib/use-serial-locations';
import {
  serialServiceLocationsQueryOptions,
  serialStickerOptionsQueryOptions,
  useActSerialReportBatch,
} from '../queries';
import { RecheckStickerList } from './act-fields';
import { QcFormDialog } from './qc-form-dialog';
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
  receive: 'Terima unit kembali di QC',
  recheck_pass: 'Cek ulang — Lolos',
  recheck_fail: 'Cek ulang — Tidak lolos',
};

const ACTION_DESC: Record<QcBatchAction, string> = {
  send: 'Unit terpilih dikirim ke tim servis (Dalam pengiriman sampai diterima).',
  receive: 'Konfirmasi unit terpilih sudah kembali ke QC.',
  recheck_pass: 'Unit terpilih dinyatakan Lolos dan kasusnya ditutup.',
  recheck_fail: 'Unit tetap berstatus Dilaporkan dan siap dikirim ulang ke servis.',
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
        {group.itemLabel}{' '}
        <span className="text-muted-foreground">({group.serials.length} unit)</span>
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

  const isRecheck = action === 'recheck_pass' || action === 'recheck_fail';
  const lockedVerdict: QcVerdict = action === 'recheck_pass' ? 'pass' : 'fail';

  const [clientId, setClientId] = useState(() => newUuid());
  const [selectedUnits, setSelectedUnits] = useState<SerialReportUnitDto[]>(() =>
    open ? [...units] : [],
  );
  const [occurredOn, setOccurredOn] = useState(today);
  const [message, setMessage] = useState('');
  const [toLocation, setToLocation] = useState({ id: '', label: '' });
  const [shipmentNote, setShipmentNote] = useState('');
  const [targetBu, setTargetBu] = useState({
    buId,
    buLabel: formatBuLabel({ code: buCode, name: buName }),
  });
  const [stickersByItem, setStickersByItem] = useState<Record<string, Set<string>>>({});
  const [qcFormsBySerial, setQcFormsBySerial] = useState<Record<string, StagingQcForm>>({});
  const [editingUnitId, setEditingUnitId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Hanya reset saat dialog baru dibuka: pembaruan latar `report` tiap 30 dtk tidak boleh menghapus isian Form QC.
  const wasOpenRef = useRef(false);
  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      return;
    }
    if (wasOpenRef.current) return;
    wasOpenRef.current = true;
    setClientId(newUuid());
    setSelectedUnits([...units]);
    setOccurredOn(todayWib());
    setMessage('');
    setToLocation({ id: '', label: '' });
    setShipmentNote('');
    setTargetBu({ buId, buLabel: formatBuLabel({ code: buCode, name: buName }) });
    setStickersByItem({});
    setQcFormsBySerial({});
    setEditingUnitId(null);
    setError(null);
    setFieldErrors({});
  }, [open, units, buId, buCode, buName]);

  // Cek ulang massal: muat definisi Form QC aktif terbaru + hasil terakhir tiap unit lewat `serials.lookupMany`
  // (tanpa saringan status/BU item; di-cache query menurut daftar serial terurut).
  const lookupSerials = useMemo(
    () =>
      isRecheck ? [...new Set(units.map((u) => u.serial).filter((s) => s !== ''))].sort() : [],
    [isRecheck, units],
  );
  const lookupQuery = useQuery({
    queryKey: serialKeys.lookupMany(lookupSerials),
    queryFn: async () => {
      const found: SerialExistingDto[] = [];
      for (let at = 0; at < lookupSerials.length; at += SERIAL_LIMITS.batchRows) {
        const chunk = lookupSerials.slice(at, at + SERIAL_LIMITS.batchRows);
        const res = await api('serials.lookupMany', { serials: chunk });
        found.push(...res.found);
      }
      return { found };
    },
    enabled: open && isRecheck && lookupSerials.length > 0,
    staleTime: 30_000,
    retry: false,
  });
  const lookupMap = useMemo(() => {
    const byId = new Map<string, SerialExistingDto>();
    const bySerial = new Map<string, SerialExistingDto>();
    for (const entry of lookupQuery.data?.found ?? []) {
      byId.set(entry.id, entry);
      bySerial.set(entry.serial, entry);
    }
    return { byId, bySerial };
  }, [lookupQuery.data]);
  const lookupOf = (unit: SerialReportUnitDto): SerialExistingDto | undefined =>
    lookupMap.byId.get(unit.serialId) ?? lookupMap.bySerial.get(unit.serial);
  const formUnits = useMemo(() => {
    if (!isRecheck) return [];
    const list: {
      unit: SerialReportUnitDto;
      found: SerialExistingDto;
      definition: NonNullable<SerialExistingDto['qcForm']>;
    }[] = [];
    for (const unit of selectedUnits) {
      const found = lookupMap.byId.get(unit.serialId) ?? lookupMap.bySerial.get(unit.serial);
      if (found?.qcForm) list.push({ unit, found, definition: found.qcForm });
    }
    return list;
  }, [isRecheck, selectedUnits, lookupMap]);
  const filledFormCount = formUnits.filter(
    ({ unit }) => qcFormsBySerial[unit.serialId] !== undefined,
  ).length;
  const unfilledFormCount = formUnits.length - filledFormCount;
  const editingEntry =
    editingUnitId === null
      ? undefined
      : formUnits.find(({ unit }) => unit.serialId === editingUnitId);
  const recheckLookupLoading = isRecheck && lookupSerials.length > 0 && lookupQuery.isPending;
  const recheckLookupError = isRecheck && lookupSerials.length > 0 && lookupQuery.isError;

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

  const noteRequired = action === 'recheck_fail';
  const submitDisabled =
    actBatch.isPending ||
    selectedUnits.length === 0 ||
    Boolean(dateError) ||
    (noteRequired && message.trim() === '') ||
    [...message].length > SERIAL_LIMITS.messageMax ||
    unknownMentions.length > 0 ||
    (action === 'send' && serviceLocations.isPending) ||
    ((needsServiceChoice || originInactive) && toLocation.id === '') ||
    (action === 'recheck_pass' && targetBu.buId === '') ||
    recheckLookupLoading ||
    recheckLookupError ||
    (isRecheck && unfilledFormCount > 0);

  const stickerBuId = action === 'recheck_pass' ? targetBu.buId : buId;

  function copyAnswersToPeers(sourceSerialId: string, versionId: string) {
    const source = qcFormsBySerial[sourceSerialId];
    if (!source) return;
    const peers = formUnits.filter(
      ({ unit, definition }) =>
        unit.serialId !== sourceSerialId &&
        definition.versionId === versionId &&
        qcFormsBySerial[unit.serialId] === undefined,
    );
    if (peers.length === 0) return;
    setQcFormsBySerial((prev) => {
      const next = { ...prev };
      for (const { unit } of peers) {
        next[unit.serialId] = {
          ...source,
          answers: { ...source.answers },
        };
      }
      return next;
    });
    toast.success(`Jawaban dipakai untuk ${peers.length} unit lain berform sama`);
  }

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
          const filled = isRecheck ? qcFormsBySerial[u.serialId] : undefined;
          return {
            serialId: u.serialId,
            ...(picked.length > 0 ? { stickerIds: picked } : {}),
            ...(filled ? { qcForm: toRowQcForm(filled) } : {}),
          };
        }),
      });
      setClientId(newUuid());
      toast.success(`${ACTION_TITLE[action]} berhasil (${selectedUnits.length} unit)`);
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
    <>
      <FormDialogShell
        open={open}
        onOpenChange={(next) => {
          if (!actBatch.isPending && editingUnitId === null) onOpenChange(next);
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
            <Label>Unit terpilih ({selectedUnits.length})</Label>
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

          {recheckLookupLoading ? (
            <p role="status" className="text-sm text-muted-foreground">
              Memuat daftar Form QC unit…
            </p>
          ) : null}
          {recheckLookupError ? (
            <Alert color="destructive">
              <AlertDescription className="flex flex-wrap items-center justify-between gap-2">
                <span>{describeError(lookupQuery.error)}</span>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  color="destructive"
                  onClick={() => void lookupQuery.refetch()}
                >
                  Coba lagi
                </Button>
              </AlertDescription>
            </Alert>
          ) : null}
          {isRecheck && !recheckLookupLoading && !recheckLookupError && formUnits.length > 0 ? (
            <section aria-label="Form QC per unit" className="space-y-2 rounded-lg border p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">Form QC wajib per unit</p>
                <span className="text-xs text-muted-foreground tabular-nums">
                  {filledFormCount}/{formUnits.length} sudah diisi
                </span>
              </div>
              <ul className="space-y-2">
                {selectedUnits.map((unit) => {
                  const found = lookupOf(unit);
                  const def = found?.qcForm;
                  const filled = qcFormsBySerial[unit.serialId];
                  const unfilledPeerCount =
                    def && filled
                      ? formUnits.filter(
                          (entry) =>
                            entry.unit.serialId !== unit.serialId &&
                            entry.definition.versionId === def.versionId &&
                            qcFormsBySerial[entry.unit.serialId] === undefined,
                        ).length
                      : 0;
                  return (
                    <li
                      key={unit.serialId}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-md border bg-card px-3 py-2 text-sm"
                    >
                      <div className="min-w-0 space-y-0.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-mono font-medium">{serialLabel(unit)}</span>
                          {def ? (
                            filled ? (
                              <Badge variant="soft" color="success">
                                Sudah diisi
                              </Badge>
                            ) : (
                              <Badge variant="soft" color="warning">
                                Belum diisi
                              </Badge>
                            )
                          ) : (
                            <span className="text-xs text-muted-foreground">Tanpa Form QC</span>
                          )}
                        </div>
                        <p className="text-xs text-muted-foreground">
                          {unit.itemLabel}
                          {def ? ` · ${def.name} v${def.version}` : ''}
                        </p>
                      </div>
                      {def ? (
                        <div className="flex flex-wrap items-center gap-1.5">
                          {unfilledPeerCount > 0 ? (
                            <Button
                              type="button"
                              size="sm"
                              variant="ghost"
                              color="secondary"
                              disabled={actBatch.isPending}
                              title="Pakai jawaban unit ini untuk unit lain berform sama"
                              onClick={() => copyAnswersToPeers(unit.serialId, def.versionId)}
                            >
                              Pakai untuk {unfilledPeerCount} unit lain
                            </Button>
                          ) : null}
                          <Button
                            type="button"
                            size="sm"
                            variant={filled ? 'outline' : 'solid'}
                            color={filled ? 'secondary' : 'primary'}
                            disabled={actBatch.isPending}
                            aria-label={`${filled ? 'Ubah form' : 'Isi form'} ${serialLabel(unit)}`}
                            onClick={() => setEditingUnitId(unit.serialId)}
                          >
                            {filled ? 'Ubah form' : 'Isi form'}
                          </Button>
                        </div>
                      ) : null}
                    </li>
                  );
                })}
              </ul>
              {unfilledFormCount > 0 ? (
                <p role="status" className="text-xs text-warning-text">
                  Lengkapi Form QC untuk {unfilledFormCount} unit lagi sebelum mengirim.
                </p>
              ) : null}
              <FieldError errors={[fieldErrors.rows]} />
            </section>
          ) : null}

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
            <Label id="qc-batch-note-label" required={noteRequired}>
              {noteRequired ? 'Catatan' : 'Catatan (opsional)'}
            </Label>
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
      {editingEntry ? (
        <QcFormDialog
          key={`${editingEntry.unit.serialId}|${editingEntry.definition.versionId}|${lockedVerdict}`}
          mode="edit"
          titlePrefix={action === 'recheck_pass' ? 'Cek ulang lolos' : 'Cek ulang tidak lolos'}
          item={{
            itemId: editingEntry.unit.itemId,
            itemLabel: editingEntry.unit.itemLabel,
            buId: action === 'recheck_pass' ? targetBu.buId : buId,
            buLabel:
              action === 'recheck_pass'
                ? targetBu.buLabel
                : formatBuLabel({ code: buCode, name: buName }),
            locationLabel: editingEntry.unit.locationName,
          }}
          serials={
            editingEntry.unit.serial2
              ? [editingEntry.unit.serial, editingEntry.unit.serial2]
              : [editingEntry.unit.serial]
          }
          definition={editingEntry.definition}
          initial={qcFormsBySerial[editingEntry.unit.serialId]}
          recheckSeed={
            qcFormsBySerial[editingEntry.unit.serialId] === undefined
              ? editingEntry.found.qcResult
              : undefined
          }
          lockedVerdict={lockedVerdict}
          proofMin={0}
          onCancel={() => setEditingUnitId(null)}
          onDone={(result) => {
            setQcFormsBySerial((prev) => ({
              ...prev,
              [editingEntry.unit.serialId]: result.qcForm,
            }));
            setEditingUnitId(null);
          }}
        />
      ) : null}
    </>
  );
}
