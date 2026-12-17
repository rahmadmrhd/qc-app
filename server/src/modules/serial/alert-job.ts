import type { DbStatement } from '@server/core/db';
import {
  capRows,
  ctaButton,
  dataTable,
  fitEmail,
  kvTable,
  moreNote,
  paragraph,
  renderEmailDocument,
  sectionHeading,
} from '@server/core/email-layout';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { newId } from '@server/core/id';
import { sendableMailLists } from '@server/core/mail-lists';
import { liveWhere } from '@server/core/soft-delete';
import { stripTrailingSlashes } from '@server/modules/auth/oauth';
import { insertJobStmt } from '@server/modules/jobs/repo';
import { JOB_SYSTEM_ACTOR } from '@server/modules/jobs/service';
import { formatBuLabel } from '@shared/business-units';
import { mailListsCount } from '@shared/mail-lists';
import { markdownToPlain } from '@shared/markdown-plain';
import { isPostelRecipient, stripControlChars, wibDateIso } from '@shared/postel';
import { publicActorName, reportLinkExpiresAt } from '@shared/serials';
import type { JobHandler, StepOutcome } from '../jobs/consumer';
import { readSerialAlert } from './alert';
import { signReportToken, signReportTokenV2 } from './public-link';
import { loadReportRow, parsePhotoIdsJson } from './report-repo';

export interface SerialAlertItem {
  serialId: string;
  caseId: string;
  eventId: string;
}

/**
 * Surel "Serial Number rusak" lewat antrean job: mendukung deklarasi tunggal (`serialId`/`caseId`/`eventId`)
 * maupun batch multi-unit dari LP banyak unit (`reportId`, `items`, `batchMessage`) agar satu batch hanya
 * mengirim satu surel ringkasan tanpa lampiran foto.
 */
export interface SerialAlertJobInput {
  serialId: string;
  caseId: string;
  eventId: string;
  reportId?: string;
  items?: readonly SerialAlertItem[];
  batchMessage?: string;
}

/** Pernyataan `INSERT` job `serial_alert` (dibuat sistem). */
export function serialAlertJobStmt(env: Env, input: SerialAlertJobInput): DbStatement {
  const now = nowIso(env);
  return insertJobStmt(env.DB, {
    id: newId(),
    kind: 'serial_alert',
    status: 'queued',
    progress: 0,
    result: '',
    error: '',
    createdBy: JOB_SYSTEM_ACTOR,
    createdAt: now,
    updatedAt: now,
    input: JSON.stringify(input),
    state: '',
    step: 0,
    leaseUntil: 0,
  });
}

export interface SerialBrokenSnapshot {
  serial: string;
  buCode: string;
  buName: string;
  itemLabel: string;
  itemModel: string;
  caseNumber: string;
  locationName: string;
  reportedOn: string;
  brokenOn: string;
  actorName: string;
  note: string;
  link: string;
  linkExpiresOn: string;
}

export interface SerialBrokenBatchItemSnapshot {
  serial: string;
  itemLabel: string;
  itemModel?: string;
  locationName: string;
  note: string;
  unitNote?: string;
  photoCount?: number;
}

export interface SerialBrokenBatchSnapshot {
  reportNumber: string;
  buCode: string;
  buName: string;
  reportedOn: string;
  brokenOn: string;
  actorName: string;
  batchMessage: string;
  reportIsOpen: boolean;
  activeOpenCount?: number;
  reportNote?: string;
  totalPhotoCount?: number;
  link: string;
  linkExpiresOn: string;
  items: SerialBrokenBatchItemSnapshot[];
}

