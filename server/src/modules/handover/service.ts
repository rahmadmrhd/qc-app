import type { AuditInput } from '@server/core/audit';
import { writeAudit, writeAuditRows } from '@server/core/audit';
import { CAS_FAIL_SQL, isGuardFailure, runCas } from '@server/core/cas';
import type { ActorRef } from '@server/core/context';
import type { DbStatement } from '@server/core/db';
import { DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { deletedWhere, liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { listLocationBriefs } from '@server/modules/access/repo';
import type { CustomerRecord } from '@server/modules/customer/repo';
import {
  findCustomersByKeys,
  insertCustomerStmts,
  listCustomers,
} from '@server/modules/customer/repo';
import { lookupCustomerForWrite, planCustomerByName } from '@server/modules/customer/service';
import {
  needsImmediateDelivery,
  planCreateNotifications,
  planNotifications,
} from '@server/modules/notification/emit';
import { wakeNotifications } from '@server/modules/notification/wake';
import type {
  AddCommentInput,
  BoardPageDto,
  BoardPageInput,
  GetHandoverInput,
  HandoverDto,
  HandoverOptionsDto,
  HandoverRefInput,
  SaveHandoverBatchInput,
  SaveHandoverInput,
  SetCheckInput,
  SetDoneInput,
} from '@shared/contract';
import { wibRangeToUtc } from '@shared/dashboard';
import {
  customerKey,
  dateKeyOf,
  deriveHandoverStatus,
  HANDOVER_BATCH_MAX,
  HANDOVER_LIMITS,
  handoverNumber,
} from '@shared/handover';
import type { CheckState } from '@shared/handover-checklist';
import { normalizeNoteChecks, reconcileChecks } from '@shared/handover-checklist';
import {
  handoverNormalizeAnchorText,
  locateAnchor,
  noteToPlainText,
} from '@shared/handover-comments';
import { handoverCanonicalText } from '@shared/handover-text';
import type { HandoverAction } from '@shared/notifications';
import { hasLevel } from '@shared/permissions';
import { checklistOf, matchedChecks } from './checklist';
import type {
  CommentStats,
  HandoverRecord,
  HandoverRow,
  LoadedHandover,
  StoredComment,
} from './repo';
import {
  findCommentByClientId,
  findHandoverAny,
  findHandoversByClientIds,
  findHandoversByIds,
  findHandoverWithComments,
  HANDOVER_COLUMNS,
  HANDOVER_FROM,
  insertHandoverStmts,
  listComments,
  toHandover,
  updateHandoverStmt,
} from './repo';
import { BOARD_DEFAULT_LIMIT, handoverNoteError, parseBoardCursor } from './validate';

export const STALE_MESSAGE =
  'Task sudah diubah orang lain; muat ulang halaman lalu ulangi perubahan Anda';

export async function locationNameMap(env: Env): Promise<Map<string, string>> {
  const rows = await listLocationBriefs(env);
  return new Map(rows.map((row) => [row.id, row.name] as const));
}

/** Progres checklist dari catatan dan centang tersimpan. */
function progressOf(handover: Pick<HandoverRecord, 'note' | 'checks' | 'completedAt'>): {
  total: number;
  done: number;
  completed: boolean;
} {
  const matched = matchedChecks(handover.note, handover.checks);
  return {
    total: matched.length,
    done: matched.filter((check) => check !== null).length,
    completed: handover.completedAt !== '',
  };
}

export function toHandoverDto(
  handover: HandoverRecord,
  customerName: string,
  comments: readonly StoredComment[],
): HandoverDto {
  const entries = checklistOf(handover.note);
  const matched = matchedChecks(handover.note, handover.checks);
  const done = matched.reduce((n, check) => (check === null ? n : n + 1), 0);
  // Teks polos catatan hanya dihitung bila ada komentar berjangkar (hanya dihitung bila perlu).
  const plain = comments.some((comment) => comment.quote !== '')
    ? noteToPlainText(handover.note)
    : '';
  return {
    id: handover.id,
    number: handover.number,
    locationId: handover.locationId,
    customerId: handover.customerId,
    customerName,
    note: handover.note,
    status: deriveHandoverStatus(handover.status, {
      total: entries.length,
      done,
      completed: handover.completedAt !== '',
    }),
    checklist: entries.map((entry) => {
      const check = matched[entry.index] ?? null;
      return {
        index: entry.index,
        text: entry.text,
        checked: check !== null,
        by: check?.by ?? '',
        at: check?.at ?? '',
      };
    }),
    comments: comments.map((comment) => ({
      ...comment,
      // Komentar umum (kutipan kosong) tidak pernah usang.
      stale:
        comment.quote !== '' &&
        locateAnchor(plain, {
          quote: comment.quote,
          before: comment.before,
          after: comment.after,
        }) === null,
    })),
    completedAt: handover.completedAt,
    completedBy: handover.completedBy,
    createdAt: handover.createdAt,
    createdBy: handover.createdBy,
    updatedAt: handover.updatedAt,
    updatedBy: handover.updatedBy,
    ...(handover.deletedAt
      ? { deleted: { deletedAt: handover.deletedAt, deletedBy: handover.deletedBy ?? '' } }
      : {}),
  };
}

async function dtoOf(env: Env, loaded: LoadedHandover): Promise<HandoverDto> {
  const comments =
    loaded.comments ?? (await listComments(env, [loaded.record.id])).get(loaded.record.id) ?? [];
  return toHandoverDto(loaded.record, loaded.customerName, comments);
}

// ---------------------------------------------------------------------------------------------
// Baca
// ---------------------------------------------------------------------------------------------

interface BoardRow extends HandoverRow {
  checked_count: number;
  total_count: number;
}

/**
 * Satu kolom kanban per panggilan (Spek 7.4): terbaru dahulu (`updated_at`, lalu nomor); pada Dikerjakan
 * progres lebih kecil di atas. Kursor keyset; `total` = jumlah task di kolom itu. Lokasi baris diperiksa
 * lewat `locationIds` yang sudah diizinkan router. Task terhapus tak pernah ikut kolom (hitungan dan `hasMore`
 * juga tak memuatnya); `deleted: true` (hanya `handover: manage`) menggantinya dengan task TERHAPUS, tetap
 * dikelompokkan menurut kolom statusnya, terbatas pada lokasi tempat pemanggil memegang `manage` (tanpa satu pun =
 * `FORBIDDEN`).
 */
export async function handoverBoard(
  env: Env,
  input: BoardPageInput,
  allowedLocationIds: readonly string[],
  user?: Pick<UserContext, 'locations'>,
): Promise<BoardPageDto> {
  const limit = input.limit ?? BOARD_DEFAULT_LIMIT;
  const deleted = input.deleted === true;
  const locationIds = deleted
    ? allowedLocationIds.filter((id) => canManageHandoverAt(user, id))
    : allowedLocationIds;
  if (deleted && locationIds.length === 0) {
    throw appError('FORBIDDEN', 'Anda tidak berhak melihat task terhapus');
  }
  const inList = locationIds.map(() => '?').join(',');
  // Filter customer (keputusan pemilik 2026-11-21) ikut `base`, jadi memengaruhi halaman DAN jumlah kolom; hak lokasi tetap.
  // Filter jamak (`customerIds`) menang atas yang tunggal; hanya menyempit (hak lokasi tetap).
  const customerFilter = input.customerIds ?? (input.customerId ? [input.customerId] : undefined);
  const customerClause = customerFilter
    ? ` AND h.customer_id IN (${customerFilter.map(() => '?').join(',')})`
    : '';
  // Rentang hari WIB menurut tanggal dibuat (inklusif), ikut `base` agar hitungan kolom sama dengan isinya.
  const dateClause = `${input.from ? ' AND h.created_at >= ?' : ''}${input.to ? ' AND h.created_at < ?' : ''}`;
  const dateBinds = [
    ...(input.from ? [wibRangeToUtc({ from: input.from, to: input.from }).fromIso] : []),
    ...(input.to ? [wibRangeToUtc({ from: input.to, to: input.to }).toIso] : []),
  ];
  const base = `h.location_id IN (${inList}) AND h.board_status = ?${customerClause}${dateClause}`;
  const baseBinds: unknown[] = [
    ...locationIds,
    input.status,
    ...(customerFilter ?? []),
    ...dateBinds,
  ];
  const cursor = input.cursor ? parseBoardCursor(input.status, input.cursor) : null;
  const where: string[] = [base];
  const binds: unknown[] = [...baseBinds];
  const progress = '(h.checked_count * 1000 DIV h.total_count)';
  if (cursor) {
    if (input.status === 'in_progress') {
      where.push(
        `(${progress} > ? OR (${progress} = ? AND (h.updated_at < ? OR (h.updated_at = ? AND h.number < ?))))`,
      );
      binds.push(
        cursor.progress,
        cursor.progress,
        cursor.updatedAt,
        cursor.updatedAt,
        cursor.number,
      );
    } else {
      where.push('(h.updated_at < ? OR (h.updated_at = ? AND h.number < ?))');
      binds.push(cursor.updatedAt, cursor.updatedAt, cursor.number);
    }
  }
  const order =
    input.status === 'in_progress'
      ? `${progress} ASC, h.updated_at DESC, h.number DESC`
      : 'h.updated_at DESC, h.number DESC';
  const outerOrder =
    input.status === 'in_progress'
      ? '(p.checked_count * 1000 DIV p.total_count) ASC, p.updated_at DESC, p.number DESC'
      : 'p.updated_at DESC, p.number DESC';
  // Halaman (LIMIT) dan jumlah kolom berjalan paralel; komentar halaman diambil dengan satu kueri berikutnya
  // (id task halaman) dan disusun di aplikasi, jadi board = 2 round trip berurutan. Indeks `handovers_board_live`
  // (location_id, board_status, deleted_at, updated_at, number; migrasi 0032) melayani urutan satu lokasi sampai
  // LIMIT dan COUNT per kolom tanpa membaca baris.
  // Dua literal per kueri (hidup / terhapus) agar penyaring keadaan terlihat tes penjaga soft delete.
  const pageStatement = (
    deleted
      ? env.DB.prepare(
          `SELECT p.* FROM (SELECT ${HANDOVER_COLUMNS}, h.checked_count, h.total_count FROM ${HANDOVER_FROM} WHERE ${deletedWhere('h')} AND ${where.join(' AND ')} ORDER BY ${order} LIMIT ?) p ORDER BY ${outerOrder}`,
        )
      : env.DB.prepare(
          `SELECT p.* FROM (SELECT ${HANDOVER_COLUMNS}, h.checked_count, h.total_count FROM ${HANDOVER_FROM} WHERE ${liveWhere('h')} AND ${where.join(' AND ')} ORDER BY ${order} LIMIT ?) p ORDER BY ${outerOrder}`,
        )
  ).bind(...binds, limit + 1);
  const countStatement = (
    deleted
      ? env.DB.prepare(
          `SELECT COUNT(*) AS n FROM handovers h WHERE ${deletedWhere('h')} AND ${base}`,
        )
      : env.DB.prepare(`SELECT COUNT(*) AS n FROM handovers h WHERE ${liveWhere('h')} AND ${base}`)
  ).bind(...baseBinds);
  const [pageAndComments, countResult] = await Promise.all([
    pageStatement.all<BoardRow>().then(async (result) => {
      const page = result.results.slice(0, limit);
      return {
        rows: result.results,
        comments: await listComments(
          env,
          page.map((row) => row.id),
        ),
      };
    }),
    countStatement.first<{ n: number }>(),
  ]);
  const rows = pageAndComments.rows;
  const commentsOf = pageAndComments.comments;
  const total = Number(countResult?.n ?? 0);
  const pageRows = rows.slice(0, limit);
  const last = pageRows[pageRows.length - 1];
  let nextCursor: string | null = null;
  if (rows.length > limit && last) {
    nextCursor =
      input.status === 'in_progress'
        ? `${Math.floor((last.checked_count * 1000) / last.total_count)}|${last.updated_at}|${last.number}`
        : `${last.updated_at}|${last.number}`;
  }
  return {
    items: pageRows.map((row) => {
      const record = toHandover(row);
      return toHandoverDto(
        record,
        row.current_customer_name ?? record.customerName,
        commentsOf.get(row.id) ?? [],
      );
    }),
    nextCursor,
    total,
  };
}

/**
 * Detail satu task. Lokasi baris task HARUS salah satu lokasi yang diizinkan router (`locationIds` dari `ctx`);
 * bila tidak, `NOT_FOUND`. Task TERHAPUS hanya terbaca pemegang `handover: manage` di lokasi task itu (selain itu
 * `NOT_FOUND` seragam; soft delete §4.2).
 */
export async function getHandoverDto(
  env: Env,
  input: GetHandoverInput,
  locationIds: readonly string[] = input.locationIds,
  user?: Pick<UserContext, 'locations'>,
): Promise<HandoverDto> {
  const found = await findHandoverWithComments(env, input.id, undefined, true);
  if (!found || !locationIds.includes(found.loaded.record.locationId)) {
    throw appError('NOT_FOUND', 'Task tidak ditemukan');
  }
  const record = found.loaded.record;
  if (record.deletedAt && !canManageHandoverAt(user, record.locationId)) {
    throw appError('NOT_FOUND', 'Task tidak ditemukan');
  }
  return dtoOf(env, found.loaded);
}

/**
 * Gerbang baca untuk `activity.list`: aturan yang sama dengan `handovers.get`. Lokasi task harus salah satu lokasi
 * (aktif) yang boleh dibaca pemanggil (`handover: view` atau `qc: edit`); task terhapus hanya bagi `handover: manage`
 * di lokasi itu. Selain itu (dan id tak dikenal) `NOT_FOUND` seragam.
 */
export async function assertHandoverReadable(
  env: Env,
  id: string,
  user: Pick<UserContext, 'locations'>,
): Promise<void> {
  const found = await findHandoverAny(env, id);
  const access = found ? user.locations[found.record.locationId] : undefined;
  if (
    !found ||
    !access ||
    !(hasLevel(access.handover, 'view') || hasLevel(access.qc, 'edit')) ||
    (found.record.deletedAt !== '' && !canManageHandoverAt(user, found.record.locationId))
  ) {
    throw appError('NOT_FOUND', 'Task tidak ditemukan');
  }
}

/** `handover: manage` di lokasi itu (hak Hapus/Pulihkan dan melihat task terhapus). */
export function canManageHandoverAt(
  user: Pick<UserContext, 'locations'> | undefined,
  locationId: string,
): boolean {
  const access = user?.locations[locationId];
  return access !== undefined && hasLevel(access.handover, 'manage');
}

/** Customer aktif untuk saran di form task (diambil lewat izin serah terima, bukan izin customer). */
export async function handoverOptions(env: Env): Promise<HandoverOptionsDto> {
  const customers = await listCustomers(env);
  return {
    customers: customers
      .filter((customer) => customer.status === 'active')
      .map((customer) => ({ id: customer.id, name: customer.name }))
      .sort((a, b) => a.name.localeCompare(b.name)),
    inactiveCustomerNames: customers
      .filter((customer) => customer.status === 'inactive')
      .map((customer) => customer.name)
      .sort((a, b) => a.localeCompare(b)),
  };
}

// ---------------------------------------------------------------------------------------------
// Audit
// ---------------------------------------------------------------------------------------------

/** Catatan penuh dulu (batas catatan); dipotong ke panjang ini hanya bila JSON > 40.000, berurutan dari yang longgar. */
const HANDOVER_AUDIT_NOTE_STEPS = [2000, 400, 0] as const;
const HANDOVER_AUDIT_TRUNCATED = ' (dipotong)';

/** Snapshot audit: butir tercentang sebagai daftar teks. `note` hanya dimuat bila `noteLimit` diberikan. */
export function handoverSnapshot(
  handover: HandoverRecord,
  customerName: string,
  locationNames: ReadonlyMap<string, string>,
  noteLimit: number | null = null,
): Record<string, unknown> {
  const snapshot: Record<string, unknown> = {
    number: handover.number,
    location: locationNames.get(handover.locationId) ?? handover.locationId,
    customer: customerName,
    status: deriveHandoverStatus(handover.status, progressOf(handover)),
    checked: matchedChecks(handover.note, handover.checks)
      .filter((check) => check !== null)
      .map((check) => check?.text ?? ''),
  };
  if (noteLimit !== null) {
    snapshot.note =
      handover.note.length > noteLimit
        ? `${handover.note.slice(0, noteLimit)}${HANDOVER_AUDIT_TRUNCATED}`
        : handover.note;
  }
  return snapshot;
}

/** Pasangan snapshot yang muat di satu sel audit (JSON <= 40.000 karakter), disusun SEBELUM menulis. */
export function fitAuditSnapshots(
  build: (noteLimit: number | null) => {
    before: Record<string, unknown> | null;
    after: Record<string, unknown>;
  },
  withNote: boolean,
): { before: Record<string, unknown> | null; after: Record<string, unknown> } {
  const limits: Array<number | null> = withNote
    ? [HANDOVER_LIMITS.note, ...HANDOVER_AUDIT_NOTE_STEPS]
    : [null];
  for (const limit of limits) {
    const pair = build(limit);
    if (
      JSON.stringify(pair.after).length <= HANDOVER_LIMITS.stateJson &&
      (pair.before === null || JSON.stringify(pair.before).length <= HANDOVER_LIMITS.stateJson)
    ) {
      return pair;
    }
  }
  const message = 'Perubahan terlalu besar untuk dicatat di audit; persingkat catatan';
  throw appError('VALIDATION', message, { note: message });
}

// ---------------------------------------------------------------------------------------------
// Tulis
// ---------------------------------------------------------------------------------------------

/** Memuat task untuk ditulis. `NOT_FOUND` bila id tak ada ATAU lokasinya bukan `locationId` yang diizinkan. */
async function loadForWrite(
  env: Env,
  ref: HandoverRefInput,
  statsSql?: string,
): Promise<{ loaded: LoadedHandover; stats: CommentStats | null }> {
  // Task dan komentarnya sekaligus (satu round trip): DTO balasan tidak perlu membaca komentar lagi.
  const found = await findHandoverWithComments(env, ref.id, statsSql);
  if (!found || found.loaded.record.locationId !== ref.locationId) {
    throw appError('NOT_FOUND', 'Task tidak ditemukan');
  }
  return found;
}

/** Hanya task Dibatalkan yang terkunci (WH maupun QC). */
function assertNotCancelled(handover: HandoverRecord): void {
  if (handover.status === 'cancelled') {
    throw appError('CONFLICT', 'Task sudah dibatalkan dan tidak dapat diubah');
  }
}

/**
 * Benar bila sejak form dibuka (`base`) catatan dan customer sama dan status tidak berpindah ke/dari Selesai.
 * Perubahan lain di antaranya hanya centang/komentar/progres.
 */
function onlyProgressChanged(current: HandoverRecord, base: SaveHandoverInput['base']): boolean {
  if (!base) return false;
  const status = deriveHandoverStatus(current.status, progressOf(current));
  const statusMoved = (status === 'done') !== (base.status === 'done');
  return base.note === current.note && base.customerId === current.customerId && !statusMoved;
}

interface NumberReservation {
  numbers: string[];
  statements: DbStatement[];
}

/**
 * Menyediakan `count` nomor `ST-YYYYMMDD-NNN` berurutan untuk satu tanggal (WIB). Penghitung harian di
 * tabel `counters`; bila belum ada, dimulai dari urutan terbesar nomor yang sudah ada (mis. hasil impor).
 * Pernyataan yang dikembalikan (penjaga CAS + simpan penghitung dalam satu `INSERT ... ON DUPLICATE KEY UPDATE`) HARUS berada di `batch()` yang sama dengan
 * penyisipan task: bila penulis lain menaikkan penghitung lebih dulu, batch dibatalkan dan pemanggil
 * mengulang (`runCas`). Nomor unik dijamin juga oleh indeks unik `handovers.number`.
 */
async function reserveNumbers(
  env: Env,
  dateKey: string,
  count: number,
): Promise<NumberReservation> {
  const key = `st:${dateKey}`;
  const row = await env.DB.prepare('SELECT value FROM counters WHERE `key` = ?')
    .bind(key)
    .first<{ value: number }>();
  let base: number;
  let expected: number;
  if (row) {
    base = row.value;
    expected = row.value;
  } else {
    const prefix = `ST-${dateKey}-`;
    const max = await env.DB.prepare(
      'SELECT MAX(CAST(SUBSTR(number, 13) AS UNSIGNED)) AS m FROM handovers WHERE number >= ? AND number < ?',
    )
      .bind(prefix, `ST-${dateKey}.`)
      .first<{ m: number | null }>();
    base = max?.m ?? 0;
    expected = -1;
  }
  return {
    numbers: Array.from({ length: count }, (_, i) => handoverNumber(dateKey, base + i + 1)),
    // Penjaga + simpan penghitung dalam SATU pernyataan: baris yang sudah berubah (`expected` tak cocok)
    // membatalkan batch (galat 'BIGINT value is out of range'); baris yang belum ada (`expected = -1`)
    // disisipkan, dan bila penulis lain menyisipkannya lebih dulu, cabang `ON DUPLICATE KEY UPDATE` yang gagal
    // (nilai != -1) atau PRIMARY KEY. Penulis serentak diserialkan oleh kunci baris penghitung sampai COMMIT.
    statements: [
      env.DB.prepare(
        `INSERT INTO counters (\`key\`, value) VALUES (?, ?) ON DUPLICATE KEY UPDATE value = CASE WHEN value = ? THEN VALUES(value) ELSE ${CAS_FAIL_SQL} END`,
      ).bind(key, base + count, expected),
    ],
  };
}

/**
 * Percobaan CAS penghitung nomor. Penulis serentak pada MariaDB benar-benar paralel (bukan diserialkan): tiap putaran hanya satu penulis yang menang, jadi N penulis serentak butuh sampai N
 * percobaan. 10 menutup beban nyata (beberapa admin WH menyimpan bersamaan) dan tes 6 penulis serentak.
 */
const CREATE_TASKS_ATTEMPTS = 10;

interface NewTaskInput {
  customerName: string;
  note: string;
  /** Kunci idempoten klien (antrean offline); lihat `replayCreatedTasks`. */
  clientId?: string;
}

/**
 * Kirim ulang task baru ber-`clientId` (antrean offline): bila SEMUA task permintaan sudah tersimpan oleh pelaku dan
 * lokasi yang sama, kembalikan DTO-nya (urut masukan, termasuk `checks`, komentar, dan nama customer terkini)
 * tanpa menulis apa pun (tanpa nomor, customer, audit, atau notifikasi baru). `null` = tidak satu pun ada (buat
 * seperti biasa). Sebagian ada, atau milik pelaku/lokasi lain = `CONFLICT` generik (tanpa nomor task, email, atau id).
 */
async function replayCreatedTasks(
  env: Env,
  locationId: string,
  tasks: ReadonlyArray<{ clientId?: string }>,
  actor: ActorRef,
): Promise<HandoverDto[] | null> {
  const clientIds = tasks.flatMap((task) => (task.clientId ? [task.clientId] : []));
  if (clientIds.length === 0) return null;
  const found = await findHandoversByClientIds(env.DB, clientIds);
  if (found.size === 0) return null;
  const owned = [...found.values()].every(
    (row) => row.createdBy === actor.email && row.locationId === locationId,
  );
  // `found.size < tasks.length` mencakup sebagian ada dan task tanpa `clientId` yang bercampur.
  if (found.size !== tasks.length || !owned) {
    throw appError('CONFLICT', 'Task tidak dapat dikirim ulang');
  }
  // Task yang sudah dihapus: kiriman ulang = tak ditemukan (keputusan T8), diperiksa SESUDAH kepemilikan agar yang
  // bukan milik pelaku tak dapat memeriksa keadaan hapus.
  if ([...found.values()].some((row) => row.deleted)) {
    throw appError('NOT_FOUND', 'Task tidak ditemukan');
  }
  const ids = tasks.map((task) => (found.get(task.clientId as string) as { id: string }).id);
  const [loadedRows, comments] = await Promise.all([
    findHandoversByIds(env, ids),
    listComments(env, ids),
  ]);
  const byId = new Map(loadedRows.map((loaded) => [loaded.record.id, loaded] as const));
  return ids.map((id) => {
    const loaded = byId.get(id);
    if (!loaded) throw appError('CONFLICT', 'Task tidak dapat dikirim ulang');
    return toHandoverDto(loaded.record, loaded.customerName, comments.get(id) ?? []);
  });
}

/**
 * Membuat 1..`HANDOVER_BATCH_MAX` (30) task SEKALIGUS dalam SATU `batch()` (atomik): penjaga/penyimpanan penghitung nomor, customer
 * baru (satu kali per kunci), task, dan audit tiap task. Gagal = tidak ada task, customer, atau nomor.
 * Diulang otomatis bila penulis lain merebut nomor/customer yang sama.
 */
async function createTasks(
  env: Env,
  locationId: string,
  tasks: readonly NewTaskInput[],
  actor: ActorRef,
): Promise<HandoverDto[]> {
  const locationNames = await locationNameMap(env);
  return runCas(
    async () => {
      // Di DALAM percobaan (bukan sekali di luar): balapan dua kiriman identik dibatalkan penjaga penghitung/indeks
      // `client_id`, runCas mengulang, dan pencarian ini menemukan baris pemenang. Sebelum nomor dan customer.
      const replayed = await replayCreatedTasks(env, locationId, tasks, actor);
      if (replayed) return replayed;
      const now = nowIso(env);
      const dateKey = dateKeyOf(nowOf(env));
      const reservation = await reserveNumbers(env, dateKey, tasks.length);
      const resolved = new Map<string, CustomerRecord>();
      const newCustomers: CustomerRecord[] = [];
      // Urutan audit = urutan kejadian: `customer.create` sebelum audit task pertama yang memakainya.
      const audits: AuditInput[] = [];
      const records: HandoverRecord[] = [];
      for (const [index, task] of tasks.entries()) {
        let customer: CustomerRecord | null = null;
        if (task.customerName !== '') {
          const key = customerKey(task.customerName);
          customer = resolved.get(key) ?? null;
          if (!customer) {
            const lookup = await lookupCustomerForWrite(env, task.customerName, actor);
            customer = lookup.customer;
            resolved.set(key, customer);
            if (lookup.created) {
              newCustomers.push(customer);
              audits.push(lookup.created);
            }
          }
        }
        const record: HandoverRecord = {
          id: newId(),
          number: reservation.numbers[index] as string,
          locationId,
          customerId: customer?.id ?? '',
          customerName: customer?.name ?? '',
          note: task.note,
          status: 'open',
          checks: [],
          completedAt: '',
          completedBy: '',
          createdAt: now,
          createdBy: actor.email,
          updatedAt: now,
          updatedBy: actor.email,
          version: 1,
          ...(task.clientId ? { clientId: task.clientId } : {}),
        };
        // Audit disusun dan diperiksa mutlak SEBELUM menulis apa pun.
        const audit = fitAuditSnapshots(
          (limit) => ({
            before: null,
            after: handoverSnapshot(record, record.customerName, locationNames, limit),
          }),
          true,
        );
        audits.push({
          ts: now,
          actor: actor.email,
          action: 'handover.create',
          target: record.number,
          targetId: record.id,
          before: null,
          after: audit.after,
        });
        records.push(record);
      }
      // Penghitung nomor (CAS), customer baru, task, lalu audit: INSERT banyak-baris, bukan satu pernyataan per
      // baris (batch 5 task = 3-4 pernyataan, bukan 12). Atomik dalam satu `batch()`.
      const notifications = await planCreateNotifications(env, { records, actor, now });
      await env.DB.batch([
        ...reservation.statements,
        ...insertCustomerStmts(env.DB, newCustomers),
        ...insertHandoverStmts(env.DB, records),
        ...writeAuditRows(env.DB, audits),
        ...notifications,
      ]);
      wakeNotifications();
      return records.map((record) => toHandoverDto(record, record.customerName, []));
    },
    'Nomor task sedang direbut penulis lain; coba lagi',
    CREATE_TASKS_ATTEMPTS,
  );
}

export async function saveHandover(
  env: Env,
  input: SaveHandoverInput,
  actor: ActorRef,
): Promise<HandoverDto> {
  // Centang hanya milik QC: "- [x]" dari penulis catatan dinormalkan.
  const note = normalizeNoteChecks(input.note);
  const noteError = handoverNoteError(note);

  if (!input.id) {
    if (noteError !== null) throw appError('VALIDATION', noteError, { note: noteError });
    const [dto] = await createTasks(
      env,
      input.locationId,
      [{ customerName: input.customerName, note }],
      actor,
    );
    return dto as HandoverDto;
  }
  const id = input.id;

  return runCas(async () => {
    const { loaded } = await loadForWrite(env, { id, locationId: input.locationId });
    const current = loaded.record;
    assertNotCancelled(current);
    if (input.expectedUpdatedAt && input.expectedUpdatedAt !== current.updatedAt) {
      // Tanpa `base`, atau bila catatan/customer/status berubah oleh orang lain: CONFLICT. Hanya centang/komentar
      // yang berubah sejak form dibuka (base sama) bukan konflik; centang TERKINI tetap diselaraskan di bawah.
      if (!onlyProgressChanged(current, input.base)) throw staleError(STALE_MESSAGE);
    }
    if (noteError !== null) throw appError('VALIDATION', noteError, { note: noteError });

    // Validasi centang SEBELUM menulis apa pun (termasuk membuat customer).
    const reconciled = reconcileChecks(current.note, current.checks, note);
    if (reconciled.removed.length > 0) {
      const message = `Butir yang sudah dicentang tidak dapat dihapus: ${reconciled.removed.join('; ')}`;
      throw appError('VALIDATION', message, { note: message });
    }

    // Customer opsional: nama kosong = tanpa customer (tidak ada yang dibuat).
    const plan =
      input.customerName === ''
        ? null
        : await planCustomerByName(env, input.customerName, actor, current.customerId);
    const customer = plan?.customer ?? null;
    const locationNames = await locationNameMap(env);
    const now = nowIso(env);
    const next: HandoverRecord = {
      ...current,
      customerId: customer?.id ?? '',
      customerName: customer?.name ?? '',
      note,
      checks: reconciled.checks,
    };
    if (
      next.note === current.note &&
      next.customerId === current.customerId &&
      (customer?.name ?? '') === loaded.customerName
    ) {
      return dtoOf(env, loaded);
    }
    const resets = reconciled.resets.map((reset) => `${reset.from} → ${reset.to}`);
    const audit = fitAuditSnapshots(
      (limit) => ({
        before: handoverSnapshot(current, loaded.customerName, locationNames, limit),
        after: {
          ...handoverSnapshot(next, next.customerName, locationNames, limit),
          ...(resets.length > 0 ? { resets } : {}),
        },
      }),
      true,
    );
    const saved: HandoverRecord = {
      ...next,
      updatedAt: now,
      updatedBy: actor.email,
      version: current.version + 1,
    };
    const notifications = await planNotifications(env, {
      action: 'save',
      actor,
      now,
      before: current,
      after: saved,
      customerName: saved.customerName,
    });
    await env.DB.batch([
      ...(plan?.statements ?? []),
      updateHandoverStmt(env.DB, saved, current.version),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: 'handover.update',
        target: current.number,
        targetId: current.id,
        before: audit.before,
        after: audit.after,
      }),
      ...notifications,
    ]);
    wakeNotifications();
    return toDtoAfter(saved, loaded);
  }, STALE_MESSAGE);
}

