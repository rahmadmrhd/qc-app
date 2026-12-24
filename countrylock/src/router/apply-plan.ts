// Rencana penerapan router jump (langkah 3, terapkan): ubah `RouterDiff` (langkah 2) + `RouterInventory` mentah
// jadi daftar `ApplyStep[]` berurutan yang nanti dieksekusi `applyPlan`/`applyStep` (langkah eksekusi, proses
// utama desktop). Murni, tanpa I/O -- tak pernah memanggil REST sendiri.

import type { DhcpServerDiffFields, DiffItem, DiffItemKind, RouterDiff } from './reconcile';
import type { RouterInventory, RouterProbeOutcome } from './types';

/** Panjang maksimum nama pool RouterOS (sama dengan `ApplyPoolSchema.name` di `bridge-contract.ts`, `plain(100)`
 *  -- diekspor di sini, satu-satunya sumber, supaya kedua sisi tak diam-diam menyimpang; `bridge-contract.ts`
 *  mengimpornya dari sini, bukan mengetik ulang angkanya). */
export const POOL_NAME_MAX = 100;

export type ApplyOp = 'add' | 'update' | 'remove';
/** `'pool'` HANYA dipakai untuk `op: 'remove'` pada pool yatim (K8) -- `add`/`update` pool SELALU lewat
 *  `ApplyStep.pool` di dalam langkah `dhcpServer` (K4), tak pernah jadi langkah tersendiri. */
export type ApplyObjectType = 'bridge' | 'address' | 'dhcpServer' | 'dhcpNetwork' | 'nat' | 'pool';

export interface ApplyStep {
  op: ApplyOp;
  type: ApplyObjectType;
  /** Sama dengan `DiffItem.key` langkah 2. */
  key: string;
  /** `.id` RouterOS aktual (K7) -- ada untuk `update`/`remove`, tak ada untuk `add` (objek baru, router
   *  menentukan `.id`-nya sendiri saat PUT). */
  actualId?: string;
  /** Field RouterOS apa adanya untuk PUT/PATCH; kosong untuk `remove`. */
  payload: Record<string, string>;
  /**
   * Snapshot field RouterOS dari `DiffItem.actual` persis saat diff dihitung -- nilai yang sudah ditinjau
   * operator di dialog -- dipakai pengecekan sebelum-tulis langkah eksekusi (K7: `GET` ulang via `actualId`,
   * bandingkan dengan ini; beda = "berubah sejak ditinjau", berhenti tanpa menulis). `undefined` untuk
   * `op: 'add'` (tak ada `actual` sebelumnya untuk dibandingkan).
   */
  expectedActual?: Record<string, string>;
  /**
   * HANYA untuk `type: 'dhcpServer'` dan `op` 'add'/'update' (K4): pool yang harus ADA dengan rentang ini
   * SEBELUM `payload` (yang `address-pool`-nya menunjuk ke nama yang SAMA) ditulis. `remove` tak pernah
   * membawa ini -- pool yatimnya ditangani terpisah lewat `orphanPools`/`type: 'pool'`.
   *
   * K11: `expectedActual` (pengecekan sebelum-tulis K7, diperluas ke sub-operasi pool) HANYA diisi bila pool
   * ini DIPAKAI ULANG (ada pool aktual dengan nama yang sama saat diff dihitung) -- pool yang baru DISINTESIS
   * (nama belum ada di router sama sekali) tak punya keadaan lama untuk dibandingkan, persis seperti
   * `op: 'add'` pada objek lain yang tak membawa `ApplyStep.expectedActual`.
   */
  pool?: { name: string; ranges: string; expectedActual?: { ranges: string } };
}

export interface BuildApplyPlanResult {
  steps: ApplyStep[];
  /** Langkah yang SENGAJA dikeluarkan dari `steps` karena menyentuh alamat/bridge yang sedang dipakai koneksi
   *  REST aplikasi sendiri (K5c) -- operator tetap melihatnya, tapi tak dieksekusi otomatis. */
  blockedBySelfConnection: Array<{ type: ApplyObjectType; key: string }>;
}

