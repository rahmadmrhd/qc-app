import type { Db, DbStatement, Preparer } from '@server/core/db';
import { newId } from '@server/core/id';
import { liveWhere } from '@server/core/soft-delete';
import type {
  ItemStickerMarkDto,
  ItemStickerNeedInput,
  ItemStickerPhotoInput,
  PhotoRotation,
} from '@shared/contract';
import { isEmptyItemFilter, parseItemFilter } from '@shared/item-match';
import { type RestrictedType, typeItemFilterSql } from './item-filter-sql';

/** Foto instruksi tersimpan: urutan (`position`), label BU (`buIds` & `buId` pertama), rotasi, dan penanda berurutan. */
export interface StoredPhoto {
  guideId: string;
  caption: string;
  buId: string | null;
  buIds?: string[];
  rotation: PhotoRotation;
  position: number;
  marks: ItemStickerMarkDto[];
}

interface PhotoRow {
  item_id: string;
  guide_id: string;
  caption: string;
  bu_id: string;
  bu_ids: string;
  rotation: number | string;
  position: number | string;
}

function parseBuIds(rawIds: string, legacyId: string): string[] {
  if (rawIds !== '') {
    try {
      const parsed: unknown = JSON.parse(rawIds);
      if (Array.isArray(parsed)) {
        return parsed.filter((item): item is string => typeof item === 'string' && item !== '');
      }
    } catch {
      // Abaikan JSON rusak dan jatuh ke `bu_id` tunggal.
    }
  }
  return legacyId === '' ? [] : [legacyId];
}

function normalizeRotation(value: unknown): PhotoRotation {
  const n = Number(value);
  return n === 90 || n === 180 || n === 270 ? n : 0;
}

interface MarkRow {
  item_id: string;
  guide_id: string;
  x: number | string;
  y: number | string;
  sticker_id: string;
  type_id: string;
  note: string;
}

function placeholders(count: number): string {
  return Array.from({ length: count }, () => '?').join(', ');
}

/** Nilai kolom `sticker_id`, `type_id` dari sasaran penanda atau stiker tanpa foto. */
function targetColumns(target: ItemStickerMarkDto['target']): [string, string] {
  return target.kind === 'sticker' ? [target.stickerId, ''] : ['', target.typeId];
}

function targetOfRow(row: { sticker_id: string; type_id: string }): ItemStickerMarkDto['target'] {
  return row.sticker_id !== ''
    ? { kind: 'sticker', stickerId: row.sticker_id }
    : { kind: 'type', typeId: row.type_id };
}

/**
 * Sasaran instruksi sebuah item = penanda pada foto DAN stiker tanpa foto. Semua turunan ("punya instruksi", filter
 * daftar) membaca gabungan ini agar keduanya tak pernah bercabang.
 */
const TARGETS_SQL =
  '(SELECT item_id, sticker_id, type_id FROM item_sticker_marks UNION ALL SELECT item_id, sticker_id, type_id FROM item_sticker_needs)';

/** Ganti SELURUH stiker tanpa foto satu item, di dalam `batch()` penyimpanan item. `fresh` seperti di bawah. */
export function replaceItemNeedStmts(
  db: Preparer,
  itemId: string,
  needs: readonly ItemStickerNeedInput[],
  fresh: boolean,
): DbStatement[] {
  const statements: DbStatement[] = fresh
    ? []
    : [db.prepare('DELETE FROM item_sticker_needs WHERE item_id = ?').bind(itemId)];
  if (needs.length === 0) return statements;
  statements.push(
    db
      .prepare(
        `INSERT INTO item_sticker_needs (id, item_id, sticker_id, type_id, note, seq) VALUES ${needs.map(() => '(?, ?, ?, ?, ?, ?)').join(', ')}`,
      )
      .bind(
        ...needs.flatMap((need, index) => [
          newId(),
          itemId,
          ...targetColumns(need.target),
          need.note,
          index,
        ]),
      ),
  );
  return statements;
}

/** Stiker tanpa foto beberapa item, berurutan. Item tanpa entri tidak ada di peta. */
export async function loadItemNeeds(
  db: Db,
  itemIds: readonly string[],
): Promise<Map<string, ItemStickerNeedInput[]>> {
  const result = new Map<string, ItemStickerNeedInput[]>();
  if (itemIds.length === 0) return result;
  const rows = await db
    .prepare(
      `SELECT item_id, sticker_id, type_id, note FROM item_sticker_needs WHERE item_id IN (${placeholders(itemIds.length)}) ORDER BY item_id, seq`,
    )
    .bind(...itemIds)
    .all<{ item_id: string; sticker_id: string; type_id: string; note: string }>();
  for (const row of rows.results) {
    const list = result.get(row.item_id) ?? [];
    list.push({ target: targetOfRow(row), note: row.note });
    result.set(row.item_id, list);
  }
  return result;
}