/**
 * Simpan banyak task atomik: SEMUA task divalidasi lebih dulu (batas, customer nonaktif); baru satu `batch()`
 * (nomor berurutan, customer baru sekali per kunci, task, audit). Galat sebelum penulisan = tidak ada task,
 * customer, atau nomor yang terpakai.
 */
export async function saveHandoverBatch(
  env: Env,
  input: SaveHandoverBatchInput,
  actor: ActorRef,
): Promise<HandoverDto[]> {
  if (input.tasks.length === 0 || input.tasks.length > HANDOVER_BATCH_MAX) {
    const message = `Jumlah task harus 1–${HANDOVER_BATCH_MAX}`;
    throw appError('VALIDATION', message, { tasks: message });
  }
  // Kirim ulang diperiksa SEBELUM validasi customer: customer yang kini dinonaktifkan tak boleh menggagalkan
  // pengiriman ulang task yang sudah tersimpan (`createTasks` memeriksanya lagi di dalam percobaan untuk balapan).
  const replayed = await replayCreatedTasks(env, input.locationId, input.tasks, actor);
  if (replayed) return replayed;
  // Hanya customer yang namanya dipakai task ini yang dibaca (bukan seluruh daftar customer).
  const customersByKey = await findCustomersByKeys(
    env,
    input.tasks.map((task) => customerKey(task.customerName.trim())),
  );
  const prepared = input.tasks.map((task, index) => {
    const fail = (field: string, message: string): never => {
      throw appError('VALIDATION', `Task ${index + 1}: ${message}`, {
        tasks: `Task ${index + 1}: ${message}`,
        [field]: message,
      });
    };
    const customerName = task.customerName.trim();
    const note = normalizeNoteChecks(task.note.trim());
    const noteError = handoverNoteError(note);
    if (noteError !== null) fail('note', noteError);
    if (customerName.length > HANDOVER_LIMITS.customerName) {
      fail('customerName', `Nama customer maksimal ${HANDOVER_LIMITS.customerName} karakter`);
    }
    if (customerName !== '') {
      const key = customerKey(customerName);
      if (key === '') fail('customerName', 'Nama customer harus memuat huruf atau angka');
      const found = customersByKey.get(key);
      if (found && found.status === 'inactive') {
        fail('customerName', 'Customer dinonaktifkan; aktifkan dulu di halaman Customer');
      }
    }
    return { customerName, note, ...(task.clientId ? { clientId: task.clientId } : {}) };
  });
  return createTasks(env, input.locationId, prepared, actor);
}

