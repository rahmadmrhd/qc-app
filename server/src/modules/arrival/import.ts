import { CAS_FAIL_SQL, runCas } from '@server/core/cas';
import { DbError, type DbStatement } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { baseIndexName } from '@server/core/index-names';
import { liveWhere } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { skuKeyOf, stripCountryCode } from '@shared/arrival';
import type {
  ArrivalDto,
  ImportArrivalFinishInput,
  ImportArrivalRowsInput,
  ImportArrivalRowsOutput,
  ImportArrivalStartInput,
  ImportArrivalStartOutput,
} from '@shared/contract';
import { normalizeNewlines } from '@shared/items';
import { normalizeSerial, serialProblem } from '@shared/serials';
import { assertArrivalBu } from './access';
import { ARRIVAL_AUDIT, arrivalAuditStmt } from './audit';
import { reserveArrivalNumber } from './number';
import { placeholders } from './repo';
import { resolveSkus } from './resolve';
import { getArrival, nextArrivalStamp } from './service';
import { assertValidRowCount } from './validate';

const INSERT_ROWS_PER_STMT = 250;

interface DraftEntryRow {
  id: string;
  number: string;
  status: string;
  brand_id: string;
  bu_id: string;
  arrived_on: string;
  po_number: string;
  note: string;
  file_name: string;
  row_count: number | string;
  created_by: string;
  updated_at: string;
}

function sameStartHeader(
  row: DraftEntryRow,
  input: ImportArrivalStartInput,
  note: string,
): boolean {
  return (
    row.brand_id.trim() === input.brandId &&
    row.bu_id.trim() === input.buId &&
    row.arrived_on === input.arrivedOn &&
    row.po_number === input.poNumber &&
    row.note === note &&
    row.file_name === input.fileName
  );
}

/**
 * Memulai impor Barang Masuk sebagai entry `draft`. Idempoten lewat `clientId` (`import_client_id`):
 * pemanggilan ulang oleh pelaku yang sama dengan kepala sama mengembalikan `entryId` yang sama.
 */
export async function importStart(
  env: Env,
  user: UserContext,
  input: ImportArrivalStartInput,
): Promise<ImportArrivalStartOutput> {
  assertArrivalBu(user, input.buId, 'edit');
  const note = normalizeNewlines(input.note);

  const checkExisting = async (): Promise<ImportArrivalStartOutput | null> => {
    const existing = await env.DB.prepare(
      `SELECT id, number, status, brand_id, bu_id, arrived_on, po_number, note, file_name, row_count, created_by, updated_at FROM arrival_entries WHERE import_client_id = ? AND ${liveWhere()}`,
    )
      .bind(input.clientId)
      .first<DraftEntryRow>();
    if (!existing) return null;
    if (existing.created_by.trim() !== user.email || !sameStartHeader(existing, input, note)) {
      throw appError('CONFLICT', 'Pengenal impor ini sudah dipakai permintaan lain');
    }
    return { entryId: existing.id.trim() };
  };

  const replay = await checkExisting();
  if (replay) return replay;

  const [brand, bu] = await Promise.all([
    env.DB.prepare(`SELECT id FROM brands WHERE id = ? AND ${liveWhere()}`)
      .bind(input.brandId)
      .first<{ id: string }>(),
    env.DB.prepare(`SELECT id FROM business_units WHERE id = ? AND ${liveWhere()}`)
      .bind(input.buId)
      .first<{ id: string }>(),
  ]);
  if (!brand) {
    throw appError('VALIDATION', 'Brand tidak ditemukan', { brandId: 'Brand tidak ditemukan' });
  }
  if (!bu) {
    throw appError('VALIDATION', 'Business Unit tidak ditemukan', {
      buId: 'Business Unit tidak ditemukan',
    });
  }

  const id = newId();
  const now = nowIso(env);
  try {
    await env.DB.prepare(
      "INSERT INTO arrival_entries (id, number, status, import_client_id, arrived_on, po_number, brand_id, bu_id, note, file_name, row_count, created_at, created_by, updated_at, updated_by) VALUES (?, '', 'draft', ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?)",
    )
      .bind(
        id,
        input.clientId,
        input.arrivedOn,
        input.poNumber,
        input.brandId,
        input.buId,
        note,
        input.fileName,
        now,
        user.email,
        now,
        user.email,
      )
      .run();
    return { entryId: id };
  } catch (error) {
    if (
      error instanceof DbError &&
      error.kind === 'duplicate' &&
      error.key !== undefined &&
      baseIndexName(error.key) === 'arrival_entries_import_live'
    ) {
      const winner = await checkExisting();
      if (winner) return winner;
    }
    throw error;
  }
}

