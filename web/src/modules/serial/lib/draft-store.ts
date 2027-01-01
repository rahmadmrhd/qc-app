import type { SerialExistingDto, SerialItemQcFormDto } from '@shared/contract';
import {
  QC_FORM_LIMITS,
  type QcAnswers,
  type QcFieldType,
  type QcFormField,
} from '@shared/qc-form';
import {
  readSerialInject,
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  SERIAL_RECORDER_TOKEN_MAX,
  SERIAL_STATUSES,
  type SerialRecordMode,
  type SerialStatus,
} from '@shared/serials';
import {
  type RowRecorder,
  type StagingExisting,
  type StagingRow,
  type StagingSticker,
  settleRow,
} from './draft';
import {
  type DraftRecord,
  deleteDraftRecord,
  hasDraftDb,
  readDraftRecord,
  writeDraftRecord,
} from './draft-db';
import { type ProofPhotoRef, proofThumbUrl } from './proof-source';
import { parseStagingQcForm } from './qc-form';
import { announceAnswers, answerFor, recordAnswers } from './saved-rows';

const PREFIX = 'qc.serial.draft:';

/** Pesan baris draf 5b yang berstatus selain Lolos (pengguna diarahkan ke Lapor Rusak). */
export const NOT_GOOD_MESSAGE =
  'Draf lama berstatus bukan Lolos: Serial Number bermasalah dicatat lewat Lapor Rusak. Hapus baris ini lalu laporkan di sana.';

const key = (ownerKey: string) => `${PREFIX}${ownerKey}`;
const MODE_PREFIX = 'qc.serial.mode:';

/**
 * Sedang keluar: halaman Catat Serial tidak menahan navigasinya (draf tidak hilang; tersimpan atas nama akun lama).
 * Diakhiri saat halaman Catat dibuka lagi.
 */
let loggingOut = false;

export function markDraftLogout(): void {
  loggingOut = true;
}

export function resumeDraftGuard(): void {
  loggingOut = false;
}

