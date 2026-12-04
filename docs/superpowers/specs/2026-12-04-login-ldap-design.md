# Login LDAP dan akses otomatis per grup: rancangan

Tanggal: 2026-12-04. Status: **disetujui pemilik produk 2026-12-04**, termasuk usulan perancang di bagian 6 sampai 12.
Branch: `feat/ldap-login` (dari `origin/dev`).

## 1. Maksud dan alasan

QC App nanti dipasang di server kantor yang berada di jaringan kantor. Pengguna masuk memakai akun LDAP kantor, yang
kelak **menggantikan** login Google. Karyawan divisi tertentu dapat langsung masuk tanpa didaftarkan satu per satu;
karyawan lain tidak boleh masuk.

## 2. Tujuan, bukan tujuan, dan hal yang harus tidak terjadi

Tujuan:
- Login email + password LDAP di web dan desktop.
- Metode login diatur per server.
- Akun dibuat otomatis hanya untuk anggota grup yang didaftarkan admin di aplikasi.
- Orang yang dinonaktifkan di LDAP atau keluar dari grupnya kehilangan akses dalam kira-kira satu jam.
- Server staging (tetap di VPS) dapat menguji login LDAP tanpa LDAP kantor.

Bukan tujuan:
- Menghapus kode login Google. Itu perubahan terpisah setelah login LDAP terbukti jalan di server kantor.
- Mengubah data atau email lama. Tidak ada skrip migrasi email.
- Menyamakan role, lokasi, atau BU dengan LDAP setelah akun dibuat.
- Ganti atau reset password, SSO Windows/Kerberos.
- Pemindahan server ke kantor itu sendiri.

Harus tidak terjadi:
- Semua karyawan bisa masuk.
- Orang LDAP mengambil alih akun milik orang lain.
- Akun yang dinonaktifkan atau dihapus admin hidup lagi.
- LDAP mati atau salah konfigurasi menonaktifkan akun secara massal.
- Password tersimpan, tercatat di log, muncul di pesan galat, atau sampai ke renderer desktop.

## 3. Keputusan pemilik produk (2026-12-04)

1. LDAP kantor akan menggantikan Google setelah jalan penuh; berlaku saat aplikasi dipasang di server kantor.
2. Semua akun LDAP kantor punya email.
3. Tidak semua karyawan boleh masuk. Divisi tertentu boleh langsung masuk.
4. Login LDAP dan akses otomatis per grup dikerjakan sekaligus.
5. Email kantor berbeda dengan email Google yang sekarang terdaftar. Riwayat lama boleh tetap atas email lama;
   **tidak ada perubahan data**.
6. Server staging tetap di VPS yang sekarang.
7. Cara A (aplikasi bicara langsung ke LDAP).
8. Skrip bantu operator (`ldap-check.ts`, `ldap-unlock.ts`) berada di `scripts/` akar repo, bukan `server/scripts/`
   seperti tulisan awal dokumen ini, karena image hanya menyalin skrip operator dari folder itu (sejajar
   `restore-backup.ts`). Disetujui pemilik produk 2026-12-04.

Hal di bagian 6 sampai 12 yang tidak tercantum di atas adalah usulan perancang, disetujui pemilik produk bersama dokumen
ini pada 2026-12-04.

## 4. Keadaan sekarang dan batasan

- Login hanya Google OAuth (`server/src/modules/auth/`). Aplikasi membuat sesinya sendiri (cookie web, token Bearer
  desktop). Aplikasi tidak menyimpan password.
- Identitas = email. Hak dihitung ulang tiap permintaan dari tabel `users` (`loadUserContext`), jadi menonaktifkan akun
  langsung berlaku. `ADMIN_EMAIL` adalah super admin tanpa perlu baris `users`.
- Email pengguna tidak dapat diubah; pengguna terhapus tetap memegang emailnya. Banyak tabel merujuk pelaku lewat teks
  email.
- Jenis LDAP kantor (Active Directory atau lainnya) dan struktur divisinya **belum diketahui**. Karena itu semua hal
  yang bergantung padanya dibuat dapat diatur lewat konfigurasi.
- Staging di VPS tidak dapat menjangkau LDAP kantor.
- CI tidak membawa perubahan `deploy/compose.yml` dan `.env`: dipasang manual di VPS sebelum merge.
- Migrasi hanya expand; kontrak API kompatibel mundur; installer desktop lama tetap harus bisa login.

## 5. Pendekatan yang dipertimbangkan

