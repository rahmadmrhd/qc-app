import { writeAudit } from '@server/core/audit';
import { CAS_FAIL_SQL, runCas } from '@server/core/cas';
import { DbError, type DbStatement } from '@server/core/db';
import { type Env, nowIso, nowOf } from '@server/core/env';
import { appError, staleError } from '@server/core/errors';
import { newId } from '@server/core/id';
import { restoreStmt, versionGuardStmt } from '@server/core/soft-delete';
import { limiterAddress } from '@server/http/proxy';
import type { AccessRequestListDto, ApproveAccessRequestInput, UserDto } from '@shared/contract';
import { hasLevel } from '@shared/permissions';
import { loadActiveUserContexts, loadUserContext, type UserContext } from './context';
import {
  batchWrite,
  insertUserStmt,
  isLiveRecord,
  loadAccessTables,
  type UserRecord,
  updateUserStmt,
} from './repo';
import {
  assertAssignmentsValid,
  assertBuAssignmentsValid,
  assertKeepsOwnAccess,
  toUserDto,
  USER_CONFLICTS,
  USER_STALE,
  userSnapshot,
} from './service';

const COOLDOWN_MS = 24 * 60 * 60 * 1000;
const SUBMIT_LIMIT = 10;
const SUBMIT_WINDOW_MS = 60 * 60 * 1000;
const LIST_LIMIT = 200;
const PROCESSED_MESSAGE = 'Permintaan akses sudah diproses; muat ulang halaman';

/** Menghitung SETIAP percobaan kirim per IP (atomik); `false` = melewati batas. */
export async function takeSubmitSlot(env: Env, clientIp: string): Promise<boolean> {
  const key = `access-request:${limiterAddress(clientIp)}`;
  const now = nowOf(env);
  const cutoff = now - SUBMIT_WINDOW_MS;
  await env.DB.prepare(
    'INSERT INTO rate_limits (`key`, count, window_start) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE count = IF(window_start < ?, 1, count + 1), window_start = IF(window_start < ?, ?, window_start)',
  )
    .bind(key, now, cutoff, cutoff, now)
    .run();
  const row = await env.DB.prepare('SELECT count FROM rate_limits WHERE `key` = ?')
    .bind(key)
    .first<{ count: number | string }>();
  return Number(row?.count ?? 0) <= SUBMIT_LIMIT;
}

/**
 * Menyimpan permintaan untuk `email` yang SUDAH terbukti (bukti bertanda tangan). `sent` juga dijawab untuk permintaan
 * yang sudah menunggu dan akun yang sudah aktif, agar keadaan akun tidak terbaca.
 */
export async function submitAccessRequest(env: Env, email: string): Promise<'sent' | 'cooldown'> {
  if (await loadUserContext(env, email)) return 'sent';
  const id = newId();
  const now = nowIso(env);
  const cooldownFrom = new Date(nowOf(env) - COOLDOWN_MS).toISOString();
  let inserted: boolean;
  try {
    inserted = await env.DB.transaction(async (tx) => {
      // Jeda setelah penolakan ditegakkan di dalam penyisipan, bukan baca lalu tulis.
      const result = await tx
        .prepare(
          "INSERT INTO access_requests (id, email, status, created_at) SELECT ?, ?, 'pending', ? FROM DUAL WHERE NOT EXISTS (SELECT 1 FROM access_requests WHERE email = ? AND status = 'rejected' AND decided_at > ?)",
        )
        .bind(id, email, now, email, cooldownFrom)
        .run();
      if (result.meta.changes === 0) return false;
      await writeAudit(tx, {
        ts: now,
        actor: email,
        action: 'accessrequest.create',
        target: email,
        targetId: id,
        before: null,
        after: { email },
      }).run();
      return true;
    });
  } catch (error) {
    if (error instanceof DbError && error.kind === 'duplicate') return 'sent';
    throw error;
  }
  if (!inserted) return 'cooldown';
  await notifyAdmins(env, email);
  return 'sent';
}

/** Surel ke super admin dan pemegang `access: manage`. Kiriman SMTP tidak ditunggu; galat hanya dicatat. */
async function notifyAdmins(env: Env, email: string): Promise<void> {
  const mailer = env.MAILER;
  if (!mailer) return;
  const logFailure = (error: unknown) =>
    console.error(
      `Surel permintaan akses gagal: ${error instanceof Error ? error.message : 'galat tak dikenal'}`,
    );
  try {
    const admins = (await loadActiveUserContexts(env))
      .filter((user) => hasLevel(user.permissions.access, 'manage'))
      .map((user) => user.email);
    const superAdmin = env.ADMIN_EMAIL?.trim().toLowerCase();
    const to = [...new Set(superAdmin ? [superAdmin, ...admins] : admins)];
    if (to.length === 0) return;
    void mailer
      .send({
        to,
        subject: 'QC App: permintaan akses baru',
        text: `${email} meminta akses ke QC App.\n\nSetujui atau tolak di ${env.APP_ORIGIN ?? ''}/access/users`,
      })
      .catch(logFailure);
  } catch (error) {
    logFailure(error);
  }
}

interface RequestRow {
  id: string;
  email: string;
  created_at: string;
}