/**
 * Kode kegagalan INTERNAL tetap dari `applyStep` (`desktop/src/main/router/apply-client.ts`) -- hanya terisi
 * bila kegagalan berasal dari pengecekan `applyStep` SENDIRI (K7/K8/K11, dan K-final #2a untuk pool baru yang
 * ternyata sudah ada), SEBELUM mencoba PATCH/PUT/DELETE apa pun -- BUKAN teks bebas dari badan jawaban router
 * (itu `ApplyFailure.routerDetail`, field terpisah; tak pernah dicampur ke sini). Dipisah dari `routerDetail`
 * supaya pemetaan ke teks UI (Indonesia) dapat membedakan kode tetap yang AMAN diterjemahkan dari teks mentah
 * router yang TAK TEPERCAYA dan tak boleh "diterjemahkan" begitu saja.
 */
export type ApplyFailureReason =
  | 'changed-since-review'
  | 'pool-in-use'
  | 'pool-check-failed'
  | 'pool-ranges-missing'
  | 'pool-id-invalid';

/**
 * Info kegagalan satu `ApplyStep` (perbaikan final: alasan kegagalan hilang antara Task 4 dan Task 6/7) --
 * `outcome` SELALU terisi (kelas galat tingkat tinggi, sama dengan `RouterProbeOutcome`); `reason` HANYA terisi
 * untuk kegagalan dari logika `applyStep` sendiri (lihat `ApplyFailureReason`); `routerDetail` HANYA terisi
 * untuk status HTTP tak terduga yang router SUNGGUH kembalikan (`failUnexpectedStatus` di `apply-client.ts`) --
 * teks mentah TAK TEPERCAYA, wajib dibersihkan (karakter kontrol/pengatur arah dibuang, panjang dibatasi)
 * sebelum dirender di UI mana pun.
 */
export interface ApplyFailure {
  outcome: RouterProbeOutcome;
  reason?: ApplyFailureReason;
  routerDetail?: string;
}

/** Hasil `applyPlan` (`apply-client.ts`, langkah eksekusi): `failure` membawa rincian kegagalan `failedAt`
 *  (lihat `ApplyFailure`) -- `undefined` bila `failedAt === null` (seluruh rencana sukses). */
export interface ApplyPlanResult {
  completed: ApplyStep[];
  failedAt: ApplyStep | null;
  remaining: ApplyStep[];
  failure?: ApplyFailure;
}

/** Pemetaan `DiffItemKind` -> `ApplyOp` (K5): `extra-discard` dan `extra-unknown` KEDUANYA jadi `remove`, tanpa
 *  dibedakan; `matches` tak masuk rencana sama sekali (`null`). */
function opFor(kind: DiffItemKind): ApplyOp | null {
  switch (kind) {
    case 'missing':
      return 'add';
    case 'differs':
      return 'update';
    case 'extra-discard':
    case 'extra-unknown':
      return 'remove';
    case 'matches':
      return null;
  }
}

/** Selisih dangkal dua representasi field RouterOS: hanya key `desired` yang nilainya beda dari `actual` (PATCH
 *  parsial, bukan objek penuh). */
function diffFields(
  desired: Record<string, string>,
  actual: Record<string, string>,
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(desired)) {
    if (actual[key] !== value) out[key] = value;
  }
  return out;
}

/** K6: `disabled` ikut dibandingkan sama seperti NAT -- bridge/address yang disabled tapi kalau tidak cocok
 *  dengan desired kini `differs` (lewat `reconcile.ts`'s `diffPlain`, bukan khusus di sini), dan `diffFields` di
 *  `buildFlatStep` otomatis menuliskan `disabled: 'false'` saat beda, tanpa kode khusus. */
