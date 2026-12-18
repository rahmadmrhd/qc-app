import { formatBuLabel } from '@shared/business-units';
import type { SerialExistingDto, SerialReportUnitInput } from '@shared/contract';
import {
  normalizeSerial,
  SERIAL_REPORT_LIMITS,
  serialProblem,
  splitSerialInput,
} from '@shared/serials';
import { Camera, FileText, Trash2 } from 'lucide-react';
import { useState } from 'react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { useIsDesktop } from '@/hooks/use-is-desktop';
import { newUuid } from '@/lib/uuid';
import { STATUS_LABEL, serialLabel } from '../lib/labels';
import { PairSerialField } from './pair-serial-field';
import { SerialItemPicker } from './serial-item-picker';
import { SerialLocationField } from './serial-location-field';
import { UnitNoteDialog } from './unit-note-dialog';
import { UnitPhotoDialog } from './unit-photo-dialog';

export interface DraftReportUnit {
  key: string;
  kind: 'existing' | 'new';
  serialId?: string;
  serial: string;
  serial2: string;
  itemId: string;
  itemLabel: string;
  serialCount: 1 | 2;
  buId: string;
  buLabel: string;
  locationId: string;
  locationLabel: string;
  unitNote: string;
  unitPhotoIds: string[];
}

export interface RejectedScanUnit {
  key: string;
  serial: string;
  reason: string;
  openReportId?: string;
  openReportNumber?: string;
  openSerialId?: string;
}

export interface ClassifyScanResult {
  added: DraftReportUnit[];
  duplicates: string[];
  rejected: RejectedScanUnit[];
  autoBu: { buId: string; buLabel: string } | null;
}

