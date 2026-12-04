/**
 * Login akun kantor (spek §7 butir 2-8): pembatas percobaan, pencarian dan bind di LDAP, tautan identitas, lalu
 * keputusan akses. Password hanya diteruskan ke direktori: tidak di-trim, disimpan, atau dicatat.
 */
import { writeAudit } from '@server/core/audit';
import { DbError, type DbStatement } from '@server/core/db';
import { isValidEmail, normalizeEmail } from '@server/core/email';
import { type Env, nowOf } from '@server/core/env';
import { newId } from '@server/core/id';
import { insertUserStmt, loadAccessTables, type UserRecord } from '@server/modules/access/repo';
import { userSnapshot } from '@server/modules/access/service';
import { LDAP_LIMITS, matchingRules, mergeRulePackages } from '@shared/ldap';
import type { LdapRuntime } from './config';
import { decideAccess, usablePackage } from './decide';
import { LdapUnavailableError } from './directory';
import { refundLoginAttempt, takeLoginAttempt } from './limits';
import {
  findLinkByEmail,
  findLinkByLdapId,
  insertLinkStmt,
  type LdapLink,
  listRules,
  updateLinkStmt,
} from './repo';

export type LdapLoginResult =
  | { ok: true; email: string }
  | { ok: false; reason: 'invalid' | 'not_registered' | 'unavailable' | 'limited' };

const DIRECTORY_TIMEOUT_MS = 10_000;
const EMAIL_MAX = 254;
const ID_MAX = 255;
const NAME_MAX = 255;

/** Identitas yang sudah dibuktikan password dan diambil dari LDAP (bukan dari isian pengguna). */
interface Identity {
  email: string;
  ldapId: string;
  name: string;
  groups: string[];
}

/** `string` = nama alasan penolakan untuk log server. */
async function authenticate(
  ldap: LdapRuntime,
  login: string,
  password: string,
): Promise<Identity | string> {
  const found = await ldap.directory.searchByLogin(login);
  const [entry] = found;
  if (found.length !== 1 || !entry) return found.length === 0 ? 'tidak-ditemukan' : 'hasil-ganda';
  if (!(await ldap.directory.verifyPassword(entry.dn, password))) return 'password-salah';
  const email = normalizeEmail(entry.emails[0] ?? '');
  if (entry.emails.length !== 1 || !isValidEmail(email) || email.length > EMAIL_MAX) {
    return 'email-tidak-sah';
  }
  if ((await ldap.directory.countByEmail(email)) !== 1) return 'email-ganda';
  const domains = ldap.policy.emailDomains;
  if (domains.length > 0 && !domains.includes(email.slice(email.lastIndexOf('@') + 1))) {
    return 'domain-ditolak';
  }
  if (entry.id === '' || entry.id.length > ID_MAX) return 'id-tidak-sah';
  return { email, ldapId: entry.id, name: entry.name, groups: entry.groups };
}

function withDeadline<T>(work: Promise<T>, timeoutMs: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(new LdapUnavailableError('LDAP: batas waktu login terlampaui')),
      timeoutMs,
    );
  });
  return Promise.race([work, deadline]).finally(() => clearTimeout(timer));
}

function refused(reason: 'invalid' | 'not_registered' | 'unavailable' | 'limited', why: string) {
  console.warn(`[ldap] login ditolak: ${why}`);
  return { ok: false as const, reason };
}

export async function loginWithLdap(
  env: Env,
  input: { login: string; password: string; ip: string },
  options: { timeoutMs?: number } = {},
): Promise<LdapLoginResult> {
  const ldap = env.LDAP;
  if (!ldap) return { ok: false, reason: 'unavailable' };
  const login = input.login.trim();
  const { password, ip } = input;
  if (
    login === '' ||
    login.length > LDAP_LIMITS.loginMax ||
    password === '' ||
    password.length > LDAP_LIMITS.passwordMax
  ) {
    return refused('invalid', 'isian-tidak-sah');
  }
  if (await takeLoginAttempt(env, login, ip)) return refused('limited', 'terlalu-banyak-percobaan');

  let identity: Identity | string;
  try {
    identity = await withDeadline(
      authenticate(ldap, login, password),
      options.timeoutMs ?? DIRECTORY_TIMEOUT_MS,
    );
  } catch (error) {
    if (!(error instanceof LdapUnavailableError)) throw error;
    // Pesan galat klien hanya memuat nama dan kode galat.
    return refused('unavailable', error.message);
  }
  if (typeof identity === 'string') return refused('invalid', identity);

  const result = await admit(env, identity, login);
  if (result.ok) await refundLoginAttempt(env, login, ip);
  return result;
}