function bridgeFields(value: { name: string; disabled: boolean }): Record<string, string> {
  return { name: value.name, disabled: value.disabled ? 'true' : 'false' };
}

function addressFields(value: {
  address: string;
  bridge: string;
  disabled: boolean;
}): Record<string, string> {
  return {
    address: value.address,
    interface: value.bridge,
    disabled: value.disabled ? 'true' : 'false',
  };
}

function dhcpNetworkFields(value: { network: string; gateway: string }): Record<string, string> {
  return { address: value.network, gateway: value.gateway };
}

function poolFields(value: { name: string; ranges: string }): Record<string, string> {
  return { name: value.name, ranges: value.ranges };
}

/** `NatDiffValue` tidak diekspor `reconcile.ts` -- tipenya diambil lewat indexed-access dari `RouterDiff` sendiri
 *  (struktural, tak perlu nama tipe aslinya). */
type NatValue = NonNullable<RouterDiff['nat'][number]['desired']>;

/** RouterOS literal `chain` ('srcnat'/'dstnat', TANPA strip -- dikonfirmasi `inventory-client.ts` `mapNat`:
 *  `if (chain !== 'srcnat' && chain !== 'dstnat') continue;`), BUKAN `NatDiffValue.kind` ('src-nat'/'dst-nat',
 *  label internal berstrip) apa adanya -- menulis `kind` mentah ke `chain` mengirim nama chain yang RouterOS
 *  tak kenal. `action` (verb RouterOS, BUKAN field `chain`) justru hyphenated SAMA PERSIS dengan `kind`, jadi
 *  `kind` dipakai langsung untuk `action` tanpa terjemahan -- lihat `buildNatStep`. */
function natChain(kind: NatValue['kind']): string {
  return kind === 'src-nat' ? 'srcnat' : 'dstnat';
}

function natFields(value: NatValue): Record<string, string> {
  const out: Record<string, string> = {
    chain: natChain(value.kind),
    'dst-address': value.dstAddress,
    'to-addresses': value.toAddresses,
    // K6: sisi desired SELALU `false` ("harus aktif"); sisi actual boolean nyata hasil baca RouterOS. Reaktivasi
    // NAT disabled (K6) keluar OTOMATIS dari `diffFields` di pemanggil karena string 'false' vs 'true' di sini
    // beda, tanpa kode khusus. RouterOS REST merepresentasikan boolean sebagai string literal "true"/"false"
    // (dikonfirmasi `inventory-client.ts` `mapNat`/`mapBridges`/`mapAddresses`: `str(entry.disabled) ===
    // 'true'`) -- BUKAN "yes"/"no" (itu konvensi API biner lama RouterOS, bukan REST); pemetaan di sini
    // konsisten dengan jalur baca yang sudah ada.
    disabled: value.disabled === true ? 'true' : 'false',
  };
  if (value.outInterface !== undefined) out['out-interface'] = value.outInterface;
  return out;
}

/**
 * Langkah `nat`: beda dari `buildFlatStep` murni karena `payload` `add`/`update` WAJIB membawa `action` (verb
 * RouterOS yang membuat rule benar-benar berbuat sesuatu; `mapNat` tak pernah membaca/membandingkannya, jadi
 * `diffFields` field-demi-field tak dapat menyimpulkannya dari `actual` -- field itu tak ada di sisi actual sama
 * sekali) DAN `chain`-nya WAJIB selalu ditegaskan ulang (bukan hanya saat `diffFields` menganggapnya beda),
 * supaya rule tetap benar walau router nyatanya menyimpang di luar yang terlihat `RouterInventory`. Keduanya
 * TIDAK ikut `expectedActual` (pengecekan sebelum-tulis, K7, HANYA membandingkan field yang SUNGGUH dibaca
 * `mapNat`; `chain` di `expectedActual` tetap nilai mentah `natFields` apa adanya, TANPA `action`).
 */
