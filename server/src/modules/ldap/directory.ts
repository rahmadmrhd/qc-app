/**
 * Antarmuka direktori LDAP. Layanan login dan pemeriksaan berkala hanya mengenal antarmuka ini: implementasi nyata
 * ada di `client.ts`, tes memakai direktori palsu (`test-support/fake-ldap.ts`).
 */
export interface LdapEntry {
  dn: string;
  /** ID stabil (`objectGUID` base64 atau `entryUUID`); `''` = tidak terbaca, entri tidak boleh dipakai. */
  id: string;
  /** Semua nilai atribut email, apa adanya selain spasi pinggir. */
  emails: string[];
  name: string;
  /** Semua nilai atribut grup (mis. DN `memberOf`), utuh. */
  groups: string[];
}

export interface LdapDirectory {
  /** Cari pengguna dengan filter login yang dikonfigurasi; paling banyak 2 hasil (cukup untuk tahu "bukan tepat satu"). */
  searchByLogin(login: string): Promise<LdapEntry[]>;
  /** Jumlah entri ber-email itu di seluruh base DN, tanpa filter login; paling banyak 2. */
  countByEmail(email: string): Promise<number>;
  /** `false` = kredensial ditolak server; password kosong selalu `false` (bind anonim tidak pernah dicoba). */
  verifyPassword(dn: string, password: string): Promise<boolean>;
}

/** Direktori tidak dapat dipakai (jaringan, TLS, akun baca, atau galat server). Pesannya tidak memuat rahasia. */
export class LdapUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LdapUnavailableError';
  }
}
