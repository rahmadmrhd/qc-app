import type { DbStatement, Preparer } from '@server/core/db';
import type { Env } from '@server/core/env';
import { deletedWhere, liveWhere } from '@server/core/soft-delete';
import type { {{pascal}}Status } from '@shared/{{kebab}}';

export interface {{pascal}}Record {
  id: string;
  name: string;
  /** `normalizeKey(name)`; unik di antara {{noun}} HIDUP (indeks `{{pluralSnake}}_key_live` = key + deleted_at). */
  key: string;
  status: {{pascal}}Status;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  /** ISO UTC; `''` = hidup (soft delete). */
  deletedAt: string;
  deletedBy: string;
}

interface {{pascal}}Row {
  id: string;
  name: string;
  key: string;
  status: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
  deleted_at: string;
  deleted_by: string;
}

/** Kolom yang ditulis saat INSERT (`deleted_*` memakai bawaan = hidup). Kolom `key` wajib berbacktick. */
const {{upper}}_COLUMNS = 'id, name, `key`, status, created_at, updated_at, updated_by';
const {{upper}}_READ_COLUMNS = `${{{upper}}_COLUMNS}, deleted_at, deleted_by`;

function to{{pascal}}(row: {{pascal}}Row): {{pascal}}Record {
  return {
    id: row.id,
    name: row.name,
    key: row.key,
    status: row.status === 'inactive' ? 'inactive' : 'active',
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
    deletedAt: row.deleted_at,
    deletedBy: row.deleted_by,
  };
}

/** {{nounCap}} HIDUP. Setiap `FROM` ke tabel ber-soft-delete WAJIB menyaring (dijaga `soft-delete-guard.test.ts`). */
export async function listLive{{pluralPascal}}(env: Env): Promise<{{pascal}}Record[]> {
  const result = await env.DB.prepare(
    `SELECT ${{{upper}}_READ_COLUMNS} FROM {{pluralSnake}} WHERE ${liveWhere()} ORDER BY name`,
  ).all<{{pascal}}Row>();
  return result.results.map(to{{pascal}});
}

/** {{nounCap}} TERHAPUS (tampilan "Terhapus"). */
export async function listDeleted{{pluralPascal}}(env: Env): Promise<{{pascal}}Record[]> {
  const result = await env.DB.prepare(
    `SELECT ${{{upper}}_READ_COLUMNS} FROM {{pluralSnake}} WHERE ${deletedWhere()} ORDER BY name`,
  ).all<{{pascal}}Row>();
  return result.results.map(to{{pascal}});
}

/** {{nounCap}} menurut id, hidup ATAU terhapus (pemanggil menilai `deletedAt`). Satu baris menurut kunci utama. */
export async function find{{pascal}}Any(env: Env, id: string): Promise<{{pascal}}Record | null> {
  const row = await env.DB.prepare(`SELECT ${{{upper}}_READ_COLUMNS} FROM {{pluralSnake}} WHERE id = ?`)
    .bind(id)
    .first<{{pascal}}Row>();
  return row ? to{{pascal}}(row) : null;
}

/** {{nounCap}} HIDUP menurut kunci (dipakai pemeriksaan bentrok saat memulihkan). */
export async function findLive{{pascal}}ByKey(env: Env, key: string): Promise<{{pascal}}Record | null> {
  const row = await env.DB.prepare(
    `SELECT ${{{upper}}_READ_COLUMNS} FROM {{pluralSnake}} WHERE \`key\` = ? AND ${liveWhere()}`,
  )
    .bind(key)
    .first<{{pascal}}Row>();
  return row ? to{{pascal}}(row) : null;
}

export function insert{{pascal}}Stmt(db: Preparer, {{camel}}: {{pascal}}Record): DbStatement {
  return db
    .prepare(`INSERT INTO {{pluralSnake}} (${{{upper}}_COLUMNS}) VALUES (?, ?, ?, ?, ?, ?, ?)`)
    .bind(
      {{camel}}.id,
      {{camel}}.name,
      {{camel}}.key,
      {{camel}}.status,
      {{camel}}.createdAt,
      {{camel}}.updatedAt,
      {{camel}}.updatedBy,
    );
}

/**
 * Ubah nama. Penjaga versi (`versionGuardStmt`) dipasang pemanggil sebagai pernyataan PERTAMA batch, jadi UPDATE ini
 * tidak perlu CAS sendiri. Tidak menulis `status`: perubahan status serentak tidak tertimpa.
 */
export function update{{pascal}}Stmt(db: Preparer, {{camel}}: {{pascal}}Record): DbStatement {
  return db
    .prepare('UPDATE {{pluralSnake}} SET name = ?, `key` = ?, updated_at = ?, updated_by = ? WHERE id = ?')
    .bind({{camel}}.name, {{camel}}.key, {{camel}}.updatedAt, {{camel}}.updatedBy, {{camel}}.id);
}