function buildNatStep(item: DiffItem<NatValue>, op: ApplyOp): ApplyStep {
  const step = buildFlatStep(item, op, 'nat', natFields);
  if (op === 'add' || op === 'update') {
    // biome-ignore lint/style/noNonNullAssertion: kind 'missing'/'differs' selalu membawa `desired` non-null.
    const kind = item.desired!.kind;
    step.payload = { ...step.payload, chain: natChain(kind), action: kind };
  }
  return step;
}

/** Bangun satu `ApplyStep` dari `DiffItem` "datar" (bridge/address/dhcpNetwork/nat/pool): tanpa sub-operasi pool.
 *  Penjaga dynamic/self-connection sudah dilakukan PEMANGGIL sebelum item ini dikirim ke sini. */
function buildFlatStep<T>(
  item: DiffItem<T>,
  op: ApplyOp,
  type: ApplyObjectType,
  fieldsFn: (value: T) => Record<string, string>,
): ApplyStep {
  if (op === 'add') {
    // biome-ignore lint/style/noNonNullAssertion: kind 'missing' selalu membawa `desired` non-null (kontrak DiffItem).
    return { op, type, key: item.key, payload: fieldsFn(item.desired!) };
  }
  // biome-ignore lint/style/noNonNullAssertion: kind differs/extra-* selalu membawa `actual` non-null (kontrak DiffItem).
  const actualVal = item.actual!;
  const expectedActual = fieldsFn(actualVal);
  if (op === 'remove') {
    return { op, type, key: item.key, actualId: item.actualId, payload: {}, expectedActual };
  }
  // op === 'update'
  // biome-ignore lint/style/noNonNullAssertion: kind 'differs' selalu membawa `desired` non-null (kontrak DiffItem).
  const desiredVal = item.desired!;
  return {
    op,
    type,
    key: item.key,
    actualId: item.actualId,
    payload: diffFields(fieldsFn(desiredVal), expectedActual),
    expectedActual,
  };
}

/** Nama RouterOS aman: huruf, angka, strip; karakter lain diganti strip. */
function sanitizeForRouterOs(name: string): string {
  return name.replace(/[^a-zA-Z0-9-]/g, '-');
}

/**
 * Nama pool untuk sub-operasi `ApplyStep.pool` (K4): reuse `actualValue.poolName` bila sudah ada dan teresolusi
 * (DHCP Server sudah ada di router DAN poolnya sudah dikenali `diffDhcpServers`/`actualDhcpServerFields`),
 * sintesis nama baru RouterOS-safe bila belum (DHCP Server belum ada SAMA SEKALI, `actualValue === null`, atau
 * poolnya tak teresolusi, `poolName === null`, mis. nilai mentah "static-only" atau pool yang sudah dihapus).
 *
 * Hindari tabrakan dengan nama pool yang SUDAH ADA di `actual.pools` MAUPUN yang sudah DIPILIH langkah
 * SEBELUMNYA dalam pemanggilan `buildApplyPlan` yang SAMA (K15): `reservedNames` adalah himpunan LOKAL milik
 * satu pemanggilan `buildApplyPlan` (dibuat kosong di sana, diisi tiap kali fungsi ini dipanggil -- BUKAN state
 * global/antar-panggilan), supaya dua `ApplyStep` yang nama sintesisnya bertabrakan setelah sanitasi (mis. dua
 * jenis DHCP Server `a.b` dan `a_b`, keduanya jadi `cl-a-b-pool`) tidak diam-diam saling timpa rentang pool.
 * Tabrakan menambah akhiran `-2`, `-3`, ... pada BAGIAN DASAR nama, DIPANGKAS SEBELUM akhiran ditambah supaya
 * nama akhir tetap di bawah `POOL_NAME_MAX` karakter (batas skema `ApplyPoolSchema.name`, `bridge-contract.ts`)
 * -- bukan menambah akhiran ke nama yang sudah di batas, yang hanya memindahkan kegagalan ke penolakan skema
 * yang lebih tak jelas bagi operator.
 */