| Pendekatan | Kelebihan | Kekurangan | Hasil |
|---|---|---|---|
| A. Aplikasi bicara langsung ke LDAP | Tanpa layanan baru; sesi, login desktop, dan model izin tetap | Aplikasi menangani password | **Dipilih pemilik** |
| B. Layanan perantara (Keycloak/Dex) | Aplikasi tak menerima password; alur mirip Google | Satu layanan lagi untuk dipasang dan dirawat; pemeriksaan berkala tetap butuh jalur ke LDAP | Ditolak |
| C. Autentikasi di nginx | Sedikit kode aplikasi | Butuh modul tambahan; aplikasi harus mempercayai header; tak cocok dengan login desktop | Ditolak |

## 6. Konfigurasi

`AUTH_METHODS`: `google` (bawaan), `ldap`, atau `google,ldap`. `OAUTH_CLIENT_ID`/`OAUTH_CLIENT_SECRET` wajib hanya bila
Google aktif. Variabel `LDAP_*` diperiksa `loadConfig` bila LDAP aktif; yang wajib kosong atau tak sah menggagalkan start.

| Variabel | Wajib | Bawaan | Arti |
|---|---|---|---|
| `LDAP_TYPE` | ya | | `ad`, `openldap`, atau `custom`; menentukan bawaan di bawah |
| `LDAP_URL` | ya | | `ldaps://host:636` atau `ldap://host:389` |
| `LDAP_STARTTLS` | tidak | `false` | Naikkan koneksi `ldap://` ke TLS |
| `LDAP_ALLOW_PLAINTEXT` | tidak | `false` | Izinkan `ldap://` tanpa TLS. Hanya untuk LDAP uji lokal atau di jaringan Docker internal |
| `LDAP_CA_FILE` | tidak | | Sertifikat CA internal kantor. Pemeriksaan sertifikat tidak bisa dimatikan |
| `LDAP_BIND_DN`, `LDAP_BIND_PASSWORD` | ya | | Akun khusus baca saja untuk mencari pengguna |
| `LDAP_BASE_DN` | ya | | Akar pencarian pengguna |
| `LDAP_USER_FILTER` | bila bukan `ad` | `ad`: cari `mail` sekaligus buang akun nonaktif (`userAccountControl`) | `{login}` diganti isian pengguna yang sudah di-escape. **Wajib membuang akun nonaktif** |
| `LDAP_ID_ATTRIBUTE` | bila `custom` | `ad`: `objectGUID`; `openldap`: `entryUUID` | ID tetap yang tidak berubah walau nama atau email berubah |
| `LDAP_EMAIL_ATTRIBUTE` | tidak | `mail` | Sumber email identitas |
| `LDAP_NAME_ATTRIBUTE` | tidak | `displayName` | Nama untuk akun baru |
| `LDAP_GROUP_ATTRIBUTE` | tidak | `memberOf` | Atribut pembeda divisi; bisa diisi `department` bila kantor tidak memakai grup |
| `LDAP_EMAIL_DOMAINS` | tidak | kosong = semua | Daftar domain email yang boleh masuk lewat LDAP |
| `LDAP_LIMIT_EMAIL_IP`, `LDAP_LIMIT_IP`, `LDAP_LIMIT_EMAIL` | tidak | 5, 30, 20 | Batas percobaan gagal (bagian 7) |
| `LDAP_SWEEP_HOLD_COUNT`, `LDAP_SWEEP_HOLD_PERCENT` | tidak | 3, 20 | Pengaman penonaktifan massal (bagian 10) |

Variabel baru ditambahkan di `config.ts`, `deploy/compose.yml`, `deploy/.env.example`, dan `server/.env.example`.
`LDAP_BIND_PASSWORD` tidak pernah dicatat dan dibersihkan dari pesan galat.

## 7. Alur login

1. Halaman login mengirim email dan password ke `POST /auth/ldap/login` (header CSRF, badan maks. 4 KB, `no-store`;
   404 bila LDAP tidak aktif).
2. Password kosong ditolak sebelum menyentuh LDAP (bind tanpa password dianggap berhasil sebagai anonim oleh banyak
   server). Panjang isian dibatasi.
3. Pembatas percobaan gagal lewat `rate_limits`: per email + alamat IP (5 per 15 menit), per alamat IP (30 per 10
   menit), dan per email dari semua alamat (20 per 15 menit). Dihitung sebelum bind agar kiriman serentak tidak melewati
   batas; login berhasil tidak menghabiskan jatah. Batas per email harus lebih kecil daripada batas penguncian akun di
   LDAP kantor. `scripts/ldap-unlock.ts <email>` (lewat SSH) menghapus hitungan sebagai jalan darurat.
