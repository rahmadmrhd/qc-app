import { beforeEach, describe, expect, test } from 'bun:test';
import { newId } from '@server/core/id';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import {
  deleteLinkStmt,
  deleteRuleStmt,
  findLinkByEmail,
  findLinkByLdapId,
  insertLinkStmt,
  insertRuleStmt,
  type LdapLink,
  type LdapRuleRecord,
  listLinks,
  listRules,
  updateLinkStmt,
  updateRuleStmt,
} from './repo';

let env: TestEnv;

beforeEach(async () => {
  env = await createTestEnv();
});

const NOW = '2026-12-04T00:00:00.000Z';
const LATER = '2026-12-05T00:00:00.000Z';

function link(overrides: Partial<LdapLink> = {}): LdapLink {
  return {
    email: 'budi@kantor.test',
    ldapId: 'uuid-budi',
    login: 'budi@kantor.test',
    origin: 'manual',
    ruleIds: [],
    linkedAt: NOW,
    updatedAt: NOW,
    ...overrides,
  };
}

function rule(overrides: Partial<LdapRuleRecord> = {}): LdapRuleRecord {
  return {
    id: newId(),
    groupValue: 'CN=QC-Inspector,DC=kantor,DC=test',
    description: 'Inspektur QC',
    assignments: [{ locationId: null, roleIds: ['role-a'] }],
    buAssignments: [{ buId: 'bu-1', roleIds: ['role-b'] }],
    createdAt: NOW,
    updatedAt: NOW,
    updatedBy: 'admin@gmail.com',
    ...overrides,
  };
}

describe('tautan LDAP', () => {
  test('disimpan lalu dibaca lewat email (tanpa beda huruf) dan lewat ID LDAP', async () => {
    const saved = link({ origin: 'rule', ruleIds: ['r1', 'r2'] });
    await insertLinkStmt(env.DB, saved).run();
    expect(await findLinkByEmail(env, ' Budi@Kantor.Test ')).toEqual(saved);
    expect(await findLinkByLdapId(env, 'uuid-budi')).toEqual(saved);
    expect(await listLinks(env)).toEqual([saved]);
  });

  test('ID LDAP dibandingkan persis (huruf besar/kecil berbeda = tautan lain)', async () => {
    await insertLinkStmt(env.DB, link()).run();
    expect(await findLinkByLdapId(env, 'UUID-BUDI')).toBeNull();
  });

  test('tidak ada atau masukan kosong = null', async () => {
    expect(await findLinkByEmail(env, 'tidak@ada.test')).toBeNull();
    expect(await findLinkByEmail(env, '')).toBeNull();
    expect(await findLinkByLdapId(env, '')).toBeNull();
  });

  test('ID LDAP yang sama untuk dua email ditolak sebagai duplikat', async () => {
    await insertLinkStmt(env.DB, link()).run();
    await expect(
      insertLinkStmt(env.DB, link({ email: 'lain@kantor.test' })).run(),
    ).rejects.toMatchObject({ kind: 'duplicate', key: 'ldap_links_ldap_id' });
  });

  test('diubah dan dihapus menurut email', async () => {
    await insertLinkStmt(env.DB, link()).run();
    const changed = link({ login: 'budi', origin: 'rule', ruleIds: ['r9'], updatedAt: LATER });
    await updateLinkStmt(env.DB, changed).run();
    expect(await findLinkByEmail(env, 'budi@kantor.test')).toEqual(changed);
    await deleteLinkStmt(env.DB, 'BUDI@kantor.test').run();
    expect(await listLinks(env)).toEqual([]);
  });

  test('daftar ID aturan yang rusak di basis data dibaca kosong', async () => {
    await insertLinkStmt(env.DB, link()).run();
    await env.DB.prepare('UPDATE ldap_links SET rule_ids = ?, origin = ?')
      .bind('{rusak', 'x')
      .run();
    const read = await findLinkByEmail(env, 'budi@kantor.test');
    expect(read?.ruleIds).toEqual([]);
    // Asal yang tak dikenal dibaca `manual`: pemeriksaan berkala tidak boleh mencabut akses berdasarkan data rusak.
    expect(read?.origin).toBe('manual');
  });
});

describe('aturan grup LDAP', () => {
  test('disimpan lalu dibaca utuh, urut waktu dibuat', async () => {
    const second = rule({ groupValue: 'cn=gudang,dc=x', createdAt: LATER, updatedAt: LATER });
    const first = rule();
    await insertRuleStmt(env.DB, second).run();
    await insertRuleStmt(env.DB, first).run();
    expect(await listRules(env)).toEqual([first, second]);
  });

  test('grup yang hanya beda huruf besar atau spasi pinggir ditolak sebagai duplikat', async () => {
    await insertRuleStmt(env.DB, rule()).run();
    await expect(
      insertRuleStmt(env.DB, rule({ groupValue: ' cn=qc-inspector,dc=KANTOR,dc=test ' })).run(),
    ).rejects.toMatchObject({ kind: 'duplicate', key: 'ldap_group_rules_key' });
  });

  test('diubah (kunci grup ikut) dan dihapus menurut id', async () => {
    const saved = rule();
    await insertRuleStmt(env.DB, saved).run();
    const changed = rule({
      id: saved.id,
      groupValue: 'cn=baru,dc=x',
      description: '',
      assignments: [],
      buAssignments: [],
      updatedAt: LATER,
      updatedBy: 'lain@gmail.com',
    });
    await updateRuleStmt(env.DB, changed).run();
    expect(await listRules(env)).toEqual([changed]);
    // Kunci grup mengikuti nilai baru: nilai lama bebas dipakai lagi.
    await insertRuleStmt(env.DB, rule()).run();
    await deleteRuleStmt(env.DB, saved.id).run();
    expect((await listRules(env)).map((entry) => entry.id)).not.toContain(saved.id);
  });
});