export function draftLogoutPending(): boolean {
  return loggingOut;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function text(source: Record<string, unknown>, name: string): string | null {
  const value = Object.hasOwn(source, name) ? source[name] : undefined;
  return typeof value === 'string' ? value : null;
}

function readStickers(value: unknown): StagingSticker[] | null | undefined {
  if (value === null) return null;
  if (!Array.isArray(value)) return undefined;
  const list: StagingSticker[] = [];
  for (const entry of value) {
    if (!isRecord(entry)) return undefined;
    const stickerId = text(entry, 'stickerId');
    const name = text(entry, 'name');
    const qty = Object.hasOwn(entry, 'qty') ? entry.qty : undefined;
    if (stickerId === null || name === null || typeof qty !== 'number' || !Number.isInteger(qty)) {
      return undefined;
    }
    list.push({ stickerId, name, qty });
  }
  return list;
}

/** Foto bukti tersimpan: entri rusak dibuang satu per satu, maksimum `perEntryMax`; tanpa field (draf lama) = tanpa foto. */
function readProofPhotos(value: unknown): ProofPhotoRef[] {
  if (!Array.isArray(value)) return [];
  const photos: ProofPhotoRef[] = [];
  for (const entry of value) {
    if (photos.length >= SERIAL_PROOF_LIMITS.perEntryMax) break;
    if (!isRecord(entry)) continue;
    const id = text(entry, 'id');
    const mime = text(entry, 'mime');
    const size = Object.hasOwn(entry, 'size') ? entry.size : undefined;
    if (id === null || id === '' || mime === null) continue;
    if (typeof size !== 'number' || !Number.isFinite(size)) continue;
    // `thumbUrl` tersimpan diabaikan: selalu diturunkan dari id (draf yang diubah tak boleh menunjuk ke URL lain).
    photos.push({ id, mime, size, thumbUrl: proofThumbUrl(id, 'thumb') });
  }
  return photos;
}

function isSerialStatus(value: unknown): value is SerialStatus {
  return typeof value === 'string' && (SERIAL_STATUSES as readonly string[]).includes(value);
}

/**
 * Penanda Cek ulang tersimpan (`existing`). Draf lama tidak punya field ini (= baris biasa); bentuk yang rusak
 * dibuang seluruhnya (baris dipulihkan sebagai baris biasa dan dicek ulang ke server saat halaman dibuka).
 */
const QC_FIELD_TYPES: readonly string[] = [
  'section',
  'text',
  'textarea',
  'number',
  'select',
  'multi',
  'passfail',
  'date',
];

function readQcFields(rawFields: unknown): QcFormField[] | undefined {
  if (!Array.isArray(rawFields)) return undefined;
  const fields: QcFormField[] = [];
  for (const entry of rawFields) {
    if (!isRecord(entry)) return undefined;
    const key = text(entry, 'key');
    const type = text(entry, 'type');
    const label = text(entry, 'label');
    const help = text(entry, 'help');
    const unit = text(entry, 'unit');
    const required = Object.hasOwn(entry, 'required') ? entry.required : undefined;
    const options = Object.hasOwn(entry, 'options') ? entry.options : undefined;
    if (
      key === null ||
      type === null ||
      !QC_FIELD_TYPES.includes(type) ||
      label === null ||
      help === null ||
      unit === null ||
      typeof required !== 'boolean' ||
      !Array.isArray(options) ||
      !options.every((option) => typeof option === 'string')
    ) {
      return undefined;
    }
    fields.push({
      key,
      type: type as QcFieldType,
      label,
      help,
      required,
      unit,
      options: [...(options as string[])],
    });
  }
  return fields;
}

function readQcFormDef(value: unknown): SerialItemQcFormDto | undefined {
  if (!isRecord(value)) return undefined;
  const formId = text(value, 'formId');
  const name = text(value, 'name');
  const versionId = text(value, 'versionId');
  const version = Object.hasOwn(value, 'version') ? value.version : undefined;
  const fields = readQcFields(Object.hasOwn(value, 'fields') ? value.fields : undefined);
  if (formId === null || formId === '' || name === null || versionId === null || versionId === '') {
    return undefined;
  }
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return undefined;
  if (!fields) return undefined;
  return { formId, name, versionId, version, fields };
}

function readQcResultSeed(value: unknown): SerialExistingDto['qcResult'] | undefined {
  if (!isRecord(value)) return undefined;
  const versionId = text(value, 'versionId');
  const version = Object.hasOwn(value, 'version') ? value.version : undefined;
  const verdict = Object.hasOwn(value, 'verdict') ? value.verdict : undefined;
  const rawAnswers = Object.hasOwn(value, 'answers') ? value.answers : undefined;
  const fields = readQcFields(Object.hasOwn(value, 'fields') ? value.fields : undefined);
  if (versionId === null || versionId === '') return undefined;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 0) return undefined;
  if (verdict !== 'pass' && verdict !== 'fail') return undefined;
  if (!isRecord(rawAnswers) || !fields) return undefined;
  const answers: QcAnswers = {};
  for (const [k, v] of Object.entries(rawAnswers)) {
    if (typeof v === 'string') answers[k] = v;
    else if (Array.isArray(v) && v.every((entry) => typeof entry === 'string')) {
      answers[k] = [...(v as string[])];
    } else return undefined;
  }
  return { versionId, version, answers, fields, verdict };
}