export function serialBrokenMail(snapshot: SerialBrokenSnapshot): {
  subject: string;
  text: string;
  html: string;
} {
  const clean = (value: string) => stripControlChars(value);
  const { text: plain, imageCount } = markdownToPlain(snapshot.note);
  const noteLines = plain
    .split(/\r?\n/)
    .map((line) => clean(line).trimEnd())
    .join('\n')
    .trim();
  const lines = [
    'Ada Serial Number yang dinyatakan rusak.',
    '',
    `Serial Number: ${clean(snapshot.serial)}`,
    `Item: ${clean(snapshot.itemLabel)}`,
    `BU: ${formatBuLabel({ code: clean(snapshot.buCode), name: clean(snapshot.buName) })}`,
    `Nomor LP: ${clean(snapshot.caseNumber)}`,
    `Lokasi unit: ${clean(snapshot.locationName)}`,
    `Dilaporkan: ${clean(snapshot.reportedOn)}`,
    `Dinyatakan rusak: ${clean(snapshot.brokenOn)}`,
    `Oleh: ${clean(publicActorName(snapshot.actorName))}`,
    '',
    'Catatan:',
    noteLines === '' ? '-' : noteLines,
  ];
  if (imageCount > 0) lines.push(`(${imageCount} gambar, lihat di tautan)`);
  if (snapshot.link !== '') {
    lines.push('', `Buka: ${clean(snapshot.link)}`);
    if (snapshot.linkExpiresOn !== '') {
      lines.push(`Tautan berlaku sampai ${clean(snapshot.linkExpiresOn)}.`);
    }
  }
  const body = [
    paragraph('Ada Serial Number yang dinyatakan rusak.'),
    '<div style="height:10px;line-height:10px;font-size:0">&nbsp;</div>',
    kvTable([
      { label: 'Serial Number', value: snapshot.serial },
      { label: 'Item', value: snapshot.itemLabel },
      { label: 'BU', value: formatBuLabel({ code: snapshot.buCode, name: snapshot.buName }) },
      { label: 'Nomor LP', value: snapshot.caseNumber },
      { label: 'Lokasi unit', value: snapshot.locationName },
      { label: 'Dilaporkan', value: snapshot.reportedOn },
      { label: 'Dinyatakan rusak', value: snapshot.brokenOn },
      { label: 'Oleh', value: publicActorName(snapshot.actorName) },
    ]),
    '<div style="height:8px;line-height:8px;font-size:0">&nbsp;</div>',
    paragraph('Catatan', { muted: true, size: 13 }),
    paragraph(noteLines === '' ? '-' : noteLines),
    ...(imageCount > 0
      ? [paragraph(`(${imageCount} gambar, lihat di tautan)`, { muted: true, size: 13 })]
      : []),
    ...(snapshot.link !== ''
      ? [
          ctaButton(snapshot.link, 'Buka laporan'),
          ...(snapshot.linkExpiresOn !== ''
            ? [
                `<div style="text-align:center">${paragraph(`Tautan berlaku sampai ${snapshot.linkExpiresOn}.`, { muted: true, size: 12 })}</div>`,
              ]
            : []),
        ]
      : []),
  ];
  const html = renderEmailDocument({
    title: 'Serial Number rusak',
    preheader: `${snapshot.serial}, ${snapshot.itemLabel}, ${snapshot.buCode}: dinyatakan rusak`,
    headerBadge: { text: 'Rusak', tone: 'bad' },
    body,
  });
  return {
    subject: `Serial Number rusak: ${clean(snapshot.serial)} (${clean(snapshot.itemModel)}, ${clean(snapshot.buCode)})`,
    text: `${lines.join('\n')}\n`,
    html,
  };
}