/** Nomor kemunculan butir `index` di antara butir bertulisan sama (mulai 0). */
function occurrenceAt(note: string, index: number): number {
  const entries = checklistOf(note);
  const target = entries[index];
  if (!target) return 0;
  return entries.filter((entry) => entry.index < index && entry.text === target.text).length;
}

function assertStateSize(checks: readonly CheckState[]): void {
  if (JSON.stringify(checks).length > HANDOVER_LIMITS.stateJson) {
    const message =
      'Data centang task ini melebihi batas 40.000 karakter; kurangi jumlah atau panjang butir checklist';
    throw appError('VALIDATION', message, { checks: message });
  }
}

/**
 * Menulis perubahan yang TIDAK mengubah catatan (centang/selesai/batal/buka) + audit dalam SATU batch dengan
 * CAS `version` (digabung ke `UPDATE`, lihat `updateHandoverStmt`); kolom turunan (`checked_count`, `total_count`, `board_status`) dihitung ulang oleh
 * `updateHandoverStmt`. Audit tanpa `note` diperiksa ukurannya SEBELUM menulis. Penjaga gagal -> dilempar
 * mentah agar pemanggil (`runCas`) memuat ulang dan mengulang.
 */
async function writeTaskChange(
  env: Env,
  loaded: LoadedHandover,
  patch: Partial<Pick<HandoverRecord, 'checks' | 'completedAt' | 'completedBy' | 'status'>>,
  action: string,
  actor: ActorRef,
  now: string,
  event: { action: HandoverAction; toggledItem?: { text: string; occurrence: number } },
): Promise<HandoverRecord> {
  const handover = loaded.record;
  const saved: HandoverRecord = {
    ...handover,
    ...patch,
    updatedAt: now,
    updatedBy: actor.email,
    version: handover.version + 1,
  };
  assertStateSize(saved.checks);
  const names = await locationNameMap(env);
  const audit = fitAuditSnapshots(
    () => ({
      before: handoverSnapshot(handover, loaded.customerName, names),
      after: handoverSnapshot(saved, loaded.customerName, names),
    }),
    false,
  );
  // Kejadian dihitung dari keadaan sebelum/sesudah dan digabung ke batch yang sama (atomik).
  const change = {
    action: event.action,
    actor,
    now,
    before: handover,
    after: saved,
    customerName: loaded.customerName,
    toggledItem: event.toggledItem,
  };
  const notifications = await planNotifications(env, change);
  await env.DB.batch([
    updateHandoverStmt(env.DB, saved, handover.version),
    writeAudit(env.DB, {
      ts: now,
      actor: actor.email,
      action,
      target: handover.number,
      targetId: handover.id,
      before: audit.before,
      after: audit.after,
    }),
    ...notifications,
  ]);
  // Centang biasa hanya menunggu penggabungan 1 menit: tak perlu membangunkan putaran pengirim maupun stream lonceng.
  if (needsImmediateDelivery(change)) wakeNotifications();
  return saved;
}

