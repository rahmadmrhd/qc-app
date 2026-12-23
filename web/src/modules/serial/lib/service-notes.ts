import type { SerialReportTimelineItemDto } from '@shared/contract';
import { serialLabel } from './labels';

export interface ServiceNoteRow {
  serials: string[];
  stage: string;
  /** Catatan khusus baris; kosong = hanya tahapnya (catatan bersama berlaku). */
  message: string;
}

/** Satu Update Servis yang bercatatan; dirangkai dari linimasa, tak pernah disimpan di catatan laporan. */
export interface ServiceNote {
  id: string;
  actorName: string;
  occurredOn: string;
  createdAt: string;
  /** Catatan bersama untuk semua Serial Number pada update ini. */
  message: string;
  rows: ServiceNoteRow[];
}

const isService = (item: SerialReportTimelineItemDto): boolean =>
  item.type === 'service_diagnosis' || item.type === 'declare_broken';

/** Catatan Update Servis urut waktu; Serial Number dengan tahap dan catatan yang sama digabung satu baris. */
export function reportServiceNotes(
  timeline: readonly SerialReportTimelineItemDto[],
): ServiceNote[] {
  const notes = new Map<string, ServiceNote>();
  for (const item of timeline) {
    if (!isService(item)) continue;
    // Satu update campuran (tahap biasa + Rusak) = dua entri linimasa ber-`batchId` sama.
    const batchId = item.data.batchId;
    const key = typeof batchId === 'string' && batchId !== '' ? batchId : item.id;
    const note = notes.get(key) ?? {
      id: key,
      actorName: item.actorName,
      occurredOn: item.occurredOn,
      createdAt: item.createdAt,
      message: item.kind === 'batch' ? item.message.trim() : '',
      rows: [],
    };
    notes.set(key, note);
    for (const unit of item.units) {
      const stage = unit.stage ?? '';
      const message = (unit.message ?? '').trim();
      const same = note.rows.find((row) => row.stage === stage && row.message === message);
      if (same) same.serials.push(serialLabel(unit));
      else note.rows.push({ serials: [serialLabel(unit)], stage, message });
    }
  }
  return [...notes.values()]
    .map((note) =>
      note.message === '' ? { ...note, rows: note.rows.filter((row) => row.message !== '') } : note,
    )
    .filter((note) => note.message !== '' || note.rows.length > 0);
}

export interface UnitServiceNote {
  id: string;
  actorName: string;
  occurredOn: string;
  stage: string;
  message: string;
}

/** Catatan servis satu Serial Number: catatan barisnya, atau catatan bersama bila barisnya kosong. */
export function unitServiceNotes(
  timeline: readonly SerialReportTimelineItemDto[],
  caseId: string,
): UnitServiceNote[] {
  return timeline.filter(isService).flatMap((item) => {
    const unit = item.units.find((u) => u.caseId === caseId);
    const message = (unit?.message ?? '').trim() || item.message.trim();
    if (!unit || message === '') return [];
    return [
      {
        id: item.id,
        actorName: item.actorName,
        occurredOn: item.occurredOn,
        stage: unit.stage ?? '',
        message,
      },
    ];
  });
}
