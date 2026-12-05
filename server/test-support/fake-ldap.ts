// Direktori LDAP palsu di memori untuk tes layanan dan rute login; perilakunya meniru `createLdapDirectory`.
import {
  type LdapDirectory,
  type LdapEntry,
  LdapUnavailableError,
} from '@server/modules/ldap/directory';

export type FakeLdapEntry = LdapEntry & {
  password: string;
  /** Akun nonaktif di LDAP: dibuang filter pencarian dan bind-nya ditolak, tetapi tetap terhitung oleh pencarian email. */
  disabled?: boolean;
  /** Isian login yang menemukan entri ini; bawaan = nilai emailnya. */
  logins?: string[];
};

export type FakeLdap = LdapDirectory & {
  /** `true` = setiap panggilan melempar `LdapUnavailableError`. */
  unavailable: boolean;
  /** Jejak panggilan, tanpa password. */
  calls: string[];
  /** Entri yang dapat diubah tes di tengah jalan (pindah divisi, ganti email, dihapus). */
  entries: FakeLdapEntry[];
};

const same = (a: string, b: string) => a.trim().toLowerCase() === b.trim().toLowerCase();

function publicEntry(entry: FakeLdapEntry): LdapEntry {
  return {
    dn: entry.dn,
    id: entry.id,
    emails: [...entry.emails],
    name: entry.name,
    groups: [...entry.groups],
  };
}

export function createFakeLdap(entries: FakeLdapEntry[]): FakeLdap {
  const fake: FakeLdap = {
    unavailable: false,
    calls: [],
    entries: [...entries],
    async searchByLogin(login) {
      record(`search:${login}`);
      return fake.entries
        .filter(
          (entry) =>
            !entry.disabled && (entry.logins ?? entry.emails).some((value) => same(value, login)),
        )
        .slice(0, 2)
        .map(publicEntry);
    },
    async countByEmail(email) {
      record(`count:${email}`);
      return fake.entries
        .filter((entry) => entry.emails.some((value) => same(value, email)))
        .slice(0, 2).length;
    },
    async verifyPassword(dn, password) {
      if (dn === '' || password === '') return false;
      record(`bind:${dn}`);
      return fake.entries.some(
        (entry) => entry.dn === dn && !entry.disabled && entry.password === password,
      );
    },
  };
  function record(call: string): void {
    fake.calls.push(call);
    if (fake.unavailable) throw new LdapUnavailableError('LDAP palsu: tidak terjangkau');
  }
  return fake;
}