export async function setCheck(
  env: Env,
  input: SetCheckInput,
  actor: ActorRef,
): Promise<HandoverDto> {
  return runCas(async () => {
    const { loaded } = await loadForWrite(env, input);
    const handover = loaded.record;
    assertNotCancelled(handover);
    const entry = checklistOf(handover.note)[input.index];
    // Penjaga: teks butir pada indeks harus sama dengan yang dilihat pengguna (catatan bisa berubah);
    // dibandingkan dalam bentuk kanonis (tanpa escape Markdown/entitas HTML).
    if (!entry || (entry.text !== input.text && entry.text !== handoverCanonicalText(input.text))) {
      throw staleError('Catatan berubah; muat ulang halaman lalu ulangi');
    }
    const occurrence = occurrenceAt(handover.note, input.index);
    const existing = matchedChecks(handover.note, handover.checks)[input.index] ?? null;
    // Idempoten: keadaan sudah sesuai (mis. diulang setelah penulis lain) = tidak menulis apa pun.
    if (input.checked === (existing !== null)) return dtoOf(env, loaded);
    const now = nowIso(env);
    const checks = input.checked
      ? [...handover.checks, { text: entry.text, by: actor.email, at: now, occurrence }]
      : handover.checks.filter(
          (check) =>
            !(handoverCanonicalText(check.text) === entry.text && check.occurrence === occurrence),
        );
    const saved = await writeTaskChange(
      env,
      loaded,
      { checks },
      input.checked ? 'handover.check' : 'handover.uncheck',
      actor,
      now,
      { action: 'check', toggledItem: { text: entry.text, occurrence } },
    );
    return toDtoAfter(saved, loaded);
  }, STALE_MESSAGE);
}

