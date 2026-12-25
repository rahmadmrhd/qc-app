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
// `step.key` -- ADA (atau badan GET tak terbaca sebagai array) = batalkan HANYA langkah ini, jangan `DELETE`.
//
// Sandi router hanya hidup di header `Authorization` per permintaan, sama seperti `rest-client.ts`/`inventory-client.ts`;
// `applyStep`/`applyPlan` TIDAK PERNAH melempar.

import { isIpv4 } from '@countrylock/multi/lease';
import {
  type ApplyFailureReason,
  type ApplyObjectType,
  type ApplyPlanResult,
  type ApplyStep,
  MARKER_SCRIPT_NAME,
} from '@countrylock/router';
import type { ClProfile } from '@shared/countrylock-bundle';
import {
  PATH_ADDRESSES,
  PATH_BRIDGE_PORTS,
  PATH_BRIDGES,
  PATH_DHCP_NETWORKS,
  PATH_DHCP_SERVERS,
  PATH_NAT,
  PATH_POOLS,
} from './inventory-client';
import {
  DEFAULT_TIMEOUT_MS,
  expectWriteOk,
  type Outcome,
  PATH_SCRIPT,
  type ProbeRouterOptions,
  ROUTER_ID_PATTERN,
  type RouterRequestResult,
  type RouterWriteMethod,
  sendRouterRequest,
  validObjectId,
} from './rest-client';

/** Jalur koleksi REST per `ApplyObjectType` -- SATU sumber dengan `inventory-client.ts` (langkah 2): jalur ini
 *  diekspor dari sana dan diimpor di sini, bukan diduplikasi, supaya kedua berkas tak pernah menyimpang diam-diam. */
const COLLECTION_PATH: Record<ApplyObjectType, string> = {
  bridge: PATH_BRIDGES,
  address: PATH_ADDRESSES,
  pool: PATH_POOLS,
  dhcpServer: PATH_DHCP_SERVERS,
  dhcpNetwork: PATH_DHCP_NETWORKS,
  nat: PATH_NAT,
};

/**
 * Bentuk gagal bersama tanpa `atStep` -- dipakai `StepOutcome` (hasil internal), `ApplyStepResult` (lewat
 * `& { atStep: ApplyStep }`), dan kegagalan `findPoolByName` (yang bukan bagian union `StepOutcome` karena punya
 * cabang sukses berbeda, `record`).
 */
type Failure = {
  ok: false;
  outcome: Outcome;
  /** Kode INTERNAL tetap (`ApplyFailureReason`, `@countrylock/router`: `changed-since-review`/`pool-in-use`/
   *  `pool-check-failed`/`pool-ranges-missing`/`pool-id-invalid`) -- BUKAN teks bebas RouterOS, yang ada di
   *  `routerDetail` (field terpisah): sesuatu yang nanti menerjemahkan `reason` ke teks UI Indonesia harus BISA
   *  membedakan kode tetap dari teks mentah router (Inggris, tak tepercaya, tak boleh "diterjemahkan"). */
  reason?: ApplyFailureReason;
  /** Pesan galat MENTAH dari badan jawaban router 4xx/5xx yang TAK TERDUGA (`errorDetail`, §5.2a `detail`/
   *  `message`) -- hanya terisi saat kegagalan BERASAL dari status HTTP yang router sungguh kembalikan
   *  (`failUnexpectedStatus`); kosong untuk kegagalan yang asalnya logika di sini sendiri (`actualId` tak sah,
   *  pool belum ada, dst. -- itu punya `reason` kode tetapnya, bukan teks router). TAK PERNAH dicampur ke `reason`. */
  routerDetail?: string;
};

export type ApplyStepResult = { ok: true } | (Failure & { atStep: ApplyStep });

/** Hasil langkah internal TANPA `atStep` -- `applyStep` yang membungkusnya persis sebelum dikembalikan ke pemanggil. */
type StepOutcome = { ok: true } | Failure;

