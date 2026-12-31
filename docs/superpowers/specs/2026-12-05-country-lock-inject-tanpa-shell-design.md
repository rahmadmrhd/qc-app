# Country Lock: inject tanpa shell interaktif

Tanggal: 2026-12-05. Status: **disetujui pemilik produk pada 2026-12-05**, termasuk semua butir [Usulan].
Mengubah `2026-11-06-qc-desktop-country-lock-design.md` (selanjutnya "spek desktop") §6.3, §7 (butir putus koneksi), dan §11 risiko 1.

Penanda: **[Pemilik]** = diminta atau diputuskan pemilik produk; **[Usulan]** = usulan perancang yang berlaku bila spek ini disetujui; **[Builder]** = keputusan teknis yang boleh disesuaikan pembangun tanpa mengubah perilaku.

Pengecualian (keputusan pemilik 2026-12-30): terminal manual memakai shell interaktif. Dokumen ini tetap berlaku untuk **inject**; hanya `desktop/src/main/ssh/terminal-session.ts` yang boleh memanggil `shell` (spek `2026-12-30-country-lock-terminal-design.md`).

## 1. Maksud

Inject mengirim skrip lewat shell interaktif (terminal tiruan). Perangkat mengira ada manusia di depannya, sehingga dapat menampilkan prompt yang menelan baris skrip. Terbukti 2026-12-04: akun `admin` router jump bertanda kedaluwarsa, RouterOS 7.22.2 menampilkan `new password>`, dan inject berhenti karena batas waktu.

Pemilik produk memutuskan (2026-12-04): **inject Mikrotik maupun Ubiquiti tidak boleh memakai shell interaktif**, dan skrip dikirim satu perintah per baris dengan variabel diprapemroses. [Pemilik]

## 2. Tujuan, bukan tujuan, anti-tujuan

Tujuan: inject tidak bisa tertahan prompt apa pun; hasil tiap baris diketahui; skrip yang ada tetap berjalan tanpa ditulis ulang.

Bukan tujuan: mengubah isi skrip atau urutan inject; menyalin berkas skrip ke perangkat; membuat akun atau kunci SSH di router jump; terminal manual (spek desktop §6.8).

Yang membuat hasilnya gagal: perangkat berhenti setengah jalan karena skripnya tak bisa dikirim cara ini; baris gagal dilaporkan sukses; inject berhasil dilaporkan gagal; sandi tampil di progres.

## 3. Bukti uji (perangkat nyata)

### 3.1 Mikrotik: router jump RB850Gx2, RouterOS 7.22.2 (2026-12-04)

Satu sambungan SSH, banyak `exec`, tanpa terminal. Sesudah uji, daftar berkas dan `/export` sama dengan sebelumnya.

| Perintah | Kode keluar | Keluaran |
|---|---|---|
| `:put "x"` | 0 | `x` |
| perintah tidak ada | **0** | `bad command name ...` |
| kesalahan sintaks | **0** | `syntax error ...` |
| `/file get` berkas tidak ada | **0** | `no such item ...` |
| `/tool fetch` ke alamat tak terjangkau | **0** | `failure: Network unreachable ...` |
| `/system ssh-exec` ke alamat tak terjangkau | **0** | `failure: failed to connect ...` |
| `<perintah>; :put "<penanda>"`, perintah berhasil | 0 | keluaran perintah lalu penanda |
| `<perintah>; :put "<penanda>"`, perintah gagal | 0 | pesan galat, **tanpa** penanda |
| `<perintah> # komentar; :put ...` | 0 | `expected end of command ...` |
| `:local x 1`, lalu `exec` baru `:put $x` | 0 | kosong (tidak terbawa) |

Prompt ganti sandi tidak muncul. Masuk 0,3-0,5 dtk. Tiap `exec` di bawah 0,1 dtk.

**Temuan uji perangkat 2026-12-05 (malam), mengoreksi tabel di atas:**