/** DTO setelah tulis: komentar tidak berubah oleh perubahan isi/centang/status, jadi dipakai dari pemuatan awal. */
function toDtoAfter(saved: HandoverRecord, loaded: LoadedHandover): HandoverDto {
  return toHandoverDto(saved, loaded.customerName, loaded.comments ?? []);
}

/** Menyelesaikan task: mencentang semua butir yang belum (task tanpa butir ditandai selesai). Tidak ada buka kembali. */
export async function setDone(
  env: Env,
  input: SetDoneInput,
  actor: ActorRef,
): Promise<HandoverDto> {
  return runCas(async () => {
    const { loaded } = await loadForWrite(env, input);
    const handover = loaded.record;
    assertNotCancelled(handover);
    const entries = checklistOf(handover.note);
    const matched = matchedChecks(handover.note, handover.checks);
    const now = nowIso(env);
    const missing = entries.filter((entry) => matched[entry.index] === null);
    const needsMark = entries.length === 0 && handover.completedAt === '';
    if (missing.length === 0 && !needsMark) return dtoOf(env, loaded);
    const checks = [
      ...handover.checks,
      ...missing.map((entry) => ({
        text: entry.text,
        by: actor.email,
        at: now,
        occurrence: occurrenceAt(handover.note, entry.index),
      })),
    ];
    const saved = await writeTaskChange(
      env,
      loaded,
      entries.length === 0 ? { checks, completedAt: now, completedBy: actor.email } : { checks },
      'handover.done',
      actor,
      now,
      { action: 'done' },
    );
    return toDtoAfter(saved, loaded);
  }, STALE_MESSAGE);
}