const ok = (): StepOutcome => ({ ok: true });
function fail(outcome: Outcome, reason?: ApplyFailureReason, routerDetail?: string): Failure {
  const result: Failure = { ok: false, outcome };
  if (reason !== undefined) result.reason = reason;
  if (routerDetail !== undefined) result.routerDetail = routerDetail;
  return result;
}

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
 * `record` (hasil `GET`) mengandung SEMUA field `expected`, dengan nilai sama? Dipakai HANYA oleh
 * pengecekan-sebelum-tulis (K7, `preWriteCheck`: `record` = hasil `GET` ulang lewat `actualId`) -- TIDAK dipakai
 * pencarian pool menurut nama (`findPoolByName` membandingkan `entry.name` langsung) atau `writePool` (bandingkan
 * `ranges` lewat `fieldValue` langsung), dan TIDAK dipakai untuk memverifikasi hasil `PUT`/`PATCH` (sukses tulis
 * dinilai murni dari status HTTP, lihat `expectWriteSuccess` -- bukan isi badan: badan jawaban router pada sukses
 * tulis tak dijamin sama persis dengan yang dikirim). Hanya key di `expected` yang diperiksa (field lain pada
 * `record`, mis. `.id`/`dynamic`, diabaikan apa adanya). `disabled`
 * yang TAK ADA di `record` dianggap `'false'` (konvensi RouterOS: field disabled sering absen saat nilainya
 * `false`, sama seperti pembaca `mapBridges`/`mapAddresses`/`mapNat` di `inventory-client.ts`); field LAIN yang
 * tak ada di `record` dianggap TAK COCOK (gagal tertutup -- lebih aman menolak tulis daripada menebak ekuivalensi
 * kosong).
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

/**
 * Validasi host/port + rakit `base`/`authorization` -- logika yang SAMA (sengaja, bukan diimpor) dengan bagian
 * awal `probeRouter` (`rest-client.ts`) dan `readRouterInventory` (`inventory-client.ts`). TIDAK diekstrak jadi
 * fungsi bersama di `rest-client.ts` karena di sana ia hanya hidup inline di dalam `probeRouter` (bukan fungsi
 * tersendiri yang sudah diekspor) -- mengekstraknya berarti mengubah bentuk `probeRouter` yang sudah
 * di-review/merger langkah 2, demi duplikasi 6 baris yang berisiko kecil.
 */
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

/**
 * Pesan galat dari badan jawaban 4xx/5xx RouterOS -- §5.2a: `{"error":<kode>,"message":<pesan>,"detail":<alasan>}`.
 * `detail` diutamakan (alasan paling spesifik tentang MENGAPA router menolak permintaan, mis. "field tak
 * dikenal"/"nilai ditolak router"); jatuh ke `message` bila `detail` tak ada atau kosong (sebagian galat, mis.
 * `401`/`500` generik, tak punya `detail` sama sekali). `null` bila badan tak terbaca sebagai objek atau tak satu
 * pun field berupa string tak kosong -- TAK PERNAH melempar pada badan bukan-JSON/bukan-objek. Dipakai
 * `failUnexpectedStatus` untuk mengisi `Failure.routerDetail`; tak pernah memengaruhi `outcome`/keputusan
 * berhenti-atau-lanjut `applyPlan`.
 */
function errorDetail(json: unknown): string | null {
  const record = asRecord(json);
  if (record === null) return null;
  const detail = asString(record.detail);
  if (detail !== null && detail !== '') return detail;
  const message = asString(record.message);
  return message !== null && message !== '' ? message : null;
}

/**
 * Bungkus status HTTP TAK TERDUGA (bukan hasil yang punya kode `reason` khususnya sendiri, mis. `404` pada
 * pengecekan-sebelum-tulis) jadi `Failure`, membawa `errorDetail` badan jawaban ke `routerDetail` bila ada --
 * dipakai SETIAP kali kode di sini menerima status yang bukan `2xx` atau `404` dari router dan tak punya
 * penjelasan lebih spesifik dari dirinya sendiri: jalur tulis (`expectWriteSuccess`) MAUPUN jalur baca
 * (`preWriteCheck`, `checkPoolNotReferenced`, `findPoolByName`) yang GET-nya sendiri dijawab status tak terduga.
 * Operator yang menulis ke infrastruktur nyata butuh tahu MENGAPA, bukan cuma status mentah.
 */
function failUnexpectedStatus(status: number, json: unknown): Failure {
  const detail = errorDetail(json);
  return detail === null
    ? fail(outcomeForStatus(status))
    : fail(outcomeForStatus(status), undefined, detail);
}

