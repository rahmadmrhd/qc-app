import { writeAudit } from '@server/core/audit';
import { isRetryableWriteError } from '@server/core/cas';
import type { ActorRef } from '@server/core/context';
import { DbError } from '@server/core/db';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { readObject } from '@server/core/validate';
import type {
  ClBundleDetailDto,
  ClBundleDto,
  ClBundleFirmwareDto,
  ClDraftDto,
  GetClBundleInput,
  PublishClBundleInput,
  ReactivateClBundleInput,
} from '@shared/contract';
import {
  bundleMembership,
  type ClDraftFile,
  type ClManifest,
  type ClPreviousBundle,
  canonicalHashInput,
  dhcpServerPoolRanges,
  driversOfScript,
  hiddenCharLine,
  hiddenCharMessage,
  parseSettingsFile,
  pathKey,
  readRouterNetwork,
  routerRecordProblem,
  routerUsedBy,
  SETTINGS_PATH,
  scriptDriversOf,
  sendableIssues,
  validateDraft,
} from '@shared/countrylock-bundle';
import { toFileDto } from './files-service';
import { listClFirmwares } from './firmware-service';
import { sha256Hex } from './hash';
import {
  bundleFileIds,
  bundleFilesWithoutId,
  bundleSettingsText,
  type ClBundleRecord,
  type ClRole,
  type DraftFingerprint,
  draftFingerprint,
  draftGuardStmts,
  getBundleByNumber,
  insertBundleFilesStmt,
  insertBundleStmt,
  latestBundle,
  listBundles,
  listLiveFilesWithText,
  liveBrandNames,
  reserveBundleNumber,
  revisionsAtPathKeys,
  revisionText,
  setBundleFileIdStmt,
} from './repo';

/** `minApp` fase 1; dinaikkan hanya bila `schema` manifest naik. */
const MIN_APP = '0.0.0';
const NOTE_MAX = 200;
const PUBLISH_ATTEMPTS = 4;
const LIST_LIMIT = 100;
const BACKFILL_CHUNK = 200;
const STALE_MESSAGE =
  'Draf atau daftar bundel berubah saat diterbitkan. Muat ulang lalu coba lagi.';
const MANIFEST_SCHEMA = 2;
const LEGACY_SCHEMA_MESSAGE = 'Bundel ini memakai skema lama; salin isinya ke draf';

type ManifestFirmware = ClManifest['firmwares'][number];

// --- Validasi masukan -------------------------------------------------------------------------------------------

export function validatePublishClBundle(raw: unknown): PublishClBundleInput {
  const reader = readObject(raw);
  const note = reader.str('note', { max: NOTE_MAX });
  reader.done();
  return { note };
}

function readNumber(reader: ReturnType<typeof readObject>): string {
  const value = reader.raw('number');
  if (typeof value !== 'string' || !/^[1-9]\d{0,8}$/.test(value)) {
    reader.fail('number', 'Nomor bundel tidak valid');
  }
  return value as string;
}

/** `number` ikut jalur URL: teks angka bulat positif. */
export function validateGetClBundle(raw: unknown): GetClBundleInput {
  const reader = readObject(raw);
  const number = readNumber(reader);
  reader.done();
  return { number };
}

export function validateReactivateClBundle(raw: unknown): ReactivateClBundleInput {
  const reader = readObject(raw);
  const number = readNumber(reader);
  const note = reader.str('note', { max: NOTE_MAX });
  reader.done();
  return { number, note };
}

// --- Draf ---------------------------------------------------------------------------------------------------------

interface DraftComputation {
  dto: ClDraftDto;
  fingerprint: DraftFingerprint;
  manifestFiles: ClManifest['files'];
  /** Jalur -> id berkas; disimpan di `cl_bundle_files`, TIDAK di manifest (kontrak unduhan desktop dan dasar hash). */
  fileIds: Map<string, string>;
  manifestFirmwares: ManifestFirmware[];
  hasErrors: boolean;
}

const compareText = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);

