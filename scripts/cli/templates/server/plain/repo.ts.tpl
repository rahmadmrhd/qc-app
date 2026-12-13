import { CAS_UPDATED_AT_SET } from '@server/core/cas';
import type { DbStatement, Preparer } from '@server/core/db';
import type { Env } from '@server/core/env';

export interface {{pascal}}Record {
  id: string;
  name: string;
  /** `normalizeKey(name)`; unik (indeks `{{pluralSnake}}_key`). */
  key: string;
@@loc:   locationId: string;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

interface {{pascal}}Row {
  id: string;
  name: string;
  key: string;
@@loc:   location_id: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

/** Kolom `key` wajib berbacktick (kata cadangan MariaDB). */
@@glob: const {{upper}}_COLUMNS = 'id, name, `key`, created_at, updated_at, updated_by';
@@loc: const {{upper}}_COLUMNS = 'id, name, `key`, location_id, created_at, updated_at, updated_by';

function to{{pascal}}(row: {{pascal}}Row): {{pascal}}Record {
  return {
    id: row.id,
    name: row.name,
    key: row.key,
@@loc:     locationId: row.location_id,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

@@glob: export async function list{{pluralPascal}}(env: Env): Promise<{{pascal}}Record[]> {
@@glob:   const result = await env.DB.prepare(
@@glob:     `SELECT ${{{upper}}_COLUMNS} FROM {{pluralSnake}} ORDER BY name`,
@@glob:   ).all<{{pascal}}Row>();
@@glob:   return result.results.map(to{{pascal}});
@@glob: }
@@loc: /** Baris di lokasi yang diminta. `locationIds` sudah diperiksa izinnya oleh router; kosong = tidak ada hasil. */
@@loc: export async function list{{pluralPascal}}(
@@loc:   env: Env,
@@loc:   locationIds: readonly string[],
@@loc: ): Promise<{{pascal}}Record[]> {
@@loc:   if (locationIds.length === 0) return [];
@@loc:   const marks = locationIds.map(() => '?').join(', ');
@@loc:   const result = await env.DB.prepare(
@@loc:     `SELECT ${{{upper}}_COLUMNS} FROM {{pluralSnake}} WHERE location_id IN (${marks}) ORDER BY name`,
@@loc:   )
@@loc:     .bind(...locationIds)
@@loc:     .all<{{pascal}}Row>();
@@loc:   return result.results.map(to{{pascal}});
@@loc: }

export async function find{{pascal}}(env: Env, id: string): Promise<{{pascal}}Record | null> {
  const row = await env.DB.prepare(`SELECT ${{{upper}}_COLUMNS} FROM {{pluralSnake}} WHERE id = ?`)
    .bind(id)
    .first<{{pascal}}Row>();
  return row ? to{{pascal}}(row) : null;
}

export function insert{{pascal}}Stmt(db: Preparer, {{camel}}: {{pascal}}Record): DbStatement {
  return db
@@glob:     .prepare(`INSERT INTO {{pluralSnake}} (${{{upper}}_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?)`)
@@glob:     .bind({{camel}}.id, {{camel}}.name, {{camel}}.key, {{camel}}.createdAt, {{camel}}.updatedAt, {{camel}}.updatedBy);
@@loc:     .prepare(`INSERT INTO {{pluralSnake}} (${{{upper}}_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`)
@@loc:     .bind({{camel}}.id, {{camel}}.name, {{camel}}.key, {{camel}}.locationId, {{camel}}.createdAt, {{camel}}.updatedAt, {{camel}}.updatedBy);
}

/**
 * Ubah nama dengan penjaga CAS `updated_at` yang digabung ke UPDATE: bila baris sudah diubah orang lain, ekspresi
 * `CAS_FAIL_SQL` melempar galat 1690 dan seluruh `batch()` batal (dipetakan `batchGuarded` menjadi 412).
 * Urutan bind mengikuti urutan `?`: name, key, [expected, now], updated_by, id.
 */
export function update{{pascal}}Stmt(
  db: Preparer,
  {{camel}}: {{pascal}}Record,
  expectedUpdatedAt: string,
): DbStatement {
  return db
    .prepare(
      `UPDATE {{pluralSnake}} SET name = ?, \`key\` = ?, ${CAS_UPDATED_AT_SET}, updated_by = ? WHERE id = ?`,
    )
    .bind(
      {{camel}}.name,
      {{camel}}.key,
      expectedUpdatedAt,
      {{camel}}.updatedAt,
      {{camel}}.updatedBy,
      {{camel}}.id,
    );
}