4. Server bind dengan akun baca, mencari pengguna dengan `LDAP_USER_FILTER`; harus tepat satu hasil.
5. Server bind sebagai DN hasil pencarian dengan password pengguna. Batas waktu seluruh proses 10 detik.
6. Email diambil dari `LDAP_EMAIL_ATTRIBUTE` (tepat satu nilai yang sah, dinormalisasi), bukan dari isian pengguna.
   Pencarian atribut email dengan nilai itu di seluruh `LDAP_BASE_DN`, dengan filter email polos (**bukan**
   `LDAP_USER_FILTER`, agar entri ganda yang nonaktif tetap terhitung), harus menghasilkan tepat satu entri. Domainnya
   harus ada di `LDAP_EMAIL_DOMAINS` bila diisi.
7. **Tautan identitas.** Login LDAP pertama yang **berhasil** menautkan email dengan nilai `LDAP_ID_ATTRIBUTE`; login
   yang ditolak (mis. "belum terdaftar") tidak menyimpan tautan. Ditolak bila email itu
   sudah tertaut ke ID lain (mis. email bekas karyawan dipakai ulang), atau ID itu sudah tertaut ke email lain (mis. orang
   yang akunnya dinonaktifkan lalu emailnya diganti). Admin dapat memakai "Lepas tautan LDAP" untuk pembuatan ulang yang
   sah. Berlaku juga untuk `ADMIN_EMAIL`.
8. Keputusan akses (satu fungsi murni):

| Keadaan | Hasil |
|---|---|
| Email = `ADMIN_EMAIL` | Masuk |
| Ada baris `users` hidup dan aktif, akun manual | Masuk |
| Ada baris `users` hidup dan aktif, akun dari aturan, masih cocok (bagian 10) | Masuk |
| Sama, tetapi tidak cocok lagi | Ditolak "belum terdaftar"; penonaktifan dikerjakan pemeriksaan berkala |
| Ada baris `users` nonaktif atau terhapus | Ditolak; tidak pernah dihidupkan |
| Belum ada baris, cocok minimal satu aturan grup | Akun dibuat, lalu masuk |
| Belum ada baris, tidak cocok | Ditolak "belum terdaftar" |

Pesan:
- Pengguna tidak ditemukan, hasil ganda, password salah, atau tautan identitas tidak cocok: satu pesan sama, "Email atau
  password salah". Penyebabnya hanya di log server; tautan tidak cocok juga masuk Log Audit.
- Password benar tetapi tak berhak: "Email belum terdaftar. Hubungi admin" (sama dengan Google).
- LDAP tak terjangkau: "Server login tidak dapat dihubungi. Coba lagi".
- Terlalu banyak percobaan: diminta menunggu beberapa menit.

Pada `google,ldap`, login lewat Google tidak memeriksa grup. Ini diterima sebagai keadaan peralihan.

## 8. Tampilan dan desktop

- Endpoint publik `GET /auth/methods` memberi tahu halaman login metode yang aktif.
- `/login` menampilkan formulir bila LDAP aktif dan tombol Google bila Google aktif:

```
┌ QC App ─────────────────────┐
│ Email     [_______________] │
│ Password  [_______________] │
│ [          Masuk          ] │
│ ─────────── atau ────────── │   hanya bila dua metode aktif
│ [   Masuk dengan Google   ] │
└─────────────────────────────┘
```

- Desktop: password hanya diketik di peramban sistem. `/auth/desktop/start` mengarah ke `/login?desktop=1` bila LDAP
  aktif (bila hanya Google, tidak berubah). Halaman itu tidak mengalihkan walau peramban sudah punya sesi web. Setelah
  berhasil, server menjawab alamat callback (loopback atau `qc://auth`) berisi kode sekali pakai, tanpa memasang cookie
  sesi web, seperti alur Google. Password salah tetap di formulir; "belum terdaftar" dikabarkan ke aplikasi desktop lewat
  kode `NOT_WHITELISTED`. PKCE, token, dan jembatan desktop tidak berubah.
- Cookie `qc_desktop` hanya dipakai bila permintaan login menyatakan `desktop`.
- `/auth/login` saat Google tidak aktif mengalihkan ke `/login` (membawa `desktop=1`).
- Teks yang menyebut "Google" di jalur login dibuat netral atau mengikuti metode aktif. Installer desktop lama tetap
  menampilkan teks lamanya.
- Serah-terima peramban ke desktop dan `dev-login` tidak berubah.

## 9. Aturan grup

Halaman baru Akses > Aturan LDAP (`access: manage`), tampil hanya bila LDAP aktif.

