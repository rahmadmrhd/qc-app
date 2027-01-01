import { CAS_FAIL_SQL, CAS_UPDATED_AT_SET } from '@server/core/cas';
import type { DbStatement, Preparer } from '@server/core/db';
import { deletedWhere, liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { canWriteBu, writableBuIds } from './access';
import { latestQcPdfSql, needsProofSql, needsQcFormSql, whRecordedSql } from './wh-flags';

export interface NewSerial {
  id: string;
  clientId: string;
  buId: string;
  serial: string;
  /** Nomor ke-2 unit berpasangan (`serial_numbers` slot 2); tidak ada = unit bernomor satu. */
  serial2?: string;
  itemId: string;
  testDate: string;
  sample: boolean;
  note: string;
  locationId: string;
  /** Status awal: `good`, atau `reported` bila langsung dilaporkan rusak (Lapor Rusak serial baru). */
  status: 'good' | 'reported';
  /** Laporan terbuka bila `reported`; `''` bila tidak ada. */
  openCaseId: string;
  now: string;
  actorEmail: string;
}

export interface NewEvent {
  id: string;
  serialId: string;
  /** Kasus pemilik kejadian; `''` = di luar kasus. */
  caseId: string;
  seq: number;
  type: string;
  occurredOn: string;
  now: string;
  actorId: string;
  actorName: string;
  actorTeam: 'qc' | 'service' | 'system';
  message: string;
  changes: unknown[];
  data: Record<string, unknown>;
  /** Kunci idempoten kejadian (`serial_events.client_id`, unik): kirim ulang baris Catat tidak menggandakan kejadian. */
  clientId?: string;
}

/**
 * Catatan serial yang sudah memakai `clientId` ini (kunci idempoten per baris), hidup MAUPUN terhapus: kiriman ulang
 * ke serial terhapus harus dikenali (`deleted`), bukan dianggap baris baru (keputusan T8). Indeks unik `client_id`
 * tetap menahan baris baru berpengenal sama.
 */
export async function findSerialByClientId(
  db: Preparer,
  clientId: string,
): Promise<{ id: string; buId: string; serial: string; deleted: boolean } | null> {
  const row = await db
    .prepare('SELECT id, bu_id, serial, deleted_at FROM serials WHERE client_id = ?')
    .bind(clientId)
    .first<{ id: string; bu_id: string; serial: string; deleted_at: string }>();
  return row
    ? {
        id: row.id.trim(),
        buId: row.bu_id.trim(),
        serial: row.serial,
        deleted: row.deleted_at !== '',
      }
    : null;
}

/**
 * Apakah catatan yang sudah memakai `clientId` itu adalah baris yang sama dengan kiriman ulang `row`: serialnya sama dan
 * BU-nya sama ATAU BU kiriman pernah memegang serial itu (`serial_business_units`). Serial yang sudah dipindah BU lewat
 * cek ulang lintas BU sesudah komit pertama tetap dikenali sebagai kiriman ulang yang sah (bukan "Baris tidak valid").
 */
export async function isReplayOfRow(
  db: Preparer,
  existing: { id: string; buId: string; serial: string },
  row: { buId: string; serial: string; serial2?: string | undefined },
): Promise<boolean> {
  if (existing.serial !== row.serial) return false;
  // Nomor ke-2 kiriman harus sama dengan yang tersimpan: pengenal sama dengan SN 2 berbeda bukan kiriman ulang.
  if (row.serial2 !== undefined) {
    const second = await db
      .prepare('SELECT serial FROM serial_numbers WHERE serial_id = ? AND slot = 2')
      .bind(existing.id)
      .first<{ serial: string }>();
    if ((second?.serial ?? '') !== row.serial2) return false;
  }
  if (existing.buId === row.buId) return true;
  const history = await db
    .prepare('SELECT 1 AS ok FROM serial_business_units WHERE serial_id = ? AND bu_id = ? LIMIT 1')
    .bind(existing.id, row.buId)
    .first<{ ok: number }>();
  return history !== null;
}

/** Nama lokasi dengan status apa pun (nonaktif tetap dikenali di riwayat), atau `null` bila tidak ada. */
export async function locationNameOf(db: Preparer, locationId: string): Promise<string | null> {
  const row = await db
    .prepare('SELECT name FROM locations WHERE id = ?')
    .bind(locationId)
    .first<{ name: string }>();
  return row ? row.name : null;
}

/**
 * Syarat item bagi serial di sebuah BU (spek 2026-11-18 butir N): BU serial TIDAK lagi dibatasi pada BU item. Item harus
 * aktif dan terlihat bagi user (minimal satu BU item berada dalam cakupan tulis `serial: edit` user), BU harus aktif, dan
 * user harus boleh menulis di BU itu. Nama item/BU tidak dibaca: pemanggil menjawab galat generik.
 */
export async function activeItemWritableForBu(
  db: Preparer,
  itemId: string,
  buId: string,
  user: UserContext,
): Promise<boolean> {
  if (!canWriteBu(user, buId)) return false;
  const scope = writableBuIds(user);
  if (scope.length === 0) return false;
  const row = await db
    .prepare(
      `SELECT 1 AS ok FROM items i WHERE ${liveWhere('i')} AND i.id = ? AND i.status = 'active' AND EXISTS (SELECT 1 FROM item_business_units l WHERE l.item_id = i.id AND l.bu_id IN (${scope.map(() => '?').join(',')})) AND EXISTS (SELECT 1 FROM business_units b WHERE ${liveWhere('b')} AND b.id = ? AND b.status = 'active')`,
    )
    .bind(itemId, ...scope, buId)
    .first<{ ok: number }>();
  return row !== null;
}

/** Nama lokasi aktif dan hidup, atau `null` bila tidak ada, nonaktif, atau terhapus. */
export async function activeLocationName(db: Preparer, locationId: string): Promise<string | null> {
  const row = await db
    .prepare(`SELECT name FROM locations WHERE ${liveWhere()} AND id = ? AND status = 'active'`)
    .bind(locationId)
    .first<{ name: string }>();
  return row ? row.name : null;
}

export function insertSerialStmt(db: Preparer, serial: NewSerial): DbStatement {
  return db
    .prepare(
      "INSERT INTO serials (id, client_id, bu_id, serial, item_id, test_date, sample, note, location_id, recorded_location_id, status, custody, open_case_id, created_at, created_by, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'qc', ?, ?, ?, ?, ?)",
    )
    .bind(
      serial.id,
      serial.clientId,
      serial.buId,
      serial.serial,
      serial.itemId,
      serial.testDate,
      serial.sample ? 1 : 0,
      serial.note,
      serial.locationId,
      serial.locationId,
      serial.status,
      serial.openCaseId,
      serial.now,
      serial.actorEmail,
      serial.now,
      serial.actorEmail,
    );
}

/**
 * Penyisipan catatan serial beserta SEMUA nomornya (`serials` + baris `serial_numbers` slot 1 dan 2) untuk satu
 * `batch()`: unit tak pernah tersimpan setengah jadi. Nomor yang bentrok dengan catatan hidup lain menggagalkan batch
 * lewat indeks unik (`DbError` duplikat, dipetakan `SERIAL_CONFLICTS`).
 */
/**
 * Penjaga nomor ke-2: item harus masih berserial dua saat komit. Kunci baca bersama pada baris `items` membuat
 * penurunan `serial_count` 2 ke 1 (yang mengunci baris itu FOR UPDATE) menunggu batch ini, atau sebaliknya batch ini
 * gagal (`CAS_FAIL_SQL`) bila penurunan lebih dulu komit. Item yang tak ada tak menghasilkan baris, jadi tak menggagalkan.
 */
export function pairItemGuardStmt(db: Preparer, itemId: string): DbStatement {
  return db
    .prepare(
      `SELECT CASE WHEN serial_count = 2 THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM items WHERE ${liveWhere()} AND id = ? LOCK IN SHARE MODE`,
    )
    .bind(itemId);
}

export function insertSerialStmts(db: Preparer, serial: NewSerial): DbStatement[] {
  const pair = serial.serial2 !== undefined && serial.serial2 !== '';
  const stmts = [
    ...(pair ? [pairItemGuardStmt(db, serial.itemId)] : []),
    insertSerialStmt(db, serial),
    insertSerialNumberStmt(db, serial.id, 1, serial.serial),
  ];
  if (serial.serial2 !== undefined && serial.serial2 !== '') {
    stmts.push(insertSerialNumberStmt(db, serial.id, 2, serial.serial2));
  }
  return stmts;
}

export function insertSerialStickerStmt(
  db: Preparer,
  serialId: string,
  stickerId: string,
  qty: number,
): DbStatement {
  return db
    .prepare('INSERT INTO serial_stickers (serial_id, sticker_id, qty) VALUES (?, ?, ?)')
    .bind(serialId, stickerId, qty);
}

export function insertEventStmt(db: Preparer, event: NewEvent): DbStatement {
  return db
    .prepare(
      'INSERT INTO serial_events (id, serial_id, case_id, seq, type, occurred_on, created_at, actor_id, actor_name, actor_team, message, changes_json, data_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      event.id,
      event.serialId,
      event.caseId,
      event.seq,
      event.type,
      event.occurredOn,
      event.now,
      event.actorId,
      event.actorName,
      event.actorTeam,
      event.message,
      JSON.stringify(event.changes),
      JSON.stringify(event.data),
    );
}

export interface SerialRow {
  id: string;
  client_id: string;
  bu_id: string;
  bu_code: string;
  bu_name: string;
  serial: string;
  /** Nomor ke-2 unit berpasangan; `''` bila unit bernomor satu (slot 2 di `serial_numbers`). */
  serial2: string;
  item_id: string;
  brand_name: string | null;
  model: string | null;
  test_date: string;
  sample: number | string;
  note: string;
  location_id: string;
  location_name: string | null;
  recorded_location_id: string;
  status: string;
  custody: string;
  open_case_id: string;
  transit_from_location_id: string;
  transit_to_location_id: string;
  transit_on: string;
  transit_from_name: string | null;
  transit_to_name: string | null;
  open_case_number: string | null;
  open_report_id: string | null;
  /** 1 bila serial punya foto bukti QC (sudah tersimpan, apa pun statusnya). */
  has_proof: number | string;
  /** Jumlah foto bukti QC `failed` pada serial ini. */
  proof_problem: number | string;
  /** Jumlah foto bukti QC yang capnya masih diproses (`queued`/`processing`). */
  proof_pending: number | string;
  /** 1 bila serial dibuat dari Keluar Gudang. */
  wh_created: number | string;
  /** 1 bila serial sudah tercatat di pengeluaran Keluar Gudang yang selesai. */
  wh_recorded?: number | string;
  /** 1 bila "Butuh foto" (lihat `needsProofSql`). Hanya diisi kueri daftar (`SERIAL_LIST_COLUMNS`). */
  needs_proof?: number | string;
  /** 1 bila "Butuh form QC" (lihat `needsQcFormSql`). Hanya diisi kueri daftar (`SERIAL_LIST_COLUMNS`). */
  needs_qc_form?: number | string;
  /** `<id>|<pdf_state>|<0/1 berkas ada>` hasil Form QC terbaru (`latestQcPdfSql`); hanya kueri daftar. */
  qc_pdf?: string | null;
  created_at: string;
  created_by: string;
  updated_at: string;
  updated_by: string;
  /** `''` = hidup (soft delete). */
  deleted_at: string;
  deleted_by: string;
}

const SERIAL_COLUMNS = `s.id, s.client_id, s.bu_id, bu.code AS bu_code, bu.name AS bu_name, s.serial, COALESCE((SELECT n2.serial FROM serial_numbers n2 WHERE n2.serial_id = s.id AND n2.slot = 2 AND n2.deleted_at = s.deleted_at), '') AS serial2, s.item_id, b.name AS brand_name, i.model, s.test_date, s.sample, s.note, s.location_id, l.name AS location_name, s.recorded_location_id, s.status, s.custody, s.open_case_id, s.transit_from_location_id, s.transit_to_location_id, s.transit_on, lf.name AS transit_from_name, lt.name AS transit_to_name, COALESCE(NULLIF(r.number, ''), c.number) AS open_case_number, c.report_id AS open_report_id, EXISTS(SELECT 1 FROM serial_proof_photos pp WHERE pp.serial_id = s.id) AS has_proof, (SELECT COUNT(*) FROM serial_proof_photos pf WHERE pf.serial_id = s.id AND pf.state = 'failed') AS proof_problem, (SELECT COUNT(*) FROM serial_proof_photos pq WHERE pq.serial_id = s.id AND pq.state IN ('queued', 'processing')) AS proof_pending, s.wh_created, s.created_at, s.created_by, s.updated_at, s.updated_by, s.deleted_at, s.deleted_by`;

/** Kolom khusus daftar: penanda Keluar Gudang (subkueri berat) tidak ikut pembacaan tunggal/aksi. */
const SERIAL_LIST_COLUMNS = `${SERIAL_COLUMNS}, ${whRecordedSql('s')} AS wh_recorded, ${needsProofSql('s')} AS needs_proof, ${needsQcFormSql('s')} AS needs_qc_form, ${latestQcPdfSql('s')} AS qc_pdf`;

const SERIAL_FROM =
  'FROM serials s JOIN business_units bu ON bu.id = s.bu_id LEFT JOIN items i ON i.id = s.item_id LEFT JOIN brands b ON b.id = i.brand_id LEFT JOIN locations l ON l.id = s.location_id LEFT JOIN locations lf ON lf.id = s.transit_from_location_id LEFT JOIN locations lt ON lt.id = s.transit_to_location_id LEFT JOIN serial_cases c ON c.id = s.open_case_id LEFT JOIN serial_reports r ON r.id = c.report_id';

/**
 * Serial HIDUP menurut id (bawaan semua jalur tulis dan baca: serial terhapus = tak ada). Pembaca yang harus melihat
 * serial terhapus (detail untuk pemulih, perencana hapus/pulihkan) memakai `loadSerialRowAny`.
 */
export async function loadSerialRow(db: Preparer, id: string): Promise<SerialRow | null> {
  return db
    .prepare(`SELECT ${SERIAL_COLUMNS} ${SERIAL_FROM} WHERE ${liveWhere('s')} AND s.id = ?`)
    .bind(id)
    .first<SerialRow>();
}

/** Serial menurut id, hidup atau terhapus; pemanggil menilai `deleted_at` dan hak (hapus/pulihkan, detail pemulih). */
export async function loadSerialRowAny(db: Preparer, id: string): Promise<SerialRow | null> {
  return db
    .prepare(`SELECT ${SERIAL_COLUMNS} ${SERIAL_FROM} WHERE s.id = ?`)
    .bind(id)
    .first<SerialRow>();
}

export interface SerialBuHistoryRow {
  bu_id: string;
  bu_code: string;
  bu_name: string;
  first_at: string;
  left_at: string;
}

/** Riwayat BU serial (urut `first_at`), berikut kode BU; baris dengan `left_at` kosong = BU saat ini. */
export async function loadBuHistory(db: Preparer, serialId: string): Promise<SerialBuHistoryRow[]> {
  const rows = await db
    .prepare(
      'SELECT h.bu_id, bu.code AS bu_code, bu.name AS bu_name, h.first_at, h.left_at FROM serial_business_units h JOIN business_units bu ON bu.id = h.bu_id WHERE h.serial_id = ? ORDER BY h.first_at, h.bu_id',
    )
    .bind(serialId)
    .all<SerialBuHistoryRow>();
  return rows.results;
}

/**
 * Urutan pemilihan catatan bila (sementara, sebelum skrip penyatuan dijalankan dan indeks `serials_serial` terpasang)
 * satu Serial Number ada di lebih dari satu catatan: laporan aktif, lalu Rusak, lalu terbaru (tanggal uji, lalu id). Sama
 * dengan aturan pemenang `server/scripts/merge-duplicate-serials.ts`, jadi pilihan aplikasi = pemenang penyatuan.
 */
export const SERIAL_PICK_ORDER_SQL =
  "(s.open_case_id <> '') DESC, (s.status = 'broken') DESC, s.test_date DESC, s.id DESC";

/**
 * Catatan serial HIDUP menurut nomor serial ternormalisasi di SLOT MANA PUN (nomor unik se-sistem lewat
 * `serial_numbers`), atau `null` bila belum ada. Satu-satunya fungsi pencarian nomor (menggantikan
 * `loadSerialRowBySerial`): semua lookup mencocokkan nomor ke-1 maupun ke-2.
 */
export async function loadSerialRowByNumber(
  db: Preparer,
  serial: string,
): Promise<SerialRow | null> {
  return db
    .prepare(
      `SELECT ${SERIAL_COLUMNS} ${SERIAL_FROM} WHERE ${liveWhere('s')} AND s.id IN (SELECT sn.serial_id FROM serial_numbers sn WHERE sn.serial = ? AND sn.deleted_at = '') ORDER BY ${SERIAL_PICK_ORDER_SQL} LIMIT 1`,
    )
    .bind(serial)
    .first<SerialRow>();
}

/** Satu baris `serial_numbers` (slot 1 atau 2) untuk `batch()` yang sama dengan penyisipan/perubahan catatan serial. */
export function insertSerialNumberStmt(
  db: Preparer,
  serialId: string,
  slot: 1 | 2,
  serial: string,
): DbStatement {
  return db
    .prepare('INSERT INTO serial_numbers (serial_id, slot, serial) VALUES (?, ?, ?)')
    .bind(serialId, slot, serial);
}

export interface SerialStickerRow {
  sticker_id: string;
  name: string | null;
  alias: string | null;
  qty: number | string;
  status: string | null;
}

/**
 * Stiker serial dengan nama dan status; stiker TERHAPUS dibaca `inactive` (rujukan tetap tampil dengan namanya, tetapi
 * tak dapat dicentang lagi pada cek ulang, seperti stiker nonaktif; spek soft delete T9).
 */
export async function loadSerialStickers(
  db: Preparer,
  serialId: string,
): Promise<SerialStickerRow[]> {
  const rows = await db
    .prepare(
      "SELECT ss.sticker_id, st.name, st.alias, CASE WHEN st.deleted_at <> '' THEN 'inactive' ELSE st.status END AS status, ss.qty FROM serial_stickers ss LEFT JOIN stickers st ON st.id = ss.sticker_id WHERE ss.serial_id = ? ORDER BY st.name, ss.sticker_id",
    )
    .bind(serialId)
    .all<SerialStickerRow>();
  return rows.results;
}

export interface SerialEventRow {
  id: string;
  case_id: string;
  seq: number | string;
  type: string;
  occurred_on: string;
  created_at: string;
  actor_name: string;
  actor_team: string;
  message: string;
  changes_json: string;
  data_json: string;
}

export const EVENTS_MAX = 500;

/**
 * Kejadian serial: maks. `EVENTS_MAX` yang TERBARU menurut tanggal kejadian lalu `seq`, terbaru di atas. Dimuat satu baris lebih
 * banyak untuk mengetahui apakah ada yang terpotong.
 */
export async function loadSerialEvents(
  db: Preparer,
  serialId: string,
): Promise<{ events: SerialEventRow[]; truncated: boolean }> {
  const rows = await db
    .prepare(
      'SELECT id, case_id, seq, type, occurred_on, created_at, actor_name, actor_team, message, changes_json, data_json FROM serial_events WHERE serial_id = ? ORDER BY occurred_on DESC, seq DESC LIMIT ?',
    )
    .bind(serialId, EVENTS_MAX + 1)
    .all<SerialEventRow>();
  return {
    events: rows.results.slice(0, EVENTS_MAX),
    truncated: rows.results.length > EVENTS_MAX,
  };
}

export interface SerialListFilter {
  /** BU yang boleh dibaca (tidak kosong). */
  buIds: readonly string[];
  /**
   * `true` = `buIds` mencakup SEMUA BU yang ada (pemanggil memastikannya, lihat `readsAllBus` di `service.ts`). Predikat
   * BU terbaca dan cabang riwayat dibuang: seluruh baris serial terbaca, jadi kueri hanya urutan `created_at DESC` yang
   * memakai indeks `serials_live_created`. Selain itu (bawaan) = jalur dengan predikat BU.
   */
  allBus?: boolean;
  /**
   * `true` = cabang `cur` dipecah per BU (`s.bu_id = ?`, satu cabang per BU terbaca, jumlahnya dibatasi pemanggil lewat
   * `SERIAL_PER_BU_ARMS_MAX`). Optimizer MariaDB memilih `serials_bu_created` + filesort (sekitar 2 dtk pada 200 ribu
   * serial) untuk `bu_id IN (...)` sebagian BU; satu cabang per BU memakai indeks itu tanpa filesort dan tiap cabang
   * dibatasi `LIMIT`. Diabaikan bila `allBus`.
   */
  perBuArms?: boolean;
  /** Kandidat awalan serial ternormalisasi (atau). */
  prefixes?: readonly string[];
  /** Serial persis (ternormalisasi). */
  serials?: readonly string[];
  /** Serial pernah/ada di salah satu BU ini (tetap dibatasi `buIds` yang boleh dibaca). */
  filterBuIds?: readonly string[];
  itemIds?: readonly string[];
  locationIds?: readonly string[];
  statuses?: readonly string[];
  custodies?: readonly string[];
  from?: string;
  to?: string;
  createdBy?: string;
  /** Pembuat pertama salah satu dari daftar (menang atas `createdBy`). */
  createdBys?: readonly string[];
  /**
   * Hanya serial TERHAPUS yang boleh dipulihkan pemanggil (`restorable` = `restorableSerialsSql`); bawaan hanya yang
   * hidup. Pemanggil memastikan hak (`FORBIDDEN` bila tanpa BU ber-`manage`).
   */
  deleted?: { sql: string; binds: readonly string[] };
  /** Keluar Gudang: `yes` = hanya yang sudah tercatat di pengeluaran selesai, `no` = yang belum. */
  whRecorded?: 'yes' | 'no';
  /** `true` = hanya "Butuh foto". */
  needsProof?: boolean;
  /** `true` = hanya "Butuh form QC". */
  needsQcForm?: boolean;
  cursor?: { createdAt: string; id: string };
  limit: number;
}

/**
 * Batas jumlah BU terbaca agar daftar dipecah per BU (di atasnya kembali ke satu cabang `bu_id IN (...)`). Diukur pada
 * 200 ribu serial: sampai 12 BU (satu BU besar + BU kecil) 1,7-3 dtk turun ke 0,1-0,2 dtk; tiap cabang tambahan
 * menambah sekitar 10 ms pada BU kecil, jadi di atas ambang ini biaya cabang mulai melebihi untung yang tak teruji.
 */
export const SERIAL_PER_BU_ARMS_MAX = 12;

const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

/**
 * Daftar serial urut `created_at DESC, id DESC`; mengambil `limit + 1` baris untuk menentukan kursor berikutnya.
 *
 * Cakupan baca = BU saat ini ATAU riwayat BU. Predikat `OR` atas keduanya tidak dapat memakai indeks
 * (diukur: 3-6 dtk pada 200 ribu serial), jadi daftar dipecah menjadi CABANG yang saling lepas, tiap cabang memakai
 * indeksnya sendiri dan dibatasi `LIMIT`, lalu digabung (`UNION ALL`) dan diurutkan ulang:
 *  - cur: BU saat ini ada di BU yang dapat dibaca (indeks `serials_bu_created`);
 *  - hist: BU saat ini di luar, tetapi serial pernah di BU yang dapat dibaca (baris `left_at` terisi pada
 *    `serial_business_units`, himpunan kecil; indeks `serial_bu_by_bu`).
 * Filter BU (pernah di BU itu) memecah lagi: eq (BU saat ini = BU itu) dan hist (BU itu pernah ditinggalkan).
 */
export async function listSerialRows(db: Preparer, filter: SerialListFilter): Promise<SerialRow[]> {
  const common: string[] = [];
  const commonBinds: unknown[] = [];
  const inFilters: [string, readonly string[] | undefined][] = [
    ['s.item_id', filter.itemIds],
    ['s.location_id', filter.locationIds],
    ['s.status', filter.statuses],
    ['s.custody', filter.custodies],
  ];
  for (const [column, values] of inFilters) {
    if (values === undefined) continue;
    common.push(`${column} IN (${placeholders(values.length)})`);
    commonBinds.push(...values);
  }
  if (filter.from !== undefined) {
    common.push('s.test_date >= ?');
    commonBinds.push(filter.from);
  }
  if (filter.to !== undefined) {
    common.push('s.test_date <= ?');
    commonBinds.push(filter.to);
  }
  if (filter.createdBys !== undefined) {
    if (filter.createdBys.length === 0) return [];
    common.push(`s.created_by IN (${placeholders(filter.createdBys.length)})`);
    commonBinds.push(...filter.createdBys);
  } else if (filter.createdBy !== undefined) {
    common.push('s.created_by = ?');
    commonBinds.push(filter.createdBy);
  }
  if (filter.prefixes !== undefined && filter.prefixes.length > 0) {
    // `LIKE 'awalan%'` (bukan `LEFT() = ?`) agar indeks `serials_serial_live (serial, deleted_at)` (unik se-sistem; kolom depannya `serial`, jadi pencarian awalan tetap memakainya) dapat dipakai; metakarakter di-escape.
    // Cocok ke nomor MANA PUN unit (slot 1 atau 2) lewat `serial_numbers`; id serial sendiri membatasi hasil, jadi baris
    // `serial_numbers` terhapus milik serial lain tak dapat bocor.
    common.push(
      `s.id IN (SELECT sn.serial_id FROM serial_numbers sn WHERE ${filter.prefixes.map(() => "sn.serial LIKE ? ESCAPE '!'").join(' OR ')})`,
    );
    for (const prefix of filter.prefixes) commonBinds.push(`${escapeLike(prefix)}%`);
  }
  if (filter.serials !== undefined) {
    if (filter.serials.length === 0) return [];
    common.push(
      `s.id IN (SELECT sn.serial_id FROM serial_numbers sn WHERE sn.serial IN (${placeholders(filter.serials.length)}))`,
    );
    commonBinds.push(...filter.serials);
  }
  if (filter.deleted !== undefined) {
    common.push(filter.deleted.sql);
    commonBinds.push(...filter.deleted.binds);
  }
  if (filter.whRecorded !== undefined) {
    common.push(filter.whRecorded === 'yes' ? whRecordedSql('s') : `NOT ${whRecordedSql('s')}`);
  }
  if (filter.needsProof === true) common.push(needsProofSql('s'));
  if (filter.needsQcForm === true) common.push(needsQcFormSql('s'));
  if (filter.cursor) {
    common.push('(s.created_at < ? OR (s.created_at = ? AND s.id < ?))');
    commonBinds.push(filter.cursor.createdAt, filter.cursor.createdAt, filter.cursor.id);
  }

  interface Part {
    sql: string;
    binds: unknown[];
    /** Hanya cabang `cur` per BU: BU saat ini yang dipatok cabang itu. */
    bu?: string;
  }
  const readable = placeholders(filter.buIds.length);
  const histPart: Part = {
    sql: `s.bu_id NOT IN (${readable}) AND s.id IN (SELECT serial_id FROM serial_business_units WHERE bu_id IN (${readable}) AND left_at > '')`,
    binds: [...filter.buIds, ...filter.buIds],
  };
  const curParts: Part[] =
    filter.perBuArms === true
      ? filter.buIds.map((buId) => ({ sql: 's.bu_id = ?', binds: [buId], bu: buId }))
      : [{ sql: `s.bu_id IN (${readable})`, binds: [...filter.buIds] }];
  const readableParts: Part[] =
    filter.allBus === true ? [{ sql: '', binds: [] }] : [...curParts, histPart];
  const filterBus = filter.filterBuIds;
  const buParts: Part[] =
    filterBus === undefined
      ? [{ sql: '', binds: [] }]
      : [
          {
            sql: `s.bu_id IN (${placeholders(filterBus.length)})`,
            binds: [...filterBus],
          },
          {
            sql: `s.bu_id NOT IN (${placeholders(filterBus.length)}) AND s.id IN (SELECT serial_id FROM serial_business_units WHERE bu_id IN (${placeholders(filterBus.length)}) AND left_at > '')`,
            binds: [...filterBus, ...filterBus],
          },
        ];

  const limit = filter.limit + 1;
  const arms: { sql: string; binds: unknown[] }[] = [];
  for (const readablePart of readableParts) {
    for (const buPart of buParts) {
      // Cabang per BU: padukan yang pasti kosong dibuang (BU di dalam filter hanya cocok dengan cabang eq filter,
      // BU di luar filter hanya dengan cabang hist filter).
      if (readablePart.bu !== undefined && filterBus !== undefined) {
        const inFilter = filterBus.includes(readablePart.bu);
        const isEq = buPart === buParts[0];
        if (inFilter !== isEq) continue;
      }
      const where = [
        ...(readablePart.sql === '' ? [] : [readablePart.sql]),
        ...(buPart.sql === '' ? [] : [buPart.sql]),
        ...common,
      ];
      // Tanpa syarat lain (Semua BU, tanpa filter) kueri hanya penyaring keadaan + urutan.
      const rest = where.length === 0 ? '' : ` AND ${where.join(' AND ')}`;
      arms.push({
        // Dua literal (bukan satu dengan penyaring dirakit) agar penyaring keadaan terlihat tes penjaga soft delete.
        sql:
          filter.deleted === undefined
            ? `SELECT ${SERIAL_LIST_COLUMNS} ${SERIAL_FROM} WHERE ${liveWhere('s')}${rest} ORDER BY s.created_at DESC, s.id DESC LIMIT ?`
            : `SELECT ${SERIAL_LIST_COLUMNS} ${SERIAL_FROM} WHERE ${deletedWhere('s')}${rest} ORDER BY s.created_at DESC, s.id DESC LIMIT ?`,
        binds: [...readablePart.binds, ...buPart.binds, ...commonBinds, limit],
      });
    }
  }
  const only = arms[0];
  if (arms.length === 1 && only) {
    const rows = await db
      .prepare(only.sql)
      .bind(...only.binds)
      .all<SerialRow>();
    return rows.results;
  }
  const rows = await db
    .prepare(
      `${arms.map((arm) => `(${arm.sql})`).join(' UNION ALL ')} ORDER BY created_at DESC, id DESC LIMIT ?`,
    )
    .bind(...arms.flatMap((arm) => arm.binds), limit)
    .all<SerialRow>();
  return rows.results;
}

/** Meng-escape `%`, `_`, dan karakter escape `!` agar awalan dicocokkan apa adanya oleh `LIKE ... ESCAPE '!'`. */
export function escapeLike(value: string): string {
  return value.replace(/[!%_]/g, (char) => `!${char}`);
}

export type SerialColumn =
  | 'serial'
  | 'item_id'
  | 'test_date'
  | 'sample'
  | 'note'
  | 'location_id'
  | 'custody'
  | 'status'
  | 'open_case_id'
  | 'transit_from_location_id'
  | 'transit_to_location_id'
  | 'transit_on';

/**
 * Memperbarui catatan serial dengan penjaga CAS `updated_at` (stempel lain = `CAS_FAIL_SQL`, seluruh batch batal).
 * Pernyataan ini juga mengunci baris serial sehingga penulis kejadian serentak berjalan berurutan. Nama kolom hanya
 * dari daftar tetap `SerialColumn`; nilai selalu di-bind.
 */
export function updateSerialStmt(
  db: Preparer,
  args: {
    id: string;
    expectedUpdatedAt: string;
    now: string;
    actorEmail: string;
    set: Partial<Record<SerialColumn, string | number>>;
  },
): DbStatement {
  const columns = Object.keys(args.set) as SerialColumn[];
  const assignments = columns.map((column) => `${column} = ?`);
  return db
    .prepare(
      `UPDATE serials SET ${CAS_UPDATED_AT_SET}, updated_by = ?${assignments.length > 0 ? `, ${assignments.join(', ')}` : ''} WHERE id = ?`,
    )
    .bind(
      args.expectedUpdatedAt,
      args.now,
      args.actorEmail,
      ...columns.map((column) => args.set[column] as string | number),
      args.id,
    );
}

/** Kejadian berikutnya: `seq` = maksimum + 1 dihitung di dalam INSERT (aman karena baris serial sudah dikunci UPDATE). */
export function insertNextEventStmt(db: Preparer, event: Omit<NewEvent, 'seq'>): DbStatement {
  return db
    .prepare(
      'INSERT INTO serial_events (id, serial_id, case_id, seq, type, occurred_on, created_at, actor_id, actor_name, actor_team, message, changes_json, data_json, client_id) SELECT ?, ?, ?, COALESCE(MAX(seq), 0) + 1, ?, ?, ?, ?, ?, ?, ?, ?, ?, ? FROM serial_events WHERE serial_id = ?',
    )
    .bind(
      event.id,
      event.serialId,
      event.caseId,
      event.type,
      event.occurredOn,
      event.now,
      event.actorId,
      event.actorName,
      event.actorTeam,
      event.message,
      JSON.stringify(event.changes),
      JSON.stringify(event.data),
      event.clientId ?? null,
      event.serialId,
    );
}

/** Menyetel jumlah stiker pada serial (baris dibuat bila belum ada). */
export function upsertSerialStickerStmt(
  db: Preparer,
  serialId: string,
  stickerId: string,
  qty: number,
): DbStatement {
  return db
    .prepare(
      'INSERT INTO serial_stickers (serial_id, sticker_id, qty) VALUES (?, ?, ?) ON DUPLICATE KEY UPDATE qty = ?',
    )
    .bind(serialId, stickerId, qty, qty);
}

/** Label "Merk Model" sebuah item, atau `null` bila item tidak ada. */
export async function itemLabelOf(db: Preparer, itemId: string): Promise<string | null> {
  const row = await db
    .prepare(
      'SELECT b.name AS brand_name, i.model FROM items i LEFT JOIN brands b ON b.id = i.brand_id WHERE i.id = ?',
    )
    .bind(itemId)
    .first<{ brand_name: string | null; model: string }>();
  return row ? `${row.brand_name ?? ''} ${row.model.trim()}`.trim() : null;
}