export async function listAccessRequests(
  env: Env,
  actor: UserContext,
): Promise<AccessRequestListDto> {
  const [rows, count, tables] = await Promise.all([
    env.DB.prepare(
      "SELECT id, email, created_at FROM access_requests WHERE status = 'pending' ORDER BY created_at, id LIMIT ?",
    )
      .bind(LIST_LIMIT)
      .all<RequestRow>(),
    env.DB.prepare("SELECT COUNT(*) AS total FROM access_requests WHERE status = 'pending'").first<{
      total: number | string;
    }>(),
    loadAccessTables(env),
  ]);
  const canDecide = hasLevel(actor.permissions.access, 'manage');
  const items = rows.results.map((row): AccessRequestListDto['items'][number] => {
    const user = tables.users.find((record) => record.email === row.email);
    return {
      id: row.id,
      email: row.email,
      createdAt: row.created_at,
      account: !user ? 'none' : isLiveRecord(user) ? user.status : 'deleted',
      // Isi awal form persetujuan; akun terhapus hanya boleh dibaca `access: manage`.
      ...(user && canDecide ? { user: toUserDto(env, user, tables.roles) } : {}),
    };
  });
  return { items, total: Number(count?.total ?? 0) };
}

async function pendingEmail(env: Env, id: string): Promise<string> {
  const row = await env.DB.prepare(
    "SELECT email FROM access_requests WHERE id = ? AND status = 'pending'",
  )
    .bind(id)
    .first<{ email: string }>();
  if (!row) throw appError('CONFLICT', PROCESSED_MESSAGE);
  return row.email;
}

/** Menutup permintaan di dalam `batch()`: gagal (membatalkan semuanya) bila sudah diproses orang lain. */
function decideStmts(
  env: Env,
  id: string,
  status: 'approved' | 'rejected',
  actor: string,
  now: string,
): DbStatement[] {
  return [
    env.DB.prepare(
      `SELECT CASE WHEN status = 'pending' THEN 1 ELSE ${CAS_FAIL_SQL} END AS guard_ok FROM access_requests WHERE id = ? FOR UPDATE`,
    ).bind(id),
    env.DB.prepare(
      'UPDATE access_requests SET status = ?, decided_at = ?, decided_by = ? WHERE id = ?',
    ).bind(status, now, actor, id),
  ];
}

export function rejectAccessRequest(
  env: Env,
  input: { id: string },
  actor: UserContext,
): Promise<{ id: string }> {
  return runCas(async () => {
    const email = await pendingEmail(env, input.id);
    const now = nowIso(env);
    await env.DB.batch([
      ...decideStmts(env, input.id, 'rejected', actor.email, now),
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action: 'accessrequest.reject',
        target: email,
        targetId: input.id,
        before: { email },
        after: null,
      }),
    ]);
    return { id: input.id };
  }, PROCESSED_MESSAGE);
}

/**
 * Menyetujui: membuat akun, atau mengaktifkan/memulihkan akun email itu, DAN menutup permintaan dalam satu `batch()`.
 * Email selalu dari baris permintaan, tidak pernah dari klien.
 */
export function approveAccessRequest(
  env: Env,
  input: ApproveAccessRequestInput,
  actor: UserContext,
): Promise<UserDto> {
  return runCas(async () => {
    const email = await pendingEmail(env, input.id);
    const { users, roles, locations, businessUnits } = await loadAccessTables(env);
    const existing = users.find((user) => user.email === email);
    if (existing && input.expectedUpdatedAt !== existing.updatedAt) throw staleError(USER_STALE);
    assertAssignmentsValid(input.assignments, roles, locations, existing);
    assertBuAssignmentsValid(input.buAssignments, roles, businessUnits, existing);
    assertKeepsOwnAccess(input.assignments, roles, existing, actor);
    const now = nowIso(env);
    const user: UserRecord = {
      ...(existing ?? { id: newId(), email, createdAt: now, deletedAt: '', deletedBy: '' }),
      name: input.name,
      status: 'active',
      assignments: input.assignments,
      buAssignments: input.buAssignments,
      sharedAccount: input.sharedAccount ?? existing?.sharedAccount ?? false,
      updatedAt: now,
      updatedBy: actor.email,
    };
    const deleted = existing !== undefined && !isLiveRecord(existing);
    const audit = (action: string, before: unknown) =>
      writeAudit(env.DB, {
        ts: now,
        actor: actor.email,
        action,
        target: email,
        targetId: user.id,
        before,
        after: userSnapshot(user, businessUnits),
      });
    const userStmts = existing
      ? [
          versionGuardStmt(
            env.DB,
            'users',
            existing.id,
            existing.updatedAt,
            deleted ? 'deleted' : 'live',
          ),
          ...(deleted ? [restoreStmt(env.DB, 'users', existing.id)] : []),
          updateUserStmt(env.DB, user),
          ...(deleted ? [audit('user.restore', userSnapshot(existing, businessUnits))] : []),
          audit('user.update', userSnapshot(existing, businessUnits)),
        ]
      : [insertUserStmt(env.DB, user), audit('user.create', null)];
    await batchWrite(
      env.DB,
      [
        ...decideStmts(env, input.id, 'approved', actor.email, now),
        ...userStmts,
        writeAudit(env.DB, {
          ts: now,
          actor: actor.email,
          action: 'accessrequest.approve',
          target: email,
          targetId: input.id,
          before: null,
          after: { email },
        }),
      ],
      USER_CONFLICTS,
    );
    return toUserDto(env, { ...user, deletedAt: '', deletedBy: '' }, roles);
  }, USER_STALE);
}
