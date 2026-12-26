// Katalog Tipe offline untuk aplikasi desktop (Country Lock; spek desktop §6.6, keputusan pemilik 2026-11-16).
// Potret utuh item `isCountryLock` aktif beserta instruksi penempelan stiker yang SUDAH diselesaikan server
// (`ItemStickerPhotoDto.resolved`): desktop menyimpan hasilnya apa adanya, tanpa menghitung ulang aturan jenis→stiker.
// Murni (tanpa API runtime/DOM): dipakai server (penyusun), desktop (pemvalidasi cache), dan web (tampilan).

import type { BusinessUnitRefDto, ItemStickerNeedView, ItemStickerPhotoDto } from './contract';
import { BRAND_ID_MAX, FIRMWARE_CODE_MAX } from './countrylock-bundle';
import { QC_FORM_LIMITS, type QcFieldType, type QcFormField, validateQcFields } from './qc-form';
import { SERIAL_PROOF_LIMITS } from './serials';
import {
  INSTRUCTION_LIMITS,
  type StickerRule,
  type StickerStatus,
  type StickerSystemKind,
} from './stickers';

export const DESKTOP_CATALOG_VERSION = 1;

/** Id berkas aman dipakai sebagai nama berkas/jalur URL: tanpa pemisah jalur, titik, atau karakter kontrol. */
export const CATALOG_FILE_ID = /^[A-Za-z0-9_-]{1,100}$/;

/** Berkas gambar katalog (gambar pustaka instruksi dan gambar stiker): `size` memverifikasi unduhan. */
export interface CatalogFileDto {
  id: string;
  mime: string;
  size: number;
}

export interface CatalogStickerTypeDto {
  id: string;
  name: string;
  rule: StickerRule;
  systemKind: StickerSystemKind;
}

export interface CatalogStickerDto {
  id: string;
  typeId: string;
  name: string;
  alias: string;
  /** Id berkas gambar stiker (ada di `files` bila terunduh), atau `null`. */
  fileId: string | null;
  status: StickerStatus;
}

export interface CatalogItemDto {
  id: string;
  brand: string;
  model: string;
  aliases: string[];
  /**
   * Kode firmware Country Lock (daftar dinamis `cl_firmwares`; '' = belum diisi). Server yang belum mengenal field ini tidak
   * mengirimnya: pembaca memperlakukan tak ada sebagai ''.
   */
  firmware?: string;
  /**
   * Jumlah nomor serial per unit (2 = tipe berpasangan). Opsional: server lama tidak mengirimnya; pembaca memperlakukan
   * tak ada sebagai 1.
   */
  serialCount?: 1 | 2;
  /**
   * Id Merk item (`brands.id`; kunci profil pengaturan Country Lock di desktop). Opsional: server lama tidak mengirimnya
   * dan pembaca lama mengabaikannya.
   */
  brandId?: string;
  /** Tipe boleh di-inject paralel (Multi-Device). Opsional: server lama tidak mengirimnya (dibaca false). */
  parallelInject?: boolean;
  /**
   * Id Form QC aktif milik item (merujuk `qcForms[].id`). Opsional: server lama tidak mengirimnya, dan item tanpa
   * form aktif tidak memilikinya.
   */
  qcFormId?: string;
  /** Tipe wajib foto bukti QC (opsional: server lama tidak mengirimnya, dibaca false). */
  proofRequired?: boolean;
  /** Jumlah minimum foto bukti QC (1..5; opsional: server lama tidak mengirimnya, dibaca 1). */
  proofMin?: number;
  businessUnits: BusinessUnitRefDto[];
  /** Stiker yang berlaku bagi item menurut aturan jenis (stiker aktif; urut nama), sudah diselesaikan server. */
  stickerIds: string[];
  stickerPhotos: ItemStickerPhotoDto[];
  /** Stiker yang dibutuhkan tanpa foto. Opsional: hanya ada bila terisi; aplikasi lama mengabaikannya. */
  stickerNeeds?: ItemStickerNeedView[];
}

/** Lokasi aktif untuk pilihan di form inject (sama dengan `serials.locationOptions`: semua lokasi aktif). */
export interface CatalogLocationDto {
  id: string;
  code: string;
  name: string;
}

/** Definisi Form QC (versi terbaru dari form hidup dan aktif) untuk pencatatan offline di desktop. */
export interface CatalogQcFormDto {
  id: string;
  name: string;
  versionId: string;
  version: number;
  fields: QcFormField[];
}