/**
 * Status permintaan TULIS (`PUT`/`PATCH`/`DELETE`) ada di rentang 2xx APA PUN? Sukses tulis = status 2xx mana
 * pun, BUKAN status eksak tertentu (`201` untuk `PUT`, `200` untuk `PATCH`, `204` untuk `DELETE`) -- bentuk REST
 * RouterOS §5.2a BELUM diverifikasi di router nyata, dan router mungkin menjawab `200` pada `PUT`/`DELETE` yang
 * sebenarnya SUKSES; mencocokkan status eksak akan melaporkan tulis yang SUNGGUH berhasil sebagai gagal dan
 * menghentikan `applyPlan` secara keliru. HANYA untuk permintaan TULIS -- `GET` (pengecekan-sebelum-tulis,
 * pencarian pool menurut nama, pengecekan pool yatim) tetap mencocokkan `200` EKSAK (lihat
 * `preWriteCheck`/`findPoolByName`/`checkPoolNotReferenced`): itu bukan "sukses tulis", badannya sendiri yang
 * diandalkan, bukan sekadar statusnya.
 */
function expectWriteSuccess(result: RouterRequestResult): StepOutcome {
  if (!result.ok) return result;
  // Minor #8 (perbaikan final putaran whole-branch, review akhir): `expectWriteOk` (`rest-client.ts`) -- SATU
  // definisi "status 2xx" dipakai di sini dan di `credential-rotation.ts` (`writeNewPassword`); konstruksi
  // `Failure` detail (`failUnexpectedStatus`) tetap di sini, khusus untuk jalur `applyPlan`.
  if (!expectWriteOk(result)) return failUnexpectedStatus(result.status, result.json);
  return ok();
}

/** `send` + `expectWriteSuccess` -- SETIAP permintaan TULIS (`PUT`/`PATCH`/`DELETE`) di sini melalui dua langkah
 *  yang SAMA; satu titik supaya kelima pemanggil (`applyStep` add/update/remove, `writePool` PATCH/PUT) tak
 *  mengulang pasangan ini sendiri-sendiri. */
