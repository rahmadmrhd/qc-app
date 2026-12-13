import { writeAudit } from '@server/core/audit';
import { runCas } from '@server/core/cas';
import type { ActorRef } from '@server/core/context';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { type PlanOutcome, runSingleRecord } from '@server/core/record-batch';
import {
  type LifecycleSpec,
  planRestore,
  planSoftDelete,
  planStatusChange,
} from '@server/core/record-lifecycle';
import { versionGuardStmt } from '@server/core/soft-delete';
import type { UserContext } from '@server/modules/access/context';
import { batchWrite } from '@server/modules/access/repo';
import type { ListStatusFilter, RemoveResult } from '@shared/batch';
import { normalizeKey } from '@shared/items';
import { hasLevel } from '@shared/permissions';
import type {
  {{pascal}}Dto,
  Get{{pascal}}Input,
  List{{pluralPascal}}Input,
  Save{{pascal}}Input,
  Set{{pascal}}StatusInput,
} from '@shared/{{kebab}}';
import type { {{pascal}}Record } from './repo';
import {
  find{{pascal}}Any,
  findLive{{pascal}}ByKey,
  insert{{pascal}}Stmt,
  listDeleted{{pluralPascal}},
  listLive{{pluralPascal}},
  update{{pascal}}Stmt,
} from './repo';

/** Modul izin yang menjaga {{noun}} (dipakai routes.ts dan pemeriksaan "Terhapus"). */
export const {{upper}}_MODULE = '{{module}}' as const;

const NOT_FOUND = '{{nounCap}} tidak ditemukan';
const NAME_TAKEN = 'Nama {{noun}} sudah dipakai';
const STALE = '{{nounCap}} diubah orang lain; muat ulang halaman lalu ulangi perubahan Anda';

/** Kunci = nama indeks DASAR (tanpa `_live`); `mapDuplicateError` memetakan `{{pluralSnake}}_key` maupun `{{pluralSnake}}_key_live`. */
const {{upper}}_CONFLICTS = {
  {{pluralSnake}}_key: { field: 'name', message: NAME_TAKEN },
};

function to{{pascal}}Dto({{camel}}: {{pascal}}Record): {{pascal}}Dto {
  return {
    id: {{camel}}.id,
    name: {{camel}}.name,
    status: {{camel}}.status,
    createdAt: {{camel}}.createdAt,
    updatedAt: {{camel}}.updatedAt,
    ...({{camel}}.deletedAt === ''
      ? {}
      : { deleted: { deletedAt: {{camel}}.deletedAt, deletedBy: {{camel}}.deletedBy } }),
  };
}

function {{camel}}Snapshot({{camel}}: {{pascal}}Record): Record<string, unknown> {
  return { name: {{camel}}.name, status: {{camel}}.status };
}

/** Melihat {{noun}} terhapus butuh izin yang sama dengan hapus/pulihkan (`{{manage}}`). */
function canSeeDeleted(actor: UserContext): boolean {
  return hasLevel(actor.permissions[{{upper}}_MODULE], '{{manage}}');
}

function assertCanListDeleted(filter: ListStatusFilter | undefined, actor: UserContext): void {
  if (filter === 'deleted' && !canSeeDeleted(actor)) {
    throw appError('FORBIDDEN', 'Anda tidak berhak melihat {{noun}} terhapus');
  }
}

/** Daftar: bawaan hidup (aktif + nonaktif); `deleted` hanya bagi pemegang `{{manage}}`. */
export async function list{{pluralPascal}}Dtos(
  env: Env,
  input: List{{pluralPascal}}Input | null,
  actor: UserContext,
): Promise<{{pascal}}Dto[]> {
  const filter = input?.status;
  assertCanListDeleted(filter, actor);
  const records = filter === 'deleted' ? await listDeleted{{pluralPascal}}(env) : await listLive{{pluralPascal}}(env);
  return records
    .filter(({{camel}}) => filter !== 'active' || {{camel}}.status === 'active')
    .filter(({{camel}}) => filter !== 'inactive' || {{camel}}.status === 'inactive')
    .map(to{{pascal}}Dto);
}

/** Satu {{noun}} menurut id; terhapus hanya bagi pemegang `{{manage}}`, selain itu (dan id tak dikenal) `NOT_FOUND`. */
export async function get{{pascal}}Dto(
  env: Env,
  input: Get{{pascal}}Input,
  actor: UserContext,
): Promise<{{pascal}}Dto> {
  const {{camel}} = await find{{pascal}}Any(env, input.id);
  if (!{{camel}} || ({{camel}}.deletedAt !== '' && !canSeeDeleted(actor))) {
    throw appError('NOT_FOUND', NOT_FOUND);
  }
  return to{{pascal}}Dto({{camel}});
}

/** Simpan (PUT utuh): tanpa `id` = buat, dengan `id` = ubah {{noun}} HIDUP. Dijaga CAS dan diulang `runCas`. */
export function save{{pascal}}(env: Env, input: Save{{pascal}}Input, actor: ActorRef): Promise<{{pascal}}Dto> {
  return runCas(() => save{{pascal}}Once(env, input, actor), STALE);
}

