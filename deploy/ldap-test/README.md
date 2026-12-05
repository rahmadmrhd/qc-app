# LDAP uji (CI dan lokal)

`seed.ldif` mengisi LDAP uji (image `osixia/openldap`) dengan akun dan grup contoh untuk tes integrasi
(`server/src/modules/ldap/client.integration.test.ts`). CI menjalankannya lewat `.github/actions/ldap`.

**Repo ini publik.** Password di bawah bukan rahasia dan **hanya** untuk CI dan pengembangan lokal. Jangan memuat
`seed.ldif` atau memakai password ini di LDAP staging atau server lain yang dapat dijangkau orang lain.

| Akun | Password | Grup |
|---|---|---|
| `cn=admin,dc=ldap-uji,dc=test` | `uji-admin-ldap` | (pengelola) |
| `cn=baca,dc=ldap-uji,dc=test` | `uji-akun-baca` | (akun baca) |
| `qc.aktif@ldap-uji.test` | `uji-qc-aktif` | `QC-Inspector` |
| `gudang.aktif@ldap-uji.test` | `uji-gudang-aktif` | `Warehouse`, `Gudang, Timur Ünit` |
| `tanpagrup@ldap-uji.test` | `uji-tanpa-grup` | tidak ada |

## Menjalankan tes integrasi

Tes dilewati bila `QC_TEST_LDAP_URL` kosong. Variabel yang dibaca:

- `QC_TEST_LDAP_URL`: alamat `ldaps://`, mis. `ldaps://ldap-uji.test:1636`.
- `QC_TEST_LDAP_STARTTLS_URL`: alamat `ldap://` untuk StartTLS, mis. `ldap://ldap-uji.test:1389`.
- `QC_TEST_LDAP_CA`: berkas CA yang menandatangani sertifikat server.

Nama host sertifikat adalah `ldap-uji.test` (diarahkan ke `127.0.0.1`). Langkah membuat sertifikat dan menjalankan
kontainer ada di `.github/actions/ldap/action.yml`.
