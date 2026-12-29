import { createHash } from 'node:crypto';
import type { Db } from '@server/core/db';
import { type Env, nowOf } from '@server/core/env';
import { liveWhere } from '@server/core/soft-delete';
import {
  itemBusinessUnitsOf,
  manualBookDesignIdsOf,
  parseStrings,
  postelStickerIdsOf,
} from '@server/modules/item/repo';
import { parseQcFieldsJson } from '@server/modules/qcform/model';
import { loadItemInstructions, loadItemNeeds } from '@server/modules/sticker/instruction-repo';
import {
  loadInstructionContext,
  resolveInstructionViews,
  resolveNeedViews,
} from '@server/modules/sticker/instruction-service';
import { latestManualBookStickerIds } from '@server/modules/sticker/repo';
import type { ItemStickerNeedView } from '@shared/contract';
import {
  type CatalogFileDto,
  type CatalogItemDto,
  type CatalogLocationDto,
  type CatalogQcFormDto,
  type CatalogStickerDto,
  type CatalogStickerTypeDto,
  catalogFileIds,
  DESKTOP_CATALOG_VERSION,
  type DesktopCatalogDto,
} from '@shared/desktop-catalog';
import { type MatchItem, parseItemFilter } from '@shared/item-match';
import { validateQcFields } from '@shared/qc-form';
import { SERIAL_PROOF_LIMITS } from '@shared/serials';
import {
  type MatchSticker,
  type StickerRule,
  type StickerStatus,
  type StickerSystemKind,
  stickersForType,
} from '@shared/stickers';

/**
 * Penyusun katalog Tipe offline desktop (spek desktop §6.6, keputusan pemilik 2026-11-16): SEMUA item aktif dengan
 * `isCountryLock` yang punya minimal satu BU (tanpa saringan menurut penugasan BU: tanpa login tidak ada penugasan; item
 * tanpa BU dikecualikan karena tak terlihat di web, keputusan pemilik 2026-11-18) beserta instruksi penempelan stiker yang
 * diselesaikan di sini (`buildInstructionViews`, termasuk aturan `group` Manual Book/Postel), jenis dan stiker yang
 * dirujuk, dan daftar berkas gambar. Keluaran deterministik (urutan tetap, tanpa stempel waktu) agar ETag stabil.
 */

const IN_CHUNK = 500;

interface ItemRow {
  id: string;
  brand_id: string;
  brand: string;
  model: string;
  aliases: string;
  firmware: string;
  parallel_inject: number | string;
  serial_count: number | string;
  qc_form_id: string | null;
  proof_required: number | string;
  proof_min: number | string;
}

interface QcFormCatalogRow {
  id: string;
  name: string;
  version_id: string;
  version: number | string;
  fields_json: string;
}

interface StickerRow {
  id: string;
  type_id: string;
  name: string;
  alias: string;
  file_id: string;
  status: string;
}

interface TypeRow {
  id: string;
  name: string;
  rule: string;
  system_kind: string;
  item_filter: string;
}

const placeholders = (count: number): string => Array.from({ length: count }, () => '?').join(', ');

const toStatus = (value: string): StickerStatus => {
  const trimmed = value.trim();
  return trimmed === 'active' || trimmed === 'deprecated' ? trimmed : 'inactive';
};

const toRule = (value: string): StickerRule => {
  const trimmed = value.trim();
  return trimmed === 'none' || trimmed === 'group' ? trimmed : 'bu';
};