/** Urutan tetap firmware di manifest dan hash: id Merk lalu kode (nama Merk tak ikut, jadi ganti nama tak mengubah hash). */
function sortFirmwares(firmwares: ManifestFirmware[]): ManifestFirmware[] {
  return [...firmwares].sort(
    (a, b) => compareText(a.brandId, b.brandId) || compareText(a.code, b.code),
  );
}

/** Hash bundel dari berkas (jalur + sha256) dan kredensial router di `settings.json` (kosong bila tak terbaca). */
async function computeHashes(
  files: { path: string; role: ClRole; sha256: string }[],
  settingsText: string | undefined,
  firmwares: ManifestFirmware[],
): Promise<{ computerHash: string; routerHash: string }> {
  // Spek 5.1: bagian pengaturan komputer (daftar firmware) ikut hash komputer. JSON kanonik: urut id Merk + kode.
  const computerHash = await sha256Hex(
    canonicalHashInput(
      files,
      `firmwares
${JSON.stringify(sortFirmwares(firmwares))}`,
    ),
  );
  let credentials = '';
  if (settingsText !== undefined) {
    const parsed = parseSettingsFile(settingsText);
    if (parsed.ok) {
      const { ip, username, password, interfaceBridge } = parsed.settings.router;
      // Skema 3 (spek 2026-12-10 langkah 1): routerDesired dan nat per profil ikut hash router, supaya
      // perubahan keadaan router yang diinginkan terdeteksi sebagai "butuh sinkron ulang". Urut brandId
      // (seperti `sortFirmwares`) agar menyusun ulang urutan profil tanpa mengubah isi tak mengubah hash.
      const natEntries = parsed.settings.profiles
        .map((profile) => ({ brandId: profile.brandId, nat: profile.nat }))
        .sort((a, b) => compareText(a.brandId, b.brandId));
      // Spek induk §5.6 (baris 83): routerHash harus mencakup nilai TURUNAN yang sudah diselesaikan (rentang pool
      // DHCP), "jadi mengganti IP komputer mengubah hash" -- `routerDesired` MENTAH saja tidak cukup, karena
      // `network.computerIp` memengaruhi rentang pool `poolLabel: 'all'` lewat pengecualian di `dhcpServerPoolRanges`
      // tanpa pernah muncul di `routerDesired` itu sendiri. Tanpa baris ini, mengubah HANYA IP komputer meninggalkan
      // routerHash tak berubah walau pool yang seharusnya diterapkan ke router sungguhan sudah berbeda.
      const resolvedPools = parsed.settings.routerDesired.dhcpServers
        .map((server) => ({
          name: server.name,
          ranges: dhcpServerPoolRanges(parsed.settings, server),
        }))
        .sort((a, b) => compareText(a.name, b.name));
      credentials = await sha256Hex(
        JSON.stringify({
          ip,
          username,
          password,
          interfaceBridge,
          routerDesired: parsed.settings.routerDesired,
          nat: natEntries,
          pools: resolvedPools,
        }),
      );
    }
  }
  const routerFiles = files.filter((file) => file.role === 'router');
  const routerHash = await sha256Hex(canonicalHashInput(routerFiles, credentials));
  return { computerHash, routerHash };
}

function sameContent(
  manifest: ClManifest,
  computerHash: string,
  routerHash: string,
  firmwares: ManifestFirmware[],
): boolean {
  return (
    manifest.computerHash === computerHash &&
    manifest.routerHash === routerHash &&
    JSON.stringify(manifest.firmwares) === JSON.stringify(firmwares)
  );
}

/** Id Merk pada `profiles[]` sebuah `settings.json` (pembacaan longgar, tanpa validasi skema); kosong bila tak terbaca. */
function profileBrandIdsOf(settingsText: string | undefined): string[] {
  if (settingsText === undefined) return [];
  try {
    const profiles = (JSON.parse(settingsText) as { profiles?: unknown } | null)?.profiles;
    if (!Array.isArray(profiles)) return [];
    return profiles
      .map((profile) => (profile as { brandId?: unknown } | null)?.brandId)
      .filter((id): id is string => typeof id === 'string' && id !== '');
  } catch {
    return [];
  }
}

