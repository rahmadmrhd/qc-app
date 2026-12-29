// Pengurai ketat manifest bundel Country Lock yang diunduh desktop (spek
// `docs/superpowers/specs/2026-11-28-country-lock-sync-bundel-design.md` §5.3 dan §5.10). Respons server TIDAK dipercaya:
// bentuk, batas ukuran, nama jalur, dan rujukan skrip firmware divalidasi sebelum desktop menyentuh disk. Murni: tanpa
// `node:*`, DOM, atau `fetch`. Pesan galat menyebut bidang yang salah, tanpa mengutip isinya.

import {
  BRAND_ID_MAX,
  CL_BINARY_MAX_BYTES,
  CL_FILES_MAX,
  CL_TEXT_MAX_BYTES,
  type ClFileRole,
  type ClManifest,
  FIRMWARE_CODE_MAX,
  pathKey,
  SETTINGS_PATH,
  validateClPath,
} from './countrylock-bundle';
import { compareVersions, coreVersion } from './desktop-release';

/** Satu-satunya skema manifest yang dibaca desktop (Fase 1b: profil per Merk); selain ini = `unsupported-schema`. */
export const SUPPORTED_MANIFEST_SCHEMA = 2;

export type ManifestParseResult =
  | { ok: true; manifest: ClManifest }
  | { ok: false; reason: 'unsupported-schema' | 'invalid'; error: string };

const HASH = /^[0-9a-f]{64}$/;
const VERSION = /^\d+\.\d+\.\d+$/;
const ROLES: readonly ClFileRole[] = ['settings', 'script', 'router'];

type Json = Record<string, unknown>;

const isObject = (value: unknown): value is Json =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

class Invalid extends Error {}

const fail = (message: string): never => {
  throw new Invalid(message);
};

function hash(node: Json, key: string, where: string): string {
  const value = node[key];
  if (typeof value !== 'string' || !HASH.test(value)) {
    return fail(`${where}${key} harus berupa 64 karakter heksadesimal huruf kecil`);
  }
  return value;
}

function parseFile(node: unknown, index: number): ClManifest['files'][number] {
  const where = `files[${index}].`;
  if (!isObject(node)) return fail(`files[${index}] harus berupa objek`);
  const path = node.path;
  if (typeof path !== 'string') return fail(`${where}path harus berupa teks`);
  if (validateClPath(path) !== null) return fail(`${where}path bukan nama berkas yang sah`);
  const role = node.role;
  if (typeof role !== 'string' || !ROLES.includes(role as ClFileRole)) {
    return fail(`${where}role harus settings, script, atau router`);
  }
  const sha256 = hash(node, 'sha256', where);
  const size = node.size;
  if (typeof size !== 'number' || !Number.isInteger(size) || size < 0) {
    return fail(`${where}size harus bilangan bulat tak negatif`);
  }
  const max = role === 'router' ? CL_BINARY_MAX_BYTES : CL_TEXT_MAX_BYTES;
  if (size > max) return fail(`${where}size melebihi batas ukuran berkas`);
  return { path, role: role as ClFileRole, sha256, size };
}

function parseFirmware(node: unknown, index: number): ClManifest['firmwares'][number] {
  const where = `firmwares[${index}].`;
  if (!isObject(node)) return fail(`firmwares[${index}] harus berupa objek`);
  const { brandId, code, label, scriptPath } = node;
  if (typeof brandId !== 'string' || brandId === '' || brandId.length > BRAND_ID_MAX) {
    return fail(`${where}brandId harus teks 1-${BRAND_ID_MAX} karakter`);
  }
  if (typeof code !== 'string' || code === '' || code.length > FIRMWARE_CODE_MAX) {
    return fail(`${where}code harus teks 1-${FIRMWARE_CODE_MAX} karakter`);
  }
  if (typeof label !== 'string') return fail(`${where}label harus berupa teks`);
  if (scriptPath !== null && typeof scriptPath !== 'string') {
    return fail(`${where}scriptPath harus teks atau null`);
  }
  return { brandId, code, label, scriptPath };
}

