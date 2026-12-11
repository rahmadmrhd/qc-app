// Eksekusi REST TULIS rencana penerapan router jump (langkah 3, terapkan). `applyStep` menulis SATU `ApplyStep`
// (Task 3, `@countrylock/router`) lewat `PUT`/`PATCH`/`DELETE`; `applyPlan` menjalankan daftar langkah BERURUTAN
// (tak pernah paralel -- urutan ketergantungan G2 wajib dihormati) dan berhenti pada kegagalan pertama (G3).
//
// Pengecekan sebelum menulis (K7): SEBELUM `PATCH`/`DELETE` (tak pernah untuk `PUT`), `applyStep` membaca ulang
// objek lewat `actualId` dan membandingkannya dengan `step.expectedActual` -- snapshot yang sudah ditinjau operator
// saat diff dihitung. `404` atau hasil yang BERBEDA = berhenti dengan outcome "berubah sejak ditinjau" TANPA pernah
// mencoba PATCH/DELETE.
//
// Sub-operasi pool (K4): saat `step.pool` terisi (hanya `type:'dhcpServer'`, `op` 'add'/'update'), pool ditulis
// LEBIH DULU (dicari lewat nama di `/ip/pool`; ADA -> `PATCH` `.id`-nya, TAK ADA -> `PUT` baru) sebelum `payload`
// DHCP Server-nya sendiri ditulis -- kedua tulisan itu SATU `ApplyStep` untuk `onProgress`/`completed`/`failedAt`:
// pool gagal ditulis = seluruh langkah gagal di titik itu, payload DHCP Server tak pernah dikirim.
//
// Pengecekan pool yatim (K8): sebelum `DELETE` pada `type:'pool'`+`op:'remove'`, `applyStep` membaca ULANG seluruh
// koleksi `/ip/dhcp-server` (ringan, satu koleksi) dan memastikan tak ada entri yang `address-pool`-nya menyebut
// `step.key` -- ADA (atau badan GET tak terbaca sebagai larik) = batalkan HANYA langkah ini, jangan `DELETE`.
//
// Sandi router hanya hidup di header `Authorization` per permintaan, sama seperti `rest-client.ts`/`inventory-client.ts`;
// `applyStep`/`applyPlan` TIDAK PERNAH melempar.

import { isIpv4 } from '@countrylock/multi/lease';
import type { ApplyObjectType, ApplyStep } from '@countrylock/router';
import {
  DEFAULT_TIMEOUT_MS,
  type Outcome,
  type ProbeRouterOptions,
  type RouterRequestResult,
  type RouterWriteMethod,
  sendRouterRequest,
} from './rest-client';

const PATH_BRIDGES = '/rest/interface/bridge';
const PATH_ADDRESSES = '/rest/ip/address';
const PATH_POOLS = '/rest/ip/pool';
const PATH_DHCP_SERVERS = '/rest/ip/dhcp-server';
const PATH_DHCP_NETWORKS = '/rest/ip/dhcp-server/network';
const PATH_NAT = '/rest/ip/firewall/nat';

/** Jalur koleksi REST per `ApplyObjectType` -- salinan literal dari `inventory-client.ts` (tidak diekspor di sana);
 *  disalin, bukan diimpor, supaya berkas yang sudah di-review langkah 2 tak perlu disentuh untuk fitur ini. */
const COLLECTION_PATH: Record<ApplyObjectType, string> = {
  bridge: PATH_BRIDGES,
  address: PATH_ADDRESSES,
  pool: PATH_POOLS,
  dhcpServer: PATH_DHCP_SERVERS,
  dhcpNetwork: PATH_DHCP_NETWORKS,
  nat: PATH_NAT,
};

/** `.id` RouterOS opak: berawalan `*`, lalu heksadesimal (§5.2a: mis. `*1`, `*3C`, `*18`). Divalidasi SEBELUM
 *  ditempel ke URL mana pun -- `actualId` adalah data router yang tak dipercaya bentuknya. */
const ID_PATTERN = /^\*[0-9A-Fa-f]+$/;

export type ApplyStepResult =
  | { ok: true }
  | { ok: false; outcome: Outcome; atStep: ApplyStep; reason?: string };

/** Hasil langkah internal TANPA `atStep` -- `applyStep` yang membungkusnya persis sebelum dikembalikan ke pemanggil. */
type StepOutcome = { ok: true } | { ok: false; outcome: Outcome; reason?: string };

const ok = (): StepOutcome => ({ ok: true });
const fail = (outcome: Outcome, reason?: string): StepOutcome =>
  reason === undefined ? { ok: false, outcome } : { ok: false, outcome, reason };

