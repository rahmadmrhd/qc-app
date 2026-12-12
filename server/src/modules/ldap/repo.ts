import type { Db, DbStatement } from '@server/core/db';
import { normalizeEmail } from '@server/core/email';
import type { Env } from '@server/core/env';
import type { Assignment } from '@shared/assignments';
import { sanitizeAssignments } from '@shared/assignments';
import type { BuAssignment } from '@shared/business-units';
import { sanitizeBuAssignments } from '@shared/business-units';
import { groupKey, type LdapOrigin } from '@shared/ldap';

export interface LdapLink {
  email: string;
  /** Pengenal tetap dari LDAP (entryUUID / objectGUID); dibandingkan persis. */
  ldapId: string;
  /** Masukan login terakhir; dipakai pemeriksaan berkala untuk mencari akun itu lagi. */
  login: string;
  origin: LdapOrigin;
  /** Aturan grup yang membuat akun ini (hanya `origin: 'rule'`). */
  ruleIds: string[];
  linkedAt: string;
  updatedAt: string;
}

export interface LdapRuleRecord {
  id: string;
  groupValue: string;
  description: string;
  assignments: Assignment[];
  buAssignments: BuAssignment[];
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
}

interface LinkRow {
  email: string;
  ldap_id: string;
  login: string;
  origin: string;
  rule_ids: string;
  linked_at: string;
  updated_at: string;
}

interface RuleRow {
  id: string;
  group_value: string;
  description: string;
  assignments: string;
  bu_assignments: string;
  created_at: string;
  updated_at: string;
  updated_by: string;
}

const LINKS_SQL =
  'SELECT email, ldap_id, login, origin, rule_ids, linked_at, updated_at FROM ldap_links';
const RULES_SQL =
  'SELECT id, group_value, description, assignments, bu_assignments, created_at, updated_at, updated_by FROM ldap_group_rules';

function parseJson(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function toLink(row: LinkRow): LdapLink {
  const ruleIds = parseJson(row.rule_ids);
  return {
    email: row.email,
    ldapId: row.ldap_id,
    login: row.login,
    // Hanya nilai `rule` yang dikenali: data rusak tidak boleh membuat akun dapat dicabut otomatis.
    origin: row.origin === 'rule' ? 'rule' : 'manual',
    ruleIds: Array.isArray(ruleIds)
      ? ruleIds.filter((id): id is string => typeof id === 'string' && id !== '')
      : [],
    linkedAt: row.linked_at,
    updatedAt: row.updated_at,
  };
}

function toRule(row: RuleRow): LdapRuleRecord {
  return {
    id: row.id,
    groupValue: row.group_value,
    description: row.description,
    assignments: sanitizeAssignments(parseJson(row.assignments)),
    buAssignments: sanitizeBuAssignments(parseJson(row.bu_assignments)),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    updatedBy: row.updated_by,
  };
}

export async function findLinkByEmail(env: Env, email: string): Promise<LdapLink | null> {
  const key = normalizeEmail(email);
  if (key === '') return null;
  const row = await env.DB.prepare(`${LINKS_SQL} WHERE email = ?`).bind(key).first<LinkRow>();
  return row ? toLink(row) : null;
}

export async function findLinkByLdapId(env: Env, ldapId: string): Promise<LdapLink | null> {
  if (ldapId === '') return null;
  const row = await env.DB.prepare(`${LINKS_SQL} WHERE ldap_id = ?`).bind(ldapId).first<LinkRow>();
  return row ? toLink(row) : null;
}

export async function listLinks(env: Env): Promise<LdapLink[]> {
  const result = await env.DB.prepare(`${LINKS_SQL} ORDER BY email`).all<LinkRow>();
  return result.results.map(toLink);
}

export function insertLinkStmt(db: Db, link: LdapLink): DbStatement {
  return db
    .prepare(
      'INSERT INTO ldap_links (email, ldap_id, login, origin, rule_ids, linked_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      normalizeEmail(link.email),
      link.ldapId,
      link.login,
      link.origin,
      JSON.stringify(link.ruleIds),
      link.linkedAt,
      link.updatedAt,
    );
}

export function updateLinkStmt(db: Db, link: LdapLink): DbStatement {
  return db
    .prepare(
      'UPDATE ldap_links SET ldap_id = ?, login = ?, origin = ?, rule_ids = ?, linked_at = ?, updated_at = ? WHERE email = ?',
    )
    .bind(
      link.ldapId,
      link.login,
      link.origin,
      JSON.stringify(link.ruleIds),
      link.linkedAt,
      link.updatedAt,
      normalizeEmail(link.email),
    );
}

export function deleteLinkStmt(db: Db, email: string): DbStatement {
  return db.prepare('DELETE FROM ldap_links WHERE email = ?').bind(normalizeEmail(email));
}

/** Semua aturan (maks. `LDAP_LIMITS.rulesMax`), yang lebih lama dulu. */
export async function listRules(env: Env): Promise<LdapRuleRecord[]> {
  const result = await env.DB.prepare(`${RULES_SQL} ORDER BY created_at, id`).all<RuleRow>();
  return result.results.map(toRule);
}

export function insertRuleStmt(db: Db, rule: LdapRuleRecord): DbStatement {
  return db
    .prepare(
      'INSERT INTO ldap_group_rules (id, group_value, group_key, description, assignments, bu_assignments, created_at, updated_at, updated_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    )
    .bind(
      rule.id,
      rule.groupValue,
      groupKey(rule.groupValue),
      rule.description,
      JSON.stringify(rule.assignments),
      JSON.stringify(rule.buAssignments),
      rule.createdAt,
      rule.updatedAt,
      rule.updatedBy,
    );
}

export function updateRuleStmt(db: Db, rule: LdapRuleRecord): DbStatement {
  return db
    .prepare(
      'UPDATE ldap_group_rules SET group_value = ?, group_key = ?, description = ?, assignments = ?, bu_assignments = ?, updated_at = ?, updated_by = ? WHERE id = ?',
    )
    .bind(
      rule.groupValue,
      groupKey(rule.groupValue),
      rule.description,
      JSON.stringify(rule.assignments),
      JSON.stringify(rule.buAssignments),
      rule.updatedAt,
      rule.updatedBy,
      rule.id,
    );
}

export function deleteRuleStmt(db: Db, id: string): DbStatement {
  return db.prepare('DELETE FROM ldap_group_rules WHERE id = ?').bind(id);
}