function sendWrite(
  ctx: Ctx,
  path: string,
  method: RouterWriteMethod,
  body?: Record<string, string>,
): Promise<StepOutcome> {
  return send(ctx, path, method, body).then(expectWriteSuccess);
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
  if (id === undefined || !ROUTER_ID_PATTERN.test(id)) {
    return fail('bad-response', 'changed-since-review');
  }
  const result = await send(ctx, `${collectionPath}/${id}`, 'GET');
  if (!result.ok) return result;
  if (result.status === 404) return fail('bad-response', 'changed-since-review');
  if (result.status !== 200) return failUnexpectedStatus(result.status, result.json);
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
 * tak terbaca sebagai array (tak dapat memverifikasi dengan aman) = batalkan (gagal tertutup), jangan `DELETE`.
 */
async function checkPoolNotReferenced(ctx: Ctx, poolName: string): Promise<StepOutcome> {
  const result = await send(ctx, PATH_DHCP_SERVERS, 'GET');
  if (!result.ok) return result;
  if (result.status !== 200) return failUnexpectedStatus(result.status, result.json);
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
): Promise<{ ok: true; record: Record<string, unknown> | null } | Failure> {
  const result = await send(ctx, PATH_POOLS, 'GET');
  if (!result.ok) return result;
  if (result.status !== 200) return failUnexpectedStatus(result.status, result.json);
  if (!Array.isArray(result.json)) return fail('bad-response');
  for (const entry of result.json) {
    if (isRecord(entry) && entry.name === name) return { ok: true, record: entry };
  }
  return { ok: true, record: null };
}

/**
 * Tulis sub-operasi pool (K4): dipanggil HANYA saat `step.pool` terisi. `ranges` kosong (`?? ''` di
 * `buildApplyPlan` saat `poolRanges` tak terhitung) adalah KEGAGALAN, bukan dikirim sebagai pool tanpa rentang.
 *
 * K11 (pengecekan-sebelum-tulis K7 diperluas ke sub-operasi pool): saat `pool.expectedActual` terisi -- pool ini
 * DIPAKAI ULANG, bukan disintesis baru -- bandingkan `ranges` pool AKTUAL (hasil `findPoolByName` di bawah, GET
 * yang SAMA, tanpa GET tambahan) dengan `expectedActual.ranges` SEBELUM `PATCH`: pool hilang atau rentangnya
 * sudah beda dari snapshot diff-time = berhenti "changed-since-review", persis pola K7 untuk objek utama; lolos
 * = `PATCH` `.id`-nya (dilewati sama sekali bila `ranges` sudah sama, tanpa PATCH kosong).
 *
 * K-final #2a (drift pada pool BARU yang lahir jadi ada, menutup celah yang K11 belum tutup sepenuhnya): pool
 * BARU disintesis (`pool.expectedActual` TAK ADA) seharusnya TAK ADA di router sama sekali -- bila
 * `findPoolByName` kini MENEMUKAN pool dengan nama itu (lahir di antara diff dihitung dan apply ini dijalankan,
 * mis. operator lain memakai WinBox bersamaan, atau tabrakan nama pool K15 yang entah bagaimana lolos), itu
 * drift yang sama persis dengan yang K11 tutup untuk pool yang DIPAKAI ULANG -- gagal "changed-since-review"
 * TANPA mencoba PATCH sama sekali (bukan diam-diam menganggapnya milik rencana ini lalu PATCH, seperti perilaku
 * lama). Hanya PUT langsung (tanpa pengecekan apa pun) bila pool itu BENAR-BENAR tidak ada -- sama seperti
 * `op:'add'` pada objek lain (K7 hanya untuk `update`/`remove`).
 */
async function writePool(ctx: Ctx, pool: NonNullable<ApplyStep['pool']>): Promise<StepOutcome> {
  if (pool.ranges === '') return fail('bad-response', 'pool-ranges-missing');
  const lookup = await findPoolByName(ctx, pool.name);
  if (!lookup.ok) return lookup;
  const payload = { name: pool.name, ranges: pool.ranges };
  if (pool.expectedActual !== undefined) {
    // Pool DIPAKAI ULANG (K11): keadaan lama WAJIB masih sama dengan yang ditinjau operator.
    if (lookup.record === null) return fail('bad-response', 'changed-since-review');
    if (fieldValue(lookup.record, 'ranges') !== pool.expectedActual.ranges) {
      return fail('bad-response', 'changed-since-review');
    }
    // Minor #8 (perbaikan final putaran whole-branch, review akhir): `validObjectId` (`rest-client.ts`) --
    // SATU definisi `.id` dipakai di sini dan di `writeMarker`/`credential-rotation.ts`, bukan tiga salinan.
    const id = validObjectId(lookup.record);
    if (id === null) return fail('bad-response', 'pool-id-invalid');
    if (fieldValue(lookup.record, 'ranges') === pool.ranges) return ok();
    return sendWrite(ctx, `${PATH_POOLS}/${id}`, 'PATCH', payload);
  }
  // Pool BARU disintesis: TANPA keadaan lama untuk dibandingkan -- TAPI bila nama itu kini SUDAH ADA di router,
  // itu drift (K-final #2a di atas): gagal tertutup, tanpa mencoba PATCH.
  if (lookup.record !== null) return fail('bad-response', 'changed-since-review');
  return sendWrite(ctx, PATH_POOLS, 'PUT', payload);
}

/** Bungkus `StepOutcome` (hasil internal, tanpa `atStep`) jadi `ApplyStepResult` (hasil publik `applyStep`) --
 *  satu titik untuk pola `outcome.ok ? { ok: true } : { ...outcome, atStep: step }` yang berulang di ketiga
 *  cabang `op:'add'`/`'update'`/`'remove'` di bawah. */
function toStepResult(outcome: StepOutcome, step: ApplyStep): ApplyStepResult {
  return outcome.ok ? { ok: true } : { ...outcome, atStep: step };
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

    // dhcpServer `op:'update'` yang field MILIKNYA SENDIRI (name/interface/lease-time/address-pool) semua sudah
    // sama -- hanya `ranges` pool yang beda, DAN sub-operasi pool di atas MENANGANINYA (`step.pool !== undefined`)
    // -- membuat `step.payload` kosong `{}` (`diffFields` di `apply-plan.ts`). Mengirim PATCH berbadan kosong ke
    // koleksinya sendiri tak mengubah apa pun (tulisan SUNGGUHAN sudah terjadi lewat pool di atas) dan bentuk REST
    // RouterOS untuk PATCH kosong belum terverifikasi (§5.2a) -- bisa jadi malah ditolak router nyata. Lewati
    // PATCH itu sepenuhnya. Syarat `step.pool !== undefined` di sini (bukan hanya payload kosong) menjamin alasan
    // di atas SUNGGUH berlaku: tanpa sub-operasi pool yang sudah berjalan, payload kosong tak punya penjelasan
    // "tulisan sudah terjadi di tempat lain" sama sekali. `op:'add'`-nya SELALU payload lengkap (`dhcpServerFields`
    // penuh, tak pernah lewat `diffFields`), jadi guard ini sengaja tak menyentuh `add`.
    if (
      step.type === 'dhcpServer' &&
      step.op === 'update' &&
      step.pool !== undefined &&
      Object.keys(step.payload).length === 0
    ) {
      return { ok: true };
    }

    if (step.op === 'add') {
      return toStepResult(await sendWrite(ctx, collectionPath, 'PUT', step.payload), step);
    }
    if (step.op === 'update') {
      const id = step.actualId;
      // Tak terbukti mustahil secara statis oleh TypeScript (narrowing tak menembus panggilan `preWriteCheck` di
      // atas), tapi SECARA PERILAKU tak tercapai: `preWriteCheck` di atas sudah menolak `actualId` hilang/tak sah
      // sebelum titik ini (lihat baris itu) untuk SETIAP `op:'update'`/`'remove'`. Dipertahankan sengaja sebagai
      // jaring gagal-tertutup kedua -- biaya satu baris vs risiko membangun URL `.../undefined` dan mengirim
      // PATCH/DELETE nyata ke jalur itu bila invarian ini pernah lepas (refactor, urutan berubah, dst.); feature
      // ini menulis ke router sungguhan, jadi gagal tertutup lebih diutamakan daripada menghapus "kode mati".
      if (id === undefined) return { ok: false, outcome: 'bad-response', atStep: step };
      return toStepResult(
        await sendWrite(ctx, `${collectionPath}/${id}`, 'PATCH', step.payload),
        step,
      );
    }
    // step.op === 'remove' -- sama dengan penjelasan guard `id === undefined` pada 'update' di atas.
    const id = step.actualId;
    if (id === undefined) return { ok: false, outcome: 'bad-response', atStep: step };
    return toStepResult(await sendWrite(ctx, `${collectionPath}/${id}`, 'DELETE'), step);
  } catch {
    return { ok: false, outcome: 'unavailable', atStep: step };
  }
}