interface Ctx {
  base: string;
  authorization: string;
  fetchImpl: typeof fetch;
  timeoutMs: number;
  signal: AbortSignal | undefined;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return isRecord(value) ? value : null;
}

function asString(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

/** Status HTTP non-2xx/204 tak terduga pada permintaan TULIS -> `Outcome` yang paling cocok (pola sama dengan
 *  `fetchRouterJson`): `401`/`403` -> kredensial/izin, `>=500` -> router bermasalah, selain itu -> bentuk tak terduga. */
function outcomeForStatus(status: number): Outcome {
  if (status === 401 || status === 403) return 'auth-failed';
  if (status >= 500) return 'unavailable';
  return 'bad-response';
}

/** Baca field RouterOS longgar (pola sama dengan `inventory-client.ts`/`rest-client.ts`): string apa adanya,
 *  boolean/number dikonversi ke string, selain itu (termasuk tak ada) -> `null`. */
function fieldValue(record: Record<string, unknown>, key: string): string | null {
  const raw = record[key];
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'boolean' || typeof raw === 'number') return String(raw);
  return null;
}

/**
 * `record` (hasil `GET`/echo tulis RouterOS) mengandung SEMUA field `expected`, dengan nilai sama? Hanya key di
 * `expected` yang diperiksa (field lain pada `record`, mis. `.id`/`dynamic`, diabaikan apa adanya). `disabled` yang
 * TAK ADA di `record` dianggap `'false'` (konvensi RouterOS: field disabled sering absen saat nilainya `false`,
 * sama seperti pembaca `mapBridges`/`mapAddresses`/`mapNat` di `inventory-client.ts`); field LAIN yang tak ada di
 * `record` dianggap TAK COCOK (gagal tertutup -- lebih aman menolak tulis daripada menebak ekuivalensi kosong).
 */
function fieldsMatch(record: Record<string, unknown>, expected: Record<string, string>): boolean {
  for (const [key, expectedValue] of Object.entries(expected)) {
    const actual = fieldValue(record, key);
    if (actual === null) {
      if (key === 'disabled' && expectedValue === 'false') continue;
      return false;
    }
    if (actual !== expectedValue) return false;
  }
  return true;
}

function resolveCtx(
  options: ProbeRouterOptions,
): { ok: true; ctx: Ctx } | { ok: false; outcome: Outcome } {
  const { host, username, password } = options;
  const port = options.port ?? 80;
  if (!isIpv4(host) || !Number.isInteger(port) || port < 1 || port > 65535) {
    return { ok: false, outcome: 'unavailable' };
  }
  const signal = options.signal;
  if (signal?.aborted) return { ok: false, outcome: 'cancelled' };
  return {
    ok: true,
    ctx: {
      base: `http://${host}:${port}`,
      authorization: `Basic ${Buffer.from(`${username}:${password}`, 'utf8').toString('base64')}`,
      fetchImpl: options.fetchImpl ?? fetch,
      timeoutMs: options.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      signal,
    },
  };
}

function send(
  ctx: Ctx,
  path: string,
  method: RouterWriteMethod,
  body?: Record<string, string>,
): Promise<RouterRequestResult> {
  return sendRouterRequest(
    ctx.fetchImpl,
    ctx.base,
    path,
    method,
    ctx.authorization,
    ctx.timeoutMs,
    ctx.signal,
    body,
  );
}

/** Bungkus hasil `send` mentah jadi `StepOutcome`, menolak status tak terduga lewat `outcomeForStatus`. Dipakai
 *  jalur yang HANYA peduli status (bukan isi badan): pengecekan-sebelum-tulis dan pengecekan pool yatim. */
function expectStatus(result: RouterRequestResult, expected: number): StepOutcome {
  if (!result.ok) return result;
  if (result.status !== expected) return fail(outcomeForStatus(result.status));
  return ok();
}

/**
 * Pengecekan sebelum menulis (G3/K7): SEBELUM `op:'update'`/`'remove'`. `GET` objek lewat `actualId`, bandingkan
 * dengan `step.expectedActual`. `404`, hasil tak cocok, `actualId` hilang/tak sah, atau `expectedActual` hilang
 * (seharusnya tak pernah terjadi untuk `update`/`remove`, tapi `ApplyStep.expectedActual` tetap opsional secara
 * tipe -- gagal tertutup) = berhenti dengan `reason: 'changed-since-review'` TANPA pernah mencoba PATCH/DELETE.
 */
