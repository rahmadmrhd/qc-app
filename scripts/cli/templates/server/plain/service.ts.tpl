import { writeAudit } from '@server/core/audit';
import { batchGuarded, runCas } from '@server/core/cas';
import type { ActorRef } from '@server/core/context';
import type { Env } from '@server/core/env';
import { nowIso } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { normalizeKey } from '@shared/items';
import type { {{pascal}}Dto, Get{{pascal}}Input, Save{{pascal}}Input } from '@shared/{{kebab}}';
import type { {{pascal}}Record } from './repo';
import { find{{pascal}}, insert{{pascal}}Stmt, list{{pluralPascal}}, update{{pascal}}Stmt } from './repo';

const NOT_FOUND = '{{nounCap}} tidak ditemukan';
const NAME_TAKEN = 'Nama {{noun}} sudah dipakai';
const STALE = '{{nounCap}} diubah orang lain; muat ulang halaman lalu ulangi perubahan Anda';

/** Kunci = NAMA INDEKS unik di migrasi; mengganti nama indeks tanpa memperbarui peta ini mengubah CONFLICT menjadi 500. */
const {{upper}}_CONFLICTS = {
  {{pluralSnake}}_key: { field: 'name', message: NAME_TAKEN },
};

function to{{pascal}}Dto({{camel}}: {{pascal}}Record): {{pascal}}Dto {
  return {
    id: {{camel}}.id,
    name: {{camel}}.name,
@@loc:     locationId: {{camel}}.locationId,
    createdAt: {{camel}}.createdAt,
    updatedAt: {{camel}}.updatedAt,
  };
}

/** Isi `before`/`after` audit: hanya field bisnis (bukan id/waktu). */
function {{camel}}Snapshot({{camel}}: {{pascal}}Record): Record<string, unknown> {
@@glob:   return { name: {{camel}}.name };
@@loc:   return { name: {{camel}}.name, locationId: {{camel}}.locationId };
}

@@glob: export async function list{{pluralPascal}}Dtos(env: Env): Promise<{{pascal}}Dto[]> {
@@glob:   return (await list{{pluralPascal}}(env)).map(to{{pascal}}Dto);
@@glob: }
@@loc: /** `locationIds` = lokasi yang sudah diperiksa router (`ctx.locationIds`), bukan input mentah. */
@@loc: export async function list{{pluralPascal}}Dtos(
@@loc:   env: Env,
@@loc:   locationIds: readonly string[],
@@loc: ): Promise<{{pascal}}Dto[]> {
@@loc:   return (await list{{pluralPascal}}(env, locationIds)).map(to{{pascal}}Dto);
@@loc: }

@@glob: export async function get{{pascal}}Dto(env: Env, input: Get{{pascal}}Input): Promise<{{pascal}}Dto> {
@@glob:   const {{camel}} = await find{{pascal}}(env, input.id);
@@glob:   if (!{{camel}}) throw appError('NOT_FOUND', NOT_FOUND);
@@loc: export async function get{{pascal}}Dto(
@@loc:   env: Env,
@@loc:   input: Get{{pascal}}Input,
@@loc:   locationIds: readonly string[],
@@loc: ): Promise<{{pascal}}Dto> {
@@loc:   const {{camel}} = await find{{pascal}}(env, input.id);
@@loc:   // Baris di lokasi lain = NOT_FOUND (bukan FORBIDDEN) agar keberadaannya tak bocor.
@@loc:   if (!{{camel}} || !locationIds.includes({{camel}}.locationId)) throw appError('NOT_FOUND', NOT_FOUND);
  return to{{pascal}}Dto({{camel}});
}

/**
 * Simpan (PUT utuh): tanpa `id` = buat, dengan `id` = ubah. Pembacaan lalu penulisan dijaga CAS `updated_at` di dalam
 * `batch()`; `runCas` memuat ulang dan mengulang bila penulis lain menyela, lalu `CONFLICT` (412 pada rute berETag).
 */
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
@@loc:       locationId: input.locationId,
      createdAt: now,
      updatedAt: now,
      updatedBy: actor.email,
    };
    await batchGuarded(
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
      STALE,
    );
    return to{{pascal}}Dto(created);
  }

  const existing = await find{{pascal}}(env, input.id);
@@glob:   if (!existing) throw appError('NOT_FOUND', NOT_FOUND);
@@loc:   // Izin diperiksa router di `input.locationId`; baris di lokasi lain tidak boleh diubah lewat izin ini.
@@loc:   if (!existing || existing.locationId !== input.locationId) throw appError('NOT_FOUND', NOT_FOUND);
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
  await batchGuarded(
    env.DB,
    [
      update{{pascal}}Stmt(env.DB, updated, existing.updatedAt),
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
    STALE,
  );
  return to{{pascal}}Dto(updated);
}