/**
 * Pernyataan untuk mengganti SELURUH instruksi satu item (dijalankan di dalam `batch()` penyimpanan item): hapus
 * semua foto item (penanda ikut terhapus lewat kunci asing), lalu sisipkan foto dan penanda. `position` foto dan
 * penanda dari urutan larik. Batas jumlah/nilai dijaga validator, bukan di sini.
 *
 * `fresh` = item BARU: `DELETE` dilewati (pola `replaceItemBusinessUnitsStmts`), karena `DELETE` pada id yang belum
 * punya baris memasang kunci gap (REPEATABLE READ) yang dapat membuat deadlock pada pembuatan serentak. Item yang
 * sudah ada SELALU memakai `fresh = false`: `DELETE` berjalan lebih dulu sehingga dua penyimpan serentak dengan
 * versi sama berakhir di CAS `UPDATE items` (412 usang), bukan di duplikat PK `(item_id, guide_id)` foto.
 */
export function replaceItemInstructionStmts(
  db: Preparer,
  itemId: string,
  photos: readonly ItemStickerPhotoInput[],
  fresh: boolean,
): DbStatement[] {
  const statements: DbStatement[] = fresh
    ? []
    : [db.prepare('DELETE FROM item_sticker_photos WHERE item_id = ?').bind(itemId)];
  if (photos.length === 0) return statements;
  statements.push(
    db
      .prepare(
        `INSERT INTO item_sticker_photos (item_id, guide_id, caption, bu_id, bu_ids, rotation, \`position\`) VALUES ${photos.map(() => '(?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
      )
      .bind(
        ...photos.flatMap((photo, index) => {
          const buIds = photo.buIds ?? (photo.buId ? [photo.buId] : []);
          return [
            itemId,
            photo.guideId,
            photo.caption,
            buIds[0] ?? '',
            JSON.stringify(buIds),
            photo.rotation ?? 0,
            index,
          ];
        }),
      ),
  );
  const marks = photos.flatMap((photo) =>
    photo.marks.map((mark, index) => ({ guideId: photo.guideId, index, mark })),
  );
  if (marks.length > 0) {
    statements.push(
      db
        .prepare(
          `INSERT INTO item_sticker_marks (item_id, guide_id, \`position\`, x, y, sticker_id, type_id, note) VALUES ${marks.map(() => '(?, ?, ?, ?, ?, ?, ?, ?)').join(', ')}`,
        )
        .bind(
          ...marks.flatMap(({ guideId, index, mark }) => [
            itemId,
            guideId,
            index,
            mark.x,
            mark.y,
            ...targetColumns(mark.target),
            mark.note,
          ]),
        ),
    );
  }
  return statements;
}

/** Memuat instruksi beberapa item sekaligus: foto berurutan `position` dengan penandanya berurutan. Item tanpa foto tidak ada di peta. */
export async function loadItemInstructions(
  db: Db,
  itemIds: readonly string[],
): Promise<Map<string, StoredPhoto[]>> {
  const result = new Map<string, StoredPhoto[]>();
  if (itemIds.length === 0) return result;
  const marks = new Map<string, ItemStickerMarkDto[]>();
  const [photoRows, markRows] = await Promise.all([
    db
      .prepare(
        `SELECT item_id, guide_id, caption, bu_id, bu_ids, rotation, \`position\` FROM item_sticker_photos WHERE item_id IN (${placeholders(itemIds.length)}) ORDER BY item_id, \`position\``,
      )
      .bind(...itemIds)
      .all<PhotoRow>(),
    db
      .prepare(
        `SELECT item_id, guide_id, x, y, sticker_id, type_id, note FROM item_sticker_marks WHERE item_id IN (${placeholders(itemIds.length)}) ORDER BY item_id, guide_id, \`position\``,
      )
      .bind(...itemIds)
      .all<MarkRow>(),
  ]);
  for (const row of markRows.results) {
    const key = JSON.stringify([row.item_id, row.guide_id]);
    const list = marks.get(key) ?? [];
    list.push({
      x: Number(row.x),
      y: Number(row.y),
      target: targetOfRow(row),
      note: row.note,
    });
    marks.set(key, list);
  }
  for (const row of photoRows.results) {
    const buIds = parseBuIds(row.bu_ids, row.bu_id);
    const list = result.get(row.item_id) ?? [];
    list.push({
      guideId: row.guide_id,
      caption: row.caption,
      buId: buIds[0] ?? null,
      buIds,
      rotation: normalizeRotation(row.rotation),
      position: Number(row.position),
      marks: marks.get(JSON.stringify([row.item_id, row.guide_id])) ?? [],
    });
    result.set(row.item_id, list);
  }
  return result;
}