- Kode keluar RouterOS **tidak selalu 0**. Saat target hAP ac lite (RouterOS 6.48.6) benar-benar reboot, baris `/system ssh-exec ... command="/system reboot"` berakhir dalam 0,6 dtk dengan **kode keluar 1**, tanpa penanda, dengan satu baris `failure: closing connection: <peer disconnected> 192.168.88.1:22 (7) (/system/ssh-exec; line 1)`. Target tak terjangkau memberi `failure: closing connection: <connection failed> ...`.
- Uji ulang 2026-12-06 dengan perbaikan §5.3: target yang sama reboot, baris itu memberi **kode keluar 0** dan `(8)`, bukan 1 dan `(7)`; dinilai berhasil, baris berikutnya jalan, target hidup kembali.
- Akun target **tanpa sandi menerima sandi apa pun** pada `ssh-exec` (perintah berjalan). Login yang gagal (pengguna tak ada) memberi `failure: authentication failure (/system/ssh-exec; line 1)`, kode keluar 0, dinilai gagal.
- RouterOS 7.22.2 **tidak pernah membalas** `keepalive@openssh.com`, baik saat diam maupun saat perintah berjalan: `:delay 30s` selesai tanpa keepalive, tetapi dengan keepalive 5000 ms × 3 sambungan diputus di 20 dtk. Ubiquiti (Rocket M5, dropbear) membalas: `sleep 30` selesai normal.

### 3.2 Ubiquiti: Rocket M5, firmware XW.v6.2.0 (2026-12-05)

| Perintah | Kode keluar | Keluaran |
|---|---|---|
| berhasil | 0 | |
| perintah tidak ada | 127 | galat di stderr |
| berkas tidak ada | 1 | galat di stderr |
| `sh -c 'exit 7'` | 7 | |
| `false; echo x` | 0 | `x` |
| `false && echo x` | 1 | |
| `export HOME=...`, lalu `exec` baru `echo $HOME` | 0 | nilai lama (**tidak terbawa**) |
| dua baris dalam satu `exec` | 0 | keduanya jalan |
| `mkdir` pada satu `exec`, menulis `known_hosts` pada `exec` berikutnya, dipakai `scp` pada `exec` ketiga | | **berkas terlihat antar `exec`** |
| `scp` tanpa `known_hosts` | 1 | bertanya `continue connecting? (y/n)` lalu langsung gagal, tidak menggantung |
| `scp` dengan `known_hosts` ke router jump (`admin` tanpa sandi), tujuan `/dev/null` | 1 | lolos host key tanpa diminta sandi; gagal hanya saat menulis `/dev/null` |

Pustaka `ssh2` tersambung dengan pengaturan bawaan. Baris terakhir adalah petunjuk kuat bahwa `scp` berjalan, bukan bukti berkas sampai utuh.

**Mengoreksi catatan lama.** Inventaris perilaku lama §3.6 butir 1 dan spek desktop §6.3 menyatakan `exec` tidak mempertahankan keadaan, termasuk "berkas yang dibuat baris sebelumnya tak terlihat" pada Ubiquiti. Pada XW.v6.2.0 berkas **terlihat**; yang hilang hanya keadaan shell (variabel lingkungan). Firmware lain belum diuji. Klaim `:import` diblokir tidak relevan karena rancangan ini tidak memakainya.

### 3.3 Skrip contoh

Ke-17 skrip di `countrylock/fixtures/country-lock2` berisi 5-6 baris, tanpa variabel, blok bertingkat, atau baris bersambung. Satu-satunya keadaan antar baris: `export HOME=/var/etc/persistent` di baris pertama skrip Ubiquiti. Skrip yang sedang dipakai di server belum diperiksa.

## 4. Pendekatan