async function preWriteCheck(
  ctx: Ctx,
  collectionPath: string,
  step: ApplyStep,
): Promise<StepOutcome> {
  const id = step.actualId;
  if (id === undefined || !ID_PATTERN.test(id)) {
    return fail('bad-response', 'changed-since-review');
  }
  const result = await send(ctx, `${collectionPath}/${id}`, 'GET');
  if (!result.ok) return result;
  if (result.status === 404) return fail('bad-response', 'changed-since-review');
  if (result.status !== 200) return fail(outcomeForStatus(result.status));
  const record = asRecord(result.json);
  const expected = step.expectedActual;
  if (record === null || expected === undefined || !fieldsMatch(record, expected)) {
    return fail('bad-response', 'changed-since-review');
  }
  return ok();
}

/**
 * Pengecekan pool yatim (K8): SEBELUM `DELETE` pada `type:'pool'`+`op:'remove'`. `GET /ip/dhcp-server` ULANG (di
 * luar validasi longgar `RouterInventory` -- mitigasi risiko Minor #4 langkah 2: DHCP Server dengan field hilang
 * tetap dicek di sini) dan pastikan TAK ADA entri yang `address-pool`-nya menyebut `poolName`. ADA, atau badan GET
 * tak terbaca sebagai larik (tak dapat memverifikasi dengan aman) = batalkan (gagal tertutup), jangan `DELETE`.
 */
async function checkPoolNotReferenced(ctx: Ctx, poolName: string): Promise<StepOutcome> {
  const result = await send(ctx, PATH_DHCP_SERVERS, 'GET');
  if (!result.ok) return result;
  if (result.status !== 200) return fail(outcomeForStatus(result.status));
  if (!Array.isArray(result.json)) return fail('bad-response', 'pool-check-failed');
  const referenced = result.json.some(
    (entry) => isRecord(entry) && entry['address-pool'] === poolName,
  );
  if (referenced) return fail('bad-response', 'pool-in-use');
  return ok();
}

/** Cari pool di `/ip/pool` menurut NAMA (bukan `.id`: `ApplyStep.pool` tak membawa `.id`-nya sendiri, lihat K4). */
async function findPoolByName(
  ctx: Ctx,
  name: string,
): Promise<{ ok: true; record: Record<string, unknown> | null } | { ok: false; outcome: Outcome }> {
  const result = await send(ctx, PATH_POOLS, 'GET');
  if (!result.ok) return result;
  if (result.status !== 200) return { ok: false, outcome: outcomeForStatus(result.status) };
  if (!Array.isArray(result.json)) return { ok: false, outcome: 'bad-response' };
  for (const entry of result.json) {
    if (isRecord(entry) && entry.name === name) return { ok: true, record: entry };
  }
  return { ok: true, record: null };
}

/** Bungkus hasil `PUT`/`PATCH`: status yang diharapkan DAN field `payload` tercermin di badan jawaban (verifikasi
 *  pasca-tulis G3 -- RouterOS mengembalikan record penuh pada `200`/`201`, jadi memeriksanya murah). */
function verifyEcho(
  result: RouterRequestResult,
  payload: Record<string, string>,
  expectedStatus: number,
): StepOutcome {
  if (!result.ok) return result;
  if (result.status !== expectedStatus) return fail(outcomeForStatus(result.status));
  const record = asRecord(result.json);
  if (record === null || !fieldsMatch(record, payload)) {
    return fail('bad-response', 'write-not-reflected');
  }
  return ok();
}

/**
 * Tulis sub-operasi pool (K4): dipanggil HANYA saat `step.pool` terisi. Pool DICARI lewat nama -- ADA -> `PATCH`
 * `.id`-nya (dilewati sama sekali bila `ranges` sudah sama, tanpa PATCH kosong); TAK ADA -> `PUT` baru. `ranges`
 * kosong (`?? ''` di `buildApplyPlan` saat `poolRanges` tak terhitung) adalah KEGAGALAN, bukan dikirim sebagai pool
 * tanpa rentang.
 */
async function writePool(ctx: Ctx, pool: NonNullable<ApplyStep['pool']>): Promise<StepOutcome> {
  if (pool.ranges === '') return fail('bad-response', 'pool-ranges-missing');
  const lookup = await findPoolByName(ctx, pool.name);
  if (!lookup.ok) return lookup;
  const payload = { name: pool.name, ranges: pool.ranges };
  if (lookup.record !== null) {
    const id = asString(lookup.record['.id']);
    if (id === null || !ID_PATTERN.test(id)) return fail('bad-response', 'pool-id-invalid');
    if (fieldValue(lookup.record, 'ranges') === pool.ranges) return ok();
    const result = await send(ctx, `${PATH_POOLS}/${id}`, 'PATCH', payload);
    return verifyEcho(result, payload, 200);
  }
  const result = await send(ctx, PATH_POOLS, 'PUT', payload);
  return verifyEcho(result, payload, 201);
}