/**
 * Penanda yang menghitung sebagai instruksi (alias tabel penanda `alias`): sasarannya, stiker atau jenis, masih HIDUP.
 * Penanda ke stiker/jenis terhapus tetap tersimpan dan tampil (bertanda "Terhapus"), tetapi tak dihitung (soft delete
 * spek §5 butir 9: turunan dihitung dari record hidup saja). Satu definisi untuk `hasInstructions` dan filter daftar.
 */
function liveMarkSql(alias: string): string {
  return `NOT EXISTS (SELECT 1 FROM stickers ls WHERE ls.id = ${alias}.sticker_id AND ls.deleted_at <> '') AND NOT EXISTS (SELECT 1 FROM sticker_types lt WHERE lt.id = ${alias}.type_id AND lt.deleted_at <> '')`;
}

/**
 * Item yang punya instruksi: minimal satu penanda atau stiker tanpa foto dengan sasaran hidup (foto tanpa penanda dan
 * sasaran ke stiker/jenis terhapus tidak dihitung).
 */
export async function hasInstructionsOf(db: Db, itemIds: readonly string[]): Promise<Set<string>> {
  if (itemIds.length === 0) return new Set();
  const rows = await db
    .prepare(
      `SELECT DISTINCT m.item_id FROM ${TARGETS_SQL} m WHERE m.item_id IN (${placeholders(itemIds.length)}) AND ${liveMarkSql('m')}`,
    )
    .bind(...itemIds)
    .all<{ item_id: string }>();
  return new Set(rows.results.map((row) => row.item_id));
}

/**
 * Jenis (hidup, bukan `group`) yang dibatasi tipe item (aturan stiker per tipe, 2026-12-13): dasar cermin SQL filter
 * stiker pada daftar item. Tanpa jenis berbatas = daftar kosong dan SQL filter tak berubah.
 */
export async function loadRestrictedTypes(db: Preparer): Promise<RestrictedType[]> {
  const rows = await db
    .prepare(
      `SELECT id, item_filter FROM sticker_types WHERE ${liveWhere()} AND rule <> 'group' AND item_filter <> ''`,
    )
    .all<{ id: string; item_filter: string }>();
  const restricted: RestrictedType[] = [];
  for (const row of rows.results) {
    const filter = parseItemFilter(row.item_filter);
    if (filter && !isEmptyItemFilter(filter)) restricted.push({ id: row.id.trim(), filter });
  }
  return restricted;
}

/** Filter instruksi stiker pada daftar item (`items.list`). */
export interface InstructionFilter {
  instruction?: 'none';
  stickerId?: string;
  typeId?: string;
  /** Beberapa jenis (salah satu cocok); menang atas `typeId`. */
  typeIds?: readonly string[];
  stickerMode?: 'has' | 'missing';
}

