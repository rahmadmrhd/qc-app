// Keputusan akses login LDAP (spek §7 butir 8) dan penyaringan paket aturan grup (§9). Murni.
import type { AccessTables } from '@server/modules/access/repo';
import type { Assignment } from '@shared/assignments';
import type { BuAssignment } from '@shared/business-units';
import type { LdapOrigin, mergeRulePackages } from '@shared/ldap';

export interface AccessFacts {
  superAdmin: boolean;
  /** `blocked` = baris `users` nonaktif atau terhapus. */
  account: 'none' | 'active' | 'blocked';
  /** Asal tautan LDAP; `null` = akun belum pernah tertaut. */
  origin: LdapOrigin | null;
  /** Aturan yang dulu membuat akun ini. */
  creatorRuleIds: string[];
  /** Aturan yang cocok dengan grup pengguna saat ini. */
  matchedRuleIds: string[];
  /** Paket gabungan aturan yang cocok masih berisi penugasan yang sah. */
  packageUsable: boolean;
}

export type AccessDecision = 'enter' | 'create' | 'not_registered';

export function decideAccess(facts: AccessFacts): AccessDecision {
  if (facts.superAdmin) return 'enter';
  if (facts.account === 'blocked') return 'not_registered';
  if (facts.account === 'active') {
    if (facts.origin !== 'rule') return 'enter';
    const stillMatches = facts.creatorRuleIds.some((id) => facts.matchedRuleIds.includes(id));
    return stillMatches ? 'enter' : 'not_registered';
  }
  return facts.matchedRuleIds.length > 0 && facts.packageUsable ? 'create' : 'not_registered';
}

/**
 * Membuang dari paket: role terhapus atau berizin `access` (aturan tidak pernah memberi izin itu), lokasi dan BU yang
 * terhapus atau nonaktif, dan entri yang tinggal tanpa role.
 */
export function usablePackage(
  pkg: ReturnType<typeof mergeRulePackages>,
  tables: AccessTables,
): ReturnType<typeof mergeRulePackages> {
  const usable = <T extends { id: string; deletedAt: string }>(
    records: readonly T[],
    accept: (record: T) => boolean,
  ) =>
    new Set(records.filter((record) => record.deletedAt === '' && accept(record)).map((r) => r.id));
  const roles = usable(tables.roles, (role) => (role.permissions.access ?? 'none') === 'none');
  const locations = usable(tables.locations, (location) => location.status === 'active');
  const businessUnits = usable(tables.businessUnits, (bu) => bu.status === 'active');

  const assignments: Assignment[] = [];
  for (const entry of pkg.assignments) {
    if (entry.locationId !== null && !locations.has(entry.locationId)) continue;
    const roleIds = entry.roleIds.filter((id) => roles.has(id));
    if (roleIds.length > 0) assignments.push({ locationId: entry.locationId, roleIds });
  }
  const buAssignments: BuAssignment[] = [];
  for (const entry of pkg.buAssignments) {
    if (entry.buId !== null && !businessUnits.has(entry.buId)) continue;
    const roleIds = entry.roleIds.filter((id) => roles.has(id));
    if (roleIds.length > 0) buAssignments.push({ buId: entry.buId, roleIds });
  }
  return { assignments, buAssignments };
}