```
Aturan LDAP                                        [Periksa akun] [Tambah]
Nilai grup di LDAP                    Keterangan        Akses
CN=QC-Inspector,OU=Groups,DC=...      QC lapangan       2 penugasan
CN=Warehouse,OU=Groups,DC=...         Gudang            1 penugasan
```

- Isi aturan: nilai grup (unik, tanpa beda huruf besar), keterangan, dan **paket akses** dengan bentuk dan editor yang
  sama dengan penugasan Pengguna (lokasi + role, BU + role). Minimal satu role.
- Cocok = salah satu nilai `LDAP_GROUP_ATTRIBUTE` pengguna sama dengan nilai aturan (seluruh teks, tanpa beda huruf
  besar). Grup bertingkat tidak ditelusuri.
- Beberapa aturan cocok: paket **digabung** (gabungan role per lokasi dan per BU).
- Role, lokasi, atau BU yang sudah dihapus diabaikan. Paket yang menjadi kosong tidak membuat akun.
- **Aturan tidak pernah memberi izin modul `access`.** Ditegakkan di tiga tempat: saat aturan disimpan, saat akun
  dibuat, dan saat role disimpan (role yang dipakai suatu aturan tidak boleh diberi izin `access`). Admin yang
  memberikan role semacam itu secara manual ke satu akun tetap boleh.
- Akun dari aturan mengingat **aturan mana** yang membuatnya, bukan teks grupnya. Bila grup dipindah atau berganti nama
  di LDAP, cukup perbaiki nilai di aturan.
- Menghapus aturan yang masih punya akun aktif memunculkan pilihan: nonaktifkan akun-akun itu, atau jadikan akun manual.
  Akun yang masih terikat aturan lain tidak terpengaruh.
- "Periksa akun": admin mengisi email, lalu melihat apakah ditemukan, nama, email, ID, nilai grup, dan aturan yang cocok.
  Tanpa password. Gunanya menyalin nilai grup yang persis.
- Setiap perubahan aturan masuk Log Audit.

Akun dari aturan: aktif, bukan akun bersama, nama dari LDAP, ditandai "Dari aturan LDAP" di daftar Pengguna, dan tercatat
di Log Audit dengan pelaku `system`. Setelah dibuat, admin mengubah aksesnya seperti akun lain; paket tidak diterapkan
ulang. Di form Pengguna admin dapat "Lepas dari aturan" (menjadi akun manual). Pendaftaran manual tetap seperti
sekarang.

## 10. Pemeriksaan berkala

Langkah baru di penjadwal jam-an, hanya bila LDAP aktif.

- Yang diperiksa: akun hidup dan aktif yang **sudah tertaut ke LDAP**, selain `ADMIN_EMAIL`. Akun yang belum pernah
  login lewat LDAP (mis. akun Google) tidak disentuh.
- Akun dinonaktifkan bila pencarian (dengan isian login tersimpan dan `LDAP_USER_FILTER`) tidak menemukannya lagi, atau
  email atau ID-nya tidak lagi sama.
- Akun dari aturan juga dinonaktifkan bila tidak lagi cocok dengan **nilai terkini** satu pun aturan yang membuatnya.
  Pindah ke divisi lain berarti dinonaktifkan; admin mengaktifkan kembali dan menyesuaikan, atau melepasnya dari aturan.
- Akun dari aturan yang diaktifkan kembali tetap terikat aturan, sehingga tetap diperiksa. Form menjelaskan hal ini.
- Pemeriksaan berkala adalah satu-satunya jalur penonaktifan otomatis.
- Dibatalkan tanpa perubahan bila: ada galat LDAP apa pun; tidak satu pun akun ditemukan (saat memeriksa 2 akun atau
  lebih); atau semua akun dari aturan (2 atau lebih) kembali tanpa nilai grup.
- **Ditahan** tanpa perubahan bila akan menonaktifkan lebih dari 3 akun dan lebih dari 20% yang diperiksa, atau lebih
  dari separuhnya (minimal 2). Daftar akun yang terdampak dikirim ke `ALERT_TO` (paling sering sekali per 12 jam); admin
  menonaktifkannya sendiri di Pengguna bila memang benar.
- Setiap penonaktifan masuk Log Audit (pelaku `system`, beserta alasannya). Sesi akun itu mati pada permintaan
  berikutnya.
- Akun nonaktif di LDAP: bind saat login biasanya sudah ditolak server, tetapi pemeriksaan berkala tidak melakukan bind,
  jadi ia bergantung penuh pada `LDAP_USER_FILTER`.

## 11. Data