/** Jalankan SATU `ApplyStep` lewat REST. Tak pernah melempar. */
export async function applyStep(
  options: ProbeRouterOptions,
  step: ApplyStep,
): Promise<ApplyStepResult> {
  try {
    const resolved = resolveCtx(options);
    if (!resolved.ok) return { ok: false, outcome: resolved.outcome, atStep: step };
    const ctx = resolved.ctx;
    const collectionPath = COLLECTION_PATH[step.type];

    // K7: SEBELUM update/remove -- menjaga SELURUH langkah (termasuk sub-operasi pool di bawah, bila ada).
    if (step.op === 'update' || step.op === 'remove') {
      const pre = await preWriteCheck(ctx, collectionPath, step);
      if (!pre.ok) return { ...pre, atStep: step };
    }

    // K8: SEBELUM DELETE pool yatim -- pemeriksaan TAMBAHAN, di luar K7 di atas.
    if (step.type === 'pool' && step.op === 'remove') {
      const orphanCheck = await checkPoolNotReferenced(ctx, step.key);
      if (!orphanCheck.ok) return { ...orphanCheck, atStep: step };
    }

    // K4: sub-operasi pool -- SELALU sebelum payload DHCP Server-nya sendiri; gagal di sini = langkah gagal di
    // titik ini, payload DHCP Server tak pernah dikirim. `pool` tak pernah terisi untuk `op:'remove'` (apply-plan.ts).
    if (step.type === 'dhcpServer' && step.pool !== undefined) {
      const poolResult = await writePool(ctx, step.pool);
      if (!poolResult.ok) return { ...poolResult, atStep: step };
    }

    if (step.op === 'add') {
      const result = await send(ctx, collectionPath, 'PUT', step.payload);
      const outcome = verifyEcho(result, step.payload, 201);
      return outcome.ok ? { ok: true } : { ...outcome, atStep: step };
    }
    if (step.op === 'update') {
      const id = step.actualId;
      if (id === undefined) return { ok: false, outcome: 'bad-response', atStep: step };
      const result = await send(ctx, `${collectionPath}/${id}`, 'PATCH', step.payload);
      const outcome = verifyEcho(result, step.payload, 200);
      return outcome.ok ? { ok: true } : { ...outcome, atStep: step };
    }
    // step.op === 'remove'
    const id = step.actualId;
    if (id === undefined) return { ok: false, outcome: 'bad-response', atStep: step };
    const result = await send(ctx, `${collectionPath}/${id}`, 'DELETE');
    const outcome = expectStatus(result, 204);
    return outcome.ok ? { ok: true } : { ...outcome, atStep: step };
  } catch {
    return { ok: false, outcome: 'unavailable', atStep: step };
  }
}

/**
 * Jalankan `plan` BERURUTAN (tak pernah paralel -- urutan ketergantungan G2). Berhenti pada kegagalan PERTAMA
 * (G3): langkah yang gagal TAK masuk `completed` maupun `remaining`, hanya `failedAt`. `onProgress` dipanggil
 * setelah TIAP langkah (sukses maupun yang gagal) dengan argumen yang SAMA dengan `completed`/`remaining` hasil
 * akhir pada panggilan terakhir itu.
 */
export async function applyPlan(
  options: ProbeRouterOptions,
  plan: ApplyStep[],
  onProgress: (done: ApplyStep[], remaining: ApplyStep[]) => void,
): Promise<{ completed: ApplyStep[]; failedAt: ApplyStep | null; remaining: ApplyStep[] }> {
  const completed: ApplyStep[] = [];
  for (let index = 0; index < plan.length; index++) {
    const step = plan[index];
    if (step === undefined) continue;
    let result: ApplyStepResult;
    try {
      result = await applyStep(options, step);
    } catch {
      result = { ok: false, outcome: 'unavailable', atStep: step };
    }
    if (result.ok) {
      completed.push(step);
      onProgress(completed.slice(), plan.slice(index + 1));
      continue;
    }
    const remaining = plan.slice(index + 1);
    onProgress(completed.slice(), remaining);
    return { completed, failedAt: step, remaining };
  }
  return { completed, failedAt: null, remaining: [] };
}