function parseManifest(record: ClBundleRecord): ClManifest {
  return JSON.parse(record.manifestJson) as ClManifest;
}

async function computeDraft(env: Env): Promise<DraftComputation> {
  // Sidik jari DULU, isi sesudahnya (lihat `draftFingerprint`).
  const fingerprint = await draftFingerprint(env.DB);
  // Berkas + revisi + isi teks dalam SATU kueri (satu snapshot konsisten).
  const [heads, firmwares, latest] = await Promise.all([
    listLiveFilesWithText(env.DB),
    listClFirmwares(env),
    latestBundle(env.DB),
  ]);
  const draftFiles: ClDraftFile[] = heads.map(({ file, revision, text }) => ({
    path: file.path,
    role: file.role,
    sha256: revision.sha256,
    size: revision.size,
    ...(file.kind === 'text' ? { text: text ?? '' } : {}),
  }));
  // Router jump dan jaringan bundel terbit terakhir (skema 1 atau 2) = pembanding peringatan ADDRESS_CHANGED.
  let previous: ClPreviousBundle | undefined;
  if (latest !== null) {
    const previousText = await bundleSettingsText(env.DB, latest.id);
    previous = (previousText === null ? null : readRouterNetwork(previousText)) ?? undefined;
  }
  const manifestFirmwares = sortFirmwares(
    firmwares.map(({ brandId, code, label, scriptPath }) => ({
      brandId,
      code,
      label,
      scriptPath,
    })),
  );
  const refs = manifestFirmwares.map(({ brandId, code, scriptPath }) => ({
    brandId,
    code,
    scriptPath,
  }));
  // Hanya berkas yang dipakai yang terbit (spek 2026-12-05 §5.8); draf dan `dto.files` tetap utuh.
  const { included } = bundleMembership(draftFiles, refs);
  const manifestFiles: ClManifest['files'] = draftFiles
    .filter((file) => included.has(file.path))
    .sort((a, b) => {
      const left = pathKey(a.path);
      const right = pathKey(b.path);
      if (left !== right) return left < right ? -1 : 1;
      return a.path < b.path ? -1 : a.path > b.path ? 1 : 0;
    })
    .map(({ path, role, sha256, size }) => ({ path, role, sha256, size }));
  const settingsText = draftFiles.find((file) => file.role === 'settings')?.text;
  // Merk hidup (id -> nama) untuk memeriksa profil settings.json dan menamai firmware pada temuan.
  const brands = await liveBrandNames(env.DB, [
    ...firmwares.map((firmware) => firmware.brandId),
    ...profileBrandIdsOf(settingsText),
  ]);
  const issues = validateDraft(draftFiles, refs, previous, brands);
  const usedBy = routerUsedBy(draftFiles, refs, brands);
  const { computerHash, routerHash } = await computeHashes(
    manifestFiles,
    settingsText,
    manifestFirmwares,
  );
  const changed =
    latest === null ||
    !sameContent(parseManifest(latest), computerHash, routerHash, manifestFirmwares);
  return {
    fingerprint,
    manifestFiles,
    fileIds: new Map(heads.map(({ file }) => [file.path, file.id])),
    manifestFirmwares,
    hasErrors: issues.some((issue) => issue.severity === 'error'),
    dto: {
      files: heads.map((head) => toFileDto(head, usedBy)),
      firmwares,
      issues,
      scriptDrivers: scriptDriversOf(draftFiles, refs),
      computerHash,
      routerHash,
      changed,
    },
  };
}

/** Draf saat ini: berkas hidup, firmware, temuan validasi, hash kandidat bundel, dan apakah berbeda dari bundel terbit terakhir. */
export async function clDraft(env: Env): Promise<ClDraftDto> {
  return (await computeDraft(env)).dto;
}

// --- Bundel -------------------------------------------------------------------------------------------------------

function toBundleDto(record: ClBundleRecord, fileCount: number): ClBundleDto {
  return {
    number: record.number,
    computerHash: record.computerHash,
    routerHash: record.routerHash,
    minApp: record.minApp,
    note: record.note,
    publishedBy: record.publishedBy,
    createdAt: record.createdAt,
    sourceNumber: record.sourceNumber,
    fileCount,
  };
}