function readExisting(value: unknown): StagingExisting | undefined {
  if (!isRecord(value)) return undefined;
  const id = text(value, 'id');
  const itemId = text(value, 'itemId');
  const itemLabel = text(value, 'itemLabel');
  const buId = text(value, 'buId');
  const buCode = text(value, 'buCode');
  const status = Object.hasOwn(value, 'status') ? value.status : undefined;
  const hasOpenCase = Object.hasOwn(value, 'hasOpenCase') ? value.hasOpenCase : undefined;
  const recheckBuIds = Object.hasOwn(value, 'recheckBuIds') ? value.recheckBuIds : undefined;
  const proofMin = Object.hasOwn(value, 'proofMin') ? value.proofMin : undefined;
  if (id === null || itemId === null || itemLabel === null || buId === null || buCode === null) {
    return undefined;
  }
  if (!isSerialStatus(status) || typeof hasOpenCase !== 'boolean') return undefined;
  if (!Array.isArray(recheckBuIds) || !recheckBuIds.every((entry) => typeof entry === 'string')) {
    return undefined;
  }
  if (typeof proofMin !== 'number' || !Number.isInteger(proofMin) || proofMin < 0 || proofMin > 5) {
    return undefined;
  }
  return {
    id,
    itemId,
    itemLabel,
    buId,
    buCode,
    ...(typeof value.testDate === 'string' ? { testDate: value.testDate } : {}),
    ...(typeof value.sample === 'boolean' ? { sample: value.sample } : {}),
    ...(typeof value.unitLocationId === 'string' ? { unitLocationId: value.unitLocationId } : {}),
    ...(typeof value.lastEventAt === 'string' ? { lastEventAt: value.lastEventAt } : {}),
    ...(typeof value.lastActorName === 'string' ? { lastActorName: value.lastActorName } : {}),
    ...(typeof value.buName === 'string' ? { buName: value.buName } : {}),
    status,
    hasOpenCase,
    recheckBuIds: [...recheckBuIds],
    proofMin,
    ...(Array.isArray(value.serials) && value.serials.every((entry) => typeof entry === 'string')
      ? { serials: [...(value.serials as string[])] }
      : {}),
    ...(() => {
      const qcResult = readQcResultSeed(
        Object.hasOwn(value, 'qcResult') ? value.qcResult : undefined,
      );
      return qcResult ? { qcResult } : {};
    })(),
    ...(() => {
      const qcForm = readQcFormDef(Object.hasOwn(value, 'qcForm') ? value.qcForm : undefined);
      return qcForm ? { qcForm } : {};
    })(),
  };
}

const TEXT_FIELDS = [
  'clientId',
  'serial',
  'itemId',
  'itemLabel',
  'buId',
  'buLabel',
  'testDate',
  'locationId',
  'locationLabel',
  'note',
  'capturedAt',
] as const;

/** Bukti pencatat tersimpan (hanya snapshot desktop); bentuk rusak = `null` agar baris tak pernah dicap ulang. */
function readRecorder(value: unknown): RowRecorder | null {
  if (!isRecord(value)) return null;
  const name = text(value, 'name');
  const email = text(value, 'email');
  const proof = text(value, 'proof');
  if (name === null || !email || !proof || proof.length > SERIAL_RECORDER_TOKEN_MAX) return null;
  return { name, email, proof };
}

/** Draft peramban sudah terpisah per akun: bukti tidak pernah disimpan maupun dipakai dari sana. */
function withoutRecorder(row: StagingRow): StagingRow {
  const { recorder: _proof, ...rest } = row;
  return rest;
}