export interface DesktopCatalogDto {
  version: typeof DESKTOP_CATALOG_VERSION;
  items: CatalogItemDto[];
  /**
   * BU aktif dan lokasi aktif untuk form inject desktop (keputusan pemilik 2026-11-18: dipilih saat inject dan dicatat
   * bersama serial, tersedia offline seperti Tipe). Opsional agar server lama dan cache lama tetap terbaca: tak ada =
   * belum tersinkron.
   */
  businessUnits?: BusinessUnitRefDto[];
  locations?: CatalogLocationDto[];
  /**
   * Definisi Form QC hidup dan aktif (versi terbaru) yang dipakai item katalog. Opsional agar server lama dan cache
   * lama tetap terbaca.
   */
  qcForms?: CatalogQcFormDto[];
  stickerTypes: CatalogStickerTypeDto[];
  stickers: CatalogStickerDto[];
  /** Semua berkas yang dirujuk katalog (hanya ini yang boleh diunduh lewat rute berkas). */
  files: CatalogFileDto[];
}

/** Batas pemeriksaan bentuk (melindungi cache dari respons salah isi/terlalu besar). */
export const CATALOG_LIMITS = {
  items: 5000,
  stickers: 5000,
  files: 20000,
  /** BU dan lokasi aktif (jauh di bawah ini dalam praktik). */
  targets: 1000,
  /** Definisi Form QC aktif yang dipakai item katalog (sejajar items; ukuran total dijaga batas byte). */
  qcForms: 5000,
} as const;

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isString = (value: unknown): value is string => typeof value === 'string';

const isArrayOf = (value: unknown, limit: number, check: (entry: unknown) => boolean): boolean =>
  Array.isArray(value) && value.length <= limit && value.every(check);

function validFile(entry: unknown): boolean {
  return (
    isObject(entry) &&
    isString(entry.id) &&
    CATALOG_FILE_ID.test(entry.id) &&
    isString(entry.mime) &&
    entry.mime.length <= 100 &&
    typeof entry.size === 'number' &&
    Number.isInteger(entry.size) &&
    entry.size >= 0
  );
}

function validSticker(entry: unknown): boolean {
  return (
    isObject(entry) &&
    isString(entry.id) &&
    isString(entry.typeId) &&
    isString(entry.name) &&
    isString(entry.alias) &&
    (entry.fileId === null || (isString(entry.fileId) && CATALOG_FILE_ID.test(entry.fileId))) &&
    (entry.status === 'active' || entry.status === 'inactive' || entry.status === 'deprecated')
  );
}

function validType(entry: unknown): boolean {
  return (
    isObject(entry) &&
    isString(entry.id) &&
    isString(entry.name) &&
    (entry.rule === 'bu' || entry.rule === 'none' || entry.rule === 'group') &&
    isString(entry.systemKind)
  );
}

function validPhoto(entry: unknown): boolean {
  return (
    isObject(entry) &&
    isString(entry.guideId) &&
    CATALOG_FILE_ID.test(entry.guideId) &&
    isString(entry.guideName) &&
    typeof entry.width === 'number' &&
    typeof entry.height === 'number' &&
    isString(entry.caption) &&
    Array.isArray(entry.marks)
  );
}

function validRef(entry: unknown): boolean {
  return (
    isObject(entry) &&
    isString(entry.id) &&
    entry.id !== '' &&
    isString(entry.code) &&
    isString(entry.name)
  );
}

const QC_FIELD_TYPES: ReadonlySet<string> = new Set<QcFieldType>([
  'section',
  'text',
  'textarea',
  'number',
  'select',
  'multi',
  'passfail',
  'date',
]);

function validQcField(entry: unknown): boolean {
  return (
    isObject(entry) &&
    isString(entry.key) &&
    entry.key.length <= 64 &&
    isString(entry.type) &&
    QC_FIELD_TYPES.has(entry.type) &&
    isString(entry.label) &&
    isString(entry.help) &&
    typeof entry.required === 'boolean' &&
    isString(entry.unit) &&
    entry.unit.length <= 30 &&
    isArrayOf(entry.options, QC_FORM_LIMITS.optionsMax, isString)
  );
}

function validQcForm(entry: unknown): boolean {
  if (
    !isObject(entry) ||
    !isString(entry.id) ||
    entry.id === '' ||
    entry.id.length > 100 ||
    !isString(entry.name) ||
    entry.name.trim() === '' ||
    entry.name.length > 200 ||
    !isString(entry.versionId) ||
    entry.versionId === '' ||
    entry.versionId.length > 100 ||
    typeof entry.version !== 'number' ||
    !Number.isInteger(entry.version) ||
    entry.version < 1 ||
    !isArrayOf(entry.fields, QC_FORM_LIMITS.fieldsMax, validQcField)
  ) {
    return false;
  }
  return validateQcFields(entry.fields as QcFormField[]) === null;
}