function resolvePoolName(
  actualValue: DhcpServerDiffFields | null,
  key: string,
  actual: RouterInventory,
  reservedNames: Set<string>,
): string {
  if (actualValue !== null && actualValue.poolName !== null) {
    // Pool DIPAKAI ULANG: namanya bukan hasil keputusan di sini, tapi tetap ditandai reserved -- langkah
    // SINTESIS lain dalam rencana yang sama tak boleh kebetulan menyintesis nama yang sama (gagal tertutup).
    reservedNames.add(actualValue.poolName);
    return actualValue.poolName;
  }
  const base = `cl-${sanitizeForRouterOs(key)}-pool`;
  const taken = (name: string): boolean =>
    reservedNames.has(name) || actual.pools.some((pool) => pool.name === name);
  const clampedBase = base.length <= POOL_NAME_MAX ? base : base.slice(0, POOL_NAME_MAX);
  if (!taken(clampedBase)) {
    reservedNames.add(clampedBase);
    return clampedBase;
  }
  let suffix = 2;
  for (;;) {
    const suffixText = `-${suffix}`;
    const trimmedBase = base.slice(0, Math.max(0, POOL_NAME_MAX - suffixText.length));
    const candidate = `${trimmedBase}${suffixText}`;
    if (!taken(candidate)) {
      reservedNames.add(candidate);
      return candidate;
    }
    suffix++;
  }
}

/** Payload `add` DHCP Server: `dhcpServerFields` + `disabled` awal. Dua server aktif di satu bridge ditolak RouterOS, jadi
 *  hanya yang pertama per bridge dibuat aktif; sesudah itu status aktif tetap runtime dan tak direkonsiliasi (K5b). */
function dhcpServerAddFields(
  value: DhcpServerDiffFields,
  poolName: string,
  occupiedBridges: Set<string>,
): Record<string, string> {
  const disabled = occupiedBridges.has(value.bridge);
  occupiedBridges.add(value.bridge);
  return { ...dhcpServerFields(value, poolName), disabled: disabled ? 'true' : 'false' };
}

function dhcpServerFields(value: DhcpServerDiffFields, poolName: string): Record<string, string> {
  return {
    name: value.name,
    interface: value.bridge,
    'lease-time': value.leaseTime,
    'address-pool': poolName,
  };
}

/**
 * Nilai MENTAH field `address-pool` DHCP Server di router (langsung dari `RouterInventory.dhcpServers[].pool`,
 * BUKAN `DhcpServerDiffFields.poolName` yang sudah null bila pool itu tak teresolusi ke objek `/ip/pool` mana
 * pun -- mis. nilai "static-only" atau nama pool yang sudah dihapus). Dipakai `expectedActual` SUPAYA
 * pengecekan sebelum-tulis (K7) membandingkan dengan apa yang SUNGGUH ada di router, bukan dengan nama pool yang
 * baru akan disintesis (`resolvePoolName`) -- memakai nama sintesis di `expectedActual` akan membuat
 * pengecekan itu SELALU gagal "berubah sejak ditinjau" tepat saat pool memang perlu diganti.
 */
function rawDhcpServerPool(item: DiffItem<DhcpServerDiffFields>, actual: RouterInventory): string {
  const raw = actual.dhcpServers.find((server) => server.id === item.actualId)?.pool;
  if (raw !== undefined) return raw;
  return item.actual?.poolName ?? '';
}

/**
 * K11: `ranges` pool AKTUAL saat diff dihitung, dicari di `actual.pools` persis di tempat yang sama dengan
 * `resolvePoolName`'s collision-avoidance -- `undefined` bila pool ini BARU disintesis (`actualValue` null
 * atau `poolName`-nya null, tak ada objek lama untuk dibandingkan) ATAU bila nama pool itu, anehnya, sudah tak
 * ada lagi di `actual.pools` (data tak konsisten; diperlakukan sama seperti "tak ada keadaan lama").
 */