/** Surel peringatan terkelompok untuk 1+ unit yang dinyatakan Rusak pada LP banyak unit (tanpa lampiran foto). */
export function serialBrokenBatchMail(snapshot: SerialBrokenBatchSnapshot): {
  subject: string;
  text: string;
  html: string;
} {
  const clean = (value: string) => stripControlChars(value);
  const count = snapshot.items.length;
  const expiryText = snapshot.reportIsOpen
    ? 'Tautan berlaku selama laporan terbuka hingga 60 hari setelah semua unit selesai.'
    : snapshot.linkExpiresOn !== ''
      ? `Tautan berlaku sampai ${clean(snapshot.linkExpiresOn)}.`
      : '';
  const sharedPlain = markdownToPlain(snapshot.batchMessage)
    .text.split(/\r?\n/)
    .map((line) => clean(line).trimEnd())
    .join('\n')
    .trim();
  const reportPlain = markdownToPlain(snapshot.reportNote ?? '')
    .text.split(/\r?\n/)
    .map((line) => clean(line).trimEnd())
    .join('\n')
    .trim();
  const reportStatusText = !snapshot.reportIsOpen
    ? 'Selesai'
    : snapshot.activeOpenCount && snapshot.activeOpenCount > 0
      ? `Masih terbuka · ${snapshot.activeOpenCount} unit masih diproses`
      : 'Masih terbuka';

  const formatUnitCell = (item: SerialBrokenBatchItemSnapshot): string => {
    const brokenPlain = markdownToPlain(item.note).text.replace(/\s+/g, ' ').trim();
    const initialPlain = markdownToPlain(item.unitNote ?? '')
      .text.replace(/\s+/g, ' ')
      .trim();
    const parts: string[] = [];
    if (brokenPlain !== '') parts.push(clean(brokenPlain));
    if (initialPlain !== '' && initialPlain !== brokenPlain) {
      parts.push(`Awal: ${clean(initialPlain)}`);
    }
    const baseText = parts.length > 0 ? parts.join(' — ') : '-';
    return item.photoCount && item.photoCount > 0
      ? `${baseText} (${item.photoCount} foto)`
      : baseText;
  };

  const textLines = [
    `Ada ${count} Serial Number pada laporan ${clean(snapshot.reportNumber)} yang dinyatakan rusak.`,
    '',
    `Nomor LP: ${clean(snapshot.reportNumber)}`,
    `BU: ${formatBuLabel({ code: clean(snapshot.buCode), name: clean(snapshot.buName) })}`,
    `Dilaporkan: ${clean(snapshot.reportedOn)}`,
    `Dinyatakan rusak: ${clean(snapshot.brokenOn)}`,
    `Oleh: ${clean(publicActorName(snapshot.actorName))}`,
    `Status laporan: ${reportStatusText}`,
  ];
  if (sharedPlain !== '') {
    textLines.push('', 'Catatan pernyataan rusak:', sharedPlain);
  }
  if (reportPlain !== '' || (snapshot.totalPhotoCount ?? 0) > 0) {
    textLines.push('', 'Catatan laporan:');
    if (reportPlain !== '') textLines.push(reportPlain);
    if ((snapshot.totalPhotoCount ?? 0) > 0) {
      textLines.push(`Total foto terlampir: ${snapshot.totalPhotoCount}`);
    }
  }
  textLines.push('', 'Unit dinyatakan rusak:');
  for (const item of snapshot.items.slice(0, 50)) {
    textLines.push(
      `- ${clean(item.serial)} (${clean(item.itemLabel)} · ${clean(item.locationName)}): ${formatUnitCell(item)}`,
    );
  }
  if (snapshot.items.length > 50) {
    textLines.push(`dan ${snapshot.items.length - 50} lainnya`);
  }
  if (snapshot.link !== '') {
    textLines.push('', `Buka: ${clean(snapshot.link)}`);
    if (expiryText !== '') textLines.push(expiryText);
  }

  const built = fitEmail((limit) => {
    const { shown, more } = capRows(snapshot.items, limit);
    const body = [
      paragraph(`Ada ${count} unit pada laporan ${snapshot.reportNumber} yang dinyatakan rusak.`),
      '<div style="height:10px;line-height:10px;font-size:0">&nbsp;</div>',
      kvTable([
        { label: 'Nomor LP', value: snapshot.reportNumber },
        { label: 'BU', value: formatBuLabel({ code: snapshot.buCode, name: snapshot.buName }) },
        { label: 'Dilaporkan', value: snapshot.reportedOn },
        { label: 'Dinyatakan rusak', value: snapshot.brokenOn },
        { label: 'Oleh', value: publicActorName(snapshot.actorName) },
        { label: 'Status laporan', value: reportStatusText },
      ]),
      ...(sharedPlain !== ''
        ? [
            '<div style="height:8px;line-height:8px;font-size:0">&nbsp;</div>',
            paragraph('Catatan pernyataan rusak', { muted: true, size: 13 }),
            paragraph(sharedPlain),
          ]
        : []),
      ...(reportPlain !== '' || (snapshot.totalPhotoCount ?? 0) > 0
        ? [
            '<div style="height:8px;line-height:8px;font-size:0">&nbsp;</div>',
            paragraph('Catatan laporan', { muted: true, size: 13 }),
            ...(reportPlain !== '' ? [paragraph(reportPlain)] : []),
            ...((snapshot.totalPhotoCount ?? 0) > 0
              ? [
                  paragraph(`Total foto terlampir: ${snapshot.totalPhotoCount}`, {
                    muted: true,
                    size: 12,
                  }),
                ]
              : []),
          ]
        : []),
      sectionHeading('Unit dinyatakan rusak', 'bad', count),
      dataTable(
        [
          { label: 'Serial Number', width: 150 },
          { label: 'Item', width: 150 },
          { label: 'Lokasi', width: 110 },
          { label: 'Catatan kerusakan unit' },
        ],
        shown.map((item) => [
          item.serial,
          item.itemLabel,
          item.locationName || '-',
          formatUnitCell(item),
        ]),
      ),
      moreNote(more),
      ...(snapshot.link !== ''
        ? [
            ctaButton(snapshot.link, 'Buka laporan'),
            ...(expiryText !== ''
              ? [
                  `<div style="text-align:center">${paragraph(expiryText, { muted: true, size: 12 })}</div>`,
                ]
              : []),
          ]
        : []),
    ];
    return {
      html: renderEmailDocument({
        title: 'Serial Number rusak',
        preheader: `${count} unit dinyatakan rusak pada ${snapshot.reportNumber} (${snapshot.buCode})`,
        headerBadge: { text: count > 1 ? `Rusak · ${count} unit` : 'Rusak', tone: 'bad' },
        body,
      }),
    };
  });

  const subject =
    count === 1 && snapshot.items[0]
      ? `Serial Number rusak: ${clean(snapshot.items[0].serial)} (${clean(snapshot.items[0].itemModel || snapshot.items[0].itemLabel || snapshot.reportNumber)}, ${clean(snapshot.buCode)})`
      : `${count} Serial Number rusak: ${clean(snapshot.reportNumber)} (${clean(snapshot.buCode)})`;

  return { subject, text: `${textLines.join('\n')}\n`, html: built.html };
}