function validItem(entry: unknown): boolean {
  return (
    isObject(entry) &&
    isString(entry.id) &&
    isString(entry.brand) &&
    isString(entry.model) &&
    isArrayOf(entry.aliases, 100, isString) &&
    (entry.firmware === undefined ||
      (isString(entry.firmware) && entry.firmware.length <= FIRMWARE_CODE_MAX)) &&
    (entry.parallelInject === undefined || typeof entry.parallelInject === 'boolean') &&
    (entry.serialCount === undefined || entry.serialCount === 1 || entry.serialCount === 2) &&
    (entry.brandId === undefined ||
      (isString(entry.brandId) && entry.brandId !== '' && entry.brandId.length <= BRAND_ID_MAX)) &&
    (entry.qcFormId === undefined ||
      (isString(entry.qcFormId) && entry.qcFormId !== '' && entry.qcFormId.length <= 100)) &&
    (entry.proofRequired === undefined || typeof entry.proofRequired === 'boolean') &&
    (entry.proofMin === undefined ||
      (typeof entry.proofMin === 'number' &&
        Number.isInteger(entry.proofMin) &&
        entry.proofMin >= 1 &&
        entry.proofMin <= SERIAL_PROOF_LIMITS.perEntryMax)) &&
    isArrayOf(entry.businessUnits, CATALOG_LIMITS.targets, validRef) &&
    isArrayOf(entry.stickerIds, CATALOG_LIMITS.stickers, isString) &&
    isArrayOf(entry.stickerPhotos, 100, validPhoto) &&
    (entry.stickerNeeds === undefined ||
      isArrayOf(entry.stickerNeeds, INSTRUCTION_LIMITS.needs, isObject))
  );
}

/**
 * Memeriksa bentuk katalog dari server (atau cache lokal) dan mengembalikannya, atau `null` bila rusak. Yang dijaga:
 * versi, jenis tiap bidang, batas jumlah, id berkas yang aman dipakai sebagai nama berkas, validitas definisi Form QC
 * (`validateQcFields`), dan konsistensi rujukan `item.qcFormId` (merujuk form yang tak ada di `qcForms` ditolak agar
 * potret tak konsisten tak pernah diam-diam menghapus kewajiban form); isi `marks` foto diteruskan apa adanya (hanya
 * ditampilkan, tak pernah dipakai sebagai jalur).
 */
export function parseDesktopCatalog(value: unknown): DesktopCatalogDto | null {
  if (!isObject(value) || value.version !== DESKTOP_CATALOG_VERSION) return null;
  if (
    !isArrayOf(value.items, CATALOG_LIMITS.items, validItem) ||
    !isArrayOf(value.stickerTypes, CATALOG_LIMITS.stickers, validType) ||
    !isArrayOf(value.stickers, CATALOG_LIMITS.stickers, validSticker) ||
    !isArrayOf(value.files, CATALOG_LIMITS.files, validFile) ||
    (value.businessUnits !== undefined &&
      !isArrayOf(value.businessUnits, CATALOG_LIMITS.targets, validRef)) ||
    (value.locations !== undefined &&
      !isArrayOf(value.locations, CATALOG_LIMITS.targets, validRef)) ||
    (value.qcForms !== undefined && !isArrayOf(value.qcForms, CATALOG_LIMITS.qcForms, validQcForm))
  ) {
    return null;
  }
  const formIds = new Set<string>();
  if (value.qcForms !== undefined) {
    for (const form of value.qcForms as CatalogQcFormDto[]) {
      if (formIds.has(form.id)) return null;
      formIds.add(form.id);
    }
  }
  for (const item of value.items as CatalogItemDto[]) {
    if (item.qcFormId !== undefined && !formIds.has(item.qcFormId)) return null;
  }
  return value as unknown as DesktopCatalogDto;
}

/** Id semua berkas yang dirujuk katalog (foto instruksi dan gambar stiker); daftar `files` memuat mime dan ukurannya. */
export function catalogFileIds(catalog: DesktopCatalogDto): Set<string> {
  const ids = new Set<string>();
  for (const item of catalog.items) {
    for (const photo of item.stickerPhotos) ids.add(photo.guideId);
  }
  for (const sticker of catalog.stickers) {
    if (sticker.fileId !== null) ids.add(sticker.fileId);
  }
  return ids;
}