interface CandidateRow {
  serial: string;
  sku: string;
  itemId: string;
  cartonId: string;
}

/**
 * Menerima satu potongan baris impor (maks. 500 baris input) untuk entry `draft`.
 * Server menentukan `item_id` sendiri lewat `resolveSkus`. Idempoten per `chunkIndex`:
 * serial yang sudah ada di entry pada `chunkIndex` yang SAMA dihitung `accepted` tanpa ditulis ulang;
 * serial dari `chunkIndex` berbeda dihitung `duplicates` (baris pertama yang dipertahankan).
 */
export async function importRows(
  env: Env,
  user: UserContext,
  entryId: string,
  input: Omit<ImportArrivalRowsInput, 'id'>,
): Promise<ImportArrivalRowsOutput> {
  const entry = await env.DB.prepare(
    `SELECT id, number, status, brand_id, bu_id, arrived_on, po_number, note, file_name, row_count, created_by, updated_at FROM arrival_entries WHERE id = ? AND ${liveWhere()}`,
  )
    .bind(entryId)
    .first<DraftEntryRow>();
  if (!entry) throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
  assertArrivalBu(user, entry.bu_id.trim(), 'edit');
  if (entry.created_by.trim() !== user.email) {
    throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
  }
  if (entry.status.trim() !== 'draft') {
    throw appError('CONFLICT', 'Entry Barang Masuk sudah selesai diimpor');
  }

  // Server menentukan item_id sendiri lewat resolver yang sama dengan checkSkus.
  const checked = await resolveSkus(env, {
    brandId: entry.brand_id.trim(),
    buId: entry.bu_id.trim(),
    skus: input.rows.map((row) => row.sku),
    skuMap: input.skuMap,
  });
  const missingSkus = checked.filter((item) => item.status === 'missing' || !item.itemId);
  if (missingSkus.length > 0) {
    const names = missingSkus.map((item) => item.sku).join(', ');
    const message = `SKU belum memiliki tipe: ${names}`;
    throw appError('VALIDATION', message, { rows: message });
  }
  const resolvedByKey = new Map(
    checked.map((item) => [item.key, { itemId: item.itemId as string, cleanSku: item.sku }]),
  );

  // Ekspansi serial (termasuk serial2) dan deduplikasi di dalam potongan.
  let invalid = 0;
  let chunkDuplicates = 0;
  const seenInChunk = new Set<string>();
  const candidates: CandidateRow[] = [];

  const pushSerial = (raw: string, cleanSku: string, itemId: string, cartonId: string) => {
    const normalized = normalizeSerial(raw);
    if (serialProblem(normalized) !== null) {
      invalid += 1;
      return;
    }
    if (seenInChunk.has(normalized)) {
      chunkDuplicates += 1;
      return;
    }
    seenInChunk.add(normalized);
    candidates.push({ serial: normalized, sku: cleanSku, itemId, cartonId });
  };

  for (const row of input.rows) {
    const key = skuKeyOf(row.sku);
    const resolved = resolvedByKey.get(key);
    if (!resolved) {
      const clean = stripCountryCode(row.sku);
      throw appError('VALIDATION', `SKU belum memiliki tipe: ${clean}`, {
        rows: `SKU belum memiliki tipe: ${clean}`,
      });
    }
    const cartonId = row.cartonId.trim();
    pushSerial(row.serial, resolved.cleanSku, resolved.itemId, cartonId);
    if (row.serial2 !== undefined && row.serial2 !== '') {
      // Spasi kosong tanpa karakter kontrol dianggap tidak ada serial2; teks berisi karakter kontrol tetap invalid.
      const onlySpaces = row.serial2.trim() === '' && serialProblem(row.serial2) === 'empty';
      if (!onlySpaces) {
        pushSerial(row.serial2, resolved.cleanSku, resolved.itemId, cartonId);
      }
    }
  }

  if (candidates.length === 0) {
    return { accepted: 0, duplicates: chunkDuplicates, invalid };
  }

  return runCas(
    async () => {
      const fresh = await env.DB.prepare(
        `SELECT status FROM arrival_entries WHERE id = ? AND ${liveWhere()}`,
      )
        .bind(entryId)
        .first<{ status: string }>();
      if (!fresh) throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
      if (fresh.status.trim() !== 'draft') {
        throw appError('CONFLICT', 'Entry Barang Masuk sudah selesai diimpor');
      }

      const serials = candidates.map((c) => c.serial);
      const [existingRows, maxSeqRow] = await Promise.all([
        env.DB.prepare(
          `SELECT serial, chunk_index FROM arrival_rows WHERE entry_id = ? AND serial IN (${placeholders(serials.length)})`,
        )
          .bind(entryId, ...serials)
          .all<{ serial: string; chunk_index: number | string }>(),
        env.DB.prepare(
          'SELECT COALESCE(MAX(seq), 0) AS max_seq FROM arrival_rows WHERE entry_id = ?',
        )
          .bind(entryId)
          .first<{ max_seq: number | string }>(),
      ]);

      const existingMap = new Map(
        existingRows.results.map((r) => [r.serial, Number(r.chunk_index)]),
      );
      const readMaxSeq = Number(maxSeqRow?.max_seq ?? 0);
      let nextSeq = readMaxSeq;
      let accepted = 0;
      let duplicates = chunkDuplicates;
      const toInsert: Array<CandidateRow & { seq: number }> = [];

      for (const cand of candidates) {
        const existingChunk = existingMap.get(cand.serial);
        if (existingChunk !== undefined) {
          if (existingChunk === input.chunkIndex) accepted += 1;
          else duplicates += 1;
        } else {
          nextSeq += 1;
          toInsert.push({ ...cand, seq: nextSeq });
          accepted += 1;
        }
      }

      if (toInsert.length > 0) {
        const now = nowIso(env);
        const stmts: DbStatement[] = [
          // Kunci baris entry (FOR UPDATE) agar serentak dengan sweep/finish/potongan lain;
          // penjaga tanpa FROM luar selalu menghasilkan 1 baris sehingga draf yang sudah disapu
          // (0 baris pada FOR UPDATE) tetap memicu CAS_FAIL_SQL dan membatalkan batch.
          env.DB.prepare(
            `SELECT id FROM arrival_entries WHERE id = ? AND status = 'draft' AND ${liveWhere()} FOR UPDATE`,
          ).bind(entryId),
          env.DB.prepare(
            `SELECT CASE WHEN EXISTS (SELECT 1 FROM arrival_entries WHERE id = ? AND status = 'draft' AND ${liveWhere()}) AND COALESCE((SELECT MAX(seq) FROM arrival_rows WHERE entry_id = ?), 0) = ? THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok`,
          ).bind(entryId, entryId, readMaxSeq),
        ];
        for (let from = 0; from < toInsert.length; from += INSERT_ROWS_PER_STMT) {
          const slice = toInsert.slice(from, from + INSERT_ROWS_PER_STMT);
          const values = slice.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ');
          const binds: unknown[] = [];
          for (const item of slice) {
            binds.push(
              newId(),
              entryId,
              item.serial,
              item.sku,
              item.itemId,
              item.cartonId,
              item.seq,
              input.chunkIndex,
            );
          }
          stmts.push(
            env.DB.prepare(
              `INSERT INTO arrival_rows (id, entry_id, serial, sku, item_id, carton_id, seq, chunk_index) VALUES ${values}`,
            ).bind(...binds),
          );
        }
        stmts.push(
          env.DB.prepare(
            'UPDATE arrival_entries SET row_count = (SELECT COUNT(*) FROM arrival_rows WHERE entry_id = ?), updated_at = ?, updated_by = ? WHERE id = ?',
          ).bind(entryId, now, user.email, entryId),
        );
        try {
          await env.DB.batch(stmts);
        } catch (error) {
          if (
            error instanceof DbError &&
            error.kind === 'duplicate' &&
            error.key !== undefined &&
            baseIndexName(error.key) === 'arrival_rows_entry_serial'
          ) {
            // Potongan lain atau kiriman ulang serentak menyisipkan serial sama: muat ulang dan hitung ulang.
            throw new DbError('Ulangi penyisipan potongan impor', {
              errno: 1213,
              kind: 'deadlock',
              cause: error,
            });
          }
          throw error;
        }
      }

      return { accepted, duplicates, invalid };
    },
    'Potongan impor bentrok dengan permintaan lain, silakan coba ulang',
    5,
  );
}