/** Perkiraan ukuran JSON satu komentar dalam SQL: panjang field + kerangka JSON (80 karakter, termasuk koma). */
const COMMENT_SIZE_SQL =
  'CHAR_LENGTH(id) + CHAR_LENGTH(quote) + CHAR_LENGTH(`before`) + CHAR_LENGTH(`after`) + CHAR_LENGTH(body) + CHAR_LENGTH(author) + CHAR_LENGTH(created_at) + 80';

/**
 * Kirim ulang komentar ber-`clientId` (antrean offline): bila komentar itu sudah tersimpan, kembalikan task apa adanya
 * tanpa menulis apa pun (tanpa komentar, audit, atau notifikasi baru). `null` = belum ada (lanjutkan menulis).
 * Milik pelaku/task lain = `CONFLICT` generik (tanpa nomor task, email, atau id). Task dimuat ulang agar daftar
 * komentarnya pasti memuat komentar pemenang (juga setelah balapan).
 */
async function replayComment(
  env: Env,
  input: AddCommentInput,
  actor: ActorRef,
): Promise<HandoverDto | null> {
  if (!input.clientId) return null;
  const existing = await findCommentByClientId(env.DB, input.clientId);
  if (!existing) return null;
  if (existing.handoverId !== input.id || existing.author !== actor.email) {
    throw appError('CONFLICT', 'Komentar tidak dapat dikirim ulang');
  }
  const { loaded } = await loadForWrite(env, input);
  return dtoOf(env, loaded);
}