/**
 * Syarat `WHERE` untuk filter instruksi pada daftar item (alias tabel item `i`), dengan nilai yang harus di-bind
 * berurutan. Pencocokan jenis -> stiker DICERMINKAN dari `stickersForType` (`shared/stickers.ts`; satu definisi
 * dengan tampilan detail, dijaga tes kesepakatan): stiker `active` berjenis itu; aturan jenis `none` = semua,
 * `group` = menurut jenis sistemnya: Manual Book (tahap 4a) hanya stiker versi TERBARU konfigurasi QR item
 * (`items.manual_book_design_id`), Postel (tahap 4b) hanya stiker MILIK catatan Postel item
 * (`postels.sticker_id`, satu per catatan); jenis `group` tanpa jenis sistem tak pernah cocok; selain itu hanya yang tertaut
 * ke minimal satu BU item (`item_business_units`); status jenis tak berpengaruh.
 *
 * - Di bawah ini "penanda" mencakup juga stiker tanpa foto (`TARGETS_SQL`).
 * - `instruction: 'none'`: item tanpa satu pun penanda bersasaran hidup (foto tanpa penanda dan penanda ke stiker/jenis
 *   terhapus tidak dihitung; sama dengan `hasInstructionsOf`).
 * - `stickerId`: "memakai" = penanda langsung ke stiker itu (apa pun statusnya/BU-nya), atau penanda jenis yang
 *   menurut aturan di atas menghasilkan stiker itu bagi item.
 * - `typeId`: "memakai" = penanda jenis itu, atau penanda langsung ke stiker berjenis itu.
 * - ATURAN SASARAN TERHAPUS (satu untuk semua filter): hanya penanda ber-sasaran HIDUP (`liveMarkSql`) yang ikut
 *   dihitung, di `hasInstructions`, `instruction: 'none'`, DAN kedua filter di atas (mode `has` maupun `missing`).
 *   Penanda langsung ke stiker terhapus, atau penanda ke jenis terhapus, dianggap tak ada: ia tak membuat item
 *   "memakai" stiker/jenis itu (juga pada jalur `typeId` lewat stikernya, yang sudah menyaring `s.deleted_at`), walau
 *   penandanya tetap tersimpan dan tampil di detail bertanda "Terhapus". Sasaran grup (stiker Manual Book/Postel)
 *   hanya diturunkan dari konfigurasi QR/catatan Postel yang HIDUP (`liveWhere`). Tes kesepakatan:
 *   `item/instruction-list.test.ts` ("sasaran terhapus").
 * - `stickerMode: 'missing'` (bawaan `has`) = kebalikan "memakai"; BU terlihat tetap dijaga pemanggil.
 */
export function instructionFilterSql(
  filter: InstructionFilter,
  restricted: readonly RestrictedType[] = [],
): {
  clauses: string[];
  binds: unknown[];
} {
  const clauses: string[] = [];
  const binds: unknown[] = [];
  if (filter.instruction === 'none') {
    clauses.push(
      `NOT EXISTS (SELECT 1 FROM ${TARGETS_SQL} m0 WHERE m0.item_id = i.id AND ${liveMarkSql('m0')})`,
    );
  }
  const negate = filter.stickerMode === 'missing' ? 'NOT ' : '';
  // Aturan stiker per tipe: jenis berbatas hanya menghasilkan stiker bagi item yang memenuhi filternya (cermin `stickersForType`).
  const restrictedSql = typeItemFilterSql(restricted, 't.id', 'i');
  if (filter.stickerId !== undefined) {
    clauses.push(
      `${negate}EXISTS (SELECT 1 FROM ${TARGETS_SQL} m WHERE m.item_id = i.id AND ${liveMarkSql('m')} AND (m.sticker_id = ? OR (m.type_id <> '' AND EXISTS (SELECT 1 FROM stickers s JOIN sticker_types t ON t.id = s.type_id WHERE s.id = ? AND s.type_id = m.type_id AND s.status = 'active' AND s.deleted_at = '' AND t.deleted_at = '' AND ${restrictedSql.sql} AND (t.rule = 'none' OR (t.rule = 'group' AND ((t.system_kind = 'manual_book' AND s.id = (SELECT mv.sticker_id FROM manual_book_versions mv JOIN qr_designs dd ON dd.id = mv.design_id AND ${liveWhere('dd')} WHERE mv.design_id = i.manual_book_design_id ORDER BY mv.version DESC LIMIT 1)) OR (t.system_kind = 'postel' AND s.id = (SELECT pp.sticker_id FROM postels pp WHERE pp.id = i.postel_id AND ${liveWhere('pp')})))) OR (t.rule NOT IN ('none', 'group') AND EXISTS (SELECT 1 FROM sticker_business_units sb JOIN item_business_units ib ON ib.bu_id = sb.bu_id WHERE sb.sticker_id = s.id AND ib.item_id = i.id)))))))`,
    );
    binds.push(filter.stickerId, filter.stickerId, ...restrictedSql.binds);
  } else if (filter.typeIds !== undefined || filter.typeId !== undefined) {
    const typeIds = filter.typeIds ?? [filter.typeId as string];
    const marks = typeIds.map(() => '?').join(', ');
    clauses.push(
      `${negate}EXISTS (SELECT 1 FROM ${TARGETS_SQL} m WHERE m.item_id = i.id AND ${liveMarkSql('m')} AND (m.type_id IN (${marks}) OR (m.sticker_id <> '' AND EXISTS (SELECT 1 FROM stickers s2 WHERE s2.id = m.sticker_id AND s2.type_id IN (${marks}) AND s2.deleted_at = ''))))`,
    );
    binds.push(...typeIds, ...typeIds);
  }
  return { clauses, binds };
}