| Pendekatan | Pertukaran | Diambil |
|---|---|---|
| A. Satu `exec` untuk seluruh skrip (Mikrotik: unggah `.rsc` lalu `/import`; Ubiquiti: `sh -s`) | Keadaan terbawa, tetapi berkas bersandi sempat ada di router dan progres per baris hilang | Tidak |
| **B. Satu `exec` per baris, dengan prapemrosesan** | Keadaan antar baris harus diprapemroses atau ditolak | **Ya** [Pemilik] |
| C. Tetap shell, jawab prompt dengan Ctrl-C | Perubahan kecil, tetapi prompt lain tetap bisa menahan | Tidak (ditolak pemilik) |

## 5. Rancangan

### 5.1 Sambungan

- Satu sambungan SSH per inject; tiap baris perintah satu `exec`, berurutan, baris berikutnya hanya sesudah yang sebelumnya selesai. [Pemilik: satu per baris; Builder: satu sambungan]
- **Tanpa terminal (pty) dan masukan (stdin) langsung ditutup** pada tiap `exec`. Ini syarat, bukan rincian: karena inilah pertanyaan seperti `continue connecting?` langsung gagal, tidak menggantung. [Builder]
- Tidak ada jalan cadangan ke shell interaktif. [Pemilik]
- Berlaku untuk mode tunggal dan Multi, kedua cara inject. [Pemilik]
- Saat login, pertanyaan keyboard-interactive hanya dijawab dengan sandi bila berupa **satu pertanyaan sandi biasa**; permintaan sandi baru atau beberapa pertanyaan sekaligus tidak dijawab dan sambungan gagal. [Pemilik, disetujui pemilik produk 2026-12-05; alasan: tujuan inject tidak boleh tertahan atau mengubah sandi perangkat] Bentuk `<pengguna>'s password:` termasuk pertanyaan sandi biasa (ditambahkan 2026-12-05). Pembacaan info perangkat dan lease (`exec` biasa) dibiarkan: bila perangkat meminta ganti sandi, ia berakhir pada batas waktunya tanpa mengubah sandi. [Pemilik, disetujui pemilik produk 2026-12-05]

### 5.2 Prapemrosesan

Cara inject ditentukan profil Merk (`driver`), seperti sekarang.

| Isi skrip | Mikrotik | Ubiquiti |
|---|---|---|
| Baris kosong; komentar satu baris penuh (`#` sebagai karakter pertama selain spasi) | dibuang | dibuang |
| `/quit` | dilewati | tidak berlaku |
| `export NAMA=nilai` dengan nilai tetap | tidak berlaku | tidak dikirim sendiri; ditempel (`export NAMA=nilai; `) di depan setiap perintah sesudahnya |

`#` di dalam kutip tidak disentuh: nilai yang disisipkan boleh memuatnya. Akhir baris CRLF dinormalkan dan BOM di awal skrip dibuang lebih dulu, dan `/quit` dikenali walau di baris terakhir tanpa akhir baris. [Builder]

Ketentuan tambahan [Pemilik, disetujui pemilik produk 2026-12-05, dari pertanyaan penyusun rencana]:
- Kutip yang belum ditutup di akhir baris ditolak seperti baris bersambung.
- Ubiquiti: bentuk `export` selain tepat satu `NAMA=nilai` pada baris sendiri (mis. `export A`, `export A=1 B=2`) ditolak, karena keadaannya tidak terbawa.
- Nilai `export` yang memuat `$` ter-escape (`"a\$b"`) dianggap nilai tetap.
- Mikrotik: baris yang diawali `{` tetap ditolak; blok ditulis `:do { ... }`.
- Mikrotik: satu `;` di ujung baris (di luar kutip) dibuang sebelum penanda ditempel. Aturan **sementara** sampai uji §7 butir 5.
- Skrip yang belum dipakai firmware tidak diperingatkan soal cara inject: cara injectnya belum diketahui, dan Terbitkan hanya memeriksa skrip firmware (§5.6).
- Mode Multi selalu inject sebagai Ubiquiti (`desktop/src/main/multi/ports.ts`), jadi skrip Mikrotik tidak dijalankan lewat Multi.