/**
 * Jalankan `plan` BERURUTAN (tak pernah paralel -- urutan ketergantungan G2). Berhenti pada kegagalan PERTAMA
 * (G3): langkah yang gagal TAK masuk `completed` maupun `remaining`, hanya `failedAt`. `onProgress` dipanggil
 * setelah TIAP langkah (sukses maupun yang gagal) dengan argumen yang SAMA dengan `completed`/`remaining` hasil
 * akhir pada panggilan terakhir itu.
 *
 * Perbaikan final (alasan kegagalan hilang antara Task 4 dan Task 6/7): `failedAt` kini didampingi `failure`
 * (`ApplyFailure`, `@countrylock/router`) yang membawa `outcome`/`reason`/`routerDetail` dari `applyStep` --
 * sebelumnya info itu DIBUANG di sini sebelum sampai ke jembatan/dialog, sehingga operator hanya melihat "1
 * gagal: <tipe>: <key>" tanpa tahu APAKAH itu drift (hitung ulang diff), kegagalan auth, penolakan router
 * (dengan detail), atau pool yang masih dipakai. `failure` TAK ADA (`undefined`) bila `failedAt === null`.
 */
export async function applyPlan(
  options: ProbeRouterOptions,
  plan: ApplyStep[],
  onProgress: (done: ApplyStep[], remaining: ApplyStep[]) => void,
): Promise<ApplyPlanResult> {
  const completed: ApplyStep[] = [];
  for (let index = 0; index < plan.length; index++) {
    const step = plan[index];
    if (step === undefined) continue;
    // Tanpa try/catch di sini: `applyStep` sudah membungkus SELURUH badannya sendiri (lihat try/catch di atas) dan
    // TAK PERNAH melempar -- try/catch kedua di sini akan jadi kode mati.
    const result = await applyStep(options, step);
    if (result.ok) {
      completed.push(step);
      onProgress(completed.slice(), plan.slice(index + 1));
      continue;
    }
    const remaining = plan.slice(index + 1);
    onProgress(completed.slice(), remaining);
    const failure: ApplyPlanResult['failure'] = { outcome: result.outcome };
    if (result.reason !== undefined) failure.reason = result.reason;
    if (result.routerDetail !== undefined) failure.routerDetail = result.routerDetail;
    return { completed, failedAt: step, remaining, failure };
  }
  return { completed, failedAt: null, remaining: [] };
}