interface SnapshotRow {
  serial: string;
  bu_code: string;
  bu_name: string;
  brand_name: string | null;
  model: string | null;
  location_name: string | null;
  case_number: string | null;
  report_id: string | null;
  opened_on: string | null;
  closed_on: string | null;
  case_updated_at: string | null;
  occurred_on: string | null;
  actor_name: string | null;
  message: string | null;
}

async function loadSnapshot(
  env: Env,
  input: SerialAlertJobInput,
): Promise<SerialBrokenSnapshot | null> {
  const row = await env.DB.prepare(
    `SELECT CONCAT_WS(' / ', s.serial, NULLIF(COALESCE((SELECT n2.serial FROM serial_numbers n2 WHERE n2.serial_id = s.id AND n2.slot = 2 AND n2.deleted_at = s.deleted_at), ''), '')) AS serial, bu.code AS bu_code, bu.name AS bu_name, b.name AS brand_name, i.model, l.name AS location_name, c.number AS case_number, c.report_id, c.opened_on, c.closed_on, c.updated_at AS case_updated_at, e.occurred_on, e.actor_name, e.message FROM serials s JOIN business_units bu ON bu.id = s.bu_id LEFT JOIN items i ON i.id = s.item_id LEFT JOIN brands b ON b.id = i.brand_id LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN serial_cases c ON c.id = ? AND c.serial_id = s.id LEFT JOIN serial_events e ON e.id = ? AND e.serial_id = s.id WHERE ${liveWhere('s')} AND s.id = ?`,
  )
    .bind(input.caseId, input.eventId, input.serialId)
    .first<SnapshotRow>();
  if (!row) return null;
  const origin = stripTrailingSlashes(env.APP_ORIGIN ?? '');
  const expiresAt = reportLinkExpiresAt(
    reportLinkBaseDate((row.closed_on ?? '').trim(), row.case_updated_at ?? ''),
  );
  let link = '';
  let linkExpiresOn = '';
  if (origin !== '' && env.SESSION_SECRET && Number.isFinite(expiresAt)) {
    const token = await signReportToken(env.SESSION_SECRET, input.caseId, expiresAt);
    link = `${origin}/laporan/${token}`;
    linkExpiresOn = wibDateIso(expiresAt);
  }
  return {
    serial: row.serial,
    buCode: row.bu_code,
    buName: row.bu_name,
    itemLabel: `${row.brand_name ?? ''} ${(row.model ?? '').trim()}`.trim(),
    itemModel: (row.model ?? '').trim(),
    caseNumber: row.case_number ?? '',
    locationName: row.location_name ?? '',
    reportedOn: row.opened_on ?? '',
    brokenOn: row.occurred_on ?? '',
    actorName: row.actor_name ?? '',
    note: row.message ?? '',
    link,
    linkExpiresOn,
  };
}