**Ditolak** karena keadaannya tidak bisa dibawa ke `exec` berikutnya. [Usulan]

| Cara inject | Ditolak |
|---|---|
| keduanya | baris diakhiri `\` (bersambung) |
| Mikrotik | baris yang tidak diawali `/` atau `:` (bergantung menu sebelumnya); `:local` atau `:global` sebagai perintah yang berdiri sendiri; kurung `{}` yang tidak seimbang dalam satu baris; `#` di luar kutip yang didahului spasi (komentar di belakang perintah, terbukti membuat galat, §3.1) |
| Ubiquiti | `export` bernilai tidak tetap (memuat `$`, backtick, atau `$(`); `cd`, `read`, atau `NAMA=nilai` sebagai perintah yang berdiri sendiri; `if`, `for`, `while`, `case` yang tidak selesai dalam satu baris; heredoc (`<<`) |

Variabel yang dibuat dan dipakai **dalam satu baris** tetap boleh. Perintah bertingkat atau bersambung ditulis dalam satu baris.

Perluasan daftar tolak [Pemilik, disetujui pemilik produk 2026-12-05, dari review pembangunan; alasan: bentuk-bentuk ini lolos tetapi gagal di tengah inject, setelah baris sebelumnya sudah berjalan]:
- Ubiquiti: baris diakhiri `&&`, `||`, atau `|` ditolak seperti baris bersambung; kurung `(` / `)`, grup `{` / `}`, dan `$(` yang tidak seimbang ditolak seperti blok yang tidak selesai.
- Mikrotik: `[` / `]` dan `(` / `)` di luar kutip yang tidak seimbang ditolak seperti kurung `{}`.
- Yang **tidak** boleh ditolak: perintah dalam subshell seperti `(cd /x)`, dan `$((1<<2))` (bukan heredoc).
- Ubiquiti: perintah lain yang efeknya hanya keadaan shell ditolak bila berdiri sendiri (`.`, `source`, `readonly`, `local`, `unset`, `umask`, `set`, `trap`, `alias`, `ulimit`, `exec` tanpa perintah, definisi fungsi). Baris yang **seluruh** perintahnya hanya keadaan juga ditolak (mis. `cd /a; cd /b`, `{ cd /a; }`); di Mikrotik begitu pula baris yang isinya hanya `:local`/`:global`.
- `/quit;` dikenali sama seperti `/quit`. `/quit` yang bukan perintah terakhir ditolak (cara lama berhenti di situ).
- Skrip yang tidak menghasilkan satu pun perintah (kosong, hanya komentar, hanya `export`, atau hanya `/quit`) ditolak.

Tambahan kedua [Pemilik, disetujui pemilik produk 2026-12-05, dari review perbaikan]:
- Ubiquiti: susunan baris yang rusak ditolak, mis. `then`/`do`/`else` tanpa pembukanya, `while ...; done` tanpa `do`, `if` tanpa `then`, baris diawali `|`, `&&`, atau `||`, operator rusak (`x & ; y`, `a &&& b`), kurung yang menempel sesudah kata (`echo (a)`), dan `${` yang tidak ditutup.
- Ubiquiti: `shift`, `getopts`, `hash`, dan `let` yang berdiri sendiri ditolak seperti perintah keadaan lain. `eval` tidak ditolak karena dapat menjalankan perintah sungguhan.
- **Batasan yang diterima:** `$(` yang tidak ditutup di dalam kutip ganda tidak terdeteksi (melacaknya berarti menulis penafsir shell, dan menambah risiko menolak skrip sah). `function nama { ... }` tetap ditolak sampai ada skrip yang memerlukannya.

### 5.3 Menilai hasil