// --- Langkah 4 (penanda penuh): `writeMarker` dan pendukungnya di bawah TIDAK dipanggil `applyStep`/`applyPlan`
// di atas sama sekali -- urusan penanda terpisah dari eksekusi rencana konfigurasi, dipanggil `ipc.ts` SENDIRI
// tepat setelah `applyPlan` mengembalikan sukses TOTAL (lihat komentar di titik pemanggilan di sana). ---

/**
 * Mode (`'single'`/`'multi'`) dari bridge yang SEDANG memegang port AKTIF di router (§5.1): profil PERTAMA (urutan
 * array `profiles`) yang `modes.single.interfaceBridge` ATAU `modes.multi.interfaceBridge`-nya cocok dengan
 * `activeBridge` menang -- dalam satu profil, `single` diperiksa lebih dulu. Murni, tanpa I/O: `activeBridge`
 * sudah dibaca pemanggil (`ipc.ts`, lewat `readBridgePortBridges` di bawah).
 *
 * `activeBridge === null`, atau tak satu pun `interfaceBridge` di `profiles` yang cocok (mis. router baru selesai
 * disinkronkan tapi belum ada port dipindah ke bridge Country Lock sama sekali -- rotasi interface fase 6 belum
 * ada) -> `''` ("belum ditentukan"). BUKAN kegagalan: `writeMarker` tetap dipanggil dengan `mode: ''`, penanda
 * struktural (G1) tak boleh gagal hanya karena mode belum dapat ditentukan.
 */
export function resolveActiveMode(profiles: ClProfile[], activeBridge: string | null): string {
  if (activeBridge === null) return '';
  for (const profile of profiles) {
    if (profile.modes.single.interfaceBridge === activeBridge) return 'single';
    if (profile.modes.multi.interfaceBridge === activeBridge) return 'multi';
  }
  return '';
}

/**
 * Nama bridge pemegang port yang TIDAK `disabled` di `/interface/bridge/port` (§5.1, mode-detection) -- satu `GET`
 * ringan (satu koleksi, bukan 7 seperti langkah 2), urut jawaban router, tanpa duplikat. Dipakai `ipc.ts` SEBELUM
 * memanggil `writeMarker`, LEWAT `resolveActiveMode` di atas untuk setiap bridge yang dikembalikan di sini sampai
 * ketemu yang cocok -- bukan dipakai `applyStep`/`applyPlan` (bukan bagian rencana konfigurasi langkah 3).
 *
 * Gagal (transport maupun status tak terduga) -> `ok:false`; pemanggil memperlakukannya sebagai "mode belum
 * dapat ditentukan" (lihat komentar `resolveActiveMode`), BUKAN kegagalan penulisan penanda. Tak pernah melempar.
 */