/**
 * Menyelesaikan impor entry `draft` menjadi `active`, memesan nomor `BM/<kode BU>/<YYMM>-<NNNN>`
 * lewat penghitung CAS `counters`, dan mencatat audit `arrival.import`. Idempoten bila sudah `active`.
 */
export async function importFinish(
  env: Env,
  user: UserContext,
  entryId: string,
  input: Omit<ImportArrivalFinishInput, 'id'>,
): Promise<ArrivalDto> {
  await runCas(async () => {
    const entry = await env.DB.prepare(
      `SELECT id, number, status, brand_id, bu_id, arrived_on, po_number, note, file_name, row_count, created_by, updated_at FROM arrival_entries WHERE id = ? AND ${liveWhere()}`,
    )
      .bind(entryId)
      .first<DraftEntryRow>();
    if (!entry) throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
    assertArrivalBu(user, entry.bu_id.trim(), 'edit');
    if (entry.created_by.trim() !== user.email) {
      throw appError('NOT_FOUND', 'Entry Barang Masuk tidak ditemukan');
    }

    if (entry.status.trim() === 'active') {
      if (Number(entry.row_count) !== input.rowCount) {
        throw appError(
          'CONFLICT',
          `Jumlah baris tersimpan (${Number(entry.row_count)}) tidak cocok dengan yang dikirim (${input.rowCount})`,
        );
      }
      return;
    }

    const [skuGroupsRes, buRow] = await Promise.all([
      env.DB.prepare(
        'SELECT sku, item_id, COUNT(*) AS cnt FROM arrival_rows WHERE entry_id = ? GROUP BY sku, item_id',
      )
        .bind(entryId)
        .all<{ sku: string; item_id: string; cnt: number | string }>(),
      env.DB.prepare('SELECT code FROM business_units WHERE id = ?')
        .bind(entry.bu_id.trim())
        .first<{ code: string }>(),
    ]);
    let storedCount = 0;
    const itemBySkuKey = new Map<string, { sku: string; itemId: string }>();
    for (const group of skuGroupsRes.results) {
      storedCount += Number(group.cnt);
      const key = skuKeyOf(group.sku);
      const itemId = group.item_id.trim();
      const prev = itemBySkuKey.get(key);
      if (prev && prev.itemId !== itemId) {
        throw appError(
          'CONFLICT',
          `SKU ${prev.sku} tersimpan sebagai dua tipe karena pemetaan diubah di tengah impor; ulangi impor`,
        );
      }
      if (!prev) itemBySkuKey.set(key, { sku: group.sku.trim(), itemId });
    }
    if (storedCount !== input.rowCount) {
      throw appError(
        'CONFLICT',
        `Jumlah baris tersimpan (${storedCount}) tidak cocok dengan yang dikirim (${input.rowCount})`,
      );
    }
    assertValidRowCount(storedCount);
    if (!buRow) throw appError('NOT_FOUND', 'Business Unit tidak ditemukan');

    const nowMs = nowOf(env);
    const reserved = await reserveArrivalNumber(env, buRow.code.trim(), new Date(nowMs));
    const now = nextArrivalStamp(nowIso(env), entry.updated_at);

    await env.DB.batch([
      // Kunci baris entry (FOR UPDATE) lalu penjaga tanpa FROM luar (selalu 1 baris) agar draf yang
      // sudah disapu tetap memicu CAS_FAIL_SQL sebelum counter naik atau audit ditulis.
      env.DB.prepare(
        `SELECT id FROM arrival_entries WHERE id = ? AND status = 'draft' AND ${liveWhere()} FOR UPDATE`,
      ).bind(entryId),
      env.DB.prepare(
        `SELECT CASE WHEN EXISTS (SELECT 1 FROM arrival_entries WHERE id = ? AND status = 'draft' AND ${liveWhere()}) AND (SELECT COUNT(*) FROM arrival_rows WHERE entry_id = ?) = ? THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok`,
      ).bind(entryId, entryId, storedCount),
      ...reserved.statements,
      env.DB.prepare(
        "UPDATE arrival_entries SET status = 'active', number = ?, row_count = ?, updated_at = ?, updated_by = ? WHERE id = ?",
      ).bind(reserved.number, storedCount, now, user.email, entryId),
      arrivalAuditStmt(env.DB, {
        action: ARRIVAL_AUDIT.import,
        actor: user.email,
        targetId: entryId,
        target: reserved.number,
        ts: now,
        before: null,
        after: {
          number: reserved.number,
          arrivedOn: entry.arrived_on,
          poNumber: entry.po_number,
          brandId: entry.brand_id.trim(),
          buId: entry.bu_id.trim(),
          fileName: entry.file_name,
          rowCount: storedCount,
        },
      }),
    ]);
  }, 'Gagal menyelesaikan impor karena perubahan serentak, silakan coba lagi');

  return getArrival(env, user, entryId);
}
