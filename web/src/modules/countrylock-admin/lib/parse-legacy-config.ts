import type { ImportClInput } from '@shared/contract';
import {
  CL_FOLDERS_MESSAGE,
  CL_SETTINGS_FOLDER_MESSAGE,
  type ClArea,
  type ClDriver,
  type ClProfile,
  type ClSettings,
  exceedsFolderLimit,
  hiddenCharLine,
  hiddenCharMessage,
  isReservedFolderPath,
  missingFolders,
  pathKey,
  sanitizeClPath,
  validateNewClPath,
} from '@shared/countrylock-bundle';
import { clRejectContent, clRejectName } from '@shared/countrylock-reject';
import { folderOf } from './file-tree';
import {
  type BrandConfig,
  ConfigError,
  type CountryLockConfig,
  parseConfig,
} from './legacy-config';

const DRIVERS: readonly ClDriver[] = ['mikrotik', 'ubiquiti'];

/**
 * Id Merk (Data Item) yang dipilih admin untuk tiap driver config.QC lama; `config.QC` hanya mengenal dua driver tetap,
 * jadi identitas Merk-nya harus dipilih. Nilai kosong = belum dipilih (permintaan belum boleh dikirim).
 */
export type LegacyBrandIds = Record<ClDriver, string>;
const FALLBACK_BRIDGE = 'bridge1';

/** Jaringan komputer operator: tidak ada di `config.QC`, jadi harus diisi admin (keputusan pemilik 2026-11-28). */
export type ClNetwork = ClSettings['network'];

/** Permintaan impor tanpa `network` (diisi admin lewat `withNetwork`); belum dipecah. */
export type LegacyImportRequest = Omit<ImportClInput, 'settings'> & {
  settings: Omit<ClSettings, 'network'>;
};

export interface LegacyParseResult {
  /** Permintaan impor (tanpa jaringan); `null` bila `config.QC` tidak dapat dipakai sama sekali. */
  request: LegacyImportRequest | null;
  /** Hal yang perlu diperhatikan admin sebelum mengimpor (bukan penghalang kecuali `request` null). */
  problems: string[];
  /** Keterangan saja (mis. data lama yang memang tidak dibawa). */
  notes: string[];
  /** Jalur skrip yang disesuaikan agar memenuhi aturan nama baru (spek 2026-12-04 §5). */
  renames: { from: string; to: string }[];
  /** Nama yang tidak dapat disesuaikan; selama ada, impor ditahan. */
  blockers: string[];
}

/** Berkas skrip lama yang dipilih admin. */
export interface LegacyScriptFile {
  path: string;
  text: string;
  /** Byte awal berkas asli: tanda isi (gambar, dsb.) tidak selamat dari pembacaan sebagai teks. */
  head?: Uint8Array;
}

function isIpv4(value: string): boolean {
  const parts = value.split('.');
  return parts.length === 4 && parts.every((part) => /^\d{1,3}$/.test(part) && Number(part) <= 255);
}

export interface NetworkInput {
  computerIp: string;
  prefix: string;
}

export type NetworkCheck =
  | { ok: true; network: ClNetwork }
  | { ok: false; ipError: string | null; prefixError: string | null };

/** Memvalidasi isian jaringan: IP komputer IPv4 sah dan prefix bilangan bulat 1-32 (aturan yang sama dengan server). */
export function validateNetwork(input: NetworkInput): NetworkCheck {
  const computerIp = input.computerIp.trim();
  const prefix = input.prefix.trim();
  const ipError =
    computerIp === ''
      ? 'IP komputer wajib diisi'
      : isIpv4(computerIp)
        ? null
        : 'IP komputer bukan alamat IPv4 yang sah';
  const prefixLength = /^\d{1,2}$/.test(prefix) ? Number(prefix) : Number.NaN;
  const prefixError =
    prefix === ''
      ? 'Panjang prefix wajib diisi'
      : prefixLength >= 1 && prefixLength <= 32
        ? null
        : 'Panjang prefix harus bilangan bulat 1-32';
  if (ipError !== null || prefixError !== null) return { ok: false, ipError, prefixError };
  return { ok: true, network: { computerIp, prefixLength } };
}

/** Menggabungkan jaringan hasil isian admin ke permintaan impor utuh. */
export function withNetwork(request: LegacyImportRequest, network: ClNetwork): ImportClInput {
  return { ...request, settings: { ...request.settings, network } };
}