- **Mikrotik:** tiap baris dikirim sebagai `<perintah>; :put "<penanda acak>"`. Berhasil hanya bila penanda muncul. Kode keluar diabaikan. Penanda tidak ditampilkan. [Pemilik: hasil uji; Builder: bentuk penanda]
- **Ubiquiti:** berhasil bila kode keluar 0. Tanpa penanda. Pada baris berisi beberapa perintah, yang dinilai adalah kode keluar akhir baris itu. [Usulan]
- Mikrotik: teks keluaran **tidak** diklasifikasi untuk menebak galat. Perintah yang selesai (ada kode keluar) tanpa penanda = gagal. Satu-satunya pengecualian: baris reboot target di bawah. [Builder; pengecualian ditambahkan 2026-12-06]
- **Pengecualian reboot target** (**diubah 2026-12-06**, disetujui pemilik produk; alasan: uji perangkat §3.1 membuktikan penanda tidak muncul saat target benar-benar reboot): berlaku hanya untuk baris Mikrotik berupa SATU perintah `/system ssh-exec` yang perintah jarak jauhnya tepat `/system reboot`. Tanpa penanda, baris itu berhasil **hanya** bila `exec` selesai berkode dan seluruh keluarannya tepat satu baris `failure: closing connection: <peer disconnected> <alamat>:<port>` (boleh diikuti `(<kode>)`, teramati 7 dan 8, dan `(/system/ssh-exec; line <n>)`). Keluaran lain, termasuk `<connection failed>`, galat lain, atau tanpa keluaran, tetap gagal. Ini daftar yang diizinkan, menggantikan usulan awal "gagal hanya bila ada galat sambungan atau autentikasi", agar galat yang belum dikenal tidak terbaca berhasil. Progres menyebut bahwa target memutus sambungan karena reboot. Belum diamati: keluaran untuk sandi yang salah pada akun target yang bersandi (§7 butir 7).
- Hasil akhir yang ditampilkan berupa teks tetap beserta **nomor baris**; teks dari perangkat hanya masuk progres dan log (dan, khusus baris reboot target, dibaca penilai; tidak pernah ke hasil akhir). Alasan: teks perangkat seperti `Permission denied` dari `scp` akan salah dikenali sebagai kredensial target salah. Ditambah alasan hasil baru untuk "baris gagal" dan "skrip ditolak sebelum menyambung". [Builder]
- **Baris gagal menghentikan inject**: baris berikutnya tidak dikirim. [Usulan] Ini **mengubah perilaku**: shell lama terus mengirim baris berikutnya walau baris sebelumnya gagal, sehingga mis. `fwupdate` tetap jalan setelah `scp` gagal. Ke-17 skrip contoh tidak memuat baris yang sengaja boleh gagal; yang membutuhkannya ditulis `perintah || true` (Ubiquiti) atau `:do { ... } on-error={}` (Mikrotik).

### 5.4 Putus koneksi, batas waktu, batal

- Batas waktu tetap: menyambung 10 dtk, tiap baris 2 menit, total 5 menit.
- **Putus** berarti: sambungan atau `exec` tertutup tanpa kode keluar, `exec` Ubiquiti berakhir dengan sinyal, atau (Ubiquiti saja) sambungan dinyatakan mati oleh keepalive SSH (perangkat diam tanpa menutup sambungan). Batas waktu selagi sambungan masih menjawab keepalive **bukan** putus: gagal. [Usulan] **Diubah 2026-12-06** (disetujui pemilik produk; alasan: §3.1, RouterOS tidak membalas keepalive sehingga baris lebih dari 20 dtk diputus, dan di baris terakhir terbaca berhasil): sambungan cara inject **Mikrotik tidak memakai keepalive SSH**. Router yang diam tanpa menutup sambungan dibatasi batas per baris (2 menit) dan total, dan hasilnya **gagal**, juga di baris terakhir. Penerimaan: baris Mikrotik yang berjalan 30 dtk selesai (diperiksa 2026-12-06 pada router jump, 30.132 ms).
- Putus **dianggap sukses hanya bila terjadi saat baris perintah terakhir berjalan** (perangkat reboot atau `fwupdate`). Putus di baris lain = gagal. [Usulan] Menggantikan aturan paritas "putus setelah ada keluaran = sukses" (spek desktop §7): aturan lama mengandalkan gema terminal, yang kini tidak ada, dan sudah diakui berisiko sukses palsu.
- Batal: baris berikutnya tidak dikirim dan sambungan diputus; perintah yang sedang jalan di perangkat bisa tetap berlanjut (seperti sekarang).