Migrasi baru, expand-only. Tabel `users` tidak berubah.
- `ldap_links`: email (kunci utama), ID LDAP (unik), isian login terakhir, asal akun (`manual` atau `rule`), id aturan
  pembuat, waktu. Tabel terpisah karena `ADMIN_EMAIL` boleh tidak punya baris `users`.
- `ldap_group_rules`: id ULID, nilai grup, kunci ternormalisasi (unik), keterangan, penugasan lokasi, penugasan BU,
  dibuat/diubah.

## 12. Staging, pengembangan lokal, dan server kantor

- Staging: LDAP uji sebagai container di compose (profil terpisah, tanpa port ke luar, data di volume), berisi akun dan
  grup palsu. `AUTH_METHODS=google,ldap` dan `LDAP_ALLOW_PLAINTEXT=true` di jaringan internal Docker. Staging terbuka ke
  internet, jadi password akun uji harus kuat, dan **email akun uji memakai domain tersendiri** yang diisi di
  `LDAP_EMAIL_DOMAINS` agar tidak pernah berbenturan dengan akun Google atau `ADMIN_EMAIL`. Pengelolaan akun uji hanya
  lewat SSH.
- Production VPS: tidak diubah (`AUTH_METHODS` kosong = Google).
- Pengembangan lokal: LDAP uji opsional di `deploy/compose.dev.yml`.
- Sebelum Google dimatikan di server kantor:
  1. `scripts/ldap-check.ts <email>` dijalankan di server kantor: koneksi, TLS, bind akun baca, pencarian, ID,
     dan nilai grup.
  2. Skrip yang sama dijalankan untuk **satu akun yang sengaja dinonaktifkan** di LDAP: harus "tidak ditemukan".
  3. `ADMIN_EMAIL` diisi email kantor yang ada di LDAP.
  4. Aturan grup dibuat, lalu login web dan desktop dicoba.
  5. Orang di luar aturan didaftarkan manual dengan email kantor.
  6. Akun email lama dinonaktifkan. Laporan terjadwal dan tautan dashboard publik miliknya berhenti berfungsi, jadi
     dibuat ulang. Daftar penerima email di pengaturan diganti manual. Push dan panduan mulai dari awal di akun baru.

## 13. Pertanyaan untuk IT (tidak menahan pembangunan)

1. Active Directory atau OpenLDAP?
2. Alamat server; LDAPS atau StartTLS; sertifikat CA internal?
3. Akun khusus baca saja untuk aplikasi.
4. Atribut email, nama, dan ID tetap. Apakah email dijamin unik, dan siapa yang boleh mengubahnya?
5. Divisi ditandai grup atau `department`; nama persisnya; apakah anggota dimasukkan langsung ke grup?
6. Bagaimana akun nonaktif ditandai, dan bagaimana kebijakan penguncian akun (berapa kali gagal)?

Siapa pun yang dapat mengubah email atau keanggotaan grup di LDAP pada dasarnya dapat memberi akses ke QC App. Grup lebih
disarankan daripada `department`; `department` berbahaya bila pengguna boleh mengubah atributnya sendiri.

## 14. Pengujian

- Akses LDAP berada di balik satu antarmuka yang disuntik lewat `Env` (pola `MAILER`); tes server memakai tiruannya.
- Wajib diuji: password kosong, karakter filter LDAP pada isian, hasil ganda, email ganda, domain ditolak, tautan
  identitas bentrok (kedua arah), akun nonaktif/terhapus tidak hidup lagi, penggabungan aturan, penolakan izin `access`
  di tiga tempat, ketiga batas percobaan, pemeriksaan berkala (galat, pembatalan, penahanan), dan alur desktop.
- Kandidat library `ldapts`. Tugas pertama rencana: membuktikan ia berjalan di Bun terhadap LDAP uji (LDAPS, StartTLS,
  bind, pencarian, membaca ID biner). Bila gagal, kembali ke pemilik sebelum lanjut.
- Perilaku khas LDAP kantor hanya dapat diuji di server kantor (bagian 12).

## 15. Dokumen

`docs/setup-ldap.md` (baru), `docs/deploy-vps.md`, `CLAUDE.md`, fragmen changelog `server/` dan `desktop/`, dan checklist
panduan interaktif untuk modul Akses.

## 16. Diserahkan ke pembangun

Susunan modul dan berkas, pilihan image LDAP uji (harus mendukung `memberOf` dan ID tetap), mekanisme pembatas
percobaan, bentuk rute REST aturan grup, redaksi pesan selain yang ditetapkan, dan tata letak halaman mengikuti kit CRUD.