function baseName(path: string): string {
  const slash = Math.max(path.lastIndexOf('/'), path.lastIndexOf('\\'));
  return slash < 0 ? path : path.slice(slash + 1);
}

/**
 * Membuang karakter `)` yang berada DI LUAR string JSON (nilai di dalam string, mis. kunci SSH yang kebetulan berisi
 * `)`, tidak disentuh). Mengembalikan teks bersih dan nomor baris tiap `)` yang dibuang.
 */
function stripStrayParens(text: string): { cleaned: string; lines: number[] } {
  let out = '';
  let inString = false;
  let escaped = false;
  let line = 1;
  const lines: number[] = [];
  for (const char of text) {
    if (char === '\n') line += 1;
    if (inString) {
      out += char;
      if (escaped) escaped = false;
      else if (char === '\\') escaped = true;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    if (char === ')') {
      lines.push(line);
      continue;
    }
    out += char;
  }
  return { cleaned: out, lines };
}

type ProfileBody = Omit<ClProfile, 'brandId'>;

function defaultBrand(brand: ClDriver, config: CountryLockConfig): ProfileBody {
  const bridge = config.server.interfaceBridge || FALLBACK_BRIDGE;
  const mode = {
    ip: '',
    ipServer: config.server.ip,
    connectVia: 'Target' as const,
    interfaceBridge: bridge,
  };
  // config.QC lama tak memuat data NAT; skema 3 mewajibkan field itu, jadi default kosong (belum ada NAT yang
  // dikenal dari sumber impor ini, bukan keputusan desain).
  const nat: ProfileBody['nat'] = { srcNat: null, dstNat: null };
  return brand === 'mikrotik'
    ? {
        driver: 'mikrotik',
        username: 'admin',
        password: '',
        web: 'http://{ip}/',
        modes: { single: mode, multi: mode },
        nat,
      }
    : {
        driver: 'ubiquiti',
        username: 'ubnt',
        password: 'ubnt',
        web: 'https://{ip}/',
        modes: { single: mode, multi: mode },
        nat,
      };
}

function mapBrand(driver: ClDriver, brand: BrandConfig): ProfileBody {
  return {
    driver,
    username: brand.username,
    password: brand.password,
    web: brand.web,
    modes: {
      single: {
        ip: brand.single.ip,
        ipServer: brand.single.ipServer,
        connectVia: brand.single.connectVia,
        interfaceBridge: brand.single.interfaceBridge,
      },
      multi: {
        ip: '',
        ipServer: brand.multi.ipServer,
        connectVia: brand.multi.connectVia,
        interfaceBridge: brand.multi.interfaceBridge,
      },
    },
    // config.QC lama tak memuat data NAT; skema 3 mewajibkan field itu, jadi default kosong (bukan keputusan
    // desain, sekadar "belum ada NAT yang dikenal dari sumber impor ini").
    nat: { srcNat: null, dstNat: null },
  };
}

function parseOrFail(configText: string): {
  parsed: { config: CountryLockConfig; warnings: string[] } | null;
  problems: string[];
} {
  const problems: string[] = [];
  const attempt = (text: string) => {
    try {
      return parseConfig(text);
    } catch (error) {
      if (error instanceof ConfigError) return error;
      throw error;
    }
  };
  let result = attempt(configText);
  if (result instanceof ConfigError) {
    // JSON rusak: coba buang `)` nyasar di luar string (salah ketik yang pernah ada di config.QC lama).
    const { cleaned, lines } = stripStrayParens(configText);
    if (lines.length > 0) {
      const retry = attempt(cleaned);
      if (!(retry instanceof ConfigError)) {
        result = retry;
        problems.push(
          `config.QC memuat karakter ")" nyasar di luar string (baris ${lines.join(', ')}); dibuang saat impor. Periksa hasilnya.`,
        );
      }
    }
  }
  if (result instanceof ConfigError) {
    return { parsed: null, problems: [`${result.message}`] };
  }
  return { parsed: result, problems };
}

const unusable = (problems: string[]): LegacyParseResult => ({
  request: null,
  problems,
  notes: [],
  renames: [],
  blockers: [],
});

/** Dua jalur tak dapat hidup bersama: sama (tak peka huruf besar/kecil), atau yang satu menjadi folder bagi yang lain. */
function pathsClash(a: string, b: string): boolean {
  const left = pathKey(a);
  const right = pathKey(b);
  return left === right || left.startsWith(`${right}/`) || right.startsWith(`${left}/`);
}

/**
 * Menentukan jalur tiap skrip yang diimpor. Jalur yang sudah ada di draf (tak peka huruf besar/kecil, seperti server yang
 * akan melewatinya) dibiarkan apa adanya; selain itu nama baru: jenis terlarang tidak diimpor, karakter terlarang
 * diganti `-`, dan hasil yang bertabrakan atau tetap tidak sah menahan impor.
 */
function scriptPlacer(
  existing: ReadonlySet<string>,
  report: Pick<LegacyParseResult, 'problems' | 'renames' | 'blockers'>,
) {
  /** Jalur asli -> jalur tujuan (`null` = tidak diimpor). */
  const decided = new Map<string, string | null>();
  const placed: { from: string; to: string }[] = [];
  const existingKeys = new Set([...existing].map(pathKey));

  const decide = (from: string, file: LegacyScriptFile): string | null => {
    let to = from;
    if (!existingKeys.has(pathKey(from))) {
      const hidden = hiddenCharLine(file.text);
      const rejected =
        clRejectName(baseName(from)) ||
        clRejectContent(file.head ?? new TextEncoder().encode(file.text.slice(0, 64))) ||
        (hidden === null ? '' : hiddenCharMessage(hidden));
      if (rejected !== '') {
        report.problems.push(`Berkas ${from} ditolak (${rejected}); tidak diimpor`);
        return null;
      }
      to = sanitizeClPath(from);
      const invalid =
        validateNewClPath(to) ?? (isReservedFolderPath(to) ? CL_SETTINGS_FOLDER_MESSAGE : null);
      if (invalid !== null) {
        report.blockers.push(`"${from}" tidak dapat dijadikan nama yang sah (${invalid})`);
        return null;
      }
      if (to !== from) {
        const stored = [...existing].find((path) => pathsClash(path, to));
        if (stored !== undefined) {
          report.blockers.push(
            `"${from}" disesuaikan menjadi "${to}", tetapi "${stored}" sudah ada di server`,
          );
          return null;
        }
      }
    }
    const other = placed.find((entry) => pathsClash(entry.to, to));
    if (other !== undefined) {
      report.blockers.push(
        `"${other.from}" dan "${from}" menjadi jalur yang bertabrakan ("${to}")`,
      );
      return null;
    }
    placed.push({ from, to });
    if (to !== from) report.renames.push({ from, to });
    return to;
  };

  /** `added` = jalur yang baru pertama kali diputuskan untuk diimpor. */
  return (from: string, file: LegacyScriptFile): { to: string | null; added: boolean } => {
    const known = decided.get(from);
    if (known !== undefined) return { to: known, added: false };
    const to = decide(from, file);
    decided.set(from, to);
    return { to, added: to !== null };
  };
}

/**
 * Memetakan `config.QC` lama dan berkas skrip terpilih ke permintaan impor (spek §5.2, impor sekali pakai). Skrip dicocokkan
 * dengan firmware lewat nama berkas (tak peka huruf besar/kecil) dan diberi jalur `<folder>/<berkas>`; skrip yang tak
 * dirujuk firmware mana pun dilewati. `sshKeys`, `version`, dan daftar interface lama tidak dibawa (spek §5.2). IP komputer
 * tidak ada di `config.QC` dan TIDAK ditebak: admin mengisinya di halaman impor (`validateNetwork`, `withNetwork`).
 * Jalur skrip yang belum ada di draf (`existingPaths`) harus memenuhi aturan nama baru (`renames`, `blockers`), dan
 * folder yang lahir karenanya tak boleh melewati batas (`existingFolders` = folder tersimpan kedua area).
 */
export function parseLegacyConfig(
  configText: string,
  files: readonly LegacyScriptFile[],
  brandIds: LegacyBrandIds,
  existingPaths: ReadonlySet<string> = new Set(),
  existingFolders: readonly { area: ClArea; path: string }[] = [],
): LegacyParseResult {
  const { parsed, problems } = parseOrFail(configText);
  if (!parsed) return unusable(problems);
  const { config, warnings } = parsed;
  if (!isIpv4(config.server.ip)) {
    return unusable([...problems, `server.ip "${config.server.ip}" bukan alamat IPv4 yang sah`]);
  }

  const notes = warnings.filter((warning) => /sshKeys/.test(warning));
  for (const warning of warnings) {
    if (!/sshKeys/.test(warning)) problems.push(`config.QC: ${warning}`);
  }

  // Berkas bernama sama (mis. dari dua folder lama) dikelompokkan: isi sama = satu berkas, isi berbeda = ambigu.
  const byName = new Map<string, LegacyScriptFile[]>();
  for (const file of files) {
    const key = baseName(file.path).toLowerCase();
    const group = byName.get(key) ?? [];
    if (!group.some((existing) => existing.text === file.text)) group.push(file);
    byName.set(key, group);
  }
  const reportedAmbiguous = new Set<string>();
  const used = new Set<string>();
  const scripts: ImportClInput['scripts'] = [];
  const firmwares: ImportClInput['firmwares'] = [];
  const renames: LegacyParseResult['renames'] = [];
  const blockers: string[] = [];
  const place = scriptPlacer(existingPaths, { problems, renames, blockers });

  for (const brand of DRIVERS) {
    const brandConfig = config.brands[brand];
    if (!brandConfig) continue;
    const folder =
      brandConfig.folder.trim() === '' ? brand.toUpperCase() : brandConfig.folder.trim();
    for (const firmware of brandConfig.firmware) {
      let scriptPath: string | null = null;
      if (firmware.file === '') {
        problems.push(`Firmware ${firmware.code} (${brand}) tidak punya berkas skrip di config.QC`);
      } else {
        const nameKey = baseName(firmware.file).toLowerCase();
        const candidates = byName.get(nameKey) ?? [];
        const match = candidates.length === 1 ? candidates[0] : undefined;
        if (candidates.length > 1) {
          used.add(nameKey);
          if (!reportedAmbiguous.has(nameKey)) {
            reportedAmbiguous.add(nameKey);
            problems.push(
              `Berkas ${baseName(firmware.file)} dipilih lebih dari satu kali dengan isi berbeda (mis. dari dua folder); tidak dapat ditentukan mana yang dipakai, jadi firmware yang merujuknya diimpor tanpa skrip. Pilih ulang hanya satu versinya.`,
            );
          }
        } else if (!match) {
          problems.push(
            `Skrip ${firmware.file} untuk firmware ${firmware.code} (${brand}) tidak ada di berkas yang dipilih`,
          );
        } else {
          used.add(baseName(match.path).toLowerCase());
          const { to, added } = place(`${folder}/${firmware.file}`, match);
          scriptPath = to;
          if (added && to !== null) {
            scripts.push({ path: to, text: match.text, brandId: brandIds[brand] });
          }
        }
      }
      firmwares.push({
        brandId: brandIds[brand],
        code: firmware.code,
        label: firmware.label,
        scriptPath,
      });
    }
  }

  for (const file of files) {
    if (!used.has(baseName(file.path).toLowerCase())) {
      problems.push(
        `Berkas ${baseName(file.path)} tidak dirujuk firmware mana pun di config.QC; dilewati`,
      );
    }
  }

  const routerIp = config.server.ip;
  const settings: LegacyImportRequest['settings'] = {
    schema: 3,
    router: {
      ip: routerIp,
      username: config.server.username,
      password: config.server.password,
      interfaceBridge: config.server.interfaceBridge || FALLBACK_BRIDGE,
    },
    // config.QC lama tak memuat bridge/alamat/DHCP router; skema 3 mewajibkan field itu, jadi default kosong
    // (bukan keputusan desain, sekadar "belum ada data yang dikenal dari sumber impor ini").
    routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
    // Selalu dua profil (satu per driver); driver yang tak ada di config.QC memakai nilai bawaan.
    profiles: DRIVERS.map((driver) => ({
      brandId: brandIds[driver],
      ...(config.brands[driver]
        ? mapBrand(driver, config.brands[driver])
        : defaultBrand(driver, config)),
    })),
  };
  // Hanya berkas yang akan dibuat yang melahirkan folder; yang sudah ada dilewati server.
  const existingKeys = new Set([...existingPaths].map(pathKey));
  const born = missingFolders(
    scripts
      .filter((script) => !existingKeys.has(pathKey(script.path)))
      .map((s) => folderOf(s.path)),
    existingFolders,
    'computer',
  ).length;
  if (exceedsFolderLimit(existingFolders.length, born)) {
    blockers.push(
      `${CL_FOLDERS_MESSAGE}: impor ini menambah ${born} folder, sedangkan sudah ada ${existingFolders.length}`,
    );
  }
  return { request: { settings, scripts, firmwares }, problems, notes, renames, blockers };
}