### 5.5 Progres dan sandi

- Tiap baris yang dikirim ditampilkan (tanpa awalan `export` tempelan dan tanpa penanda), diikuti keluarannya, stdout maupun stderr. [Usulan]
- Baris, stdout, **dan stderr** disamarkan dengan daftar rahasia yang sama, termasuk bentuk terescape. Tidak ada sandi yang sampai ke renderer, log, atau pesan galat.

### 5.6 Pemeriksaan skrip sebelum dipakai

- Satu fungsi murni memutuskan apakah skrip dapat dikirim, dipakai oleh: **Terbitkan** (menolak, menyebut berkas dan nomor baris), editor skrip (peringatan yang sama), dan **desktop sebelum menyambung** (menolak seluruh inject sehingga perangkat tidak pernah setengah jalan; juga melindungi bundel yang terbit sebelum perubahan ini). [Usulan]
- Terbitkan memeriksa skrip yang dipakai firmware, dengan cara inject profil Merk firmware itu. Desktop memeriksa skrip sesudah nilai disisipkan. [Builder]
- **Aktifkan ulang** memeriksa sama seperti Terbitkan, dengan pengaturan dan firmware milik bundel asal itu sendiri. [Pemilik, disetujui pemilik produk 2026-12-05; alasan: bundel lama yang tak dapat dikirim akan membuat semua komputer menolak inject]
- Penolakan karakter baris baru di dalam nilai sisipan (`script-template.ts`) tetap berlaku: dalam satu `exec`, baris baru tetap memulai perintah baru.
- Server tidak mengimpor `countrylock/`, jadi fungsi ini diletakkan di berkas baru di `shared/`, mengikuti `analyzeScript`. Ini pengecualian terhadap aturan "logika Country Lock tidak di `shared/`" (CLAUDE.md), dengan alasan yang sama. [Builder]
- Tes wajib: ke-17 skrip contoh lolos.

## 6. Syarat operasional

**Akun router jump harus bisa dipakai `scp` dari antena tanpa mengetik apa pun.** Skrip Ubiquiti tidak memuat sandi router jump. Ini berarti akun tanpa sandi (keadaan sekarang) atau kunci SSH; memberi sandi pada akun itu akan menggagalkan `scp`. Hal ini juga berlaku pada cara lama. Pengaturannya di luar spek ini. [Terbuka]

## 7. Uji sebelum dipakai nyata

Tiap butir mengubah perangkat, jadi dijalankan hanya dengan izin pemilik pada perangkat yang disediakan untuk diuji.

| # | Yang belum diketahui | Bila meleset |
|---|---|---|
| 1 | Baris Mikrotik `/system ssh-exec ... command="/system reboot"`: apakah penanda muncul ketika target reboot. **Terjawab 2026-12-05: tidak** (§3.1); aturan §5.3 diubah, dan **lulus pada uji ulang 2026-12-06** | Inject berhasil terbaca gagal; aturan baris itu ditinjau |
| 2 | Lama `/tool fetch` berkas `.npk` sekitar 11 MB lewat `exec` | Batas 2 menit per baris ditinjau |
| 3 | Akhir `cfgmtd ... && fwupdate -m` pada Ubiquiti: putus atau berkode keluar | Aturan §5.4 ditinjau |
| 4 | `scp` sampai berkas tersimpan utuh di antena | Syarat §6 atau rancangan ditinjau |
| 5 | Baris Mikrotik yang sudah diakhiri `;` | Cara menempel penanda disesuaikan |
| 6 | Banyak sambungan serentak pada mode Multi | Batas paralel ditinjau |
| 7 | Baris reboot target dengan sandi yang salah pada akun target yang bersandi: keluarannya bukan bentuk `<peer disconnected>` (ditambahkan 2026-12-06, [Usulan], bukan syarat rilis). Diamati sejauh ini: akun tanpa sandi menerima sandi apa pun; pengguna tak ada memberi `authentication failure` (gagal) | Inject gagal terbaca berhasil; aturan §5.3 ditinjau |