function actualPoolRanges(
  actualValue: DhcpServerDiffFields | null,
  actual: RouterInventory,
): string | undefined {
  if (actualValue === null || actualValue.poolName === null) return undefined;
  return actual.pools.find((pool) => pool.name === actualValue.poolName)?.ranges;
}

/** Langkah `dhcpServer`: beda dari `buildFlatStep` karena membawa sub-operasi `pool` (K4) pada `add`/`update`,
 *  dan `expectedActual`-nya memakai nilai `address-pool` MENTAH (lihat `rawDhcpServerPool`), bukan nama pool
 *  yang disintesis untuk ditulis. */
function buildDhcpServerStep(
  item: DiffItem<DhcpServerDiffFields>,
  op: ApplyOp,
  actual: RouterInventory,
  reservedPoolNames: Set<string>,
  occupiedBridges: Set<string>,
): ApplyStep {
  if (op === 'remove') {
    // biome-ignore lint/style/noNonNullAssertion: kind extra-* selalu membawa `actual` non-null (kontrak DiffItem).
    const actualVal = item.actual!;
    const expectedActual = dhcpServerFields(actualVal, rawDhcpServerPool(item, actual));
    return {
      op,
      type: 'dhcpServer',
      key: item.key,
      actualId: item.actualId,
      payload: {},
      expectedActual,
    };
  }
  const poolName = resolvePoolName(item.actual, item.key, actual, reservedPoolNames);
  // biome-ignore lint/style/noNonNullAssertion: kind missing/differs selalu membawa `desired` non-null (kontrak DiffItem).
  const desiredVal = item.desired!;
  const poolRangesActual = actualPoolRanges(item.actual, actual);
  const pool =
    poolRangesActual !== undefined
      ? {
          name: poolName,
          ranges: desiredVal.poolRanges ?? '',
          expectedActual: { ranges: poolRangesActual },
        }
      : { name: poolName, ranges: desiredVal.poolRanges ?? '' };
  if (op === 'add') {
    return {
      op,
      type: 'dhcpServer',
      key: item.key,
      payload: dhcpServerAddFields(desiredVal, poolName, occupiedBridges),
      pool,
    };
  }
  // op === 'update'
  // biome-ignore lint/style/noNonNullAssertion: kind 'differs' selalu membawa `actual` non-null (kontrak DiffItem).
  const actualVal = item.actual!;
  const expectedActual = dhcpServerFields(actualVal, rawDhcpServerPool(item, actual));
  return {
    op,
    type: 'dhcpServer',
    key: item.key,
    actualId: item.actualId,
    payload: diffFields(dhcpServerFields(desiredVal, poolName), expectedActual),
    expectedActual,
    pool,
  };
}

/** Bagian host (tanpa `/<cidr>`) dari alamat IP RouterOS, mis. "10.0.0.5/24" -> "10.0.0.5". */
function addressHost(address: string): string {
  const slash = address.indexOf('/');
  return slash === -1 ? address : address.slice(0, slash);
}

/** Urutan TETAP: tambah/ubah mengikuti ketergantungan RouterOS, hapus dari yang merujuk ke yang dirujuk, pool yatim
 *  (K8) paling akhir karena tak ada objek lain yang bergantung padanya (G2). */
