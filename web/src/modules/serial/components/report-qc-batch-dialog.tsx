import { formatBuLabel } from '@shared/business-units';
import type {
  SerialExistingDto,
  SerialItemQcFormDto,
  SerialReportActBatchInput,
  SerialReportUnitDto,
} from '@shared/contract';
import {
  extractMentionTokens,
  findUnknownMentions,
  type SerialMentionCandidate,
} from '@shared/serial-mentions';
import {
  normalizeSerial,
  proofMinimumOf,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
} from '@shared/serials';
import { useQuery } from '@tanstack/react-query';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { AttachmentView } from '@/components/file-dialog';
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
import { useMe } from '@/modules/auth/use-me';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { serialKeys } from '../keys';
import { serialLabel } from '../lib/labels';
import { todayWib } from '../lib/locations';
import { createSerialMentionExtension } from '../lib/mention-extension';
import type { ProofPhotoRef } from '../lib/proof-source';
import { type QcVerdict, type StagingQcForm, toRowQcForm } from '../lib/qc-form';
import { type ProofSession, useProofSinks, useProofUploads } from '../lib/use-proof-uploads';
import { useSerialLocations } from '../lib/use-serial-locations';
import {
  discardProofPhotos,
  serialServiceLocationsQueryOptions,
  serialStickerOptionsQueryOptions,
  useActSerialReportBatch,
} from '../queries';
import { RecheckStickerList } from './act-fields';
import { ProofPhotoField } from './proof-photo-field';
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
const AMBIGUOUS_LOCK_MESSAGE =
  'Belum diketahui apakah terkirim. Kirim ulang dengan isian yang sama, atau tutup dan buka lagi setelah memuat ulang laporan';

/** Galat tak pasti (jaringan/timeout/5xx): server mungkin sudah menyimpan, sehingga isian dikunci agar retry memakai payload & clientId sama. */
function isAmbiguousBatchError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.code === 'UNAVAILABLE' || error.code === 'INTERNAL';
  }
  return true;
}

interface FrozenLookup {
  byId: Map<string, SerialExistingDto>;
  bySerial: Map<string, SerialExistingDto>;
}

interface ItemGroup {
  itemId: string;
  itemLabel: string;
  sampleSerialId: string;
  serials: string[];
}

function matchesDefinition(
  filled: StagingQcForm | undefined,
  def: SerialItemQcFormDto,
): filled is StagingQcForm {
  if (filled === undefined) return false;
  if (filled.versionId !== def.versionId) return false;
  if (filled.formId !== undefined && filled.formId !== def.formId) return false;
  return true;
}