/** Ubah serial teks + hasil `serials.lookupMany` menjadi baris draf unit dan daftar peringatan terstruktur. */
export function classifyScannedSerials(params: {
  rawText: string;
  found: readonly SerialExistingDto[];
  existingRows: readonly DraftReportUnit[];
  writableBuIds: ReadonlySet<string>;
  selectedBuId: string;
  selectedBuLabel: string;
  defaultLocation: { id: string; label: string } | null;
  maxUnits?: number;
}): ClassifyScanResult {
  const split = splitSerialInput(params.rawText);
  const maxUnits = params.maxUnits ?? SERIAL_REPORT_LIMITS.unitsMax;

  const bySerial = new Map<string, SerialExistingDto>();
  for (const item of params.found) {
    bySerial.set(normalizeSerial(item.serial), item);
    for (const s of item.serials ?? []) bySerial.set(normalizeSerial(s), item);
  }

  const usedNumbers = new Set<string>();
  const usedIds = new Set<string>();
  for (const r of params.existingRows) {
    if (r.serialId) usedIds.add(r.serialId);
    usedNumbers.add(normalizeSerial(r.serial));
    if (r.serial2 !== '') usedNumbers.add(normalizeSerial(r.serial2));
  }

  let effectiveBuId = params.selectedBuId;
  let effectiveBuLabel = params.selectedBuLabel;
  let autoBu: { buId: string; buLabel: string } | null = null;
  const added: DraftReportUnit[] = [];
  const duplicates: string[] = [];
  const rejected: RejectedScanUnit[] = [];

  for (const raw of split.serials) {
    const normalized = normalizeSerial(raw);
    const problem = serialProblem(normalized);
    if (problem !== null) {
      rejected.push({
        key: `${normalized}-${newUuid()}`,
        serial: raw,
        reason:
          problem === 'too_long'
            ? 'Panjang serial melebihi batas'
            : 'Serial mengandung karakter tidak sah',
      });
      continue;
    }

    const match = bySerial.get(normalized);
    if (match) {
      if (usedIds.has(match.id) || usedNumbers.has(normalized)) {
        duplicates.push(normalized);
        continue;
      }
      if (match.hasOpenCase) {
        rejected.push({
          key: `${match.id}-${newUuid()}`,
          serial: normalized,
          reason: match.openReportNumber
            ? `Masih memiliki laporan aktif (${match.openReportNumber}).`
            : `Masih memiliki laporan aktif di BU ${match.buCode}.`,
          ...(match.openReportId || match.openCaseId
            ? {
                openReportId: match.openReportId ?? match.openCaseId,
                openReportNumber: match.openReportNumber,
              }
            : {}),
        });
        continue;
      }
      if (match.status !== 'good') {
        const isReadable = match.custody !== undefined;
        rejected.push({
          key: `${match.id}-${newUuid()}`,
          serial: normalized,
          reason:
            match.status === 'broken'
              ? 'Serial Number sudah dinyatakan Rusak (final).'
              : `Serial Number berstatus ${STATUS_LABEL[match.status]}, hanya yang Lolos yang dapat dilaporkan.`,
          ...(isReadable ? { openSerialId: match.id } : {}),
        });
        continue;
      }
      if (!params.writableBuIds.has(match.buId)) {
        rejected.push({
          key: `${match.id}-${newUuid()}`,
          serial: normalized,
          reason: `Berada di BU ${match.buCode} dan Anda tidak memiliki hak tulis untuk melaporkannya.`,
        });
        continue;
      }
      const matchBuLabel = formatBuLabel({ code: match.buCode, name: match.buName });
      if (effectiveBuId !== '' && effectiveBuId !== match.buId) {
        rejected.push({
          key: `${match.id}-${newUuid()}`,
          serial: normalized,
          reason: `Berasal dari ${matchBuLabel}, berbeda dengan BU laporan (${effectiveBuLabel}).`,
        });
        continue;
      }
      if (params.existingRows.length + added.length >= maxUnits) {
        rejected.push({
          key: `${match.id}-${newUuid()}`,
          serial: normalized,
          reason: `Melebihi batas ${maxUnits} Serial Number per laporan.`,
        });
        continue;
      }

      if (effectiveBuId === '') {
        effectiveBuId = match.buId;
        effectiveBuLabel = matchBuLabel;
        autoBu = { buId: match.buId, buLabel: matchBuLabel };
      }

      const sn1 = match.serials?.[0] ?? match.serial;
      const sn2 = match.serials?.[1] ?? '';
      usedIds.add(match.id);
      usedNumbers.add(normalizeSerial(sn1));
      if (sn2 !== '') usedNumbers.add(normalizeSerial(sn2));

      added.push({
        key: newUuid(),
        kind: 'existing',
        serialId: match.id,
        serial: sn1,
        serial2: sn2,
        itemId: match.itemId,
        itemLabel: match.itemLabel,
        serialCount: sn2 !== '' ? 2 : 1,
        buId: match.buId,
        buLabel: matchBuLabel,
        locationId: match.unitLocationId ?? '',
        locationLabel: match.unitLocationLabel ?? '—',
        unitNote: '',
        unitPhotoIds: [],
      });
      continue;
    }

    // Serial belum tercatat -> baris baru (`kind: 'new'`).
    if (usedNumbers.has(normalized)) {
      duplicates.push(normalized);
      continue;
    }
    if (params.existingRows.length + added.length >= maxUnits) {
      rejected.push({
        key: `${normalized}-${newUuid()}`,
        serial: normalized,
        reason: `Melebihi batas ${maxUnits} Serial Number per laporan.`,
      });
      continue;
    }

    usedNumbers.add(normalized);
    added.push({
      key: newUuid(),
      kind: 'new',
      serial: normalized,
      serial2: '',
      itemId: '',
      itemLabel: '',
      serialCount: 1,
      buId: effectiveBuId,
      buLabel: effectiveBuLabel,
      locationId: params.defaultLocation?.id ?? '',
      locationLabel: params.defaultLocation?.label ?? '',
      unitNote: '',
      unitPhotoIds: [],
    });
  }

  for (const invalid of split.rejected) {
    rejected.push({
      key: `bad-${newUuid()}`,
      serial: invalid,
      reason: 'Format serial tidak sah atau terlalu panjang',
    });
  }

  return { added, duplicates, rejected, autoBu };
}

export function isDraftUnitIncomplete(row: DraftReportUnit): boolean {
  if (row.kind === 'existing') return false;
  if (row.itemId === '' || row.locationId === '') return true;
  if (row.serialCount === 2 && normalizeSerial(row.serial2) === '') return true;
  return false;
}