/** Tautan identitas dan keputusan akses; semua tulisan dalam satu `batch()`. */
async function admit(
  env: Env,
  identity: Identity,
  login: string,
  retried = false,
): Promise<LdapLoginResult> {
  const { email, ldapId } = identity;
  const [byEmail, byId, tables, rules] = await Promise.all([
    findLinkByEmail(env, email),
    findLinkByLdapId(env, ldapId),
    loadAccessTables(env),
    listRules(env),
  ]);
  const now = new Date(nowOf(env)).toISOString();

  const emailTaken = byEmail !== null && byEmail.ldapId !== ldapId;
  const idTaken = byId !== null && byId.email !== email;
  if (emailTaken || idTaken) {
    await writeAudit(env.DB, {
      ts: now,
      actor: 'system',
      action: 'user.ldap_link_conflict',
      target: email,
      after: {
        reason: emailTaken ? 'Email tertaut ke ID LDAP lain' : 'ID LDAP tertaut ke email lain',
        ...(idTaken ? { linkedEmail: byId.email } : {}),
      },
    }).run();
    return refused('invalid', 'tautan-identitas-tidak-cocok');
  }

  const user = tables.users.find((record) => record.email === email);
  const matched = matchingRules(identity.groups, rules);
  const pkg = usablePackage(mergeRulePackages(matched), tables);
  const decision = decideAccess({
    superAdmin: email === normalizeEmail(env.ADMIN_EMAIL ?? ''),
    account: !user
      ? 'none'
      : user.deletedAt === '' && user.status === 'active'
        ? 'active'
        : 'blocked',
    origin: byEmail?.origin ?? null,
    creatorRuleIds: byEmail?.ruleIds ?? [],
    matchedRuleIds: matched.map((rule) => rule.id),
    packageUsable: pkg.assignments.length > 0 || pkg.buAssignments.length > 0,
  });
  if (decision === 'not_registered') return refused('not_registered', 'tidak-berhak');

  const statements: DbStatement[] = [];
  const link: LdapLink = {
    email,
    ldapId,
    login,
    origin: byEmail?.origin ?? 'manual',
    ruleIds: byEmail?.ruleIds ?? [],
    linkedAt: byEmail?.linkedAt ?? now,
    updatedAt: now,
  };
  if (decision === 'create') {
    const created: UserRecord = {
      id: newId(),
      email,
      // `VARCHAR(255)` menghitung karakter, bukan unit UTF-16.
      name: Array.from(identity.name.trim() || email)
        .slice(0, NAME_MAX)
        .join(''),
      status: 'active',
      assignments: pkg.assignments,
      buAssignments: pkg.buAssignments,
      sharedAccount: false,
      createdAt: now,
      updatedAt: now,
      updatedBy: 'system',
      deletedAt: '',
      deletedBy: '',
    };
    link.origin = 'rule';
    link.ruleIds = matched.map((rule) => rule.id);
    // Urutan: baris user lebih dulu, agar pembuat serentak yang kalah gugur di `users_email`.
    statements.push(
      insertUserStmt(env.DB, created),
      byEmail ? updateLinkStmt(env.DB, link) : insertLinkStmt(env.DB, link),
      writeAudit(env.DB, {
        ts: now,
        actor: 'system',
        action: 'user.ldap_create',
        target: email,
        targetId: created.id,
        after: {
          ...userSnapshot(created, tables.businessUnits),
          ldapRules: matched.map((rule) => rule.groupValue),
        },
      }),
    );
  } else if (!byEmail) {
    statements.push(insertLinkStmt(env.DB, link));
  } else if (byEmail.login !== login) {
    statements.push(updateLinkStmt(env.DB, link));
  }

  if (statements.length > 0) {
    try {
      await env.DB.batch(statements);
    } catch (error) {
      // Login serentak akun yang sama (atau ID yang sama): baca ulang dan putuskan sekali lagi.
      if (!retried && error instanceof DbError && error.kind === 'duplicate') {
        return admit(env, identity, login, true);
      }
      throw error;
    }
  }
  return { ok: true, email };
}