export async function listClBundles(env: Env): Promise<ClBundleDto[]> {
  return (await listBundles(env.DB, LIST_LIMIT)).map((record) =>
    toBundleDto(record, parseManifest(record).files.length),
  );
}

export async function clBundleDetail(
  env: Env,
  input: GetClBundleInput,
): Promise<ClBundleDetailDto> {
  const record = await getBundleByNumber(env.DB, Number(input.number));
  if (record === null) throw appError('NOT_FOUND', 'Bundel tidak ditemukan');
  const manifest = parseManifest(record);
  // Manifest skema 1 (era Fase 1) menyimpan `brand` (kunci driver), bukan id Merk: tetap terbaca di rincian.
  const stored = manifest.firmwares as (Partial<ManifestFirmware> & { brand?: string })[];
  const idOf = (entry: (typeof stored)[number]): string => entry.brandId ?? entry.brand ?? '';
  const names = await liveBrandNames(env.DB, stored.map(idOf));
  const firmwares: ClBundleFirmwareDto[] = stored.map((entry) => ({
    brandId: idOf(entry),
    brandName: entry.brandId === undefined ? (entry.brand ?? '') : (names.get(entry.brandId) ?? ''),
    code: entry.code ?? '',
    label: entry.label ?? '',
    scriptPath: entry.scriptPath ?? null,
  }));
  const ids = await bundleFileIds(env.DB, record.id);
  return {
    ...toBundleDto(record, manifest.files.length),
    files: manifest.files.map((file) => {
      const fileId = ids.get(file.path);
      return fileId === undefined ? file : { ...file, fileId };
    }),
    firmwares,
  };
}

/**
 * Mengisi `file_id` baris bundel yang terbit sebelum kolom itu ada (atau diterbitkan image lama setelah pengembalian).
 * Calon = berkas berjalur persis sama yang punya revisi ber-sha256 sama dan dibuat tidak lebih baru dari bundelnya (yang
 * lebih baru pasti bukan isinya, mis. berkas pengganti di jalur yang ditinggalkan); diisi hanya bila calonnya tepat satu.
 * Idempoten; dipanggil saat server start.
 */
export async function backfillBundleFileIds(env: Env): Promise<{ updated: number }> {
  const rows = await bundleFilesWithoutId(env.DB);
  const keys = [...new Set(rows.map((row) => pathKey(row.path)))];
  const contentOf = (entry: { path: string; sha256: string }) => `${entry.sha256} ${entry.path}`;
  const revisions = new Map<string, { fileId: string; createdAt: string }[]>();
  for (let start = 0; start < keys.length; start += BACKFILL_CHUNK) {
    for (const entry of await revisionsAtPathKeys(
      env.DB,
      keys.slice(start, start + BACKFILL_CHUNK),
    )) {
      const key = contentOf(entry);
      const list = revisions.get(key) ?? [];
      list.push(entry);
      revisions.set(key, list);
    }
  }
  const found = rows.flatMap((row) => {
    const ids = new Set(
      (revisions.get(contentOf(row)) ?? [])
        .filter((entry) => entry.createdAt <= row.publishedAt)
        .map((entry) => entry.fileId),
    );
    const [fileId] = ids;
    if (ids.size !== 1 || fileId === undefined) return [];
    return [{ bundleId: row.bundleId, path: row.path, fileId }];
  });
  for (let start = 0; start < found.length; start += BACKFILL_CHUNK) {
    await env.DB.batch(
      found
        .slice(start, start + BACKFILL_CHUNK)
        .map((target) => setBundleFileIdStmt(env.DB, target)),
    );
  }
  return { updated: found.length };
}

/** Kegagalan tulis yang aman diulang setelah memuat ulang keadaan: penjaga CAS, deadlock, atau nomor bundel bentrok. */
function isRetryableBundleError(error: unknown): boolean {
  if (isRetryableWriteError(error)) return true;
  return (
    error instanceof DbError &&
    error.kind === 'duplicate' &&
    error.key?.endsWith('cl_bundles_number') === true
  );
}