function parseBody(root: Json): ClManifest {
  const number = root.number;
  if (typeof number !== 'number' || !Number.isSafeInteger(number) || number < 1) {
    return fail('number harus bilangan bulat minimal 1');
  }
  const minApp = root.minApp;
  if (typeof minApp !== 'string') return fail('minApp harus berupa teks');
  const computerHash = hash(root, 'computerHash', '');
  const routerHash = hash(root, 'routerHash', '');

  const rawFiles = root.files;
  if (!Array.isArray(rawFiles) || rawFiles.length === 0) return fail('files harus berisi berkas');
  if (rawFiles.length > CL_FILES_MAX) return fail(`files melebihi ${CL_FILES_MAX} berkas`);
  const files = rawFiles.map(parseFile);
  const seen = new Set<string>();
  for (const file of files) {
    const key = pathKey(file.path);
    if (seen.has(key)) return fail('files memuat jalur ganda (huruf besar/kecil dianggap sama)');
    seen.add(key);
  }
  const settings = files.filter((file) => pathKey(file.path) === pathKey(SETTINGS_PATH));
  if (settings.length !== 1) return fail('files harus memuat tepat satu settings.json');
  if (settings[0]?.role !== 'settings') return fail('settings.json harus berperan settings');
  if (
    files.some((file) => file.role === 'settings' && pathKey(file.path) !== pathKey(SETTINGS_PATH))
  ) {
    return fail('hanya settings.json yang boleh berperan settings');
  }

  const rawFirmwares = root.firmwares;
  if (!Array.isArray(rawFirmwares)) return fail('firmwares harus berupa daftar');
  const firmwares = rawFirmwares.map(parseFirmware);
  const scriptKeys = new Set(
    files.filter((file) => file.role === 'script').map((file) => pathKey(file.path)),
  );
  const codes = new Set<string>();
  for (const firmware of firmwares) {
    const codeKey = `${firmware.brandId}\u0000${firmware.code}`;
    if (codes.has(codeKey)) return fail('firmwares memuat kode ganda dalam satu Merk');
    codes.add(codeKey);
    if (firmware.scriptPath !== null && !scriptKeys.has(pathKey(firmware.scriptPath))) {
      return fail('firmwares merujuk skrip yang tidak ada di files');
    }
  }

  return { schema: 2, minApp, number, computerHash, routerHash, files, firmwares };
}

/**
 * Mengurai dan memvalidasi manifest. Skema dicek lebih dulu: hilang atau bukan bilangan bulat = `invalid` (bukan manifest);
 * bilangan bulat selain `SUPPORTED_MANIFEST_SCHEMA` = `unsupported-schema` (desktop terlalu lama atau bundel terlalu
 * lama), apa pun isi bidang lain. Bidang tak dikenal diabaikan.
 */
export function parseClManifest(source: string): ManifestParseResult {
  let root: unknown;
  try {
    root = JSON.parse(source);
  } catch {
    return { ok: false, reason: 'invalid', error: 'Manifest bukan JSON yang valid' };
  }
  if (!isObject(root)) {
    return { ok: false, reason: 'invalid', error: 'Manifest harus berupa objek JSON' };
  }
  if (!Number.isInteger(root.schema)) {
    return { ok: false, reason: 'invalid', error: 'schema harus bilangan bulat' };
  }
  if (root.schema !== SUPPORTED_MANIFEST_SCHEMA) {
    return {
      ok: false,
      reason: 'unsupported-schema',
      error: 'Skema manifest tidak didukung aplikasi ini',
    };
  }
  try {
    return { ok: true, manifest: parseBody(root) };
  } catch (error) {
    if (error instanceof Invalid) return { ok: false, reason: 'invalid', error: error.message };
    throw error;
  }
}

/** Aplikasi (`appVersion`) lebih lama dari `minApp`; versi yang tak berbentuk `X.Y.Z` dianggap belum cukup baru. */
export function manifestNeedsNewerApp(minApp: string, installed: string): boolean {
  const appVersion = coreVersion(installed);
  if (!VERSION.test(minApp) || !VERSION.test(appVersion)) return true;
  return compareVersions(appVersion, minApp) < 0;
}