**Hasil uji perangkat 2026-12-05/06** (pengirim produksi lewat harness; lembar gerbang tetap diisi pemilik):

| # | Hasil |
|---|---|
| 1 | Penanda tidak muncul; aturan §5.3 diubah; lulus pada uji ulang |
| 2 | Salin `.npk` 12,5 MB ke hAP ac lite: 2,1 dtk |
| 3 | Rocket M5: baris `cfgmtd ... && fwupdate -m` berakhir **kode keluar 0** dalam 4,6 dtk (bukan putus); perangkat reboot dan hidup kembali dengan `XW.v6.3.11` (sebelumnya `v6.2.0`). `cfgmtd` juga mencetak `tar: persistent: No such file or directory` tanpa menggagalkan baris |
| 4 | `XW.bin` dan `system.cfg` tersimpan utuh di antena (MD5 sama) |
| 5 | Baris berakhiran `;` lalu penanda: penanda muncul |
| 6, 7 | Belum diuji |

Uji butir 1 dan 3 juga mencatat bentuk penutupannya (kode keluar, sinyal, atau putus). Pemeriksaan `/import` dan device-mode pada harness lama **bukan** syarat rilis lagi. [Pemilik, disetujui pemilik produk 2026-12-05; alasan: rancangan ini tidak memakai `/import`]

Desktop dengan pengirim baru **tidak dirilis** sebelum semua ini terpenuhi: [Usulan]
- butir 1-4 lulus pada perangkat nyata;
- satu inject penuh Mikrotik lewat router jump (termasuk baris `/ip arp remove [find]` di awal dan akhir, yang kini menghentikan inject bila gagal) dan satu inject penuh Ubiquiti per keluarga perangkat yang tersedia, termasuk airMAX M (`M.txt` berakhir tanpa `fwupdate`); keluarga yang tidak tersedia dicatat sebagai risiko yang diterima pemilik;
- skrip pada bundel aktif server diekspor (hanya baca), lolos pemeriksaan §5.6, dan pemilik meninjau apakah ada baris yang boleh gagal.

## 8. Yang diubah saat dibangun

Spek desktop §6.3 (butir eksekusi dan penanda ditulis ulang), §7 (butir putus koneksi), §11 risiko 1; catatan koreksi pada inventaris perilaku lama §3.6; `desktop/src/main/ssh/` (`inject-session.ts`, `strategy.ts` beserta komentar yang menunggu spike), server SSH palsu untuk tes, harness spike dan lembar spike, `CLAUDE.md`, checklist E2E desktop, fragmen changelog.

## 9. Urutan

Dibangun sesudah PR halaman Berkas (`feat/country-lock-berkas-folder`) ter-merge, karena pemeriksaan Terbitkan dan editor skrip bersinggungan dengannya. [Usulan]

## 10. Diserahkan ke pembangun

Bentuk penanda, cara membaca aliran keluaran, selang keepalive, nama berkas dan fungsi, kode temuan Terbitkan, dan pemecahan task. Antarmuka `runInjectDetailed` dan `InjectOutcome` sebaiknya hanya ditambah (alasan hasil baru dan nomor baris, §5.3) sehingga `inject-runner.ts` berubah sedikit dan mesin Multi tidak.