async function save{{pascal}}Once(
  env: Env,
  input: Save{{pascal}}Input,
  actor: ActorRef,
): Promise<{{pascal}}Dto> {
  const now = nowIso(env);
  const key = normalizeKey(input.name);

  if (input.id === undefined) {
    const created: {{pascal}}Record = {
      id: newId(),
      name: input.name,
      key,
      status: 'active',
      createdAt: now,
      updatedAt: now,
      updatedBy: actor.email,
      deletedAt: '',
      deletedBy: '',
    };
    await batchWrite(
      env.DB,
      [
        insert{{pascal}}Stmt(env.DB, created),
        writeAudit(env.DB, {
          ts: now,
          actor: actor.email,
          action: '{{camel}}.create',
          target: created.name,
          targetId: created.id,
          before: null,
          after: {{camel}}Snapshot(created),
        }),
      ],
      {{upper}}_CONFLICTS,
    );
    return to{{pascal}}Dto(created);
  }

  const existing = await find{{pascal}}Any(env, input.id);
  if (!existing) throw appError('NOT_FOUND', NOT_FOUND);
  if (existing.deletedAt !== '') throw appError('NOT_FOUND', NOT_FOUND);
  if (input.expectedUpdatedAt !== undefined && input.expectedUpdatedAt !== existing.updatedAt) {
    throw staleError(STALE);
  }
  const updated: {{pascal}}Record = {
    ...existing,
    name: input.name,
    key,
    updatedAt: now,
    updatedBy: actor.email,
  };
  await batchWrite(
    env.DB,
    [
      // Penjaga versi + keadaan hidup, selalu pernyataan pertama (mengunci baris; gagal = batch batal, `runCas` mengulang).
      versionGuardStmt(env.DB, '{{pluralSnake}}', existing.id, existing.updatedAt, 'live'),
      update{{pascal}}Stmt(env.DB, updated),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: '{{camel}}.update',
        target: updated.name,
        targetId: updated.id,
        before: {{camel}}Snapshot(existing),
        after: {{camel}}Snapshot(updated),
      }),
    ],
    {{upper}}_CONFLICTS,
  );
  return to{{pascal}}Dto(updated);
}

/** Awalan aksi audit `{{camel}}` -> `{{camel}}.activate|deactivate|delete|restore` (`record-lifecycle.ts`). */
const {{upper}}_SPEC: LifecycleSpec<{{pascal}}Record, {{pascal}}Dto> = {
  table: '{{pluralSnake}}',
  audit: '{{camel}}',
  noun: '{{noun}}',
  auditTarget: ({{camel}}) => {{camel}}.name,
  snapshot: {{camel}}Snapshot,
  toDto: to{{pascal}}Dto,
};

const OPTIONS = { conflicts: {{upper}}_CONFLICTS, stale: STALE };

async function loadAny(env: Env, id: string): Promise<{{pascal}}Record> {
  const {{camel}} = await find{{pascal}}Any(env, id);
  if (!{{camel}}) throw appError('NOT_FOUND', NOT_FOUND);
  return {{camel}};
}

/** Ubah status satu {{noun}} HIDUP (terhapus = `NOT_FOUND`); status sama = sukses tanpa tulis dan tanpa audit. */
export function set{{pascal}}Status(
  env: Env,
  input: Set{{pascal}}StatusInput,
  actor: ActorRef,
): Promise<{{pascal}}Dto> {
  return runSingleRecord(
    env,
    input.id,
    async (id): Promise<PlanOutcome<{{pascal}}Dto>> => {
      const {{camel}} = await loadAny(env, id);
      if ({{camel}}.deletedAt !== '') throw appError('NOT_FOUND', NOT_FOUND);
      return planStatusChange(env, {{upper}}_SPEC, {{camel}}, input.status, actor);
    },
    OPTIONS,
  );
}

/** Hapus lunak: hanya {{noun}} Nonaktif (`CONFLICT` "Nonaktifkan {{noun}} dulu sebelum dihapus"); hapus ulang = sukses. */
export function remove{{pascal}}(
  env: Env,
  input: Get{{pascal}}Input,
  actor: ActorRef,
): Promise<RemoveResult> {
  return runSingleRecord(
    env,
    input.id,
    async (id): Promise<PlanOutcome<RemoveResult>> =>
      planSoftDelete(env, {{upper}}_SPEC, await loadAny(env, id), actor),
    OPTIONS,
  );
}

/** Pulihkan (kembali Nonaktif); bentrok nama dengan {{noun}} hidup = `CONFLICT` (indeks `_live` tetap jadi pagar balapan). */
export function restore{{pascal}}(
  env: Env,
  input: Get{{pascal}}Input,
  actor: ActorRef,
): Promise<{{pascal}}Dto> {
  return runSingleRecord(
    env,
    input.id,
    async (id): Promise<PlanOutcome<{{pascal}}Dto>> => {
      const {{camel}} = await loadAny(env, id);
      if ({{camel}}.deletedAt !== '' && (await findLive{{pascal}}ByKey(env, {{camel}}.key))) {
        throw appError('CONFLICT', NAME_TAKEN, { name: NAME_TAKEN });
      }
      return planRestore(env, {{upper}}_SPEC, {{camel}}, actor);
    },
    OPTIONS,
  );
}