/** Memulihkan satu baris dari JSON tersimpan: hanya kolom dikenal dan bertipe benar; selain itu dibuang. */
function readRow(raw: unknown): StagingRow | null {
  if (!isRecord(raw)) return null;
  const values: Record<(typeof TEXT_FIELDS)[number], string> = {
    clientId: '',
    serial: '',
    itemId: '',
    itemLabel: '',
    buId: '',
    buLabel: '',
    testDate: '',
    locationId: '',
    locationLabel: '',
    note: '',
    capturedAt: '',
  };
  for (const name of TEXT_FIELDS) {
    const value = text(raw, name);
    if (value === null) return null;
    values[name] = value;
  }
  const sample = Object.hasOwn(raw, 'sample') ? raw.sample : undefined;
  if (typeof sample !== 'boolean') return null;
  const serial2 = text(raw, 'serial2');
  const source = text(raw, 'source');
  if (source !== 'manual' && source !== 'countrylock') return null;
  // Draf 5b yang masih memuat baris berstatus selain Lolos: JANGAN dibuang diam-diam, pulihkan sebagai baris bermasalah
  // (sejalan dengan `.qcsn`/`saveBatch`: Serial Number bermasalah kini dicatat lewat Lapor Rusak). Draf lama tanpa
  // kunci `status` tetap dipulihkan sebagai Lolos.
  const notGood = Object.hasOwn(raw, 'status') && raw.status !== 'good';
  const stickers = readStickers(Object.hasOwn(raw, 'stickers') ? raw.stickers : null);
  if (stickers === undefined) return null;
  const row: StagingRow = {
    ...values,
    sample,
    source,
    stickers,
    proofPhotos: readProofPhotos(Object.hasOwn(raw, 'proofPhotos') ? raw.proofPhotos : undefined),
    selected: false,
  };
  if (Object.hasOwn(raw, 'recorder')) row.recorder = readRecorder(raw.recorder);
  if (raw.mode === 'new' || raw.mode === 'recheck') row.mode = raw.mode;
  const inject = readSerialInject(raw.inject);
  if (inject) row.inject = inject;
  const target: unknown = Object.hasOwn(raw, 'injectTarget') ? raw.injectTarget : undefined;
  if (typeof target === 'object' && target !== null) {
    const { id, at } = target as Record<string, unknown>;
    if (typeof id === 'string' && typeof at === 'string') row.injectTarget = { id, at };
  }
  const proofMin = Object.hasOwn(raw, 'proofMin') ? raw.proofMin : undefined;
  if (typeof proofMin === 'number' && Number.isInteger(proofMin) && proofMin > 0 && proofMin <= 5) {
    row.proofMin = proofMin;
  }
  // Draf lama tanpa `serial2`/`serialCount` = baris bernomor satu.
  if (serial2 !== null && serial2 !== '') row.serial2 = serial2;
  if (raw.serialCount === 2) row.serialCount = 2;
  const existing = readExisting(Object.hasOwn(raw, 'existing') ? raw.existing : undefined);
  if (existing) row.existing = existing;
  // Hasil Form QC: draf lama tanpa field = baris biasa; bentuk rusak dibuang (baris diisi ulang).
  const qcForm = parseStagingQcForm(Object.hasOwn(raw, 'qcForm') ? raw.qcForm : undefined);
  if (qcForm) row.qcForm = qcForm;
  if (!qcForm && raw.verdict === 'fail') {
    row.verdict = 'fail';
    const failNote = text(raw, 'failNote');
    if (failNote !== null) row.failNote = failNote.slice(0, QC_FORM_LIMITS.failNoteMax);
  }
  if (Object.hasOwn(raw, 'needsFormRefill') && raw.needsFormRefill === true) {
    row.needsFormRefill = true;
  }
  if (Object.hasOwn(raw, 'qcFormRequired') && raw.qcFormRequired === true) {
    row.qcFormRequired = true;
  }
  if (raw.attempted === true) row.attempted = true;
  if (typeof raw.sentKey === 'string') row.sentKey = raw.sentKey;
  if (raw.maybeSaved === 'new' || raw.maybeSaved === 'recheck') row.maybeSaved = raw.maybeSaved;
  if (Array.isArray(raw.maybeSavedUnit)) {
    row.maybeSavedUnit = raw.maybeSavedUnit.filter((n): n is string => typeof n === 'string');
  }
  const result = text(raw, 'result');
  if (notGood) {
    row.result = 'invalid';
    row.message = NOT_GOOD_MESSAGE;
  } else if (result === 'duplicate' || result === 'invalid' || result === 'error') {
    row.result = result;
    const message = text(raw, 'message');
    if (message !== null) row.message = message;
  }
  const unresolved = Object.hasOwn(raw, 'unresolved') ? raw.unresolved : undefined;
  if (Array.isArray(unresolved)) {
    const kept = unresolved.filter(
      (entry): entry is 'item' | 'location' | 'stickers' =>
        entry === 'item' || entry === 'location' || entry === 'stickers',
    );
    if (kept.length > 0) row.unresolved = kept;
  }
  return row;
}

/**
 * Memulihkan baris draft dari data mentah (JSON hasil `localStorage` atau snapshot SQLite desktop): bukan array = kosong,
 * entri rusak dibuang satu per satu, `clientId` ganda dibuang, dan dibatasi `SERIAL_LIMITS.tableRows`. Satu aturan untuk
 * semua penyimpanan draft.
 */