async function loadBatchSnapshot(
  env: Env,
  input: SerialAlertJobInput,
): Promise<SerialBrokenBatchSnapshot | null> {
  const reportId = input.reportId ?? '';
  const itemsInput = input.items ?? [];
  if (reportId === '' || itemsInput.length === 0) return null;
  const report = await loadReportRow(env.DB, reportId);
  if (!report) return null;
  const bu = await env.DB.prepare('SELECT code, name FROM business_units WHERE id = ?')
    .bind(report.bu_id.trim())
    .first<{ code: string; name: string }>();

  const loadedItems: SerialBrokenBatchItemSnapshot[] = [];
  let brokenOn = '';
  let actorName = '';

  for (const item of itemsInput) {
    const row = await env.DB.prepare(
      `SELECT CONCAT_WS(' / ', s.serial, NULLIF(COALESCE((SELECT n2.serial FROM serial_numbers n2 WHERE n2.serial_id = s.id AND n2.slot = 2 AND n2.deleted_at = s.deleted_at), ''), '')) AS serial, b.name AS brand_name, i.model, l.name AS location_name, c.unit_note, c.unit_photo_ids, e.occurred_on, e.actor_name, e.message, e.data_json FROM serials s LEFT JOIN items i ON i.id = s.item_id LEFT JOIN brands b ON b.id = i.brand_id LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN serial_cases c ON c.id = ? AND c.serial_id = s.id LEFT JOIN serial_events e ON e.id = ? AND e.serial_id = s.id WHERE ${liveWhere('s')} AND s.id = ?`,
    )
      .bind(item.caseId, item.eventId, item.serialId)
      .first<{
        serial: string;
        brand_name: string | null;
        model: string | null;
        location_name: string | null;
        unit_note: string | null;
        unit_photo_ids: string | null;
        occurred_on: string | null;
        actor_name: string | null;
        message: string | null;
        data_json: string | null;
      }>();
    if (!row) continue;
    if (brokenOn === '' && row.occurred_on) brokenOn = row.occurred_on;
    if (actorName === '' && row.actor_name) actorName = row.actor_name;
    const itemPhotoSet = new Set<string>(parsePhotoIdsJson(row.unit_photo_ids ?? '[]'));
    if (row.data_json) {
      try {
        const parsed = JSON.parse(row.data_json) as { photoIds?: unknown };
        if (Array.isArray(parsed.photoIds)) {
          for (const p of parsed.photoIds) {
            if (typeof p === 'string' && p !== '') itemPhotoSet.add(p);
          }
        }
      } catch {
        // abaikan JSON rusak
      }
    }
    const modelTrimmed = (row.model ?? '').trim();
    loadedItems.push({
      serial: row.serial,
      itemLabel: `${row.brand_name ?? ''} ${modelTrimmed}`.trim(),
      ...(modelTrimmed !== '' ? { itemModel: modelTrimmed } : {}),
      locationName: row.location_name ?? '',
      note: row.message ?? '',
      ...(row.unit_note ? { unitNote: row.unit_note } : {}),
      photoCount: itemPhotoSet.size,
    });
  }
  if (loadedItems.length === 0) return null;

  const caseStats = await env.DB.prepare(
    `SELECT c.closed_on, c.updated_at, c.unit_photo_ids FROM serial_cases c JOIN serials s ON s.id = c.serial_id WHERE c.report_id = ? AND c.removed_at = '' AND ${liveWhere('s')} ORDER BY c.closed_on DESC, c.updated_at DESC`,
  )
    .bind(reportId)
    .all<{ closed_on: string; updated_at: string; unit_photo_ids: string }>();

  let activeOpenCount = 0;
  let maxClosedOn = '';
  let maxUpdatedAt = '';
  const allReportPhotos = new Set<string>(parsePhotoIdsJson(report.photo_ids));
  for (const cs of caseStats.results) {
    const co = cs.closed_on.trim();
    if (co === '') activeOpenCount++;
    if (co > maxClosedOn) {
      maxClosedOn = co;
      maxUpdatedAt = cs.updated_at;
    } else if (co === maxClosedOn && cs.updated_at > maxUpdatedAt) {
      maxUpdatedAt = cs.updated_at;
    }
    for (const pid of parsePhotoIdsJson(cs.unit_photo_ids)) allReportPhotos.add(pid);
  }

  const reportIsOpen = activeOpenCount > 0;
  const origin = stripTrailingSlashes(env.APP_ORIGIN ?? '');
  let link = '';
  let linkExpiresOn = '';
  if (origin !== '' && env.SESSION_SECRET) {
    const token = await signReportTokenV2(env.SESSION_SECRET, reportId);
    link = `${origin}/laporan/${token}`;
    if (!reportIsOpen) {
      const expiresAt = reportLinkExpiresAt(reportLinkBaseDate(maxClosedOn, maxUpdatedAt));
      if (Number.isFinite(expiresAt)) linkExpiresOn = wibDateIso(expiresAt);
    }
  }

  return {
    reportNumber: report.number,
    buCode: bu?.code.trim() ?? '',
    buName: bu?.name.trim() ?? '',
    reportedOn: report.opened_on.trim(),
    brokenOn,
    actorName,
    batchMessage: input.batchMessage ?? '',
    reportIsOpen,
    activeOpenCount,
    reportNote: report.note,
    totalPhotoCount: allReportPhotos.size,
    link,
    linkExpiresOn,
    items: loadedItems,
  };
}