function buildLookupIndex(found: readonly SerialExistingDto[]): FrozenLookup {
  const byId = new Map<string, SerialExistingDto>();
  const bySerial = new Map<string, SerialExistingDto>();
  for (const entry of found) {
    byId.set(entry.id, entry);
    bySerial.set(entry.serial, entry);
  }
  return { byId, bySerial };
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
 * per tipe item, Form QC & foto bukti wajib per unit pada cek ulang, catatan opsional, dan submit atomik lewat
 * `serialReports.actBatch`.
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
  const me = useMe();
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
  const selectedUnitsRef = useRef(selectedUnits);
  selectedUnitsRef.current = selectedUnits;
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
  const [proofPhotosBySerial, setProofPhotosBySerial] = useState<Record<string, ProofPhotoRef[]>>(
    {},
  );
  const proofPhotosRef = useRef(proofPhotosBySerial);
  proofPhotosRef.current = proofPhotosBySerial;
  const [frozenLookup, setFrozenLookup] = useState<FrozenLookup | null>(null);
  const [editingUnit, setEditingUnit] = useState<{ serialId: string; ownerId: string } | null>(
    null,
  );
  const editSeqRef = useRef(0);
  const committedOwnersRef = useRef(new Map<string, string>());
  const submittedRef = useRef(false);
  // Jejak kiriman terakhir sesudah galat PASTI (validasi/konflik): kirim ulang isi sama memakai `clientId` sama;
  // mengubah isi merotasi `clientId`. Pada galat TAK PASTI, `ambiguousLock` mengunci isian dan payload+clientId.
  const lastSubmitRef = useRef<{ clientId: string; fingerprint: string } | null>(null);
  const [ambiguousLock, setAmbiguousLock] = useState<{
    clientId: string;
    payload: Omit<SerialReportActBatchInput, 'clientId'>;
  } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  // Antrean unggah latar foto bukti milik dialog ini: melayani langkah foto `QcFormDialog` dan foto opsional unit tanpa form.
  const proofSinks = useProofSinks();
  const proofUploads = useProofUploads({
    onAdd: (owner, photo) => {
      const delivered = proofSinks.deliver(owner, photo);
      if (delivered !== undefined) return delivered;
      const serialId = committedOwnersRef.current.get(owner) ?? owner;
      if (!selectedUnitsRef.current.some((u) => u.serialId === serialId)) return false;
      const current = proofPhotosRef.current[serialId] ?? [];
      if (current.some((item) => item.id === photo.id)) return true;
      if (current.length >= SERIAL_PROOF_LIMITS.perEntryMax) return false;
      const updated = [...current, photo];
      proofPhotosRef.current = { ...proofPhotosRef.current, [serialId]: updated };
      setProofPhotosBySerial((prev) => {
        const list = prev[serialId] ?? [];
        if (list.some((item) => item.id === photo.id)) return prev;
        return {
          ...prev,
          [serialId]: [...list, photo],
        };
      });
      return true;
    },
  });
  const proofUploadsRef = useRef(proofUploads);
  proofUploadsRef.current = proofUploads;
  const proofSession = useMemo<ProofSession>(
    () => ({ uploads: proofUploads, attach: proofSinks.attach }),
    [proofUploads, proofSinks],
  );
  const retryUpload = useCallback(
    (key: string) => proofUploadsRef.current.forOwner('').retry(key),
    [],
  );
  const cancelUpload = useCallback(
    (key: string) => proofUploadsRef.current.forOwner('').remove(key),
    [],
  );

  const discardAllDraftProofs = useCallback(() => {
    const owners = new Set(proofUploadsRef.current.entries.map((entry) => entry.owner));
    for (const owner of owners) proofUploadsRef.current.cancelOwner(owner);
    committedOwnersRef.current.clear();
    if (submittedRef.current) return;
    const ids = Object.values(proofPhotosRef.current).flatMap((list) => list.map((p) => p.id));
    if (ids.length > 0) void discardProofPhotos(ids);
  }, []);

  // Unmount (mis. halaman ditinggalkan): batalkan unggahan dan buang foto draft yang belum terkirim.
  useEffect(() => {
    submittedRef.current = false;
    return () => {
      discardAllDraftProofs();
    };
  }, [discardAllDraftProofs]);

  const resetSessionState = useCallback(() => {
    submittedRef.current = false;
    lastSubmitRef.current = null;
    setAmbiguousLock(null);
    setClientId(newUuid());
    setSelectedUnits([...units]);
    setOccurredOn(todayWib());
    setMessage('');
    setToLocation({ id: '', label: '' });
    setShipmentNote('');
    setTargetBu({ buId, buLabel: formatBuLabel({ code: buCode, name: buName }) });
    setStickersByItem({});
    setQcFormsBySerial({});
    proofPhotosRef.current = {};
    setProofPhotosBySerial({});
    setFrozenLookup(null);
    setEditingUnit(null);
    setError(null);
    setFieldErrors({});
  }, [units, buId, buCode, buName]);

  // Reset saat dialog baru dibuka ATAU saat prop `action` berganti walau `open` tetap true; pembaruan latar `report`
  // tiap 30 dtk (prop `units` baru dengan `open`/`action` sama) tidak boleh menghapus isian Form QC atau foto.
  const prevSessionRef = useRef<{ open: boolean; action: QcBatchAction }>({ open: false, action });
  useEffect(() => {
    const prev = prevSessionRef.current;
    if (!open) {
      if (prev.open) {
        discardAllDraftProofs();
        proofPhotosRef.current = {};
        setProofPhotosBySerial({});
        setFrozenLookup(null);
        setEditingUnit(null);
        setAmbiguousLock(null);
        lastSubmitRef.current = null;
      }
      prevSessionRef.current = { open: false, action };
      return;
    }
    if (prev.open && prev.action === action) return;
    if (prev.open) {
      discardAllDraftProofs();
    }
    prevSessionRef.current = { open: true, action };
    resetSessionState();
  }, [open, action, discardAllDraftProofs, resetSessionState]);

  // Cek ulang massal: muat definisi Form QC aktif terbaru + wajib foto + hasil terakhir tiap unit lewat `serials.lookupMany`.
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

  // Bekukan definisi form per unit saat dialog dibuka (seperti `ActDialog`): refetch 30 dtk dengan versi baru tidak
  // membongkar isian atau mengganti key dialog. Namun jika form suatu unit benar-benar DILEPAS (`qcForm` hilang),
  // cabut definisi formnya dari peta beku sehingga isian lamanya ikut dibuang dan tidak dikirim.
  useEffect(() => {
    if (!open || !isRecheck || !lookupQuery.isSuccess || !lookupQuery.data) return;
    const liveFound = lookupQuery.data.found;
    if (frozenLookup === null) {
      setFrozenLookup(buildLookupIndex(liveFound));
      return;
    }
    const liveIndex = buildLookupIndex(liveFound);
    let changed = false;
    const nextById = new Map(frozenLookup.byId);
    const nextBySerial = new Map(frozenLookup.bySerial);
    for (const [id, entry] of frozenLookup.byId) {
      if (!entry.qcForm) continue;
      const fresh = liveIndex.byId.get(id) ?? liveIndex.bySerial.get(entry.serial);
      if (fresh && fresh.qcForm === undefined) {
        const { qcForm: _detached, ...stripped } = entry;
        nextById.set(id, stripped);
        nextBySerial.set(entry.serial, stripped);
        changed = true;
      }
    }
    if (changed) setFrozenLookup({ byId: nextById, bySerial: nextBySerial });
  }, [open, isRecheck, frozenLookup, lookupQuery.isSuccess, lookupQuery.data]);

  const lookupOf = useCallback(
    (unit: SerialReportUnitDto): SerialExistingDto | undefined =>
      frozenLookup?.byId.get(unit.serialId) ?? frozenLookup?.bySerial.get(unit.serial),
    [frozenLookup],
  );

  // Buang isian form unit yang tidak lagi terpilih, formnya dilepas, atau versi/formId-nya tak cocok definisi beku.
  useEffect(() => {
    if (!open || !isRecheck || frozenLookup === null) return;
    const activeById = new Map(selectedUnits.map((u) => [u.serialId, u]));
    setQcFormsBySerial((prev) => {
      let changed = false;
      const next: Record<string, StagingQcForm> = {};
      for (const [serialId, filled] of Object.entries(prev)) {
        const unit = activeById.get(serialId);
        const def = unit ? lookupOf(unit)?.qcForm : undefined;
        if (def && matchesDefinition(filled, def)) {
          next[serialId] = filled;
        } else {
          changed = true;
        }
      }
      return changed ? next : prev;
    });
  }, [open, isRecheck, selectedUnits, frozenLookup, lookupOf]);

  const formUnits = useMemo(() => {
    if (!isRecheck || frozenLookup === null) return [];
    const list: {
      unit: SerialReportUnitDto;
      found: SerialExistingDto;
      definition: NonNullable<SerialExistingDto['qcForm']>;
      proofMin: number;
    }[] = [];
    for (const unit of selectedUnits) {
      const found = lookupOf(unit);
      if (found?.qcForm) {
        list.push({ unit, found, definition: found.qcForm, proofMin: proofMinimumOf(found) });
      }
    }
    return list;
  }, [isRecheck, selectedUnits, frozenLookup, lookupOf]);

  // G1: foto bukti hanya WAJIB untuk unit yang Tipenya berform QC aktif (selaras dengan `serials.act` & `act-dialog.tsx`);
  // unit tanpa form boleh melampirkan foto opsional atau tanpa foto tanpa menahan tombol kirim.
  const proofRequiredUnits = useMemo(
    () => formUnits.filter((entry) => entry.proofMin > 0),
    [formUnits],
  );

  const filledFormCount = formUnits.filter(({ unit, definition }) =>
    matchesDefinition(qcFormsBySerial[unit.serialId], definition),
  ).length;
  const unfilledFormCount = formUnits.length - filledFormCount;

  const missingProofCount = proofRequiredUnits.filter(
    ({ unit, proofMin }) => (proofPhotosBySerial[unit.serialId]?.length ?? 0) < proofMin,
  ).length;

  const editingEntry =
    editingUnit === null
      ? undefined
      : formUnits.find(({ unit }) => unit.serialId === editingUnit.serialId);

  // Tutup sub-dialog jika form unit yang sedang dibuka ternyata dilepas.
  useEffect(() => {
    if (editingUnit !== null && editingEntry === undefined) {
      setEditingUnit(null);
    }
  }, [editingUnit, editingEntry]);

  const recheckLookupLoading =
    isRecheck && lookupSerials.length > 0 && frozenLookup === null && lookupQuery.isPending;
  const recheckLookupError =
    isRecheck && lookupSerials.length > 0 && frozenLookup === null && lookupQuery.isError;
  const proofUploadsBlocked = isRecheck && proofUploads.blocking;

  const entriesForSerial = useCallback(
    (serialId: string) =>
      proofUploads.entries.filter(
        (entry) =>
          entry.owner === serialId || committedOwnersRef.current.get(entry.owner) === serialId,
      ),
    [proofUploads.entries],
  );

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

  const locked = actBatch.isPending || ambiguousLock !== null;
  const noteRequired = action === 'recheck_fail';
  const submitDisabled =
    ambiguousLock !== null
      ? actBatch.isPending
      : actBatch.isPending ||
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
        proofUploadsBlocked ||
        (isRecheck && (unfilledFormCount > 0 || missingProofCount > 0));

  const stickerBuId = action === 'recheck_pass' ? targetBu.buId : buId;
  const effectiveBuLabel =
    action === 'recheck_pass' ? targetBu.buLabel : formatBuLabel({ code: buCode, name: buName });

  function removeUnit(serialId: string) {
    if (locked) return;
    // Batalkan unggahan latar & buang foto draft unit yang dilepas dari daftar.
    proofUploadsRef.current.cancelOwner(serialId);
    for (const [owner, target] of committedOwnersRef.current.entries()) {
      if (target === serialId) {
        proofUploadsRef.current.cancelOwner(owner);
        committedOwnersRef.current.delete(owner);
      }
    }
    const droppedPhotos = proofPhotosRef.current[serialId] ?? [];
    if (droppedPhotos.length > 0) {
      void discardProofPhotos(droppedPhotos.map((p) => p.id));
    }
    setSelectedUnits((prev) => prev.filter((u) => u.serialId !== serialId));
    setQcFormsBySerial((prev) => {
      if (!(serialId in prev)) return prev;
      const next = { ...prev };
      delete next[serialId];
      return next;
    });
    setProofPhotosBySerial((prev) => {
      if (!(serialId in prev)) return prev;
      const next = { ...prev };
      delete next[serialId];
      return next;
    });
  }

  function copyAnswersToPeers(sourceSerialId: string, definition: SerialItemQcFormDto) {
    if (locked) return;
    const source = qcFormsBySerial[sourceSerialId];
    if (!matchesDefinition(source, definition)) return;
    const peers = formUnits.filter(
      ({ unit, definition: peerDef }) =>
        unit.serialId !== sourceSerialId &&
        peerDef.versionId === definition.versionId &&
        peerDef.formId === definition.formId &&
        !matchesDefinition(qcFormsBySerial[unit.serialId], peerDef),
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
    if (locked) return;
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
    if (ambiguousLock !== null) {
      try {
        await actBatch.mutateAsync({
          ...ambiguousLock.payload,
          clientId: ambiguousLock.clientId,
        });
        submittedRef.current = true;
        setAmbiguousLock(null);
        lastSubmitRef.current = null;
        setClientId(newUuid());
        toast.success(
          `${ACTION_TITLE[action]} berhasil (${ambiguousLock.payload.rows.length} Serial Number)`,
        );
        onOpenChange(false);
        onDone?.();
      } catch (caught) {
        if (!isAmbiguousBatchError(caught)) {
          setAmbiguousLock(null);
          lastSubmitRef.current = {
            clientId: ambiguousLock.clientId,
            fingerprint: JSON.stringify(ambiguousLock.payload),
          };
          if (caught instanceof ApiError && caught.fields) {
            setFieldErrors(caught.fields);
          }
        }
        setError(describeError(caught));
      }
      return;
    }

    const body: Omit<SerialReportActBatchInput, 'clientId'> = {
      id: reportId,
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
        const picked = [...(stickersByItem[u.itemId] ?? [])].sort();
        const def = isRecheck ? lookupOf(u)?.qcForm : undefined;
        const filled = def ? qcFormsBySerial[u.serialId] : undefined;
        const validFilled = def && matchesDefinition(filled, def) ? filled : undefined;
        const photos = isRecheck ? (proofPhotosBySerial[u.serialId] ?? []) : [];
        return {
          serialId: u.serialId,
          ...(picked.length > 0 ? { stickerIds: picked } : {}),
          ...(validFilled ? { qcForm: toRowQcForm(validFilled) } : {}),
          ...(photos.length > 0 ? { proofPhotoIds: photos.map((p) => p.id) } : {}),
        };
      }),
    };
    const fingerprint = JSON.stringify(body);
    let effectiveClientId = clientId;
    // Rotasi clientId HANYA setelah galat PASTI dari server bila isi berubah; galat tak pasti ditangani oleh `ambiguousLock`.
    if (lastSubmitRef.current !== null && lastSubmitRef.current.fingerprint !== fingerprint) {
      effectiveClientId = newUuid();
      setClientId(effectiveClientId);
    }
    try {
      await actBatch.mutateAsync({ ...body, clientId: effectiveClientId });
      submittedRef.current = true;
      lastSubmitRef.current = null;
      setClientId(newUuid());
      toast.success(`${ACTION_TITLE[action]} berhasil (${selectedUnits.length} Serial Number)`);
      onOpenChange(false);
      onDone?.();
    } catch (caught) {
      if (isAmbiguousBatchError(caught)) {
        setAmbiguousLock({ clientId: effectiveClientId, payload: body });
        lastSubmitRef.current = null;
        setEditingUnit(null);
      } else {
        lastSubmitRef.current = { clientId: effectiveClientId, fingerprint };
        if (caught instanceof ApiError && caught.fields) {
          setFieldErrors(caught.fields);
        }
      }
      setError(describeError(caught));
    }
  }

  const showUnitSection =
    isRecheck && !recheckLookupLoading && !recheckLookupError && selectedUnits.length > 0;

  return (
    <>
      <FormDialogShell
        open={open}
        onOpenChange={(next) => {
          if (actBatch.isPending || editingUnit !== null) return;
          if (!next && ambiguousLock !== null) {
            discardAllDraftProofs();
            resetSessionState();
          }
          onOpenChange(next);
        }}
        formId={FORM_ID}
        size="lg"
        title={ACTION_TITLE[action]}
        description={ACTION_DESC[action]}
        submitting={actBatch.isPending}
        submitLabel={ACTION_TITLE[action]}
        {...(ambiguousLock !== null ? { cancelLabel: 'Tutup' } : {})}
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
              disabled={locked}
              onRemove={removeUnit}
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
          {showUnitSection ? (
            <section
              aria-label={formUnits.length > 0 ? 'Form QC per unit' : 'Foto bukti per unit'}
              className="space-y-2 rounded-lg border p-3"
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="text-sm font-medium">
                  {formUnits.length > 0
                    ? 'Form QC wajib per unit'
                    : 'Foto bukti per unit (opsional)'}
                </p>
                {formUnits.length > 0 ? (
                  <span className="text-xs text-muted-foreground tabular-nums">
                    {filledFormCount}/{formUnits.length} sudah diisi
                  </span>
                ) : null}
              </div>
              <ul className="space-y-2">
                {selectedUnits.map((unit) => {
                  const found = lookupOf(unit);
                  const def = found?.qcForm;
                  const unitProofMin = def && found ? proofMinimumOf(found) : 0;
                  const filled =
                    def && matchesDefinition(qcFormsBySerial[unit.serialId], def)
                      ? qcFormsBySerial[unit.serialId]
                      : undefined;
                  const photos = proofPhotosBySerial[unit.serialId] ?? [];
                  const unitPending = entriesForSerial(unit.serialId);
                  const unfilledPeerCount =
                    def && filled
                      ? formUnits.filter(
                          (entry) =>
                            entry.unit.serialId !== unit.serialId &&
                            entry.definition.versionId === def.versionId &&
                            entry.definition.formId === def.formId &&
                            !matchesDefinition(
                              qcFormsBySerial[entry.unit.serialId],
                              entry.definition,
                            ),
                        ).length
                      : 0;
                  return (
                    <li
                      key={unit.serialId}
                      className="space-y-2 rounded-md border bg-card px-3 py-2 text-sm"
                    >
                      <div className="flex flex-wrap items-center justify-between gap-2">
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
                            {unitProofMin > 0 ? (
                              <Badge
                                variant="soft"
                                color={photos.length >= unitProofMin ? 'success' : 'warning'}
                              >
                                Foto {photos.length}/{unitProofMin}
                              </Badge>
                            ) : photos.length > 0 ? (
                              <Badge variant="soft" color="secondary">
                                Foto {photos.length}
                              </Badge>
                            ) : null}
                          </div>
                          <p className="text-xs text-muted-foreground">
                            {unit.itemLabel}
                            {def ? ` · ${def.name} v${def.version}` : ''}
                            {unitProofMin > 0 ? ` · wajib foto min. ${unitProofMin}` : ''}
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
                                disabled={locked}
                                title="Pakai jawaban unit ini untuk unit lain berform sama"
                                onClick={() => copyAnswersToPeers(unit.serialId, def)}
                              >
                                Pakai untuk {unfilledPeerCount} unit lain
                              </Button>
                            ) : null}
                            <Button
                              type="button"
                              size="sm"
                              variant={filled ? 'outline' : 'solid'}
                              color={filled ? 'secondary' : 'primary'}
                              disabled={locked}
                              aria-label={`${filled ? 'Ubah form' : 'Isi form'} ${serialLabel(unit)}`}
                              onClick={() => {
                                editSeqRef.current += 1;
                                setEditingUnit({
                                  serialId: unit.serialId,
                                  ownerId: `qc:${unit.serialId}:${editSeqRef.current}`,
                                });
                              }}
                            >
                              {filled ? 'Ubah form' : 'Isi form'}
                            </Button>
                          </div>
                        ) : null}
                      </div>
                      {def && unitPending.length > 0 ? (
                        <AttachmentView
                          items={[]}
                          pending={unitPending}
                          layout="grid"
                          label={serialLabel(unit)}
                          disabled={locked}
                          onRetry={retryUpload}
                          onCancel={cancelUpload}
                        />
                      ) : null}
                      {!def ? (
                        <ProofPhotoField
                          value={photos}
                          onChange={(nextPhotos) => {
                            proofPhotosRef.current = {
                              ...proofPhotosRef.current,
                              [unit.serialId]: nextPhotos,
                            };
                            setProofPhotosBySerial((prev) => ({
                              ...prev,
                              [unit.serialId]: nextPhotos,
                            }));
                          }}
                          uploads={proofUploads.forOwner(unit.serialId)}
                          max={SERIAL_PROOF_LIMITS.perEntryMax}
                          disabled={locked}
                          label={serialLabel(unit)}
                          stamp={
                            me.name
                              ? {
                                  serial: serialLabel(unit),
                                  itemLabel: unit.itemLabel,
                                  buLabel: effectiveBuLabel,
                                  locationLabel: unit.locationName,
                                  actorName: me.name,
                                  actorTeam: 'QC',
                                }
                              : undefined
                          }
                        />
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
              {missingProofCount > 0 ? (
                <p role="status" className="text-xs text-warning-text">
                  Lengkapi foto bukti wajib untuk {missingProofCount} unit lagi sebelum mengirim.
                </p>
              ) : null}
              {proofUploadsBlocked ? (
                <p role="status" className="text-xs text-warning-text">
                  Masih ada foto bukti yang diunggah atau gagal; tunggu selesai, ulangi, atau buang
                  dulu.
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
              disabled={locked}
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
              disabled={locked}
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
                disabled={locked}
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
              disabled={locked}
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
              disabled={locked}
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
              disabled={locked}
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

          {ambiguousLock !== null ? (
            <Alert color="warning">
              <AlertDescription>{AMBIGUOUS_LOCK_MESSAGE}</AlertDescription>
            </Alert>
          ) : null}

          {error ? (
            <p role="alert" className="text-sm text-destructive-text">
              {error}
            </p>
          ) : null}
        </form>
      </FormDialogShell>
      {editingUnit && editingEntry ? (
        <QcFormDialog
          key={`${editingUnit.ownerId}|${editingEntry.definition.versionId}|${lockedVerdict}`}
          mode="recheck"
          proof={proofSession}
          ownerId={editingUnit.ownerId}
          initialPhotos={proofPhotosBySerial[editingEntry.unit.serialId] ?? []}
          extraPendingEntries={entriesForSerial(editingEntry.unit.serialId).filter(
            (entry) => entry.owner !== editingUnit.ownerId,
          )}
          stamp={
            me.name
              ? {
                  itemLabel: editingEntry.unit.itemLabel,
                  buLabel: effectiveBuLabel,
                  locationLabel: editingEntry.unit.locationName,
                  actorName: me.name,
                  actorTeam: 'QC',
                }
              : undefined
          }
          titlePrefix={action === 'recheck_pass' ? 'Cek ulang lolos' : 'Cek ulang tidak lolos'}
          item={{
            itemId: editingEntry.unit.itemId,
            itemLabel: editingEntry.unit.itemLabel,
            buId: action === 'recheck_pass' ? targetBu.buId : buId,
            buLabel: effectiveBuLabel,
            locationLabel: editingEntry.unit.locationName,
          }}
          serials={
            editingEntry.unit.serial2
              ? [editingEntry.unit.serial, editingEntry.unit.serial2]
              : [editingEntry.unit.serial]
          }
          definition={editingEntry.definition}
          initial={
            matchesDefinition(qcFormsBySerial[editingEntry.unit.serialId], editingEntry.definition)
              ? qcFormsBySerial[editingEntry.unit.serialId]
              : undefined
          }
          recheckSeed={
            !matchesDefinition(qcFormsBySerial[editingEntry.unit.serialId], editingEntry.definition)
              ? editingEntry.found.qcResult
              : undefined
          }
          lockedVerdict={lockedVerdict}
          proofMin={editingEntry.proofMin}
          onCancel={() => setEditingUnit(null)}
          onDone={(result) => {
            committedOwnersRef.current.set(editingUnit.ownerId, editingEntry.unit.serialId);
            setQcFormsBySerial((prev) => ({
              ...prev,
              [editingEntry.unit.serialId]: result.qcForm,
            }));
            // G9(d): gabungkan (union) foto yang baru selesai di latar dengan hasil `onDone` (kecuali foto yang sengaja dihapus).
            const removed = new Set(result.removedPhotoIds ?? []);
            const serialId = editingEntry.unit.serialId;
            setProofPhotosBySerial((prev) => {
              const kept = (prev[serialId] ?? []).filter((p) => !removed.has(p.id));
              const seen = new Set(kept.map((p) => p.id));
              const merged = [...kept];
              for (const photo of result.photos) {
                if (!removed.has(photo.id) && !seen.has(photo.id)) {
                  seen.add(photo.id);
                  merged.push(photo);
                }
              }
              const capped = merged.slice(0, SERIAL_PROOF_LIMITS.perEntryMax);
              proofPhotosRef.current = { ...proofPhotosRef.current, [serialId]: capped };
              return { ...prev, [serialId]: capped };
            });
            setEditingUnit(null);
          }}
        />
      ) : null}
    </>
  );
}