export async function readBridgePortBridges(
  options: ProbeRouterOptions,
): Promise<{ ok: true; bridges: string[] } | { ok: false; outcome: Outcome }> {
  try {
    const resolved = resolveCtx(options);
    if (!resolved.ok) return resolved;
    const result = await send(resolved.ctx, PATH_BRIDGE_PORTS, 'GET');
    if (!result.ok) return result;
    if (result.status !== 200) {
      return { ok: false, outcome: failUnexpectedStatus(result.status, result.json).outcome };
    }
    // Minor #3 (perbaikan final putaran whole-branch, review akhir): gagal TERTUTUP seperti `findPoolByName`
    // dan `writeMarker` di berkas ini -- badan GET yang bukan array bukan "tanpa port aktif", bentuk jawaban
    // router tak dipercaya di sini juga. Fail-open sebelumnya ("ok:true, bridges:[]") membuat mode-detection
    // diam-diam menyimpulkan "mode belum dapat ditentukan" dari jawaban yang sebenarnya tak terbaca.
    if (!Array.isArray(result.json)) return { ok: false, outcome: 'bad-response' };
    const bridges: string[] = [];
    for (const entry of result.json) {
      if (!isRecord(entry)) continue;
      if (fieldValue(entry, 'disabled') === 'true') continue;
      const bridge = asString(entry.bridge);
      if (bridge !== null && !bridges.includes(bridge)) bridges.push(bridge);
    }
    return { ok: true, bridges };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}

/**
 * Tulis penanda `qc-state` di router (§5.1, G1): dipanggil TEPAT setelah `applyPlan` (di `ipc.ts`) mengembalikan
 * sukses TOTAL. Pola PERSIS `findPoolByName`/`writePool`: `GET` daftar skrip PENUH (bentuk jawaban tak dipercaya,
 * sama seperti `readMarker` di `rest-client.ts` -- bukan `?name=`), cari entri PERTAMA bernama `MARKER_SCRIPT_NAME`
 * (SAMA PERSIS dengan pilihan `readMarker`, supaya pembaca dan penulis selalu sepakat objek mana). Tak ada entri
 * itu -> `PUT` baru (`{name, source}`). Ada -> `.id`-nya divalidasi `validObjectId` (sama seperti `writePool`) lalu
 * `PATCH` (`{source}` saja, nama tak pernah diubah).
 *
 * `marker.mode` boleh `''` ("belum ditentukan", lihat `resolveActiveMode`) -- `parseMarker` (`@countrylock/router`)
 * hanya mensyaratkan `mode` berupa string sepanjang <= 32 karakter, jadi string kosong tetap sah dibaca ulang dan
 * TIDAK memengaruhi `markerState` (yang hanya membandingkan `routerHash`).
 *
 * Tak pernah melempar; kegagalan di langkah mana pun (GET, atau PUT/PATCH) -> `{ok:false, outcome}`.
 */
export async function writeMarker(
  options: ProbeRouterOptions,
  marker: { bundle: number; routerHash: string; mode: string },
  now: () => string,
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  return writeScript(
    options,
    MARKER_SCRIPT_NAME,
    JSON.stringify({
      v: 1 as const,
      bundle: marker.bundle,
      routerHash: marker.routerHash,
      mode: marker.mode,
      at: now(),
    }),
  );
}

/** Tulis `source` objek skrip `name` (dibuat bila belum ada). Aturan pencarian dan kegagalan: lihat `writeMarker`. */
export async function writeScript(
  options: ProbeRouterOptions,
  name: string,
  source: string,
): Promise<{ ok: true } | { ok: false; outcome: Outcome }> {
  try {
    const resolved = resolveCtx(options);
    if (!resolved.ok) return resolved;
    const ctx = resolved.ctx;

    const list = await send(ctx, PATH_SCRIPT, 'GET');
    if (!list.ok) return list;
    if (list.status !== 200) {
      return { ok: false, outcome: failUnexpectedStatus(list.status, list.json).outcome };
    }
    // Gagal TERTUTUP (sama dengan `findPoolByName`): badan GET yang bukan array bukan "daftar skrip kosong" --
    // tak dapat dipastikan qc-state ADA atau TIDAK, jadi jangan menebak lalu PUT baru (yang dapat melahirkan
    // entri qc-state DUPLIKAT bila ternyata sudah ada). Bentuk jawaban router tak dipercaya di sini juga.
    if (!Array.isArray(list.json)) return { ok: false, outcome: 'bad-response' };

    let found: Record<string, unknown> | null = null;
    for (const entry of list.json) {
      if (isRecord(entry) && entry.name === name) {
        found = entry;
        break;
      }
    }

    if (found === null) {
      const write = await sendWrite(ctx, PATH_SCRIPT, 'PUT', { name, source });
      return write.ok ? { ok: true } : { ok: false, outcome: write.outcome };
    }

    const id = validObjectId(found);
    if (id === null) return { ok: false, outcome: 'bad-response' };
    const write = await sendWrite(ctx, `${PATH_SCRIPT}/${id}`, 'PATCH', { source });
    return write.ok ? { ok: true } : { ok: false, outcome: write.outcome };
  } catch {
    return { ok: false, outcome: 'unavailable' };
  }
}