export function parseDraftRows(parsed: unknown): StagingRow[] {
  if (!Array.isArray(parsed)) return [];
  const rows: StagingRow[] = [];
  const seen = new Set<string>();
  for (const entry of parsed) {
    if (rows.length >= SERIAL_LIMITS.tableRows) break;
    const row = readRow(entry);
    if (row === null || seen.has(row.clientId)) continue;
    seen.add(row.clientId);
    rows.push(row);
  }
  return rows;
}

// Draf lama tanpa mode per baris memakai mode draf tersimpan; baris Country Lock selalu Catat Baru.
function restoreRows(value: unknown, fallback: SerialRecordMode): StagingRow[] {
  return parseDraftRows(value)
    .map(withoutRecorder)
    .map((row) =>
      row.mode === undefined
        ? { ...row, mode: row.source === 'countrylock' ? 'new' : fallback }
        : row,
    );
}

/** Draf tersimpan milik `ownerKey`; JSON rusak atau storage tak tersedia = tabel kosong. */
export function loadDraft(ownerKey: string): StagingRow[] {
  try {
    const raw = localStorage.getItem(key(ownerKey));
    if (raw === null) return [];
    return restoreRows(JSON.parse(raw), loadDraftMode(ownerKey));
  } catch {
    return [];
  }
}

/** Tulis localStorage: cadangan bila IndexedDB tak tersedia. `false` = gagal (kuota/diblokir); tidak pernah melempar. */
export function saveDraft(ownerKey: string, rows: readonly StagingRow[]): boolean {
  try {
    if (rows.length === 0) {
      localStorage.removeItem(key(ownerKey));
      return true;
    }
    localStorage.setItem(
      key(ownerKey),
      JSON.stringify(rows.slice(0, SERIAL_LIMITS.tableRows).map(withoutRecorder)),
    );
    return true;
  } catch {
    return false;
  }
}

/** Mode Catat yang menyertai draf tersimpan; tanpa nilai (draf lama atau draf kosong) = Catat Baru. */
export function loadDraftMode(ownerKey: string): SerialRecordMode {
  try {
    return localStorage.getItem(`${MODE_PREFIX}${ownerKey}`) === 'recheck' ? 'recheck' : 'new';
  } catch {
    return 'new';
  }
}

export function saveDraftMode(ownerKey: string, mode: SerialRecordMode): void {
  try {
    if (mode === 'recheck') localStorage.setItem(`${MODE_PREFIX}${ownerKey}`, mode);
    else localStorage.removeItem(`${MODE_PREFIX}${ownerKey}`);
  } catch {
    // Storage diblokir.
  }
}

export function clearDraft(ownerKey: string): void {
  try {
    localStorage.removeItem(`${MODE_PREFIX}${ownerKey}`);
    localStorage.removeItem(key(ownerKey));
  } catch {
    // Storage diblokir.
  }
}

export interface StoredDraft {
  rows: StagingRow[];
  mode: SerialRecordMode;
  /** Baris yang belum muat di tabel (hasil gabungan); tetap tersimpan dan masuk lagi saat ada tempat. */
  held?: number;
}

/** Draft yang hanya dari localStorage (IndexedDB tidak ada): dapat dibaca seketika. */
export function loadLocalDraft(ownerKey: string): StoredDraft {
  const rows = unsaved(loadDraft(ownerKey));
  return { rows, mode: rows.length > 0 ? loadDraftMode(ownerKey) : 'new' };
}

/** Terapkan jawaban server yang sudah diketahui; daftar yang sama bila tak ada baris yang berubah. */
export function unsaved(rows: readonly StagingRow[]): StagingRow[] {
  let changed = false;
  const next = rows.flatMap((row) => {
    const answer = answerFor(row.clientId);
    const settled = answer ? settleRow(row, answer) : row;
    if (settled !== row) changed = true;
    return settled ? [settled] : [];
  });
  return changed ? next : (rows as StagingRow[]);
}