export function reportLinkBaseDate(closedOn: string, caseUpdatedAt: string): string {
  if (closedOn === '') return '';
  const stamp = Date.parse(caseUpdatedAt);
  if (!Number.isFinite(stamp)) return closedOn;
  const serverDate = wibDateIso(stamp);
  return serverDate > closedOn ? serverDate : closedOn;
}

function parseInput(text: string): SerialAlertJobInput | null {
  try {
    const value = JSON.parse(text) as Partial<SerialAlertJobInput> | null;
    if (
      typeof value?.serialId === 'string' &&
      typeof value.caseId === 'string' &&
      typeof value.eventId === 'string'
    ) {
      return {
        serialId: value.serialId,
        caseId: value.caseId,
        eventId: value.eventId,
        ...(typeof value.reportId === 'string' ? { reportId: value.reportId } : {}),
        ...(Array.isArray(value.items) ? { items: value.items } : {}),
        ...(typeof value.batchMessage === 'string' ? { batchMessage: value.batchMessage } : {}),
      };
    }
  } catch {
    // jatuh ke null
  }
  return null;
}

export const serialAlertHandler: JobHandler = {
  async run(ctx): Promise<StepOutcome> {
    const { env } = ctx;
    const input = parseInput(ctx.job.input);
    const mailer = env.MAILER;
    if (!input || !mailer) return { progress: 100, done: { result: 'skipped' } };
    const { alert } = await readSerialAlert(env);
    const lists = sendableMailLists(alert, isPostelRecipient);
    if (!alert.enabled || mailListsCount(lists) === 0) {
      return { progress: 100, done: { result: 'skipped' } };
    }

    let mail: { subject: string; text: string; html: string } | null = null;
    if (input.reportId && input.items && input.items.length > 0) {
      const batchSnap = await loadBatchSnapshot(env, input);
      if (batchSnap) mail = serialBrokenBatchMail(batchSnap);
    } else {
      const snap = await loadSnapshot(env, input);
      if (snap) mail = serialBrokenMail(snap);
    }

    if (!mail) return { progress: 100, done: { result: 'skipped' } };
    await mailer.send({
      to: lists.recipients,
      cc: lists.cc,
      bcc: lists.bcc,
      subject: mail.subject,
      text: mail.text,
      html: mail.html,
    });
    return { progress: 100, done: { result: 'sent' } };
  },
};