interface BundleWrite {
  action: 'countrylock.publish' | 'countrylock.reactivate';
  manifest: Omit<ClManifest, 'number'>;
  fileIds: ReadonlyMap<string, string>;
  note: string;
  sourceNumber: number | null;
  guard: ReturnType<typeof draftGuardStmts>;
  /** Dipesan SEBELUM bundel terakhir dibaca untuk dibandingkan (lihat `reserveBundleNumber`). */
  reserved: Awaited<ReturnType<typeof reserveBundleNumber>>;
}

async function writeBundle(env: Env, plan: BundleWrite, actor: ActorRef): Promise<ClBundleDto> {
  const { number, statements: numberStatements } = plan.reserved;
  const now = nowIso(env);
  const manifest: ClManifest = { ...plan.manifest, number };
  const record: ClBundleRecord = {
    id: newId(),
    number,
    computerHash: manifest.computerHash,
    routerHash: manifest.routerHash,
    minApp: manifest.minApp,
    manifestJson: JSON.stringify(manifest),
    note: plan.note,
    publishedBy: actor.email,
    sourceNumber: plan.sourceNumber,
    createdAt: now,
  };
  await env.DB.batch([
    ...plan.guard,
    ...numberStatements,
    insertBundleStmt(env.DB, record),
    insertBundleFilesStmt(
      env.DB,
      record.id,
      manifest.files.map((file) => ({ ...file, fileId: plan.fileIds.get(file.path) })),
    ),
    writeAudit(env.DB, {
      ts: now,
      actor: actor.email,
      action: plan.action,
      target: `Bundel ${number}`,
      targetId: record.id,
      before: null,
      after: {
        number,
        computerHash: record.computerHash,
        routerHash: record.routerHash,
        fileCount: manifest.files.length,
        note: record.note,
        sourceNumber: record.sourceNumber,
      },
    }),
  ]);
  return toBundleDto(record, manifest.files.length);
}

/**
 * Menerbitkan draf sebagai bundel baru. Ditolak `CONFLICT` bila ada temuan ber-severity error atau draf sama dengan
 * bundel terbit terakhir. Nomor dari penghitung CAS dan penjaga sidik jari draf berada di `batch()` yang sama dengan
 * penulisan; nomor dipesan sebelum draf dibandingkan, jadi bundel lain yang terbit di sela itu membatalkan penulisan
 * dan draf dihitung ulang (yang kalah biasanya menjadi `changed = false` = `CONFLICT`): nomor tidak pernah ganda dan
 * isi yang sama tidak terbit dua kali.
 */
export async function publishClBundle(
  env: Env,
  input: PublishClBundleInput,
  actor: ActorRef,
): Promise<ClBundleDto> {
  for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt++) {
    const reserved = await reserveBundleNumber(env.DB);
    const draft = await computeDraft(env);
    if (draft.hasErrors) {
      throw appError('CONFLICT', 'Draf masih memuat kesalahan. Perbaiki lalu coba lagi.');
    }
    if (!draft.dto.changed) {
      throw appError('CONFLICT', 'Tidak ada perubahan sejak bundel terakhir diterbitkan');
    }
    try {
      return await writeBundle(
        env,
        {
          action: 'countrylock.publish',
          manifest: {
            schema: MANIFEST_SCHEMA,
            minApp: MIN_APP,
            computerHash: draft.dto.computerHash,
            routerHash: draft.dto.routerHash,
            files: draft.manifestFiles,
            firmwares: draft.manifestFirmwares,
          },
          fileIds: draft.fileIds,
          note: input.note,
          sourceNumber: null,
          guard: draftGuardStmts(env.DB, draft.fingerprint),
          reserved,
        },
        actor,
      );
    } catch (error) {
      if (!isRetryableBundleError(error)) throw error;
    }
  }
  throw staleError(STALE_MESSAGE);
}

/**
 * Memeriksa skrip bundel lama seperti Terbitkan, dengan pengaturan dan firmware milik bundel itu sendiri (bukan draf):
 * karakter tersembunyi lebih dulu, lalu dapat tidaknya skrip firmware dikirim. Menolak (`CONFLICT`) dengan menyebut
 * berkas dan barisnya, juga bila isi yang diperlukan hilang atau `settings.json`-nya tak terbaca (tak boleh terlewati).
 */