export function toReportUnitInputs(rows: readonly DraftReportUnit[]): SerialReportUnitInput[] {
  return rows.map((row) =>
    row.kind === 'existing'
      ? {
          kind: 'existing',
          serialId: row.serialId ?? '',
          serial: row.serial,
          unitNote: row.unitNote,
          unitPhotoIds: row.unitPhotoIds,
        }
      : {
          kind: 'new',
          serial: row.serial,
          ...(row.serialCount === 2 ? { serial2: normalizeSerial(row.serial2) } : {}),
          itemId: row.itemId,
          locationId: row.locationId,
          unitNote: row.unitNote,
          unitPhotoIds: row.unitPhotoIds,
        },
  );
}

export interface ReportUnitsDraftListProps {
  rows: readonly DraftReportUnit[];
  disabled?: boolean;
  rowErrors?: ReadonlyMap<number, string>;
  onUpdateRow: (key: string, patch: Partial<DraftReportUnit>) => void;
  onRemoveRow: (key: string) => void;
}

/** Tabel desktop + daftar kartu ponsel untuk unit pada form Lapor Rusak & Tambah Unit LP. */
export function ReportUnitsDraftList({
  rows,
  disabled = false,
  rowErrors,
  onUpdateRow,
  onRemoveRow,
}: ReportUnitsDraftListProps) {
  const desktop = useIsDesktop();
  const [noteKey, setNoteKey] = useState<string | null>(null);
  const [photoKey, setPhotoKey] = useState<string | null>(null);

  const noteRow = rows.find((r) => r.key === noteKey) ?? null;
  const photoRow = rows.find((r) => r.key === photoKey) ?? null;

  function validateSerialChange(
    currentKey: string,
    next: { serial: string; serial2: string },
  ): string | null {
    const sn1 = normalizeSerial(next.serial);
    const sn2 = normalizeSerial(next.serial2);
    if (sn1 === '') return 'SN 1 wajib diisi';
    for (const other of rows) {
      if (other.key === currentKey) continue;
      if (
        normalizeSerial(other.serial) === sn1 ||
        normalizeSerial(other.serial2) === sn1 ||
        (sn2 !== '' &&
          (normalizeSerial(other.serial) === sn2 || normalizeSerial(other.serial2) === sn2))
      ) {
        return 'Serial sudah dipakai di baris lain';
      }
    }
    onUpdateRow(currentKey, { serial: sn1, serial2: sn2 });
    return null;
  }

  if (rows.length === 0) return null;

  return (
    <>
      {desktop ? (
        <div className="overflow-x-auto rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead className="w-10">#</TableHead>
                <TableHead>Serial Number</TableHead>
                <TableHead className="min-w-48">Item</TableHead>
                <TableHead className="min-w-44">Lokasi</TableHead>
                <TableHead className="w-48 text-right">Catatan & Foto</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((row, idx) => {
                const rowErr = rowErrors?.get(idx);
                const incomplete = isDraftUnitIncomplete(row);
                return (
                  <TableRow key={row.key} className={incomplete ? 'bg-warning-text/5' : undefined}>
                    <TableCell className="align-top text-xs text-muted-foreground tabular-nums">
                      {idx + 1}
                    </TableCell>
                    <TableCell className="align-top">
                      <div className="space-y-1">
                        {row.kind === 'new' && row.serialCount === 2 ? (
                          <PairSerialField
                            serial={row.serial}
                            serial2={row.serial2}
                            lockedFirst
                            disabled={disabled}
                            label={`Serial baris ${idx + 1}`}
                            onChange={(next) => validateSerialChange(row.key, next)}
                          />
                        ) : (
                          <div className="font-mono text-sm font-medium">{serialLabel(row)}</div>
                        )}
                        <div className="flex flex-wrap items-center gap-1.5">
                          <Badge
                            variant="soft"
                            color={row.kind === 'new' ? 'warning' : 'success'}
                            className="text-[11px]"
                          >
                            {row.kind === 'new' ? 'Baru' : 'Terdaftar'}
                          </Badge>
                          {rowErr ? (
                            <span className="text-xs text-destructive-text">{rowErr}</span>
                          ) : null}
                        </div>
                      </div>
                    </TableCell>
                    <TableCell className="align-top">
                      {row.kind === 'existing' ? (
                        <span className="text-sm">{row.itemLabel}</span>
                      ) : (
                        <SerialItemPicker
                          id={`draft-item-${row.key}`}
                          label={`Item baris ${idx + 1}`}
                          hideLabel
                          required
                          disabled={disabled}
                          value={{ itemId: row.itemId, itemLabel: row.itemLabel }}
                          onChange={(picked) =>
                            onUpdateRow(
                              row.key,
                              picked
                                ? {
                                    itemId: picked.itemId,
                                    itemLabel: picked.itemLabel,
                                    serialCount: picked.serialCount,
                                    ...(picked.serialCount === 1 ? { serial2: '' } : {}),
                                  }
                                : { itemId: '', itemLabel: '', serialCount: 1, serial2: '' },
                            )
                          }
                        />
                      )}
                    </TableCell>
                    <TableCell className="align-top">
                      {row.kind === 'existing' ? (
                        <span className="text-sm text-muted-foreground">{row.locationLabel}</span>
                      ) : (
                        <SerialLocationField
                          id={`draft-loc-${row.key}`}
                          label={`Lokasi baris ${idx + 1}`}
                          hideLabel
                          required
                          disabled={disabled}
                          value={row.locationId}
                          valueLabel={row.locationLabel}
                          onChange={(locationId, locationLabel) =>
                            onUpdateRow(row.key, { locationId, locationLabel })
                          }
                        />
                      )}
                    </TableCell>
                    <TableCell className="align-top text-right">
                      <div className="flex items-center justify-end gap-1">
                        <Button
                          type="button"
                          size="sm"
                          color={row.unitNote.trim() !== '' ? 'primary' : 'secondary'}
                          variant={row.unitNote.trim() !== '' ? 'soft' : 'outline'}
                          disabled={disabled}
                          onClick={() => setNoteKey(row.key)}
                          aria-label={`Catatan ${serialLabel(row)}`}
                        >
                          <FileText className="mr-1 size-3.5" aria-hidden="true" />
                          {row.unitNote.trim() !== '' ? 'Catatan ✓' : 'Catatan'}
                        </Button>
                        <Button
                          type="button"
                          size="sm"
                          color={row.unitPhotoIds.length > 0 ? 'primary' : 'secondary'}
                          variant={row.unitPhotoIds.length > 0 ? 'soft' : 'outline'}
                          disabled={disabled}
                          onClick={() => setPhotoKey(row.key)}
                          aria-label={`Foto ${serialLabel(row)}`}
                        >
                          <Camera className="mr-1 size-3.5" aria-hidden="true" />
                          {row.unitPhotoIds.length > 0
                            ? `Foto (${row.unitPhotoIds.length})`
                            : 'Foto'}
                        </Button>
                        <Button
                          type="button"
                          size="icon"
                          color="destructive"
                          variant="ghost"
                          disabled={disabled}
                          onClick={() => onRemoveRow(row.key)}
                          aria-label={`Hapus ${serialLabel(row)}`}
                        >
                          <Trash2 className="size-4 text-destructive-text" aria-hidden="true" />
                        </Button>
                      </div>
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        </div>
      ) : (
        <ul className="space-y-2.5" aria-label="Daftar Serial Number yang dilaporkan">
          {rows.map((row, idx) => {
            const rowErr = rowErrors?.get(idx);
            return (
              <li key={row.key} className="space-y-3 rounded-lg border bg-card p-3">
                <div className="flex items-start justify-between gap-2">
                  <div className="min-w-0 space-y-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="text-xs text-muted-foreground tabular-nums">#{idx + 1}</span>
                      <span className="font-mono text-sm font-semibold">{serialLabel(row)}</span>
                      <Badge
                        variant="soft"
                        color={row.kind === 'new' ? 'warning' : 'success'}
                        className="text-[11px]"
                      >
                        {row.kind === 'new' ? 'Baru' : 'Terdaftar'}
                      </Badge>
                    </div>
                    {row.kind === 'existing' ? (
                      <p className="text-xs text-muted-foreground">
                        {row.itemLabel} · {row.locationLabel}
                      </p>
                    ) : null}
                  </div>
                  <Button
                    type="button"
                    size="icon"
                    color="destructive"
                    variant="ghost"
                    disabled={disabled}
                    onClick={() => onRemoveRow(row.key)}
                    aria-label={`Hapus ${serialLabel(row)}`}
                  >
                    <Trash2 className="size-4 text-destructive-text" aria-hidden="true" />
                  </Button>
                </div>

                {row.kind === 'new' ? (
                  <div className="space-y-2.5">
                    {row.serialCount === 2 ? (
                      <PairSerialField
                        serial={row.serial}
                        serial2={row.serial2}
                        lockedFirst
                        disabled={disabled}
                        label={`Serial Number ${idx + 1}`}
                        onChange={(next) => validateSerialChange(row.key, next)}
                      />
                    ) : null}
                    <SerialItemPicker
                      id={`m-draft-item-${row.key}`}
                      label="Item"
                      required
                      disabled={disabled}
                      value={{ itemId: row.itemId, itemLabel: row.itemLabel }}
                      onChange={(picked) =>
                        onUpdateRow(
                          row.key,
                          picked
                            ? {
                                itemId: picked.itemId,
                                itemLabel: picked.itemLabel,
                                serialCount: picked.serialCount,
                                ...(picked.serialCount === 1 ? { serial2: '' } : {}),
                              }
                            : { itemId: '', itemLabel: '', serialCount: 1, serial2: '' },
                        )
                      }
                    />
                    <SerialLocationField
                      id={`m-draft-loc-${row.key}`}
                      label="Lokasi"
                      required
                      disabled={disabled}
                      value={row.locationId}
                      valueLabel={row.locationLabel}
                      onChange={(locationId, locationLabel) =>
                        onUpdateRow(row.key, { locationId, locationLabel })
                      }
                    />
                  </div>
                ) : null}

                {rowErr ? <p className="text-xs text-destructive-text">{rowErr}</p> : null}

                <div className="flex flex-wrap gap-2">
                  <Button
                    type="button"
                    size="sm"
                    color={row.unitNote.trim() !== '' ? 'primary' : 'secondary'}
                    variant={row.unitNote.trim() !== '' ? 'soft' : 'outline'}
                    disabled={disabled}
                    onClick={() => setNoteKey(row.key)}
                  >
                    <FileText className="mr-1.5 size-3.5" aria-hidden="true" />
                    {row.unitNote.trim() !== '' ? 'Ubah catatan' : 'Catatan'}
                  </Button>
                  <Button
                    type="button"
                    size="sm"
                    color={row.unitPhotoIds.length > 0 ? 'primary' : 'secondary'}
                    variant={row.unitPhotoIds.length > 0 ? 'soft' : 'outline'}
                    disabled={disabled}
                    onClick={() => setPhotoKey(row.key)}
                  >
                    <Camera className="mr-1.5 size-3.5" aria-hidden="true" />
                    {row.unitPhotoIds.length > 0
                      ? `Foto (${row.unitPhotoIds.length})`
                      : 'Lampirkan foto'}
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {noteRow ? (
        <UnitNoteDialog
          open
          onOpenChange={(open) => {
            if (!open) setNoteKey(null);
          }}
          serial={noteRow.serial}
          serial2={noteRow.serial2 || null}
          itemLabel={noteRow.itemLabel}
          initialNote={noteRow.unitNote}
          busy={disabled}
          onSave={(unitNote) => onUpdateRow(noteRow.key, { unitNote })}
        />
      ) : null}

      {photoRow ? (
        <UnitPhotoDialog
          open
          onOpenChange={(open) => {
            if (!open) setPhotoKey(null);
          }}
          serial={photoRow.serial}
          serial2={photoRow.serial2 || null}
          itemLabel={photoRow.itemLabel}
          initialPhotoIds={photoRow.unitPhotoIds}
          busy={disabled}
          onSave={(unitPhotoIds) => onUpdateRow(photoRow.key, { unitPhotoIds })}
        />
      ) : null}
    </>
  );
}
