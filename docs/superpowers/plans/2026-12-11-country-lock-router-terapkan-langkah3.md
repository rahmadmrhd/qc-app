# Country Lock router jump, langkah 3 (terapkan) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development to implement this plan task-by-task.

**Goal:** Operator can review, approve, and apply the computed `RouterDiff` (langkah 2) to a real router, with a pre-write backup and per-step verification, from a dialog in the Country Lock desktop workbench.

**Architecture:** Pure plan builder (`countrylock/src/router/apply-plan.ts`) turns a `RouterDiff` + the raw `RouterInventory` into an ordered `ApplyStep[]`. A new desktop-main REST write client (`apply-client.ts`) executes each step with a read-verify-before-write guard, backed by a pre-apply JSON backup. A new bridge channel (`bridge.routerSync`) wires this into a three-phase (Tinjau → Berjalan → Selesai) dialog in the web app, following the `bulk-export-dialog.tsx` pattern.

**Tech Stack:** TypeScript, Bun/Node (desktop main process), React (web), Zod (bridge arg validation), `node:http` fake server for REST-client tests (project convention, no mocks).

**Spec:** `docs/superpowers/specs/2026-12-10-country-lock-router-terapkan-design.md` (read in full — it is the binding spec, including §4a and the K1–K10 decision log). The plan below only summarizes; exact values, field names, and the K-numbered decisions in the spec are authoritative over anything restated here imprecisely.

## Global Constraints

- RouterOS REST verb mapping (spec §5.2a): `add` → `PUT /rest/<collection>` (body = payload, no id); `update` → `PATCH /rest/<collection>/<id>` (body = changed fields only); `remove` → `DELETE /rest/<collection>/<id>`. `.id` format is `*<hex>` (e.g. `*18`); never percent-encode the `*`. Every write request needs `Content-Type: application/json` or RouterOS answers 415. Errors are `{error, message, detail}` JSON at status >= 400; 404 means the `.id` no longer exists.
- `ApplyObjectType` = `'bridge' | 'address' | 'dhcpServer' | 'dhcpNetwork' | 'nat' | 'pool'`. `'pool'` is used ONLY for `op: 'remove'` (orphan pools, K8) — `add`/`update` for pools always ride inside a `dhcpServer` step's `ApplyStep.pool` sub-operation (K4).
- `DiffItemKind` → `ApplyOp`: `missing` → `add`; `differs` → `update`; `extra-discard` AND `extra-unknown` BOTH → `remove` (K5, no distinction); `matches` → excluded. Same mapping applies to `RouterDiff.orphanPools`, with `type: 'pool'`.
- Entries with `dynamic: true` on the router NEVER appear in a `remove` step, regardless of kind (K5a).
- Steps that would touch the IP address or bridge the app is currently connected through (`options.host`) are never included in `add`/`remove`/`update` plans — they are reported separately as blocked (K5c).
- DHCP Server's active/inactive state is never compared or written by this feature — it's runtime mode state (K5b, already excluded in `DhcpServerDiffFields` since langkah 2). `disabled` is tracked ONLY for bridge, address, and NAT (K6) — never added to pool or dhcpNetwork types.
- NAT matching (K6, in `diffNat`): candidate for a key is the first ENABLED entry, or — if none — the first DISABLED entry. A disabled candidate's result is `kind: 'differs'` (never `missing`), `actual.disabled: true`, index consumed (never also emitted as an extra). Desired-side `disabled` is always `false` (never `null`) so the `same` comparison stays correct for ordinary matching cases.
- `.id` flows as `DiffItem.actualId?: string`, strictly outside any compared value type (`NatDiffValue` etc. unchanged in shape) — never compared for `matches`/`differs` (K7).
- Before any `op: 'update'`/`'remove'` REST call, re-`GET` the object by `.id` and compare to the `actual` snapshot that was reviewed; mismatch or 404 stops with "changed since review, recompute diff" — never retried, never forced (K7, G3).
- Before any `op: 'remove'` with `type: 'pool'`, re-`GET /ip/dhcp-server` and abort only that step if any entry's `address-pool` still names it (Minor #4 mitigation, K8).
- All tests in this plan use the project's `node:http`-based fake REST server pattern (extend `fake-router-rest.ts` from langkah 2), never bare `fetch` mocks, matching `inventory-client.test.ts`'s existing style.
- Bridge version bumps to 18 (`BRIDGE_VERSION` in `countrylock/src/bridge-channels.ts`, currently 17). `UI_MIN_BRIDGE_VERSION` does NOT change (K9) — the dialog hides itself / shows an upgrade hint on older bridges instead.
- No `/system backup save` trigger (K10) — the JSON backup (G4) is the only backup this feature writes.

