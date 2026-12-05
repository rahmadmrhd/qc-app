import { describe, expect, test } from 'bun:test';
import { groupKey, matchingRules, mergeRulePackages } from './ldap';

describe('groupKey', () => {
  test('membuang spasi pinggir dan menyamakan huruf besar/kecil', () => {
    expect(groupKey('  CN=QC-Inspector,DC=X  ')).toBe('cn=qc-inspector,dc=x');
  });
});

describe('matchingRules', () => {
  const inspector = { groupValue: 'CN=QC-Inspector,DC=x' };
  const rules = [inspector, { groupValue: 'cn=gudang,dc=x' }];

  test('cocok tanpa membedakan huruf besar/kecil', () => {
    expect(matchingRules(['cn=qc-inspector,dc=x'], rules)).toEqual([inspector]);
  });

  test('nilai yang hanya awalan atau akhiran tidak cocok', () => {
    expect(matchingRules(['cn=qc-inspector'], rules)).toEqual([]);
    expect(matchingRules(['cn=qc-inspector,dc=x,dc=lain'], rules)).toEqual([]);
    expect(matchingRules(['qc-inspector,dc=x'], rules)).toEqual([]);
  });

  test('tanpa grup atau grup kosong tidak mencocokkan apa pun', () => {
    expect(matchingRules([], rules)).toEqual([]);
    expect(matchingRules(['', '   '], [{ groupValue: '' }])).toEqual([]);
  });

  test('urutan hasil mengikuti urutan aturan', () => {
    expect(matchingRules(['CN=GUDANG,DC=X', 'cn=qc-inspector,dc=x'], rules)).toEqual(rules);
  });
});

describe('mergeRulePackages', () => {
  test('role digabung per lokasi, tanpa ganda', () => {
    const merged = mergeRulePackages([
      { assignments: [{ locationId: 'L1', roleIds: ['a'] }], buAssignments: [] },
      { assignments: [{ locationId: 'L1', roleIds: ['a', 'b'] }], buAssignments: [] },
    ]);
    expect(merged.assignments).toEqual([{ locationId: 'L1', roleIds: ['a', 'b'] }]);
  });

  test('"Semua lokasi" (null) tidak bercampur dengan lokasi tertentu', () => {
    const merged = mergeRulePackages([
      { assignments: [{ locationId: null, roleIds: ['a'] }], buAssignments: [] },
      { assignments: [{ locationId: 'L1', roleIds: ['b'] }], buAssignments: [] },
    ]);
    expect(merged.assignments).toEqual([
      { locationId: null, roleIds: ['a'] },
      { locationId: 'L1', roleIds: ['b'] },
    ]);
  });

  test('penugasan BU digabung dengan aturan yang sama', () => {
    const merged = mergeRulePackages([
      { assignments: [], buAssignments: [{ buId: 'B1', roleIds: ['a'] }] },
      {
        assignments: [],
        buAssignments: [
          { buId: 'B1', roleIds: ['a', 'b'] },
          { buId: null, roleIds: ['c'] },
        ],
      },
    ]);
    expect(merged.buAssignments).toEqual([
      { buId: 'B1', roleIds: ['a', 'b'] },
      { buId: null, roleIds: ['c'] },
    ]);
  });

  test('paket masukan tidak diubah', () => {
    const first = { assignments: [{ locationId: 'L1', roleIds: ['a'] }], buAssignments: [] };
    const second = { assignments: [{ locationId: 'L1', roleIds: ['b'] }], buAssignments: [] };
    mergeRulePackages([first, second]);
    expect(first.assignments).toEqual([{ locationId: 'L1', roleIds: ['a'] }]);
    expect(second.assignments).toEqual([{ locationId: 'L1', roleIds: ['b'] }]);
  });

  test('tanpa paket menghasilkan penugasan kosong', () => {
    expect(mergeRulePackages([])).toEqual({ assignments: [], buAssignments: [] });
  });
});