export function buildApplyPlan(
  diff: RouterDiff,
  actual: RouterInventory,
  connectedHost: string,
): BuildApplyPlanResult {
  const blockedBySelfConnection: Array<{ type: ApplyObjectType; key: string }> = [];

  // K5a: entri `dynamic: true` TIDAK PERNAH masuk langkah `remove` -- hanya relevan untuk address (bridge/pool/
  // dhcpServer/dhcpNetwork/nat tak punya field ini di `RouterInventory`).
  const addressDynamicById = new Map(
    actual.addresses.map((address) => [address.id, address.dynamic]),
  );

  // K5c: bridge yang menampung alamat koneksi aplikasi sendiri (host-nya, tanpa CIDR, = `connectedHost`) WAJIB
  // diblokir juga -- dihitung dari SELURUH `actual.addresses` MENTAH (bukan hanya yang akan dihapus/diubah,
  // dan bukan hanya yang lolos penjaga dynamic di atas): kasus BridgeNet (K5a) justru alamat koneksinya sendiri
  // DINAMIS -- alamat itu sendiri diam-diam dilewati (tak masuk blocked), tapi bridge-nya tetap harus diblokir,
  // kalau tidak urutan hapus (nat->...->bridge, di bawah) akan menghapus bridge yang masih dipakai koneksi.
  const blockedConnectionBridges = new Set(
    actual.addresses
      .filter((address) => addressHost(address.address) === connectedHost)
      .map((address) => address.bridge),
  );

  const addressSteps: ApplyStep[] = [];
  for (const item of diff.addresses) {
    const op = opFor(item.kind);
    if (op === null) continue;
    if (
      op === 'remove' &&
      item.actualId !== undefined &&
      addressDynamicById.get(item.actualId) === true
    ) {
      continue;
    }
    if (op === 'remove' || op === 'update') {
      // biome-ignore lint/style/noNonNullAssertion: kind differs/extra-* selalu membawa `actual` non-null.
      const actualVal = item.actual!;
      if (addressHost(actualVal.address) === connectedHost) {
        blockedBySelfConnection.push({ type: 'address', key: item.key });
        continue;
      }
    }
    addressSteps.push(buildFlatStep(item, op, 'address', addressFields));
  }

  const bridgeSteps: ApplyStep[] = [];
  for (const item of diff.bridges) {
    const op = opFor(item.kind);
    if (op === null) continue;
    if ((op === 'remove' || op === 'update') && blockedConnectionBridges.has(item.key)) {
      blockedBySelfConnection.push({ type: 'bridge', key: item.key });
      continue;
    }
    bridgeSteps.push(buildFlatStep(item, op, 'bridge', bridgeFields));
  }

  // K15: himpunan LOKAL milik SATU pemanggilan `buildApplyPlan` -- lihat dokumentasi `resolvePoolName`. Dibuat
  // kosong di sini (bukan di luar/sebelum fungsi ini), jadi tiap pemanggilan `buildApplyPlan` mulai bersih,
  // tanpa bocoran antar pemanggilan (mis. operator menghitung ulang diff setelah apply sebagian gagal, G5).
  const reservedPoolNames = new Set<string>();
  const occupiedBridges = new Set<string>();
  for (const item of diff.dhcpServers) {
    if (item.actual !== null && item.desired !== null) occupiedBridges.add(item.desired.bridge);
  }
  const dhcpServerSteps: ApplyStep[] = [];
  const dhcpBridges = new Map<ApplyStep, { from?: string; to?: string; canReplace: boolean }>();
  for (const item of diff.dhcpServers) {
    const op = opFor(item.kind);
    if (op === null) continue;
    const step = buildDhcpServerStep(item, op, actual, reservedPoolNames, occupiedBridges);
    dhcpServerSteps.push(step);
    dhcpBridges.set(step, {
      from: item.actual?.bridge,
      to: item.desired?.bridge,
      // Tanpa rentang pool langkahnya pasti gagal: server lama tak boleh dihapus demi langkah itu.
      canReplace: Boolean(item.desired?.poolRanges),
    });
  }

  const dhcpNetworkSteps: ApplyStep[] = [];
  for (const item of diff.dhcpNetworks) {
    const op = opFor(item.kind);
    if (op === null) continue;
    dhcpNetworkSteps.push(buildFlatStep(item, op, 'dhcpNetwork', dhcpNetworkFields));
  }

  const natSteps: ApplyStep[] = [];
  for (const item of diff.nat) {
    const op = opFor(item.kind);
    if (op === null) continue;
    natSteps.push(buildNatStep(item, op));
  }

  const poolSteps: ApplyStep[] = [];
  for (const item of diff.orphanPools) {
    const op = opFor(item.kind);
    if (op === null) continue;
    poolSteps.push(buildFlatStep(item, op, 'pool', poolFields));
  }

  // G2: tambah/ubah -- bridge -> address -> nat -> dhcpServer -> dhcpNetwork (NAT hanya bergantung pada bridge dan
  // address; didahulukan agar DHCP yang gagal tak menahannya, K16). DHCP Server yang dihapus di bridge yang akan diisi
  // server lain dihapus lebih dulu, supaya tak ada dua server aktif di satu bridge (K16; dua server yang saling bertukar bridge tidak tertangani). Hapus sisanya
  // (nat -> dhcpNetwork -> dhcpServer -> address -> bridge), pool yatim (K8) paling akhir (tak ada yang
  // bergantung padanya). Di dalam satu grup jenis+op, urutan larik `RouterDiff` asal dipertahankan (filter
  // `Array.prototype.filter`-gaya `for` di bawah stabil, tidak menyortir ulang).
  const incomingBridges = new Set(
    diff.dhcpServers
      // Pengganti tanpa rentang pool pasti gagal dibuat: server lama tetap hidup, bridge tak kehilangan DHCP.
      .filter((item) => opFor(item.kind) !== null && item.desired?.poolRanges)
      .map((item) => item.desired?.bridge),
  );
  const replacedIds = new Set(
    diff.dhcpServers
      .filter((item) => item.desired === null && incomingBridges.has(item.actual?.bridge))
      .map((item) => item.actualId),
  );
  const isReplaced = (step: ApplyStep): boolean =>
    step.type === 'dhcpServer' && step.op === 'remove' && replacedIds.has(step.actualId);
  const steps: ApplyStep[] = [];
  for (const group of [bridgeSteps, addressSteps, natSteps, dhcpServerSteps, dhcpNetworkSteps]) {
    if (group === dhcpServerSteps) {
      // Perubahan dulu, lalu yang baru; yang bridge tujuannya masih ditempati server yang akan pindah menunggu giliran.
      const waiting = ['update', 'add'].flatMap((op) => group.filter((step) => step.op === op));
      while (waiting.length > 0) {
        const isFree = (step: ApplyStep): boolean =>
          !waiting.some(
            (other) => other !== step && dhcpBridges.get(other)?.from === dhcpBridges.get(step)?.to,
          );
        // Saling bertukar bridge: tak ada yang bebas, urutan asal dipakai.
        const [next] = waiting.splice(Math.max(0, waiting.findIndex(isFree)), 1);
        if (next === undefined) break;
        const target = dhcpBridges.get(next);
        // Server lama dihapus tepat sebelum penggantinya, supaya kegagalan langkah lain tak meninggalkan bridge tanpa DHCP.
        steps.push(
          ...group.filter(
            (step) =>
              target?.canReplace === true &&
              isReplaced(step) &&
              !steps.includes(step) &&
              dhcpBridges.get(step)?.from === target.to,
          ),
          next,
        );
      }
      continue;
    }
    for (const step of group) {
      if (step.op === 'add' || step.op === 'update') steps.push(step);
    }
  }
  for (const group of [natSteps, dhcpNetworkSteps, dhcpServerSteps, addressSteps, bridgeSteps]) {
    for (const step of group) {
      if (step.op === 'remove' && !isReplaced(step)) steps.push(step);
    }
  }
  for (const step of poolSteps) steps.push(step);

  return { steps, blockedBySelfConnection };
}