async function assertBundleScripts(env: Env, manifest: ClManifest): Promise<void> {
  const files: ClDraftFile[] = [];
  for (const file of manifest.files) {
    if (file.role === 'router') continue;
    const text = await revisionText(env.DB, file.sha256);
    if (text === null) {
      throw appError('CONFLICT', `${file.path}: isi berkas di bundel ini tidak ditemukan`);
    }
    files.push({ ...file, text });
  }
  const settings = files.find((file) => file.role === 'settings');
  if (settings === undefined) {
    throw appError('CONFLICT', `${SETTINGS_PATH}: tidak ada di bundel ini`);
  }
  const parsed = parseSettingsFile(settings.text ?? '');
  if (!parsed.ok) throw appError('CONFLICT', `${settings.path}: ${parsed.error}`);
  const scripts = files.filter((file) => file.role === 'script');
  for (const script of scripts) {
    const line = hiddenCharLine(script.text ?? '');
    if (line !== null) throw appError('CONFLICT', `${script.path}: ${hiddenCharMessage(line)}`);
  }
  const drivers = scriptDriversOf(files, manifest.firmwares);
  for (const script of scripts) {
    const [issue] = sendableIssues(
      script.path,
      script.text ?? '',
      driversOfScript(drivers, script.path),
    );
    if (issue !== undefined) throw appError('CONFLICT', `${script.path}: ${issue.message}`);
  }
}

/**
 * Mengaktifkan ulang bundel lama sebagai bundel BARU (nomor berikutnya, `sourceNumber` = nomor asal) dengan isi persis
 * bundel asal (manifest disalin; revisi berkas tak perlu masih sama dengan draf). Ditolak `CONFLICT` bila isinya sudah
 * sama dengan bundel terbit terakhir.
 */
export async function reactivateClBundle(
  env: Env,
  input: ReactivateClBundleInput,
  actor: ActorRef,
): Promise<ClBundleDto> {
  const source = await getBundleByNumber(env.DB, Number(input.number));
  if (source === null) throw appError('NOT_FOUND', 'Bundel tidak ditemukan');
  const sourceManifest = parseManifest(source);
  // Bundel berskema lama tak dapat disalin apa adanya (tak memuat id Merk): admin menyalin isinya ke draf lalu menerbitkan.
  if ((sourceManifest.schema as number) !== MANIFEST_SCHEMA) {
    throw appError('CONFLICT', LEGACY_SCHEMA_MESSAGE);
  }
  const recordProblem = routerRecordProblem(sourceManifest.files);
  if (recordProblem !== null) throw appError('CONFLICT', recordProblem);
  await assertBundleScripts(env, sourceManifest);
  const sourceFileIds = await bundleFileIds(env.DB, source.id);
  for (let attempt = 0; attempt < PUBLISH_ATTEMPTS; attempt++) {
    const reserved = await reserveBundleNumber(env.DB);
    const latest = await latestBundle(env.DB);
    if (
      latest !== null &&
      sameContent(
        parseManifest(latest),
        sourceManifest.computerHash,
        sourceManifest.routerHash,
        sourceManifest.firmwares,
      )
    ) {
      throw appError('CONFLICT', 'Bundel terbit terakhir sudah berisi sama dengan bundel ini');
    }
    try {
      return await writeBundle(
        env,
        {
          action: 'countrylock.reactivate',
          manifest: {
            schema: MANIFEST_SCHEMA,
            minApp: sourceManifest.minApp,
            computerHash: sourceManifest.computerHash,
            routerHash: sourceManifest.routerHash,
            files: sourceManifest.files,
            firmwares: sourceManifest.firmwares,
          },
          fileIds: sourceFileIds,
          note: input.note,
          sourceNumber: source.number,
          guard: [],
          reserved,
        },
        actor,
      );
    } catch (error) {
      if (!isRetryableBundleError(error)) throw error;
    }
  }
  throw staleError(STALE_MESSAGE);
}