export async function addComment(
  env: Env,
  input: AddCommentInput,
  actor: ActorRef,
): Promise<HandoverDto> {
  // Task, komentar, dan statistik batas komentar dalam satu round trip.
  const { loaded, stats } = await loadForWrite(
    env,
    input,
    `SELECT COUNT(*) AS n, COALESCE(SUM(${COMMENT_SIZE_SQL}), 0) AS s FROM handover_comments WHERE handover_id = ?`,
  );
  const handover = loaded.record;
  // Kirim ulang diperiksa SEBELUM status/batas/kutipan: task yang kini dibatalkan atau penuh tetap menjawab DTO.
  const replay = await replayComment(env, input, actor);
  if (replay) return replay;
  assertNotCancelled(handover);
  if ((stats?.n ?? 0) >= HANDOVER_LIMITS.comments) {
    const message = `Task ini sudah mencapai batas ${HANDOVER_LIMITS.comments} komentar`;
    throw appError('VALIDATION', message, { body: message });
  }
  const quote = handoverNormalizeAnchorText(input.quote);
  // Komentar umum (tanpa kutipan) tidak punya konteks jangkar.
  const anchor =
    quote === ''
      ? { quote, before: '', after: '' }
      : {
          quote,
          before: handoverNormalizeAnchorText(input.before),
          after: handoverNormalizeAnchorText(input.after),
        };
  // Kutipan kosong = komentar umum (tanpa seleksi); selainnya harus ditemukan pada catatan.
  if (anchor.quote !== '' && locateAnchor(noteToPlainText(handover.note), anchor) === null) {
    const message = 'Kutipan tidak ditemukan pada catatan';
    throw appError('VALIDATION', message, { quote: message });
  }
  const now = nowIso(env);
  const id = newId();
  const newSize =
    id.length +
    anchor.quote.length +
    anchor.before.length +
    anchor.after.length +
    input.body.length +
    actor.email.length +
    now.length +
    80;
  if ((stats?.s ?? 0) + newSize + 2 > HANDOVER_LIMITS.stateJson) {
    const message = `Komentar tidak dapat ditambahkan: data komentar task ini sudah penuh (batas ${HANDOVER_LIMITS.comments} komentar atau 40.000 karakter, mana lebih dulu)`;
    throw appError('VALIDATION', message, { body: message });
  }
  const audit = fitAuditSnapshots(
    () => ({
      before: null,
      after: { number: handover.number, quote: anchor.quote, comment: input.body },
    }),
    false,
  );
  const notifications = await planNotifications(env, {
    action: 'comment',
    actor,
    now,
    before: handover,
    after: handover,
    customerName: loaded.customerName,
    commentBody: input.body,
  });
  // Penjaga di batch yang sama: batas 50 komentar / 40.000 karakter dan status belum dibatalkan dihitung
  // ulang oleh SQL saat menulis, sehingga komentar serentak tidak melewati batas.
  try {
    await env.DB.batch([
      // Kunci baris task (X) menserialkan penulis komentar serentak pada task yang sama: tanpa ini dua transaksi
      // sama-sama membaca 49 komentar (snapshot) dan keduanya lolos penjaga batas. Pembacaan komentar di penjaga
      // di bawah baru terjadi SETELAH kunci didapat, sehingga melihat komentar yang sudah di-commit penulis lain.
      env.DB.prepare('SELECT id FROM handovers WHERE id = ? FOR UPDATE').bind(handover.id),
      // Penjaga digabung ke kolom `id` (nilai gagal = `CAS_FAIL_SQL`, galat di luar jangkauan): tanpa pernyataan penjaga terpisah.
      env.DB.prepare(
        `INSERT INTO handover_comments (id, handover_id, author, created_at, quote, \`before\`, \`after\`, body, client_id) VALUES (CASE WHEN ((SELECT COUNT(*) FROM handover_comments WHERE handover_id = ?) < ? AND (SELECT COALESCE(SUM(${COMMENT_SIZE_SQL}), 0) FROM handover_comments WHERE handover_id = ?) + ? + 2 <= ? AND EXISTS (SELECT 1 FROM handovers WHERE id = ? AND status <> 'cancelled' AND deleted_at = '')) THEN ? ELSE ${CAS_FAIL_SQL} END, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).bind(
        handover.id,
        HANDOVER_LIMITS.comments,
        handover.id,
        newSize,
        HANDOVER_LIMITS.stateJson,
        handover.id,
        id,
        handover.id,
        actor.email,
        now,
        anchor.quote,
        anchor.before,
        anchor.after,
        input.body,
        input.clientId ?? null,
      ),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: 'handover.comment',
        target: handover.number,
        targetId: handover.id,
        before: null,
        after: audit.after,
      }),
      ...notifications,
    ]);
    wakeNotifications();
  } catch (error) {
    // Balapan kirim ulang: InnoDB dapat melaporkan indeks lain (bukan `handover_comments_client_id`) untuk baris yang
    // sama, dan penjaga batas dapat gagal karena komentar pemenang, jadi pada duplikat APA PUN atau kegagalan
    // penjaga baca ulang `clientId` dulu. Pemenang sudah commit saat galat ini terbit (kunci baris task).
    if (
      input.clientId &&
      ((error instanceof DbError && error.kind === 'duplicate') || isGuardFailure(error))
    ) {
      const raced = await replayComment(env, input, actor);
      if (raced) return raced;
    }
    if (isGuardFailure(error)) {
      // Task dihapus lunak di sela baca dan tulis: penjaga INSERT (`deleted_at = ''`) ikut gagal. Muat ulang task
      // hidup; bila sudah terhapus jawabannya `NOT_FOUND` seperti komentar ke task terhapus lainnya, bukan pesan batas.
      await loadForWrite(env, input);
      throw appError(
        'VALIDATION',
        `Komentar tidak dapat ditambahkan: batas ${HANDOVER_LIMITS.comments} komentar atau 40.000 karakter tercapai, atau task sudah dibatalkan`,
        { body: 'Komentar tidak dapat ditambahkan' },
      );
    }
    throw error;
  }
  // Komentar tidak mengubah isi task: `updatedAt`/`version` tidak dinaikkan agar tidak memicu CONFLICT pada form WH.
  // Daftar komentar balasan = yang dimuat awal + komentar baru (paling akhir menurut waktu lalu `seq`).
  const created: StoredComment = {
    id,
    quote: anchor.quote,
    before: anchor.before,
    after: anchor.after,
    body: input.body,
    author: actor.email,
    at: now,
  };
  return dtoOf(env, { ...loaded, comments: [...(loaded.comments ?? []), created] });
}

export async function cancelHandover(
  env: Env,
  input: HandoverRefInput,
  actor: ActorRef,
): Promise<HandoverDto> {
  return runCas(async () => {
    const { loaded } = await loadForWrite(env, input);
    const handover = loaded.record;
    const status = deriveHandoverStatus(handover.status, progressOf(handover));
    if (status === 'cancelled') return dtoOf(env, loaded);
    if (status === 'done') {
      throw appError('CONFLICT', 'Task yang sudah selesai tidak dapat dibatalkan');
    }
    const saved = await writeTaskChange(
      env,
      loaded,
      { status: 'cancelled' },
      'handover.cancel',
      actor,
      nowIso(env),
      { action: 'cancel' },
    );
    return toDtoAfter(saved, loaded);
  }, STALE_MESSAGE);
}

/** Membuka kembali task Dibatalkan: status tersimpan kembali `open`; centang yang ada tidak berubah. */
export async function reopenHandover(
  env: Env,
  input: HandoverRefInput,
  actor: ActorRef,
): Promise<HandoverDto> {
  return runCas(async () => {
    const { loaded } = await loadForWrite(env, input);
    if (loaded.record.status !== 'cancelled') {
      throw appError('CONFLICT', 'Hanya task yang dibatalkan yang dapat dibuka kembali');
    }
    const saved = await writeTaskChange(
      env,
      loaded,
      { status: 'open' },
      'handover.uncancel',
      actor,
      nowIso(env),
      { action: 'reopen' },
    );
    return toDtoAfter(saved, loaded);
  }, STALE_MESSAGE);
}
