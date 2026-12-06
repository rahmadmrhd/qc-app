import { describe, expect, test } from 'bun:test';
import type { AccessTables } from '@server/modules/access/repo';
import { type AccessFacts, decideAccess, usablePackage } from './decide';

function facts(overrides: Partial<AccessFacts> = {}): AccessFacts {
  return {
    superAdmin: false,
    account: 'none',
    origin: null,
    creatorRuleIds: [],
    matchedRuleIds: [],
    packageUsable: false,
    ...overrides,
  };
}

describe('decideAccess (spek §7 butir 8)', () => {
  test('ADMIN_EMAIL selalu masuk, juga tanpa baris user atau dengan baris nonaktif', () => {
    expect(decideAccess(facts({ superAdmin: true }))).toBe('enter');
    expect(decideAccess(facts({ superAdmin: true, account: 'blocked' }))).toBe('enter');
  });

  test('akun hidup dan aktif yang manual masuk', () => {
    expect(decideAccess(facts({ account: 'active', origin: 'manual' }))).toBe('enter');
  });

  test('akun hidup dan aktif yang belum pernah tertaut (akun lama) masuk', () => {
    expect(decideAccess(facts({ account: 'active', origin: null }))).toBe('enter');
  });

  test('akun dari aturan masuk selama salah satu aturan pembuatnya masih cocok', () => {
    expect(
      decideAccess(
        facts({
          account: 'active',
          origin: 'rule',
          creatorRuleIds: ['r1', 'r2'],
          matchedRuleIds: ['r2'],
        }),
      ),
    ).toBe('enter');
  });

  test('akun dari aturan yang tidak cocok lagi ditolak, walau cocok aturan lain', () => {
    expect(
      decideAccess(
        facts({
          account: 'active',
          origin: 'rule',
          creatorRuleIds: ['r1'],
          matchedRuleIds: ['r9'],
          packageUsable: true,
        }),
      ),
    ).toBe('not_registered');
  });

  test('akun nonaktif atau terhapus tidak pernah dihidupkan, walau cocok aturan', () => {
    expect(
      decideAccess(facts({ account: 'blocked', matchedRuleIds: ['r1'], packageUsable: true })),
    ).toBe('not_registered');
  });

  test('belum ada akun dan cocok aturan berpaket sah: dibuat', () => {
    expect(decideAccess(facts({ matchedRuleIds: ['r1'], packageUsable: true }))).toBe('create');
  });

  test('belum ada akun dan tidak cocok: ditolak', () => {
    expect(decideAccess(facts())).toBe('not_registered');
    expect(decideAccess(facts({ packageUsable: true }))).toBe('not_registered');
  });

  test('cocok aturan tetapi paketnya tak berisi apa pun yang sah: ditolak', () => {
    expect(decideAccess(facts({ matchedRuleIds: ['r1'] }))).toBe('not_registered');
  });
});

function tables(): AccessTables {
  const stamp = {
    createdAt: '',
    updatedAt: '',
    updatedBy: '',
    deletedAt: '',
    deletedBy: '',
  };
  const role = (id: string, permissions: AccessTables['roles'][number]['permissions']) => ({
    ...stamp,
    id,
    name: id,
    description: '',
    permissions,
  });
  const place = (id: string, status: 'active' | 'inactive' = 'active', deletedAt = '') => ({
    ...stamp,
    id,
    code: id,
    name: id,
    status,
    deletedAt,
  });
  return {
    users: [],
    roles: [
      role('qc', { qc: 'edit' }),
      role('tanpa-akses', { access: 'none', item: 'view' }),
      role('admin', { access: 'view', qc: 'edit' }),
      { ...role('terhapus', { qc: 'edit' }), deletedAt: '2026-01-01T00:00:00.000Z' },
    ],
    locations: [
      place('L1'),
      place('L-mati', 'inactive'),
      place('L-hapus', 'active', '2026-01-01T00:00:00.000Z'),
    ],
    businessUnits: [
      place('B1'),
      place('B-mati', 'inactive'),
      place('B-hapus', 'active', '2026-01-01T00:00:00.000Z'),
    ],
  };
}

describe('usablePackage', () => {
  test('membuang role terhapus, tak dikenal, atau berizin access; role lain tetap', () => {
    const result = usablePackage(
      {
        assignments: [
          { locationId: 'L1', roleIds: ['qc', 'admin', 'terhapus', 'hilang', 'tanpa-akses'] },
        ],
        buAssignments: [{ buId: 'B1', roleIds: ['admin', 'qc'] }],
      },
      tables(),
    );
    expect(result).toEqual({
      assignments: [{ locationId: 'L1', roleIds: ['qc', 'tanpa-akses'] }],
      buAssignments: [{ buId: 'B1', roleIds: ['qc'] }],
    });
  });

  test('membuang lokasi dan BU yang nonaktif, terhapus, atau tak dikenal; "Semua" tetap', () => {
    const result = usablePackage(
      {
        assignments: ['L1', 'L-mati', 'L-hapus', 'L-hilang', null].map((locationId) => ({
          locationId,
          roleIds: ['qc'],
        })),
        buAssignments: ['B1', 'B-mati', 'B-hapus', 'B-hilang', null].map((buId) => ({
          buId,
          roleIds: ['qc'],
        })),
      },
      tables(),
    );
    expect(result.assignments.map((entry) => entry.locationId)).toEqual(['L1', null]);
    expect(result.buAssignments.map((entry) => entry.buId)).toEqual(['B1', null]);
  });

  test('entri yang tinggal tanpa role dibuang', () => {
    expect(
      usablePackage(
        {
          assignments: [{ locationId: null, roleIds: ['admin'] }],
          buAssignments: [{ buId: null, roleIds: [] }],
        },
        tables(),
      ),
    ).toEqual({ assignments: [], buAssignments: [] });
  });
});