## Review Focus

- A `differs` NAT item whose only actual candidate is disabled must become ONE `update` step with `disabled: 'no'` plus any other differing fields — not an `add` plus a separate `remove` of the same rule (K6). Covered in Task 1/3.
- An `extra` address that is `dynamic: true` (e.g. created by a DHCP client on a bridge being discarded) must never appear in a `remove` step, even though its bridge is being removed in the same plan (K5a). Covered in Task 3.
- `buildApplyPlan` must not include any step whose target is the address/bridge the app is currently connected to — a silent omission here would let the plan sever its own REST connection mid-run (K5c). Covered in Task 3.
- `applyStep` on `op: 'update'`/`'remove'` must detect that the router object changed since the operator reviewed the diff (stale `actualId`, or live value diverged from the reviewed `actual`) and stop cleanly instead of writing blind (K7, G3). Covered in Task 4.
- Removing an orphan pool must re-check live DHCP servers immediately before the `DELETE`, not rely solely on the (possibly stale, loosely-validated) `RouterInventory` snapshot — a DHCP Server RouterOS returned with a missing field earlier could still be referencing that pool for real (Minor #4). Covered in Task 4.

---

## Task 1: Retrofit `RouterInventory` and `DiffItem` types, fix `diffNat` matching

**Files:**
- Modify: `countrylock/src/router/types.ts`
- Modify: `countrylock/src/router/reconcile.ts`
- Test: `countrylock/src/router/reconcile.test.ts` (existing file from langkah 2 — add cases, don't replace)

**Interfaces:**
- Produces: `RouterInventory` entries gain `id: string` (ALL object-type arrays: bridges, addresses, pools, dhcpServers, dhcpNetworks, nat). Addresses gain `dynamic: boolean`. Bridges and addresses gain `disabled: boolean`. NAT already has `disabled: boolean` from the langkah-2 K7 fix (unchanged). Pools and dhcpNetworks do NOT get `disabled`.
- Produces: `DiffItem<T>` gains `actualId?: string`, outside `T`. `NatDiffValue` and every other compared value type's shape is UNCHANGED.
- Consumes (from langkah 2, unchanged): `diffRouter`, `DiffItemKind`, `diffPlain`, `diffDhcpServers`, `diffNat`, `diffOrphanPools`, `DISCARD_NAMES`.

- [ ] **Step 1: Write failing tests for the new fields being carried through, ignored by comparison**

Add to `reconcile.test.ts`:
```ts
test('actualId does not affect matches/differs classification', () => {
  // fixture: bridge `actual` entry with id 'id-changed', same name/fields as desired
  // assert kind === 'matches' regardless of id value
});
```

- [ ] **Step 2: Run to verify it fails** (type error: `actualId`/`id` don't exist yet)

- [ ] **Step 3: Add `id: string` to every array entry type in `RouterInventory`** (`types.ts`). Add `dynamic: boolean` to the address entry type. Add `disabled: boolean` to the bridge and address entry types. Leave pool and dhcpNetwork entry types without `disabled`.

- [ ] **Step 4: Add `actualId?: string` to `DiffItem<T>`** (`reconcile.ts`). Do not add it to any `T` (`NatDiffValue`, the plain-diff projection types, the DHCP-server diff fields type, the orphan-pool value type). Everywhere a `DiffItem` is constructed in `reconcile.ts` (matches/differs/missing/extra-discard/extra-unknown paths across `diffPlain`, `diffDhcpServers`, `diffNat`, `diffOrphanPools`), populate `actualId` from the matched actual entry's `.id` when one exists, leave `undefined` for `missing` (no actual entry at all).

- [ ] **Step 5: Run to verify the new test passes**

- [ ] **Step 6: Write the failing NAT-matching regression tests (K6)**

```ts
test('NAT key with only a disabled candidate yields differs, not missing', () => {
  // actual.nat has one entry at the key, disabled: true, matching dstAddress/toAddresses otherwise
  // assert: kind === 'differs', actual.disabled === true, actualId set
  // assert: this entry does NOT also appear as an extra-unknown/extra-discard item
});

test('NAT key with an enabled match stays matches (regression)', () => {
  // existing passing case, unchanged inputs — must still classify as matches after the disabled-handling change
});

test('desired NAT disabled is always false, never null, in comparisons', () => {
  // assert actual enabled + all other fields matching => matches (guards against null !== false trap)
});
```

- [ ] **Step 7: Run to verify they fail**

- [ ] **Step 8: Fix `diffNat`'s candidate-selection**: for each desired NAT key, select the first ENABLED actual entry at that key; if none, select the first DISABLED actual entry at that key (if any). A selected disabled candidate produces `kind: 'differs'` with `actual.disabled: true` and consumes that index from the "seen" set used by the extras pass (so it is never also emitted as `extra-unknown`/`extra-discard`). Change the desired-side `NatDiffValue.disabled` from `null` to `false` (desired always means "should be active") so the existing `same` comparison logic works unmodified for the ordinary case.

- [ ] **Step 9: Run full `reconcile.test.ts` suite, verify all pass (including pre-existing tests)**

- [ ] **Step 10: Commit**

```bash
git add countrylock/src/router/types.ts countrylock/src/router/reconcile.ts countrylock/src/router/reconcile.test.ts
git commit -m "feat(countrylock): bawa .id/dynamic/disabled, perbaiki pencocokan NAT disabled (K6/K7)"
```

---

## Task 2: Retrofit `inventory-client.ts` reader and `router-sync.ts` composer

**Files:**
- Modify: `desktop/src/main/router/inventory-client.ts`
- Modify: `desktop/src/main/router/router-sync.ts`
- Test: `desktop/src/main/router/inventory-client.test.ts`, `desktop/src/main/router/router-sync.test.ts` (existing — add cases)

**Interfaces:**
- Consumes: Task 1's extended `RouterInventory` type.
- Produces: `readRouterInventory` now populates `id`/`dynamic`/`disabled` (where applicable) from the raw REST JSON (`entry['.id']`, `entry.dynamic`, `entry.disabled` — RouterOS returns these as the strings `'true'`/`'false'`, follow the existing boolean-reading pattern already used elsewhere in this file for other boolean fields; see `service.ts:156`'s `facts.deviceMode?.flagged === 'true'` for the project's established pattern). `readAndDiff` (`router-sync.ts`) now returns `inventory: RouterInventory` alongside `diff`/`marker` in its success branch.

- [ ] **Step 1: Write failing tests** — `inventory-client.test.ts`: a bridge/address fixture response with `.id`, `dynamic`, `disabled` fields populates the corresponding `RouterInventory` fields; an entry missing `.id` still fails the existing loose-validation skip (consistent with the project's established per-reader validation pattern — `id` is just as required as every other field already checked). `router-sync.test.ts`: `readAndDiff`'s success branch includes `inventory` matching what `readRouterInventory` returned.

- [ ] **Step 2: Run to verify failures**

- [ ] **Step 3: Implement.** In each of the six `map*` functions in `inventory-client.ts`, read `entry['.id']` into `id`. For addresses, also read `entry.dynamic`. For bridges and addresses, also read `entry.disabled` (string `'true'`/`'false'` → boolean). In `router-sync.ts`, change `readAndDiff`'s success return type to include `inventory: inventory.inventory` (the value already computed, previously discarded).

- [ ] **Step 4: Run to verify tests pass, then run full `desktop` test suite for this directory** (`bun run --cwd desktop test src/main/router`)

- [ ] **Step 5: Commit**

```bash
git add desktop/src/main/router/inventory-client.ts desktop/src/main/router/router-sync.ts desktop/src/main/router/inventory-client.test.ts desktop/src/main/router/router-sync.test.ts
git commit -m "feat(countrylock): baca .id/dynamic/disabled dari REST, readAndDiff kembalikan inventory"
```

---

## Task 3: `buildApplyPlan` (pure)

**Files:**
- Create: `countrylock/src/router/apply-plan.ts`
- Test: `countrylock/src/router/apply-plan.test.ts`

**Interfaces:**
- Consumes: `RouterDiff`, `DiffItem`, `RouterInventory` (Task 1/2). `DISCARD_NAMES` is NOT consumed directly here — the spec's K5 removed the discard/unknown distinction at the apply-op level; both kinds map identically.
- Produces:
```ts
export type ApplyOp = 'add' | 'update' | 'remove';
export type ApplyObjectType = 'bridge' | 'address' | 'dhcpServer' | 'dhcpNetwork' | 'nat' | 'pool';
export interface ApplyStep {
  op: ApplyOp;
  type: ApplyObjectType;
  key: string;
  actualId?: string;
  payload: Record<string, string>;
  /** RouterOS-field snapshot of `DiffItem.actual` at diff time (the value the operator reviewed), used by
   *  `applyStep`'s pre-write check (K7). `undefined` for `op: 'add'` (no prior actual to compare). */
  expectedActual?: Record<string, string>;
  pool?: { name: string; ranges: string };
}
export interface BuildApplyPlanResult {
  steps: ApplyStep[];
  /** Steps the plan deliberately excluded because they'd touch the app's own REST connection (K5c). */
  blockedBySelfConnection: Array<{ type: ApplyObjectType; key: string }>;
}
export function buildApplyPlan(
  diff: RouterDiff,
  actual: RouterInventory,
  connectedHost: string,
): BuildApplyPlanResult;
```

- [ ] **Step 1: Write failing test — basic op mapping**

```ts
test('maps missing/differs/extra-discard/extra-unknown to add/update/remove uniformly', () => {
  // one DiffItem of each kind per object type (except nat's disabled special-case, covered separately)
  // assert op mapping exactly as Global Constraints table states
  // assert matches never appears
});
```

- [ ] **Step 2: Run, verify fails** (module doesn't exist)

- [ ] **Step 3: Implement the basic kind→op mapping** across all six `RouterDiff` sections (bridges, addresses, pools-via-dhcpServer-subop exception noted below, dhcpServers, dhcpNetworks, nat) plus `orphanPools` (→ `type: 'pool'`). For each included item, set `actualId` from `DiffItem.actualId`, `key` from `DiffItem.key`, `payload` from the desired value's RouterOS-field representation for `add`/`update` (empty object for `remove`), `expectedActual` from the matched `DiffItem.actual`'s RouterOS-field representation for `update`/`remove` (`undefined` for `add`, since there's no prior actual to compare).

- [ ] **Step 4: Run, verify passes**

- [ ] **Step 5: Write failing test — dynamic exclusion (K5a)**

```ts
test('dynamic:true entries never produce a remove step even when extra', () => {
  // actual.addresses has an extra entry (not in desired) with dynamic: true
  // assert: no ApplyStep targets that address's key
});
```

- [ ] **Step 6: Run, verify fails**

- [ ] **Step 7: Implement**: before mapping an `extra-discard`/`extra-unknown`/orphan-pool item to a `remove` step, check `actual` (the raw `RouterInventory` passed in) for whether the matching entry (by `actualId`) has `dynamic: true`; if so, skip it entirely (it will not appear in `steps`, nor in `blockedBySelfConnection` — it's simply omitted, the dialog surfaces it separately by re-deriving "dynamic extras" directly from `actual` + `diff`, not from the apply plan).

- [ ] **Step 8: Run, verify passes**

- [ ] **Step 9: Write failing test — self-connection guard (K5c)**

```ts
test('a remove/update step targeting the connected host address/bridge is excluded and reported blocked', () => {
  // actual.addresses has an entry whose `.address` host part equals connectedHost, marked extra-unknown
  // assert: no ApplyStep for that address's key; result.blockedBySelfConnection contains it
});
```

- [ ] **Step 10: Run, verify fails**

- [ ] **Step 11: Implement**: for any `remove`/`update` candidate on `type: 'bridge'` or `type: 'address'`, if the actual entry's address (parsing the host portion, ignoring CIDR suffix) equals `connectedHost`, OR (for bridge) the actual bridge's name matches the bridge that the connected address lives on, exclude it from `steps` and add it to `blockedBySelfConnection` instead.

- [ ] **Step 12: Run, verify passes**

- [ ] **Step 13: Write failing test — NAT reactivation (K6)**

```ts
test('a differs NAT item with actual.disabled true becomes one update step with disabled:no', () => {
  // DiffItem kind differs, actual.disabled true, some other field also differing
  // assert: exactly one ApplyStep, op update, type nat, payload includes disabled:'no' AND the other differing field
  // assert: no separate add step for the same key
});
```

- [ ] **Step 14: Run, verify fails**

- [ ] **Step 15: Implement**: when building the `payload` for a NAT `differs` item, if `actual.disabled === true`, include `disabled: 'no'` in the payload alongside any other field values that differ from desired.

- [ ] **Step 16: Run, verify passes**

- [ ] **Step 17: Write failing test — pool sub-operation on dhcpServer steps (K4)**

```ts
test('add/update dhcpServer step carries pool sub-op using actual.poolName when present', () => {
  // differs DhcpServerDiffFields with poolName set -> step.pool.name === actual.poolName
});
test('add dhcpServer step (missing, actual null) synthesizes a pool name', () => {
  // missing DHCP server -> step.pool.name is a deterministic, RouterOS-safe synthesized name
  // (plan-level call: `cl-<sanitized dhcpServer key>-pool`; if that name already exists in actual.pools,
  //  append -2, -3, ... until unique)
});
test('remove dhcpServer step never carries a pool sub-op', () => {});
```

- [ ] **Step 18: Run, verify fails**

- [ ] **Step 19: Implement** the pool sub-operation attachment for `add`/`update` dhcpServer steps per K4, using the pool-naming convention above (sanitize to RouterOS-safe characters: letters, digits, hyphen; replace anything else with `-`; collision-check against `actual.pools` names, suffix `-2`/`-3`/... until free).

- [ ] **Step 20: Run, verify passes**

- [ ] **Step 21: Write failing test — ordering (G2)**

```ts
test('add/update steps ordered bridge->address->dhcpServer->dhcpNetwork->nat; remove steps reverse-ordered', () => {});
```

- [ ] **Step 22: Run, verify fails**

- [ ] **Step 23: Implement the fixed ordering** from Global Constraints/spec §5.1 G2.

- [ ] **Step 24: Run, verify passes; run full `apply-plan.test.ts` suite**

- [ ] **Step 24a: Export the new public surface from the package barrel.** Add `ApplyOp`, `ApplyObjectType`, `ApplyStep`, `BuildApplyPlanResult`, `buildApplyPlan` to `countrylock/src/router/index.ts` (follow the existing export style in that file — type-only exports via `export type { ... }`, value exports via `export { ... }`). Task 6/7 import `buildApplyPlan` as `@countrylock/router` from the web renderer; without this export that import fails.

- [ ] **Step 25: Commit**

```bash
git add countrylock/src/router/apply-plan.ts countrylock/src/router/apply-plan.test.ts
git commit -m "feat(countrylock): buildApplyPlan -- urutan, dynamic/server.ip guard, reaktivasi NAT, pool sub-op"
```

---

## Task 4: `apply-client.ts` REST write executor, extend `fake-router-rest.ts`

**Files:**
- Create: `desktop/src/main/router/apply-client.ts`
- Modify: `desktop/src/main/router/fake-router-rest.ts` (extend, from langkah 2 — do not duplicate)
- Test: `desktop/src/main/router/apply-client.test.ts`

**Interfaces:**
- Consumes: `ApplyStep` (Task 3), `ProbeRouterOptions` (`rest-client.ts`, langkah 2, unchanged).
- Produces:
```ts
export async function applyStep(
  options: ProbeRouterOptions,
  step: ApplyStep,
): Promise<{ ok: true } | { ok: false; outcome: Outcome; atStep: ApplyStep }>;

export async function applyPlan(
  options: ProbeRouterOptions,
  plan: ApplyStep[],
  onProgress: (done: ApplyStep[], remaining: ApplyStep[]) => void,
): Promise<{ completed: ApplyStep[]; failedAt: ApplyStep | null; remaining: ApplyStep[] }>;
```

- [ ] **Step 1: Extend `fake-router-rest.ts`** to handle `PUT`/`PATCH`/`DELETE` on top of its existing `GET` support: `PUT` to a collection path assigns a new sequential `.id` (format `*<n>`, incrementing per fake-server instance) and stores the record; `PATCH <collection>/<id>` merges the body into the stored record if `<id>` exists, else responds `404` with `{"error":404,"message":"Not Found"}`; `DELETE <collection>/<id>` removes the record if it exists (`204` empty body) else `404` as above. Add a test-only helper to seed/inspect the fake server's stored records (for assertions).

- [ ] **Step 2: Write failing test — basic write dispatch**

```ts
test('applyStep PUT for op:add, PATCH .id for op:update, DELETE .id for op:remove', () => {
  // against the extended fake server: verify each op calls the right method/path, with/without actualId
});
```

- [ ] **Step 3: Run, verify fails** (module doesn't exist)

- [ ] **Step 4: Implement `applyStep`'s basic dispatch** (no pre-write check yet): build the REST call per Global Constraints' verb mapping, using a new write-capable fetch helper that reuses `rest-client.ts`'s timeout/body-size constants (do not duplicate the constants — import them).

- [ ] **Step 5: Run, verify passes**

- [ ] **Step 6: Write failing test — pre-write check (K7)**

```ts
test('update/remove re-GETs by actualId first; 404 stops without writing', () => {
  // seed fake server with no record at actualId; call applyStep with op update
  // assert: ok false, outcome reflects "changed since review"; assert PATCH/DELETE was never issued
});
test('update/remove re-GETs by actualId first; mismatch vs step.expectedActual stops without writing', () => {
  // seed fake server with a record at actualId whose fields differ from step.expectedActual
  // assert: ok false; PATCH/DELETE never issued
});
test('add (op:add) never performs the pre-write check', () => {});
```

- [ ] **Step 7: Run, verify fails**

- [ ] **Step 8: Implement the pre-write check** for `op: 'update'`/`'remove'`: `GET` the object by `actualId`, compare to the expected snapshot, stop cleanly on 404 or mismatch before issuing PATCH/DELETE.

- [ ] **Step 9: Run, verify passes**

- [ ] **Step 10: Write failing test — pool sub-op sequencing (K4)**

```ts
test('dhcpServer step with pool: pool written first, then dhcpServer; pool failure stops before dhcpServer write', () => {
  // seed fake server to fail the pool PUT/PATCH; assert dhcpServer payload was never sent
});
```

- [ ] **Step 11: Run, verify fails**

- [ ] **Step 12: Implement**: when `step.pool` is set, write the pool first (same op semantics: add→PUT, update→PATCH using the pool's own `actualId` if the pool already exists, else PUT), verify it, then proceed to the dhcpServer payload; a pool failure makes the whole step fail at that point without touching the dhcpServer payload.

- [ ] **Step 13: Run, verify passes**

- [ ] **Step 14: Write failing test — orphan pool removal recheck (K8)**

```ts
test('remove type:pool checks /ip/dhcp-server for a referencing entry before DELETE; aborts if found', () => {
  // seed fake server's dhcp-server collection with an entry whose address-pool matches step.key
  // assert: DELETE never issued; applyStep returns ok:false with a clear reason
});
test('remove type:pool proceeds to DELETE when no dhcp-server references it', () => {});
```

- [ ] **Step 15: Run, verify fails**

- [ ] **Step 16: Implement** the DHCP-server recheck before any `type: 'pool'`, `op: 'remove'` DELETE.

- [ ] **Step 17: Run, verify passes**

- [ ] **Step 18: Write failing test — `applyPlan` sequencing and progress**

```ts
test('applyPlan stops at first failure; completed/failedAt/remaining reflect position; onProgress called per step', () => {
  // 3-step plan, step 2 fails via fake-server 500 -- assert completed.length===1, failedAt===plan[1], remaining===[plan[2]]
});
```

- [ ] **Step 19: Run, verify fails**

- [ ] **Step 20: Implement `applyPlan`**: sequential execution (never parallel), stop on first failure, call `onProgress(done, remaining)` after every step (success or the failing one).

- [ ] **Step 21: Run, verify passes; run full `apply-client.test.ts` suite**

- [ ] **Step 22: Commit**

```bash
git add desktop/src/main/router/apply-client.ts desktop/src/main/router/fake-router-rest.ts desktop/src/main/router/apply-client.test.ts
git commit -m "feat(countrylock): apply-client -- eksekusi REST tulis, pengecekan sebelum tulis, resequensi pool"
```

---

## Task 5: `router-backup.ts`

**Files:**
- Create: `desktop/src/main/router/router-backup.ts`
- Test: `desktop/src/main/router/router-backup.test.ts`

**Interfaces:**
- Consumes: `RouterInventory`, `RouterDiff` (the approved plan's inputs), a router identity string (MAC/serial, same identity scheme as fase-6 interface candidates per spec §5.3).
- Produces:
```ts
export interface RouterBackupInput {
  userDataDir: string;
  routerIdentity: string;
  actual: RouterInventory;
  diff: RouterDiff;
  operator: string;
  at: string; // ISO timestamp
}
export async function writeRouterBackup(input: RouterBackupInput): Promise<{ path: string }>;
```

- [ ] **Step 1: Write failing test — file written before any caller-observable completion**

```ts
test('writeRouterBackup writes userData/router-backups/<identity>/<iso>.json containing actual+diff+metadata', () => {
  // use a real temp dir (removeTempDir/removeTempDirSync from server/test-support/safe-rm.ts pattern, mirrored
  // for desktop tests per CLAUDE.md's "Tes ... menghapus folder sementara HANYA lewat removeTempDir")
});
```

- [ ] **Step 2: Run, verify fails**

- [ ] **Step 3: Implement**: write the JSON file atomically (write to a temp name in the same directory, then rename) under `<userDataDir>/router-backups/<routerIdentity>/<at>.json` (sanitize `at`/`routerIdentity` for filesystem safety — replace `:` with `-` etc.), containing `{ actual, diff, operator, at }`.

- [ ] **Step 4: Run, verify passes**

- [ ] **Step 5: Commit**

```bash
git add desktop/src/main/router/router-backup.ts desktop/src/main/router/router-backup.test.ts
git commit -m "feat(countrylock): cadangan JSON sebelum terapkan"
```

---

## Task 6: Bridge channel `routerSync` wiring

**Files:**
- Modify: `countrylock/src/bridge-channels.ts` (bump `BRIDGE_VERSION` to 18, add `ROUTER_SYNC_BRIDGE_VERSION = 18` constant with doc-comment entry in the version history list at the top of the file, following the existing style for v15/v16/v17 entries)
- Modify: `countrylock/src/bridge-contract.ts` (add `routerSync` to `QcBridge`, add arg schemas to `BRIDGE_ARGS`)
- Modify: `desktop/src/main/ipc.ts` (register the channel; find the EXISTING `router.check`/`router.status` handler registration in this file first and reuse the exact same mechanism this app already has for sourcing router host/credentials — do not re-derive it independently)
- Modify: `desktop/src/preload/index.ts` (expose `routerSync` on `window.qcBridge`, mirroring any existing channel's preload wiring)
- Modify: `web/src/modules/countrylock/fake-bridge.ts` (add a `routerSync` fake implementation for web-preview mode, following the existing fakes' style for other channels in this file)

**Interfaces:**
- Produces:
```ts
routerSync: {
  readDiff(): Promise<
    | { ok: true; diff: RouterDiff; actual: RouterInventory; blockedBySelfConnection: BlockedStep[] }
    | { ok: false; outcome: RouterProbeOutcome }
  >;
  backupAndApply(steps: ApplyStep[]): Promise<{ completed: ApplyStep[]; failedAt: ApplyStep | null; remaining: ApplyStep[]; backupPath: string }>;
  onProgress(listener: (done: ApplyStep[], remaining: ApplyStep[]) => void): () => void;
}
```
- `readDiff()`'s main-process handler: call `readAndDiff` (Task 2) with the same options the existing `router` channel's handler assembles, then `buildApplyPlan` (Task 3) is NOT called here — `readDiff` returns the raw `diff`/`actual` so the renderer can request a plan preview; the renderer calls a SEPARATE, PURE, in-renderer `buildApplyPlan` import from `@countrylock/router` (it's pure, no I/O, safe to run in the renderer) to compute the step list for display, then passes the approved `steps` back to `backupAndApply`.
- `backupAndApply(steps)`'s main-process handler: call `writeRouterBackup` (Task 5) using the `actual`/`diff` from the most recent `readDiff()` call (cache it in the main-process handler's closure, keyed by call sequence — reject with a clear error if `backupAndApply` is called without a preceding `readDiff` in the same dialog session), THEN call `applyPlan` (Task 4), forwarding `onProgress` calls through the `onProgress` bridge event channel.

- [ ] **Step 1: Write failing test** for the zod arg schema in `bridge-contract.ts` (`BRIDGE_ARGS.routerSyncBackupAndApply` accepts an `ApplyStep[]` shape, rejects malformed input) — follow the existing test file's pattern for other channels' arg schemas.

- [ ] **Step 2: Run, verify fails**

- [ ] **Step 3: Implement the type/schema additions** in `bridge-contract.ts` and `bridge-channels.ts` (version bump + comment).

- [ ] **Step 4: Run, verify passes**

- [ ] **Step 5: Wire the main-process handler in `ipc.ts`**, reusing the existing `router` channel's credential/options sourcing mechanism verbatim (read that handler first, match its pattern exactly — this is the task's primary judgment call, not a spec-level decision).

- [ ] **Step 6: Wire the preload exposure in `desktop/src/preload/index.ts`.**

- [ ] **Step 7: Wire the web fake-bridge implementation in `web/src/modules/countrylock/fake-bridge.ts`** (returns a small fixed/stubbed diff and a plan that completes with no steps, enough for the dialog to render in web-preview mode without a real router).

- [ ] **Step 8: Run `bun run --cwd desktop typecheck` and `bun run --cwd desktop test`, fix anything broken.**

- [ ] **Step 9: Commit**

```bash
git add countrylock/src/bridge-channels.ts countrylock/src/bridge-contract.ts desktop/src/main/ipc.ts desktop/src/preload/index.ts web/src/modules/countrylock/fake-bridge.ts
git commit -m "feat(countrylock): kanal jembatan bridge.routerSync v18"
```

---

## Task 7: `router-sync-dialog.tsx` (three-phase UI)

**Files:**
- Create: `web/src/modules/countrylock/components/router-sync-dialog.tsx`
- Modify: wherever the Country Lock page currently renders router-jump info (locate the existing router-status display component in `web/src/modules/countrylock/` — add an entry point, e.g. a button that opens this dialog, next to it)

**Interfaces:**
- Consumes: `window.qcBridge.routerSync` (Task 6), `buildApplyPlan` (Task 3, imported directly for the in-renderer plan preview per Task 6's design note), `FormDialogShell`/`AlertDialog`-style three-phase pattern from `web/src/modules/qrcode/components/bulk-export-dialog.tsx` (read it first as the structural reference).

- [ ] **Step 1: Write a component test** (`router-sync-dialog.test.tsx`, following this codebase's existing component-test conventions — check an existing dialog test file, e.g. for `bulk-export-dialog`, for the harness pattern) asserting: Tinjau phase renders grouped sections (Akan ditambah / Akan diubah / Akan dihapus / info-only dynamic entries / blocked-by-self-connection entries) from a fixture diff; the "Terapkan" button is the only way to advance; Berjalan phase cannot be closed; Selesai phase shows the backup file path and a completed/failed/remaining summary.

- [ ] **Step 2: Run, verify fails**

- [ ] **Step 3: Implement the Tinjau phase** — call `routerSync.readDiff()` on open, run `buildApplyPlan` locally on the result, render the grouped sections per spec §5.4, with the "Akan dihapus" group visually prominent (spec §4a's explicit safety requirement — this group can now contain previously-unrecognized router objects, not just pre-approved discard names).

- [ ] **Step 4: Implement the Berjalan phase** — call `routerSync.backupAndApply(steps)`, subscribe to `onProgress`, render per-step status (waiting/running/done/failed), disable closing.

- [ ] **Step 5: Implement the Selesai phase** — summary counts, backup file path, a "Tutup" button that refreshes the langkah-2 diff in the background (per spec §5.4) and closes.

- [ ] **Step 6: Run the component test, verify it passes.**

- [ ] **Step 7: Wire the entry point** into the existing Country Lock router-status display.

- [ ] **Step 8: Run `bun run --cwd web test src/modules/countrylock` and `bun run --cwd web typecheck`, fix anything broken.**

- [ ] **Step 9: Commit**

```bash
git add web/src/modules/countrylock/components/router-sync-dialog.tsx web/src/modules/countrylock/components/router-sync-dialog.test.tsx <entry-point-file>
git commit -m "feat(countrylock): dialog tinjau/berjalan/selesai untuk terapkan konfigurasi router"
```

---

## After all tasks: changelog fragments

Both `server/changelog.d/` AND `desktop/changelog.d/` need new fragments (this PR touches `countrylock/`, which per `REQUIRED_PREFIXES` in `scripts/changelog-check.ts` requires a fragment in BOTH components — confirmed by today's CI failure on the langkah-2 PR, do not repeat that mistake). Run `bun run changelog validate server` and `bun run changelog validate desktop` before opening the PR.

## Real-router verification (hard gate before this ships, per spec §9/§5.2a)

The REST write mechanics in Task 4 are based on official MikroTik documentation research (spec §5.2a), NOT verified against a real device. Before this feature is used against the production Country Lock router, it MUST be exercised against a TEST router first (per the spec's explicit instruction — this is the single biggest risk in this work package). This verification is out of scope for the automated test suite and must happen manually; track it the same way prior Country Lock steps tracked "uji router nyata" gates.
