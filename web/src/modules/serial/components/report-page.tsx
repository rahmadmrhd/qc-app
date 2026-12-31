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
import { AlertTriangle, ChevronDown, ChevronUp, X } from 'lucide-react';
import {
  type FormEvent,
  type KeyboardEvent,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { toast } from 'sonner';
import { useUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { FieldError } from '@/components/field-error';
import { LinkField, type LinkOption } from '@/components/link-field';
import { FormPage } from '@/components/page/form-page';
import { Select } from '@/components/select';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { api } from '@/lib/api';
import { ApiError } from '@/lib/api/api-error';
import { describeError } from '@/lib/api/describe-error';
import { businessUnitLinkAccess } from '@/lib/link-access';
import { newUuid } from '@/lib/uuid';
import { useArrivalSerialCheck } from '@/modules/arrival/lib/use-arrival-serial-check';
import { useMe } from '@/modules/auth/use-me';
import { useOptionalActiveLocations } from '@/modules/location/active-locations-context';
import { WysiwygEditor } from '@/modules/markdown/wysiwyg-editor';
import { lockedLocationOf, todayWib } from '../lib/locations';
import { createSerialMentionExtension } from '../lib/mention-extension';
import { usePairMode } from '../lib/pair-mode';
import { loadReportPrefill } from '../lib/report-prefill';
import { useSerialLocations } from '../lib/use-serial-locations';
import { discardProofPhotos, serialBuOptionsQueryOptions, useCreateSerialReport } from '../queries';
import { ReportPhotoGallery } from './report-photo-gallery';
import {
  classifyScannedSerials,
  type DraftReportUnit,
  isDraftUnitIncomplete,
  type RejectedScanUnit,
  ReportUnitsDraftList,
  toReportUnitInputs,
} from './report-units-draft';
import { type ScanFeedback, SerialScanInput } from './serial-scan-input';

export const REPORT_FORM_ID = 'serial-report-form';

export interface ReportPageProps {
  /** Pindah ke halaman detail LP baru (atau LP aktif milik unit yang diblokir). */
  onOpenReport?: (reportId: string, highlightSerialId?: string) => void;
  /** Pindah ke detail serial / laporan lama (cadangan bagi pemanggil lain). */
  onOpenSerial: (serialId: string, caseId?: string) => void;
  /** Batal / kembali (bar judul `FormPage`). */
  onCancel: () => void;
  /** Beri tahu rute induk agar penjaga navigasi (`useBlocker`) tahu form punya isi belum disimpan. */
  onDirtyChange?: (dirty: boolean) => void;
  /** Id serial terpilih dari daftar (aksi massal "Buat laporan"); nomornya diambil dari `report-prefill`. */
  prefillIds?: string[];
}

const FEEDBACK_TEXT = {
  added: 'Dipindai',
  duplicate: 'Sudah ada di daftar',
  rejected: 'Tidak valid',
} as const;

function blockEnterSubmit(event: KeyboardEvent<HTMLFormElement>) {
  if (event.key === 'Enter' && event.target instanceof HTMLInputElement) event.preventDefault();
}

/**
 * Halaman Lapor Rusak banyak unit: header hanya Business Unit (terkunci setelah >= 1 unit) + Tanggal, pemindai multi-unit,
 * daftar unit (catatan & foto per unit + Item/Lokasi per baris baru), galeri foto terpadu, dan catatan global sticky
 * dengan saran `@` mention serial/item.
 */
export function ReportPage({
  onOpenReport,
  onOpenSerial,
  onCancel,
  onDirtyChange,
  prefillIds,
}: ReportPageProps) {
  const me = useMe();
  const desktop = useIsDesktop();
  const today = todayWib();
  const create = useCreateSerialReport();
  const { data: buData, isPending: buPending } = useQuery(serialBuOptionsQueryOptions());
  const { locations: activeLocations } = useSerialLocations();
  const activeLocCtx = useOptionalActiveLocations();
  const openBuHref = businessUnitLinkAccess(me).openBusinessUnitHref;

  const [clientId, setClientId] = useState(() => newUuid());
  const [buId, setBuId] = useState('');
  const [buLabel, setBuLabel] = useState('');
  const [buTerm, setBuTerm] = useState('');
  const [openedOn, setOpenedOn] = useState(today);
  const [rows, setRows] = useState<DraftReportUnit[]>([]);
  const [note, setNote] = useState('');
  const [globalPhotoIds, setGlobalPhotoIds] = useState<string[]>([]);
  const [galleryBusy, setGalleryBusy] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [mobileNoteOpen, setMobileNoteOpen] = useState(false);
  const [rejectedNotices, setRejectedNotices] = useState<RejectedScanUnit[]>([]);
  const [duplicateNotice, setDuplicateNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});

  const pair = usePairMode(`report:${me.email}`);
  const pairRef = useRef(pair);
  pairRef.current = pair;
  const rowsRef = useRef(rows);
  rowsRef.current = rows;
  const buRef = useRef({ buId, buLabel });
  buRef.current = { buId, buLabel };
  const scanChainRef = useRef<Promise<void>>(Promise.resolve());
  const activeScanCountRef = useRef(0);

  const writableBus = buData?.businessUnits ?? [];
  const writableBuIds = useMemo(() => new Set(writableBus.map((b) => b.id)), [writableBus]);
  const writableBuIdsRef = useRef(writableBuIds);
  writableBuIdsRef.current = writableBuIds;

  // Isi BU otomatis jika pengguna hanya punya satu BU tulis.
  useEffect(() => {
    if (buId !== '' || writableBus.length !== 1) return;
    const only = writableBus[0];
    if (only) {
      setBuId(only.id);
      setBuLabel(formatBuLabel(only));
    }
  }, [buId, writableBus]);

  const buLocked = rows.length > 0 && buId !== '';
  const dirty = rows.length > 0 || note.trim() !== '' || globalPhotoIds.length > 0;
  useUnsavedChanges(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
  }, [onDirtyChange, dirty]);

  const buOptions: LinkOption[] = useMemo(() => {
    const q = buTerm.trim().toLowerCase();
    return writableBus
      .map((bu) => ({ id: bu.id, label: formatBuLabel(bu) }))
      .filter((opt) => q === '' || opt.label.toLowerCase().includes(q));
  }, [buTerm, writableBus]);

  const defaultLocation = useMemo(
    () => lockedLocationOf(activeLocations, activeLocCtx?.selectedIds ?? []),
    [activeLocations, activeLocCtx?.selectedIds],
  );
  const defaultLocRef = useRef(defaultLocation);
  defaultLocRef.current = defaultLocation;

  const candidatesRef = useRef<SerialMentionCandidate[]>([]);
  candidatesRef.current = rows.map((row) => ({
    serial: row.serial,
    ...(row.serial2 ? { serial2: row.serial2 } : {}),
    itemLabel: row.itemLabel || 'Serial Number baru',
  }));
  const mentionExtension = useMemo(
    () =>
      createSerialMentionExtension({
        getCandidates: () => candidatesRef.current,
        placement: 'top',
      }),
    [],
  );

  const knownSerials = useMemo(() => {
    const set = new Set<string>();
    for (const row of rows) {
      set.add(normalizeSerial(row.serial));
      if (row.serial2 !== '') set.add(normalizeSerial(row.serial2));
    }
    return set;
  }, [rows]);

  const unknownMentions = useMemo(() => {
    if (extractMentionTokens(note).length === 0) return [];
    return findUnknownMentions(note, knownSerials);
  }, [note, knownSerials]);

  const isSerialKnown = useCallback(
    (sn: string) => knownSerials.has(normalizeSerial(sn)),
    [knownSerials],
  );

  const handleScanSubmit = useCallback((rawText: string): ScanFeedback => {
    const split = splitSerialInput(rawText);
    if (split.serials.length === 0) {
      if (split.rejected.length > 0) {
        setRejectedNotices((prev) => [
          ...split.rejected.map((bad) => ({
            key: `bad-${newUuid()}`,
            serial: bad,
            reason: 'Format serial tidak sah atau terlalu panjang',
          })),
          ...prev,
        ]);
      }
      return 'rejected';
    }

    // Serial pair: nomor yang dipindai mengisi SN 2 baris pair yang belum lengkap (mode berpasangan, atau fase kolom SN 2).
    let scanned = split.serials;
    {
      const { mode, columnPhase } = pairRef.current;
      if (mode === 'pairwise' || columnPhase === 2) {
        const known = new Set<string>();
        for (const r of rowsRef.current) {
          known.add(normalizeSerial(r.serial));
          if (r.serial2 !== '') known.add(normalizeSerial(r.serial2));
        }
        const nextRows = [...rowsRef.current];
        const rest: string[] = [];
        let filled = 0;
        for (const sn of scanned) {
          const norm = normalizeSerial(sn);
          const idx = known.has(norm)
            ? -1
            : nextRows.findIndex(
                (r) => r.kind === 'new' && r.serialCount === 2 && normalizeSerial(r.serial2) === '',
              );
          const target = idx >= 0 ? nextRows[idx] : undefined;
          if (!target) {
            rest.push(sn);
            continue;
          }
          nextRows[idx] = { ...target, serial2: norm };
          known.add(norm);
          filled += 1;
        }
        if (filled > 0) {
          rowsRef.current = nextRows;
          setRows(nextRows);
          setDuplicateNotice(null);
        }
        if (rest.length === 0) return 'added';
        scanned = rest;
      }
    }
    rawText = scanned.join('\n');
    split.serials = scanned;

    const currentKnown = new Set<string>();
    for (const r of rowsRef.current) {
      currentKnown.add(normalizeSerial(r.serial));
      if (r.serial2 !== '') currentKnown.add(normalizeSerial(r.serial2));
    }
    const hasNovel = split.serials.some((sn) => !currentKnown.has(normalizeSerial(sn)));
    if (!hasNovel) {
      setDuplicateNotice(`${split.serials.join(', ')} sudah ada di daftar.`);
      return 'duplicate';
    }
    if (rowsRef.current.length >= SERIAL_REPORT_LIMITS.unitsMax) {
      setRejectedNotices((prev) => [
        {
          key: `full-${newUuid()}`,
          serial: split.serials[0] ?? '',
          reason: `Daftar Serial Number sudah penuh (maks. ${SERIAL_REPORT_LIMITS.unitsMax}).`,
        },
        ...prev,
      ]);
      return 'rejected';
    }

    activeScanCountRef.current += 1;
    setScanning(true);
    setDuplicateNotice(null);

    scanChainRef.current = scanChainRef.current
      .then(async () => {
        const uniqueToLookup = [...new Set(split.serials.map(normalizeSerial))];
        const result = await api('serials.lookupMany', { serials: uniqueToLookup });
        const classified = classifyScannedSerials({
          rawText,
          found: result.found,
          existingRows: rowsRef.current,
          writableBuIds: writableBuIdsRef.current,
          selectedBuId: buRef.current.buId,
          selectedBuLabel: buRef.current.buLabel,
          defaultLocation: defaultLocRef.current,
        });
        if (classified.autoBu && buRef.current.buId === '') {
          buRef.current = classified.autoBu;
          setBuId(classified.autoBu.buId);
          setBuLabel(classified.autoBu.buLabel);
        }
        if (classified.added.length > 0) {
          const nextRows = [...rowsRef.current, ...classified.added];
          rowsRef.current = nextRows;
          setRows(nextRows);
        }
        if (classified.duplicates.length > 0) {
          setDuplicateNotice(
            `${classified.duplicates.length} serial dilewati karena sudah ada di daftar.`,
          );
        }
        if (classified.rejected.length > 0) {
          setRejectedNotices((prev) => [...classified.rejected, ...prev]);
        }
      })
      .catch((caught: unknown) => {
        setError(describeError(caught));
      })
      .finally(() => {
        activeScanCountRef.current -= 1;
        if (activeScanCountRef.current === 0) setScanning(false);
      });

    return 'added';
  }, []);

  // Isian awal dari daftar Serial (aksi massal): dijalankan sekali setelah daftar BU tulis termuat.
  const prefilledRef = useRef(false);
  useEffect(() => {
    if (prefilledRef.current || buPending || !prefillIds || prefillIds.length === 0) return;
    prefilledRef.current = true;
    const serials = loadReportPrefill(prefillIds);
    if (serials.length > 0) handleScanSubmit(serials.join('\n'));
  }, [buPending, prefillIds, handleScanSubmit]);

  function updateRow(key: string, patch: Partial<DraftReportUnit>) {
    setRows((prev) => {
      const next = prev.map((r) => (r.key === key ? { ...r, ...patch } : r));
      rowsRef.current = next;
      return next;
    });
  }

  function removeRow(key: string) {
    // Foto yang sudah diunggah untuk baris ini tak punya pemilik lagi: buang agar tak menunggu penyapu server.
    const removed = rowsRef.current.find((r) => r.key === key);
    if (removed && removed.unitPhotoIds.length > 0) void discardProofPhotos(removed.unitPhotoIds);
    setRows((prev) => {
      const next = prev.filter((r) => r.key !== key);
      rowsRef.current = next;
      return next;
    });
  }

  const galleryUnits = useMemo(
    () =>
      rows.map((r) => ({
        key: r.key,
        serial: r.serial2 ? `${r.serial} / ${r.serial2}` : r.serial,
        itemLabel: r.itemLabel || 'Serial Number baru',
        photoIds: r.unitPhotoIds,
        editable: !create.isPending,
      })),
    [rows, create.isPending],
  );

  // Gerbang Barang Masuk langsung saat serial masuk: tipe harus sesuai rujukan entry aktif terbaru (server tetap penegak).
  const arrivalTargets = useMemo(
    () =>
      rows.flatMap((r) =>
        r.itemId === ''
          ? []
          : [
              { serial: r.serial, itemId: r.itemId },
              ...(r.serial2 !== '' ? [{ serial: r.serial2, itemId: r.itemId }] : []),
            ],
      ),
    [rows],
  );
  const arrival = useArrivalSerialCheck(arrivalTargets);
  const arrivalMessages = new Map<number, string>();
  for (const [idx, r] of rows.entries()) {
    if (r.itemId === '') continue;
    const message =
      arrival.messageOf(r.serial, r.itemId) ??
      (r.serial2 !== '' ? arrival.messageOf(r.serial2, r.itemId) : null);
    if (message) arrivalMessages.set(idx, message);
  }
  const arrivalSignature = [...arrivalMessages]
    .map(([idx, m]) => `${rows[idx]?.key}:${m}`)
    .join('|');
  const toastedArrival = useRef(new Set<string>());
  // biome-ignore lint/correctness/useExhaustiveDependencies: `arrivalSignature` mewakili isi `arrivalMessages`
  useEffect(() => {
    for (const [idx, message] of arrivalMessages) {
      const key = `${rows[idx]?.key}:${message}`;
      if (toastedArrival.current.has(key)) continue;
      toastedArrival.current.add(key);
      toast.error(`${rows[idx]?.serial}: ${message}`, { id: `arrival-${rows[idx]?.key}` });
    }
  }, [arrivalSignature]);

  const rowErrorsMap = new Map<number, string>();
  for (const [k, msg] of Object.entries(fieldErrors)) {
    const m = /^units\.(\d+)/.exec(k);
    if (m) rowErrorsMap.set(Number(m[1]), msg);
  }
  for (const idx of arrivalMessages.keys()) {
    if (!rowErrorsMap.has(idx)) rowErrorsMap.set(idx, 'Tipe tidak sesuai Barang Masuk');
  }

  const dateInvalid = openedOn === '' || openedOn > today;
  const hasIncompleteUnit = rows.some(isDraftUnitIncomplete);
  const submitDisabled =
    create.isPending ||
    galleryBusy ||
    scanning ||
    buId === '' ||
    dateInvalid ||
    rows.length === 0 ||
    rows.length > SERIAL_REPORT_LIMITS.unitsMax ||
    hasIncompleteUnit ||
    arrivalMessages.size > 0 ||
    note.trim() === '' ||
    [...note].length > SERIAL_LIMITS.messageMax ||
    unknownMentions.length > 0;

  async function handleSubmit(event: FormEvent) {
    event.preventDefault();
    if (submitDisabled) return;
    setError(null);
    setFieldErrors({});
    try {
      const created = await create.mutateAsync({
        clientId,
        buId,
        openedOn,
        note,
        photoIds: globalPhotoIds,
        units: toReportUnitInputs(rows),
      });
      onDirtyChange?.(false);
      setClientId(newUuid());
      toast.success(`Laporan ${created.number} dibuat (${created.activeUnitCount} Serial Number)`);
      if (onOpenReport) {
        onOpenReport(created.id);
      } else {
        onOpenSerial(created.units[0]?.serialId ?? '', created.id);
      }
    } catch (caught) {
      if (caught instanceof ApiError && caught.fields) {
        setFieldErrors(caught.fields);
        const topKeys = ['buId', 'openedOn', 'note', 'photoIds'];
        const hasOther = Object.keys(caught.fields).some(
          (k) => !topKeys.includes(k) && !k.startsWith('units.'),
        );
        setError(hasOther || caught.fields.units ? describeError(caught) : null);
      } else {
        setError(describeError(caught));
      }
      if (caught instanceof ApiError && caught.code === 'VALIDATION' && !desktop) {
        setMobileNoteOpen(true);
      }
    }
  }

  return (
    <FormPage
      formId={REPORT_FORM_ID}
      title="Lapor Rusak"
      onCancel={onCancel}
      submitting={create.isPending}
      submitLabel="Lapor rusak"
      submitDisabled={submitDisabled}
      saveTour="report-submit"
    >
      <form
        id={REPORT_FORM_ID}
        onKeyDown={blockEnterSubmit}
        onSubmit={(e) => void handleSubmit(e)}
        className="space-y-5"
      >
        <p className="text-sm text-muted-foreground">
          Satu laporan dapat mencakup hingga {SERIAL_REPORT_LIMITS.unitsMax} Serial Number dalam
          satu Business Unit. Ketik, tempel daftar, atau pindai Serial Number untuk memasukkannya ke
          daftar.
        </p>

        {/* Header: Business Unit + Tanggal SAJA (tanpa field Lokasi). */}
        <div
          className="grid gap-4 rounded-lg border bg-card p-4 sm:grid-cols-2"
          data-tour="report-header"
        >
          <div className="space-y-1.5">
            <LinkField
              id="report-bu"
              label="Business Unit"
              required
              placeholder="Pilih Business Unit…"
              value={buId === '' ? null : buId}
              labelOf={(id) =>
                id === buId
                  ? buLabel
                  : formatBuLabel(writableBus.find((b) => b.id === id) ?? {}) || id
              }
              options={buOptions}
              loading={buPending}
              onSearchChange={setBuTerm}
              searchDebounceMs={0}
              openHref={openBuHref}
              disabled={create.isPending || buLocked}
              error={fieldErrors.buId}
              onChange={(nextId) => {
                const picked = writableBus.find((b) => b.id === nextId);
                setBuId(picked?.id ?? '');
                setBuLabel(picked ? formatBuLabel(picked) : '');
              }}
            />
            {buLocked ? (
              <p className="text-xs text-muted-foreground">
                BU terkunci setelah Serial Number ditambahkan ke daftar.
              </p>
            ) : null}
          </div>

          <div className="space-y-1.5">
            <Label htmlFor="report-opened-on" required>
              Tanggal laporan
            </Label>
            <Input
              id="report-opened-on"
              type="date"
              required
              aria-required="true"
              max={today}
              value={openedOn}
              disabled={create.isPending}
              aria-invalid={openedOn > today || fieldErrors.openedOn ? true : undefined}
              onChange={(e) => setOpenedOn(e.target.value)}
            />
            <FieldError
              errors={[
                openedOn > today ? 'Tanggal tidak boleh di masa depan' : fieldErrors.openedOn,
              ]}
            />
          </div>
        </div>

        {/* Pemindai & Input Serial */}
        <section aria-label="Pindai Serial Number" className="space-y-3" data-tour="report-serial">
          <SerialScanInput
            id="report-serial"
            label="Serial Number"
            onSubmit={handleScanSubmit}
            isKnown={isSerialKnown}
            feedbackText={FEEDBACK_TEXT}
            cameraCapacity={() =>
              Math.max(0, SERIAL_REPORT_LIMITS.unitsMax - rowsRef.current.length)
            }
            disabled={create.isPending || rows.length >= SERIAL_REPORT_LIMITS.unitsMax}
            autoFocus
          />
          {scanning ? (
            <p role="status" className="text-xs text-muted-foreground">
              Memeriksa Serial Number di server…
            </p>
          ) : null}
          {rows.some((r) => r.kind === 'new' && r.serialCount === 2) ? (
            <div className="flex flex-wrap items-end gap-3" data-slot="pair-mode">
              <div className="w-56">
                <Select
                  id="report-pair-mode"
                  label="Cara scan serial pair"
                  value={pair.mode}
                  options={[
                    { value: 'pairwise', label: 'Berpasangan (SN 1, SN 2, ...)' },
                    { value: 'columns', label: 'Per kolom (semua SN 1, lalu SN 2)' },
                  ]}
                  onValueChange={(next) =>
                    pair.setMode(next === 'columns' ? 'columns' : 'pairwise')
                  }
                />
              </div>
              {pair.mode === 'columns' ? (
                <Button
                  type="button"
                  variant="outline"
                  color="primary"
                  size="sm"
                  disabled={pair.columnPhase === 2}
                  onClick={pair.startColumn2}
                >
                  {pair.columnPhase === 2 ? 'Mengisi kolom SN 2' : 'Mulai kolom SN 2'}
                </Button>
              ) : null}
            </div>
          ) : null}
          {duplicateNotice ? (
            <p role="status" className="text-xs text-muted-foreground">
              {duplicateNotice}
            </p>
          ) : null}

          {rejectedNotices.length > 0 ? (
            <div
              role="alert"
              className="space-y-2 rounded-lg border border-warning-text/40 bg-warning-text/10 p-3"
              data-tour="report-result"
            >
              <div className="flex items-center justify-between gap-2">
                <p className="flex items-center gap-1.5 text-sm font-medium">
                  <AlertTriangle className="size-4 text-warning-text" aria-hidden="true" />
                  Ada Serial Number yang tidak dapat dimasukkan ({rejectedNotices.length})
                </p>
                <Button
                  type="button"
                  size="icon"
                  color="secondary"
                  variant="ghost"
                  onClick={() => setRejectedNotices([])}
                  aria-label="Tutup peringatan"
                >
                  <X className="size-4" aria-hidden="true" />
                </Button>
              </div>
              <ul className="space-y-1.5 text-xs">
                {rejectedNotices.map((item) => (
                  <li
                    key={item.key}
                    className="flex flex-wrap items-center justify-between gap-2 rounded border border-border/50 bg-background/80 px-2.5 py-1.5"
                  >
                    <span>
                      <span className="font-mono font-semibold">{item.serial}</span> — {item.reason}
                    </span>
                    {(() => {
                      const rid = item.openReportId;
                      const sid = item.openSerialId;
                      if (rid) {
                        return (
                          <Button
                            type="button"
                            size="sm"
                            color="primary"
                            variant="outline"
                            onClick={() =>
                              onOpenReport ? onOpenReport(rid) : onOpenSerial('', rid)
                            }
                          >
                            {item.openReportNumber
                              ? `Buka ${item.openReportNumber}`
                              : 'Buka laporan'}
                          </Button>
                        );
                      }
                      if (sid) {
                        return (
                          <Button
                            type="button"
                            size="sm"
                            color="primary"
                            variant="outline"
                            onClick={() => onOpenSerial(sid)}
                          >
                            Buka Serial
                          </Button>
                        );
                      }
                      return null;
                    })()}
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </section>

        {/* Daftar Unit */}
        <section aria-label="Daftar Serial Number" className="space-y-2.5" data-tour="report-units">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold">
              Serial Number dilaporkan{' '}
              <Badge variant="outline" color="secondary" className="ml-1 tabular-nums">
                {rows.length}/{SERIAL_REPORT_LIMITS.unitsMax}
              </Badge>
            </h2>
            {hasIncompleteUnit ? (
              <span className="text-xs text-warning-text">
                Lengkapi Tipe dan Lokasi pada Serial Number berstatus Baru.
              </span>
            ) : null}
          </div>
          {rows.length === 0 ? (
            <p className="rounded-lg border border-dashed py-8 text-center text-sm text-muted-foreground">
              Belum ada Serial Number. Pindai, ketik, atau tempel satu atau beberapa Serial Number
              di atas.
            </p>
          ) : (
            <ReportUnitsDraftList
              rows={rows}
              disabled={create.isPending}
              rowErrors={rowErrorsMap}
              onUpdateRow={updateRow}
              onRemoveRow={removeRow}
            />
          )}
        </section>

        {/* Galeri Foto Terpadu */}
        <ReportPhotoGallery
          reportPhotoIds={globalPhotoIds}
          unitPhotos={galleryUnits}
          canEditGlobal={!create.isPending}
          onReportPhotoIdsChange={setGlobalPhotoIds}
          onRemoveUnitPhoto={(unitKey, photoId) => {
            const target = rowsRef.current.find((r) => r.key === unitKey);
            if (!target) return;
            updateRow(unitKey, {
              unitPhotoIds: target.unitPhotoIds.filter((x) => x !== photoId),
            });
          }}
          onBusyChange={setGalleryBusy}
        />

        {error ? (
          <p role="alert" className="text-sm text-destructive-text">
            {error}
          </p>
        ) : null}

        {/* Catatan Global Sticky-Bottom (desktop) / Collapsible Sticky Bar (ponsel) */}
        <section
          aria-label="Catatan laporan"
          data-tour="report-message"
          className={
            desktop
              ? 'sticky bottom-[calc(0.75rem+var(--status-bar-h,0px))] z-20 rounded-xl border bg-background/95 p-3.5 shadow-lg backdrop-blur-sm'
              : 'sticky bottom-[calc(var(--action-bar-h,0px)+var(--status-bar-h,0px))] z-10 rounded-xl border bg-background/95 p-3 shadow-md backdrop-blur-sm'
          }
        >
          {!desktop ? (
            <div className="flex items-center justify-between gap-2">
              <div className="min-w-0">
                <Label id="report-note-label" required>
                  Catatan laporan
                </Label>
                {!mobileNoteOpen ? (
                  <p className="truncate text-xs text-muted-foreground">
                    {note.trim() === '' ? 'Belum diisi (wajib)' : note.replace(/\s+/g, ' ')}
                  </p>
                ) : null}
              </div>
              <Button
                type="button"
                size="sm"
                color="secondary"
                variant="outline"
                onClick={() => setMobileNoteOpen((v) => !v)}
              >
                {mobileNoteOpen ? (
                  <>
                    <ChevronDown className="mr-1 size-4" aria-hidden="true" />
                    Lipat
                  </>
                ) : (
                  <>
                    <ChevronUp className="mr-1 size-4" aria-hidden="true" />
                    {note.trim() === '' ? 'Tulis catatan' : 'Edit catatan'}
                  </>
                )}
              </Button>
            </div>
          ) : (
            <div className="mb-1.5 flex items-center justify-between gap-2">
              <Label id="report-note-label" required>
                Catatan laporan
              </Label>
              <span className="text-xs text-muted-foreground">
                Ketik <span className="font-mono font-medium">@</span> untuk menyebut serial/item
                dalam daftar
              </span>
            </div>
          )}

          {desktop || mobileNoteOpen ? (
            <div className={!desktop ? 'mt-2 space-y-1.5' : 'space-y-1.5'}>
              <WysiwygEditor
                id="report-message"
                labelledBy="report-note-label"
                required
                mode="message"
                allowImages={false}
                value={note}
                onChange={setNote}
                maxLength={SERIAL_LIMITS.messageMax}
                maxImages={0}
                extraExtensions={[mentionExtension]}
                disabled={create.isPending}
                editorClassName="min-h-24"
              />
              {unknownMentions.length > 0 ? (
                <p role="alert" className="text-xs text-warning-text">
                  Sebutan serial tidak ada di daftar Serial Number:{' '}
                  {unknownMentions.map((m) => `@${m}`).join(', ')}
                </p>
              ) : null}
              <FieldError errors={[fieldErrors.note]} />
            </div>
          ) : (
            <FieldError errors={[fieldErrors.note]} />
          )}
        </section>
      </form>
    </FormPage>
  );
}