/**
 * Buang baris yang sudah tersimpan dari draft yang SEKARANG tersimpan, bukan menulis ulang daftar milik pengirimnya
 * (halaman itu mungkin sudah ditinggalkan dan halaman lain sudah menambah baris).
 */
export function dropSavedRows(ownerKey: string, sent: readonly StagingRow[]): void {
  if (sent.length === 0) return;
  recordAnswers(sent);
  settleStored(ownerKey);
}

/** Kiriman tak pasti sesudah halaman ditinggalkan: penandanya ditulis ke draft yang SEKARANG tersimpan. */
export function markAttemptedRows(
  ownerKey: string,
  sent: readonly StagingRow[],
  message: string,
  attempted: boolean,
): void {
  if (sent.length === 0) return;
  recordAnswers(sent, { message, attempted });
  settleStored(ownerKey);
}

function settleStored(ownerKey: string): void {
  if (localOverride(ownerKey)) {
    writeLocal(ownerKey, loadDraft(ownerKey), loadDraftMode(ownerKey));
  }
  if (usesDb(ownerKey)) {
    queue = queue.then(async () => {
      for (const owner of [ownerKey, heldKey(ownerKey)]) {
        const record = await readDraftRecord(owner);
        if (!record) continue;
        const restored = restoreRows(record.rows, recordMode(record));
        const rows = unsaved(restored);
        if (rows === restored) continue;
        await (rows.length > 0 ? writeDraftRecord({ ...record, rows }) : deleteDraftRecord(owner));
      }
    });
  }
  announceAnswers();
}

let queue: Promise<unknown> = Promise.resolve();
/** Naik tiap tulis sinkron: penulisan IndexedDB yang lebih lama tidak boleh membuang isinya. */
let syncWrites = 0;
/** Pemilik yang rekamannya tak dapat dibaca: tetap di localStorage selama halaman hidup agar rekaman itu tak tertimpa. */
const localOnly = new Set<string>();

const usesDb = (ownerKey: string) => hasDraftDb() && !localOnly.has(ownerKey);
/** Penanda: isi localStorage ditulis tanpa sempat membaca rekaman IndexedDB, jadi keduanya digabung, bukan diganti. */
const mergeKey = (ownerKey: string) => `qc.serial.merge:${ownerKey}`;
const heldKey = (ownerKey: string) => `${ownerKey}#sisa`;

function writeLocal(
  ownerKey: string,
  rows: readonly StagingRow[],
  mode: SerialRecordMode,
): boolean {
  rows = unsaved(rows);
  saveDraftMode(ownerKey, rows.length > 0 ? mode : 'new');
  if (localOnly.has(ownerKey)) {
    try {
      localStorage.setItem(mergeKey(ownerKey), '1');
    } catch {
      // Storage diblokir: tak ada yang tertulis juga.
    }
  }
  if (rows.length > 0 || !usesDb(ownerKey)) return saveDraft(ownerKey, rows);
  // `[]` tersimpan = "sekarang kosong", agar rekaman IndexedDB yang lebih lama tidak muncul lagi.
  try {
    localStorage.setItem(key(ownerKey), '[]');
    return true;
  } catch {
    return false;
  }
}

/** Penulisan berurutan; salinan localStorage dibuang hanya sesudah tersimpan dan tak ada tulis sinkron yang lebih baru. */
function writeDb(ownerKey: string, rows: readonly StagingRow[], mode: SerialRecordMode) {
  const seen = syncWrites;
  const run = queue.then(async () => {
    rows = unsaved(rows);
    const ok =
      rows.length === 0
        ? await deleteDraftRecord(ownerKey)
        : await writeDraftRecord({
            owner: ownerKey,
            rows: rows.slice(0, SERIAL_LIMITS.tableRows).map(withoutRecorder),
            mode,
            savedAt: new Date().toISOString(),
          });
    if (seen !== syncWrites) return true;
    if (ok) clearDraft(ownerKey);
    return ok || writeLocal(ownerKey, rows, mode);
  });
  queue = run;
  return run;
}

