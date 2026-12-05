// Login akun kantor (LDAP): batas masukan dan aturan grup. Murni, dipakai server dan web.
import type { Assignment } from './assignments';
import { sanitizeAssignments } from './assignments';
import type { BuAssignment } from './business-units';
import { sanitizeBuAssignments } from './business-units';

export const LDAP_LIMITS = {
  loginMax: 254,
  passwordMax: 256,
  groupValueMax: 512,
  descriptionMax: 255,
  rulesMax: 100,
} as const;

/** Asal tautan akun LDAP: ditambahkan admin (`manual`) atau dibuat otomatis oleh aturan grup (`rule`). */
export type LdapOrigin = 'manual' | 'rule';

/** Bentuk pembanding nilai grup: server LDAP tidak membedakan huruf besar/kecil pada DN. */
export function groupKey(value: string): string {
  return value.trim().toLowerCase();
}

/** Aturan yang nilainya sama persis (menurut `groupKey`) dengan salah satu grup pengguna; urutan ikut `rules`. */
export function matchingRules<T extends { groupValue: string }>(
  groups: readonly string[],
  rules: readonly T[],
): T[] {
  const keys = new Set(groups.map(groupKey).filter((key) => key !== ''));
  return rules.filter((rule) => keys.has(groupKey(rule.groupValue)));
}

/** Gabungan paket beberapa aturan: role disatukan per lokasi dan per BU; "Semua" (`null`) kunci tersendiri. */
export function mergeRulePackages(
  packages: readonly { assignments: Assignment[]; buAssignments: BuAssignment[] }[],
): { assignments: Assignment[]; buAssignments: BuAssignment[] } {
  return {
    assignments: sanitizeAssignments(packages.flatMap((entry) => entry.assignments)),
    buAssignments: sanitizeBuAssignments(packages.flatMap((entry) => entry.buAssignments)),
  };
}
