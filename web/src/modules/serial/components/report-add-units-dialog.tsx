import { formatBuLabel } from '@shared/business-units';
import {
  extractMentionTokens,
  findUnknownMentions,
  type SerialMentionCandidate,
} from '@shared/serial-mentions';
import {
  normalizeSerial,
  SERIAL_LIMITS,
  SERIAL_REPORT_LIMITS,
  splitSerialInput,
} from '@shared/serials';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, X } from 'lucide-react';
import { type FormEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import { FieldError } from '@/components/field-error';
import { FormDialogShell } from '@/components/form-dialog-shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { newUuid } from '@/lib/uuid';
import { useOptionalActiveLocations } from '@/modules/location/active-locations-context';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { lockedLocationOf, todayWib } from '../lib/locations';
import { createSerialMentionExtension } from '../lib/mention-extension';
import { useSerialLocations } from '../lib/use-serial-locations';
import { serialBuOptionsQueryOptions, useAddSerialReportUnits } from '../queries';
import {
  classifyScannedSerials,
  type DraftReportUnit,
  isDraftUnitIncomplete,
  type RejectedScanUnit,
  ReportUnitsDraftList,
  toReportUnitInputs,
} from './report-units-draft';
import { type ScanFeedback, SerialScanInput } from './serial-scan-input';

export interface ReportAddUnitsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reportId: string;
  buId: string;
  buCode: string;
  buName: string;
  existingSerials: ReadonlySet<string>;
  totalUnitCount: number;
  removedUnitCount?: number;
  mentionCandidates?: readonly SerialMentionCandidate[];
  onDone?: () => void;
}

const FORM_ID = 'serial-report-add-units-form';
const FEEDBACK_TEXT = {
  added: 'Dipindai',
  duplicate: 'Sudah ada di laporan',
  rejected: 'Tidak valid',
} as const;