/** `false` = tidak tersimpan di mana pun. Tanpa IndexedDB ditulis seketika. */
export function storeDraft(
  ownerKey: string,
  rows: readonly StagingRow[],
  mode: SerialRecordMode,
): Promise<boolean> {
  if (!usesDb(ownerKey)) return Promise.resolve(writeLocal(ownerKey, rows, mode));
  return writeDb(ownerKey, rows, mode);
}

/** Untuk saat halaman hilang atau baris sudah tersimpan di server: localStorage dulu (sinkron), baru IndexedDB. */
export function saveDraftNow(
  ownerKey: string,
  rows: readonly StagingRow[],
  mode: SerialRecordMode,
): void {
  syncWrites += 1;
  writeLocal(ownerKey, rows, mode);
  if (usesDb(ownerKey)) void writeDb(ownerKey, rows, mode);
}

function localOverride(ownerKey: string): boolean {
  try {
    const raw = localStorage.getItem(key(ownerKey));
    return raw !== null && Array.isArray(JSON.parse(raw));
  } catch {
    return false;
  }
}

function mergePending(ownerKey: string): boolean {
  try {
    return localStorage.getItem(mergeKey(ownerKey)) !== null;
  } catch {
    return false;
  }
}

/** Baris `extra` yang nomor dan `clientId`-nya belum ada di `base` ditambahkan di belakang. */
function union(base: StagingRow[], extra: StagingRow[]): StagingRow[] {
  const known = new Set(base.flatMap((row) => [row.clientId, row.serial, row.serial2]));
  known.delete(undefined);
  known.delete('');
  return [
    ...base,
    ...extra.filter((row) => ![row.clientId, row.serial, row.serial2].some((id) => known.has(id))),
  ];
}

const recordMode = (record: DraftRecord): SerialRecordMode =>
  record.mode === 'recheck' ? 'recheck' : 'new';

/**
 * Draft akun ini. Isi localStorage (draft lama, atau tulis terakhir saat tab ditutup) selalu lebih baru, jadi didahulukan
 * lalu dipindahkan ke IndexedDB.
 */
export async function loadStoredDraft(ownerKey: string): Promise<StoredDraft> {
  if (!hasDraftDb()) return loadLocalDraft(ownerKey);
  await queue;
  const local = localOverride(ownerKey) ? loadLocalDraft(ownerKey) : null;
  const merging = mergePending(ownerKey);
  const record = local && !merging ? null : await readDraftRecord(ownerKey);
  const held = record === undefined ? undefined : await readDraftRecord(heldKey(ownerKey));
  if (record === undefined || held === undefined) {
    localOnly.add(ownerKey);
    return loadLocalDraft(ownerKey);
  }
  localOnly.delete(ownerKey);
  const stored: StoredDraft = record
    ? { rows: restoreRows(record.rows, recordMode(record)), mode: recordMode(record) }
    : { rows: [], mode: 'new' };
  const base = local ?? stored;
  const extra = [
    ...(local ? stored.rows : []),
    ...(held ? restoreRows(held.rows, recordMode(held)) : []),
  ];
  const all = unsaved(union(base.rows, extra));
  const rows = all.slice(0, SERIAL_LIMITS.tableRows);
  const rest = all.slice(SERIAL_LIMITS.tableRows);
  // Sisanya diamankan dulu; gagal = rekaman utama jangan ditimpa.
  if (rest.length > 0 || held) {
    const ok =
      rest.length > 0
        ? await writeDraftRecord({
            owner: heldKey(ownerKey),
            rows: rest.map(withoutRecorder),
            mode: base.mode,
            savedAt: new Date().toISOString(),
          })
        : true;
    if (!ok) {
      localOnly.add(ownerKey);
      return base;
    }
  }
  if (local || held) {
    await writeDb(ownerKey, rows, base.mode);
    if (rest.length === 0 && held) await deleteDraftRecord(heldKey(ownerKey));
  }
  try {
    localStorage.removeItem(mergeKey(ownerKey));
  } catch {
    // Storage diblokir.
  }
  return { rows, mode: base.mode, held: rest.length };
}