async function filesOf(db: Db, ids: readonly string[]): Promise<CatalogFileDto[]> {
  const result: CatalogFileDto[] = [];
  const unique = [...new Set(ids)];
  for (let from = 0; from < unique.length; from += IN_CHUNK) {
    const chunk = unique.slice(from, from + IN_CHUNK);
    const rows = await db
      .prepare(
        `SELECT id, mime, size FROM files WHERE id IN (${placeholders(chunk.length)}) AND status = 'active' AND (storage = 'local' OR drive_id <> '')`,
      )
      .bind(...chunk)
      .all<{ id: string; mime: string; size: number | string }>();
    for (const row of rows.results) {
      result.push({ id: row.id.trim(), mime: row.mime.trim(), size: Number(row.size) || 0 });
    }
  }
  return result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Form QC hidup dan aktif (versi terbaru) yang dipakai item katalog; urut id agar keluaran deterministik (ETag stabil).
 */
async function qcFormsOf(db: Db, ids: readonly string[]): Promise<CatalogQcFormDto[]> {
  const result: CatalogQcFormDto[] = [];
  const unique = [...new Set(ids)];
  for (let from = 0; from < unique.length; from += IN_CHUNK) {
    const chunk = unique.slice(from, from + IN_CHUNK);
    const rows = await db
      .prepare(
        `SELECT f.id, f.name, v.id AS version_id, v.version, v.fields_json FROM qc_forms f JOIN qc_form_versions v ON v.id = f.current_version_id AND v.form_id = f.id WHERE ${liveWhere('f')} AND f.status = 'active' AND f.id IN (${placeholders(chunk.length)})`,
      )
      .bind(...chunk)
      .all<QcFormCatalogRow>();
    for (const row of rows.results) {
      const fields = parseQcFieldsJson(row.fields_json);
      const version = Number(row.version);
      if (!Number.isInteger(version) || version < 1 || validateQcFields(fields) !== null) continue;
      result.push({
        id: row.id.trim(),
        name: row.name,
        versionId: row.version_id.trim(),
        version,
        fields,
      });
    }
  }
  return result.sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

interface RefRow {
  id: string;
  code: string;
  name: string;
}

const toRef = (row: RefRow): CatalogLocationDto => ({
  id: row.id.trim(),
  code: row.code.trim(),
  name: row.name,
});

/**
 * Katalog desktop hanya memuat stiker hidup: penempatan ke stiker/jenis terhapus tetap ada (rujukan tersimpan), tetapi
 * tak menghasilkan stiker; tandanya dibuang dan penanda dianggap tak terselesaikan.
 */
function withoutDeletedStickers<T extends ItemStickerNeedView>(target: T): T {
  const { targetDeleted: _targetDeleted, ...rest } = target;
  const resolved = target.resolved.filter((sticker) => sticker.deleted !== true);
  return (
    resolved.length === target.resolved.length
      ? rest
      : { ...rest, resolved, unresolved: resolved.length === 0 }
  ) as T;
}

export async function buildDesktopCatalog(env: Env): Promise<DesktopCatalogDto> {
  const db = env.DB;
  // Pilihan BU dan lokasi di form inject (keputusan pemilik 2026-11-18): semua yang aktif, tanpa saringan penugasan.
  const [buRows, locationRows] = await Promise.all([
    db
      .prepare(
        `SELECT id, code, name FROM business_units WHERE status = 'active' AND ${liveWhere()} ORDER BY code, id`,
      )
      .all<RefRow>(),
    db
      .prepare(
        `SELECT id, code, name FROM locations WHERE status = 'active' AND ${liveWhere()} ORDER BY code, id`,
      )
      .all<RefRow>(),
  ]);
  const itemRows = (
    await db
      .prepare(
        `SELECT i.id, i.brand_id, b.name AS brand, i.model, i.aliases, i.firmware, i.parallel_inject, i.serial_count, i.qc_form_id, i.proof_required, i.proof_min FROM items i JOIN brands b ON b.id = i.brand_id WHERE ${liveWhere('i')} AND i.is_country_lock = 'true' AND i.status = 'active' AND EXISTS (SELECT 1 FROM item_business_units ibu WHERE ibu.item_id = i.id) ORDER BY b.name, i.model, i.id`,
      )
      .all<ItemRow>()
  ).results;
  const itemIds = itemRows.map((row) => row.id.trim());
  const wantedFormIds = itemRows
    .map((row) => (row.qc_form_id ?? '').trim())
    .filter((id) => id !== '');
  // Pilihan BU di form inject: hanya BU hidup DAN aktif (sama dengan pemilih BU di web yang menyaring yang terhapus).
  const selectableBuIds = new Set(buRows.results.map((row) => row.id.trim()));

  const [
    typeRows,
    stickerRows,
    stickerBuRows,
    itemBus,
    instructions,
    needs,
    designIds,
    postelStickers,
    qcForms,
  ] = await Promise.all([
    db
      .prepare(
        `SELECT id, name, rule, system_kind, item_filter FROM sticker_types WHERE ${liveWhere()} ORDER BY name, id`,
      )
      .all<TypeRow>(),
    db
      .prepare(
        `SELECT s.id, s.type_id, s.name, s.alias, s.file_id, s.status FROM stickers s JOIN sticker_types t ON t.id = s.type_id WHERE ${liveWhere('s')} AND ${liveWhere('t')} ORDER BY s.name, s.id`,
      )
      .all<StickerRow>(),
    db
      .prepare('SELECT sticker_id, bu_id FROM sticker_business_units')
      .all<{ sticker_id: string; bu_id: string }>(),
    itemBusinessUnitsOf(db, itemIds),
    loadItemInstructions(db, itemIds),
    loadItemNeeds(db, itemIds),
    manualBookDesignIdsOf(db, itemIds),
    postelStickerIdsOf(db, itemIds),
    qcFormsOf(db, wantedFormIds),
  ]);
  const activeFormIds = new Set(qcForms.map((form) => form.id));
  const latestManualBook = await latestManualBookStickerIds(db, [...designIds.values()]);

  const buIdsOfSticker = new Map<string, string[]>();
  for (const row of stickerBuRows.results) {
    const list = buIdsOfSticker.get(row.sticker_id.trim()) ?? [];
    list.push(row.bu_id.trim());
    buIdsOfSticker.set(row.sticker_id.trim(), list);
  }
  const matchStickers: MatchSticker[] = stickerRows.results.map((row) => ({
    id: row.id.trim(),
    typeId: row.type_id.trim(),
    status: toStatus(row.status),
    buIds: buIdsOfSticker.get(row.id.trim()) ?? [],
  }));
  const types = typeRows.results.map((row) => ({
    id: row.id.trim(),
    name: row.name,
    rule: toRule(row.rule),
    systemKind: row.system_kind.trim() as StickerSystemKind,
    itemFilter: parseItemFilter(row.item_filter),
  }));

  /** Stiker yang berlaku bagi item: gabungan `stickersForType` atas semua jenis (aturan `group` menurut jenis sistem). */
  const applicableTo = (itemId: string, buIds: readonly string[], match: MatchItem): string[] => {
    const designId = designIds.get(itemId) ?? '';
    const latest = designId === '' ? undefined : latestManualBook.get(designId);
    const postel = postelStickers.get(itemId);
    const found = new Set<string>();
    for (const type of types) {
      const group =
        type.rule !== 'group'
          ? new Set<string>()
          : type.systemKind === 'manual_book'
            ? new Set(latest === undefined ? [] : [latest])
            : type.systemKind === 'postel'
              ? new Set(postel === undefined ? [] : [postel])
              : new Set<string>();
      for (const sticker of stickersForType(type, matchStickers, buIds, group, match)) {
        found.add(sticker.id);
      }
    }
    // Urutan = urutan nama stiker (daftar `stickerRows` sudah terurut).
    return matchStickers.filter((sticker) => found.has(sticker.id)).map((sticker) => sticker.id);
  };

  // Instruksi SEMUA item diterjemahkan dari satu pemuatan bersama (bukan satu transaksi + beberapa kueri per item).
  const instructionContext = await loadInstructionContext(
    env,
    itemRows.map((row) => ({
      itemId: row.id.trim(),
      photos: instructions.get(row.id.trim()) ?? [],
      needs: needs.get(row.id.trim()) ?? [],
    })),
  );
  const items: CatalogItemDto[] = itemRows.map((row): CatalogItemDto => {
    const id = row.id.trim();
    // `businessUnits` = pilihan/batas BU pada form inject: hanya BU hidup dan aktif. Aturan stiker dan instruksi memakai
    // SEMUA BU item (aktif, nonaktif, maupun terhapus), persis seperti `items.get` di web (`itemBusinessUnitsOf` tanpa
    // saringan), jadi katalog desktop dan detail item web memberi hasil yang sama (keputusan pemilik 2026-11-24).
    const itemBusinessUnits = itemBus.get(id) ?? [];
    const businessUnits = itemBusinessUnits.filter((unit) => selectableBuIds.has(unit.id));
    const buIds = itemBusinessUnits.map((unit) => unit.id);
    const rawFormId = (row.qc_form_id ?? '').trim();
    const qcFormId = rawFormId !== '' && activeFormIds.has(rawFormId) ? rawFormId : undefined;
    const rawProofMin = Math.trunc(Number(row.proof_min));
    const proofMin = Math.min(
      SERIAL_PROOF_LIMITS.perEntryMax,
      Math.max(1, Number.isFinite(rawProofMin) ? rawProofMin : 1),
    );
    return {
      id,
      brand: row.brand,
      brandId: row.brand_id.trim(),
      model: row.model.trim(),
      aliases: parseStrings(row.aliases),
      firmware: row.firmware.trim(),
      parallelInject: Number(row.parallel_inject) === 1,
      serialCount: Number(row.serial_count) === 2 ? 2 : 1,
      ...(qcFormId !== undefined ? { qcFormId } : {}),
      proofRequired: Number(row.proof_required) === 1,
      proofMin,
      businessUnits,
      stickerIds: applicableTo(id, buIds, {
        brand: row.brand,
        model: row.model.trim(),
        aliases: parseStrings(row.aliases),
        firmware: row.firmware.trim(),
      }),
      stickerPhotos: resolveInstructionViews(
        instructionContext,
        id,
        buIds,
        instructions.get(id) ?? [],
      ).map((photo) => ({ ...photo, marks: photo.marks.map(withoutDeletedStickers) })),
      // Hanya dikirim bila ada, agar ETag katalog item lain tak berubah.
      ...(needs.has(id)
        ? {
            stickerNeeds: resolveNeedViews(instructionContext, id, buIds, needs.get(id) ?? []).map(
              withoutDeletedStickers,
            ),
          }
        : {}),
    };
  });

  // Stiker yang dirujuk: berlaku bagi minimal satu item atau terselesaikan pada sebuah penanda.
  const referenced = new Set<string>();
  for (const item of items) {
    for (const id of item.stickerIds) referenced.add(id);
    for (const target of [
      ...item.stickerPhotos.flatMap((photo) => photo.marks),
      ...(item.stickerNeeds ?? []),
    ]) {
      for (const sticker of target.resolved) referenced.add(sticker.id);
    }
  }
  const fileIdWanted = new Set<string>();
  for (const item of items) for (const photo of item.stickerPhotos) fileIdWanted.add(photo.guideId);
  for (const row of stickerRows.results) {
    if (referenced.has(row.id.trim()) && row.file_id.trim() !== '') {
      fileIdWanted.add(row.file_id.trim());
    }
  }
  const files = await filesOf(db, [...fileIdWanted]);
  const present = new Set(files.map((file) => file.id));

  const stickers: CatalogStickerDto[] = stickerRows.results
    .filter((row) => referenced.has(row.id.trim()))
    .map((row) => ({
      id: row.id.trim(),
      typeId: row.type_id.trim(),
      name: row.name,
      alias: row.alias,
      fileId: present.has(row.file_id.trim()) ? row.file_id.trim() : null,
      status: toStatus(row.status),
    }));
  const typeIds = new Set(stickers.map((sticker) => sticker.typeId));
  const stickerTypes: CatalogStickerTypeDto[] = types
    .filter((type) => typeIds.has(type.id))
    .map((type) => ({
      id: type.id,
      name: type.name,
      rule: type.rule,
      systemKind: type.systemKind,
    }));

  return {
    version: DESKTOP_CATALOG_VERSION,
    items,
    businessUnits: buRows.results.map(toRef),
    locations: locationRows.results.map(toRef),
    qcForms,
    stickerTypes,
    stickers,
    files,
  };
}

export interface ServedCatalog {
  json: string;
  etag: string;
  /** Id berkas yang boleh diunduh lewat rute berkas (yang dirujuk katalog DAN ada di `files`). */
  fileIds: ReadonlySet<string>;
}

/** Katalog yang sama dipakai ulang sebentar: satu desktop mengunduh banyak berkas berturut-turut. */
export const CATALOG_TTL_MS = 30_000;

let cache = new WeakMap<Db, { at: number; pending: Promise<ServedCatalog> }>();

/** Hanya tes: koneksi DB tes dipakai bersama banyak tes (dan jam terkendali selalu mulai dari waktu yang sama). */
export function resetDesktopCatalogCache(): void {
  cache = new WeakMap();
}

/**
 * Katalog siap saji, di-memo per koneksi DB selama `CATALOG_TTL_MS` (permintaan serentak berbagi satu pembangunan;
 * galat tidak di-memo). ETag = sha256 isi JSON.
 */
export function getServedCatalog(env: Env): Promise<ServedCatalog> {
  const now = nowOf(env);
  const known = cache.get(env.DB);
  if (known && now - known.at < CATALOG_TTL_MS && now >= known.at) return known.pending;
  const pending = buildDesktopCatalog(env).then((catalog): ServedCatalog => {
    const json = JSON.stringify(catalog);
    const present = new Set(catalog.files.map((file) => file.id));
    return {
      json,
      etag: createHash('sha256').update(json).digest('hex'),
      fileIds: new Set([...catalogFileIds(catalog)].filter((id) => present.has(id))),
    };
  });
  const entry = { at: now, pending };
  cache.set(env.DB, entry);
  pending.catch(() => {
    if (cache.get(env.DB) === entry) cache.delete(env.DB);
  });
  return pending;
}