/** Dialog Tambah Unit ke LP terbuka (`serial: edit`): pindai unit baru/terdaftar dengan BU sama seperti LP. */
export function ReportAddUnitsDialog({
  open,
  onOpenChange,
  reportId,
  buId,
  buCode,
  buName,
  existingSerials,
  totalUnitCount,
  removedUnitCount = 0,
  mentionCandidates = [],
  onDone,
}: ReportAddUnitsDialogProps) {
  const today = todayWib();
  const addUnits = useAddSerialReportUnits();
  const { data: buData } = useQuery(serialBuOptionsQueryOptions());
  const { locations: activeLocations } = useSerialLocations();
  const activeLocCtx = useOptionalActiveLocations();

  const [clientId, setClientId] = useState(() => newUuid());
  const [occurredOn, setOccurredOn] = useState(today);
  const [note, setNote] = useState('');
  const [rows, setRows] = useState<DraftReportUnit[]>([]);
  const [scanning, setScanning] = useState(false);
  const [rejectedNotices, setRejectedNotices] = useState<RejectedScanUnit[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const scanChainRef = useRef<Promise<void>>(Promise.resolve());
  const activeScansRef = useRef(0);

  useEffect(() => {
    if (!open) return;
    setClientId(newUuid());
    setOccurredOn(todayWib());
    setNote('');
    setRows([]);
    setRejectedNotices([]);
    setError(null);
    setFieldErrors({});
  }, [open]);

  const nonRemovedCount = Math.max(0, totalUnitCount - removedUnitCount);
  const maxAdd = Math.max(0, SERIAL_REPORT_LIMITS.unitsMax - nonRemovedCount);
  const candidatesRef = useRef<SerialMentionCandidate[]>([]);
  const combinedCandidates = useMemo<SerialMentionCandidate[]>(() => {
    const out: SerialMentionCandidate[] = [...mentionCandidates];
    const seen = new Set(out.map((c) => normalizeSerial(c.serial)));
    for (const r of rows) {
      const norm = normalizeSerial(r.serial);
      if (seen.has(norm)) continue;
      seen.add(norm);
      out.push({
        serial: r.serial,
        ...(r.serial2 !== '' ? { serial2: r.serial2 } : {}),
        itemLabel: r.itemLabel,
      });
    }
    return out;
  }, [mentionCandidates, rows]);
  candidatesRef.current = combinedCandidates;
  const mentionExt = useMemo(
    () =>
      createSerialMentionExtension({
        getCandidates: () => candidatesRef.current,
        placement: 'top',
      }),
    [],
  );
  const knownMentionSerials = useMemo(() => {
    const set = new Set<string>();
    for (const c of combinedCandidates) {
      set.add(normalizeSerial(c.serial));
      if (c.serial2) set.add(normalizeSerial(c.serial2));
    }
    return set;
  }, [combinedCandidates]);
  const unknownMentions = useMemo(() => {
    if (extractMentionTokens(note).length === 0) return [];
    return findUnknownMentions(note, knownMentionSerials);
  }, [note, knownMentionSerials]);
  const writableBuIds = useMemo(
    () => new Set((buData?.businessUnits ?? []).map((b) => b.id)),
    [buData],
  );
  const writableBuIdsRef = useRef(writableBuIds);
  writableBuIdsRef.current = writableBuIds;

  const defaultLocation = useMemo(
    () => lockedLocationOf(activeLocations, activeLocCtx?.selectedIds ?? []),
    [activeLocations, activeLocCtx?.selectedIds],
  );
  const defaultLocRef = useRef(defaultLocation);
  defaultLocRef.current = defaultLocation;

  const buLabel = formatBuLabel({ code: buCode, name: buName });

  const isKnown = useCallback(
    (sn: string) => {
      const norm = normalizeSerial(sn);
      if (existingSerials.has(norm)) return true;
      return rowsRef.current.some(
        (r) => normalizeSerial(r.serial) === norm || normalizeSerial(r.serial2) === norm,
      );
    },
    [existingSerials],
  );

  const handleScan = useCallback(
    (rawText: string): ScanFeedback => {
      const split = splitSerialInput(rawText);
      const invalidNotices: RejectedScanUnit[] = split.rejected.map((line, i) => ({
        key: `invalid-${Date.now()}-${i}-${line}`,
        serial: line || '(kosong)',
        reason: 'Format serial tidak valid atau melebihi batas karakter',
      }));
      if (split.serials.length === 0) {
        if (invalidNotices.length > 0) {
          setRejectedNotices((prev) => [...invalidNotices, ...prev]);
        }
        return 'rejected';
      }
      const alreadyPresent = split.serials.filter((sn) => isKnown(sn));
      const hasNovel = split.serials.some((sn) => !isKnown(sn));
      if (!hasNovel) {
        const dupNotices: RejectedScanUnit[] = alreadyPresent.map((sn, i) => ({
          key: `dup-${Date.now()}-${i}-${sn}`,
          serial: sn,
          reason: 'Sudah ada di laporan atau daftar Serial Number',
        }));
        setRejectedNotices((prev) => [...dupNotices, ...invalidNotices, ...prev]);
        return 'duplicate';
      }
      if (rowsRef.current.length >= maxAdd) {
        setRejectedNotices((prev) => [
          {
            key: `cap-${Date.now()}`,
            serial: split.serials[0] ?? '',
            reason: `Kuota penambahan Serial Number (${maxAdd}) sudah penuh`,
          },
          ...prev,
        ]);
        return 'rejected';
      }
      if (invalidNotices.length > 0) {
        setRejectedNotices((prev) => [...invalidNotices, ...prev]);
      }

      activeScansRef.current += 1;
      setScanning(true);
      scanChainRef.current = scanChainRef.current
        .then(async () => {
          const uniqueToLookup = [...new Set(split.serials.map(normalizeSerial))];
          const result = await api('serials.lookupMany', { serials: uniqueToLookup });
          const classified = classifyScannedSerials({
            rawText,
            found: result.found,
            existingRows: rowsRef.current,
            writableBuIds: writableBuIdsRef.current,
            selectedBuId: buId,
            selectedBuLabel: buLabel,
            defaultLocation: defaultLocRef.current,
            maxUnits: maxAdd,
          });
          // Jangan tambahkan jika nomor sudah ada di LP induk.
          const freshAdded = classified.added.filter(
            (r) =>
              !existingSerials.has(normalizeSerial(r.serial)) &&
              (r.serial2 === '' || !existingSerials.has(normalizeSerial(r.serial2))),
          );
          if (freshAdded.length > 0) {
            const next = [...rowsRef.current, ...freshAdded];
            rowsRef.current = next;
            setRows(next);
          }
          if (classified.rejected.length > 0) {
            setRejectedNotices((prev) => [...classified.rejected, ...prev]);
          }
        })
        .catch((caught: unknown) => {
          setError(describeError(caught));
        })
        .finally(() => {
          activeScansRef.current -= 1;
          if (activeScansRef.current === 0) setScanning(false);
        });
      return 'added';
    },
    [buId, buLabel, existingSerials, isKnown, maxAdd],
  );

  const rowErrorsMap = useMemo(() => {
    const map = new Map<number, string>();
    for (const [k, msg] of Object.entries(fieldErrors)) {
      const m = /^units\.(\d+)/.exec(k);
      if (m) map.set(Number(m[1]), msg);
    }
    return map;
  }, [fieldErrors]);

  const dateInvalid = occurredOn === '' || occurredOn > today;
  const incomplete = rows.some(isDraftUnitIncomplete);
  const submitDisabled =
    addUnits.isPending ||
    scanning ||
    rows.length === 0 ||
    incomplete ||
    dateInvalid ||
    [...note].length > SERIAL_LIMITS.messageMax ||
    unknownMentions.length > 0;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) return;
    setError(null);
    setFieldErrors({});
    try {
      await addUnits.mutateAsync({
        id: reportId,
        clientId,
        occurredOn,
        note,
        units: toReportUnitInputs(rows),
      });
      setClientId(newUuid());
      toast.success(`${rows.length} Serial Number ditambahkan ke laporan`);
      onOpenChange(false);
      onDone?.();
    } catch (caught) {
      if (caught instanceof ApiError && caught.fields) setFieldErrors(caught.fields);
      setError(describeError(caught));
    }
  }

  return (
    <FormDialogShell
      open={open}
      onOpenChange={(next) => {
        if (!addUnits.isPending) onOpenChange(next);
      }}
      formId={FORM_ID}
      size="xl"
      title="Tambah Serial Number ke Laporan"
      description={`Semua Serial Number harus berasal dari ${buLabel}. Tersisa kuota ${maxAdd} pada laporan ini.`}
      submitting={addUnits.isPending}
      submitLabel={`Tambah ${rows.length} Serial Number`}
      submitDisabled={submitDisabled}
    >
      <form id={FORM_ID} onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
        <div className="space-y-1.5">
          <Label htmlFor="add-units-date" required>
            Tanggal penambahan
          </Label>
          <Input
            id="add-units-date"
            type="date"
            required
            aria-required="true"
            max={today}
            value={occurredOn}
            disabled={addUnits.isPending}
            onChange={(e) => setOccurredOn(e.target.value)}
          />
          <FieldError
            errors={[
              occurredOn > today ? 'Tanggal tidak boleh di masa depan' : fieldErrors.occurredOn,
            ]}
          />
        </div>

        <SerialScanInput
          id="add-units-serial"
          label="Scan atau ketik Serial Number"
          onSubmit={handleScan}
          isKnown={isKnown}
          feedbackText={FEEDBACK_TEXT}
          cameraCapacity={() => Math.max(0, maxAdd - rowsRef.current.length)}
          disabled={addUnits.isPending || rows.length >= maxAdd}
          autoFocus
        />

        {rejectedNotices.length > 0 ? (
          <div
            role="alert"
            className="space-y-1.5 rounded-md border border-warning-text/40 bg-warning-text/10 p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-medium">
                <AlertTriangle className="size-3.5 text-warning-text" aria-hidden="true" />
                Unit ditolak ({rejectedNotices.length})
              </span>
              <Button
                type="button"
                size="icon"
                color="secondary"
                variant="ghost"
                onClick={() => setRejectedNotices([])}
                aria-label="Tutup peringatan"
              >
                <X className="size-3.5" aria-hidden="true" />
              </Button>
            </div>
            <ul className="space-y-1">
              {rejectedNotices.map((item) => (
                <li key={item.key}>
                  <span className="font-mono font-semibold">{item.serial}</span> — {item.reason}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        <ReportUnitsDraftList
          rows={rows}
          disabled={addUnits.isPending}
          rowErrors={rowErrorsMap}
          onUpdateRow={(key, patch) =>
            setRows((prev) => prev.map((r) => (r.key === key ? { ...r, ...patch } : r)))
          }
          onRemoveRow={(key) => setRows((prev) => prev.filter((r) => r.key !== key))}
        />

        <div className="space-y-1.5">
          <Label id="add-units-note-label">Catatan penambahan (opsional)</Label>
          <WysiwygEditor
            id="add-units-note"
            labelledBy="add-units-note-label"
            mode="message"
            allowImages={false}
            value={note}
            onChange={setNote}
            maxLength={SERIAL_LIMITS.messageMax}
            maxImages={0}
            extraExtensions={[mentionExt]}
            disabled={addUnits.isPending}
            editorClassName="min-h-20"
          />
          {unknownMentions.length > 0 ? (
            <p role="alert" className="text-xs text-warning-text">
              Sebutan tidak ada dalam daftar unit: {unknownMentions.map((m) => `@${m}`).join(', ')}
            </p>
          ) : null}
          <FieldError errors={[fieldErrors.note]} />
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
