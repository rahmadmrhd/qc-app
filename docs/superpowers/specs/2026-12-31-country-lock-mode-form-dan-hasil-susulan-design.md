# Country Lock: mode di panel kontrol dan hasil inject susulan

Disetujui pemilik produk 2026-12-31 (dua rancangan sekaligus). Tanpa kenaikan versi jembatan dan tanpa migrasi basis data.

## A. Satu form panel kontrol, mode dipilih terakhir

**Alasan pemilik:** Merk dan Tipe harus dipilih dulu, lalu mode ditawarkan menurut centang "Boleh inject paralel" pada Tipe, sehingga Tipe Mikrotik yang hanya wireless dapat berjalan di Multi.

**Pilihan yang ditimbang:** satu form bersama (dipilih); dua form dengan isian disalin saat ganti mode (ditolak: isinya dapat berbeda).

1. Urutan field, sama di kedua mode: Merk; Tipe dan Firmware; Business Unit dan Lokasi; Mode (Tunggal | Multi); lalu bagian khusus mode dan pesan penahan.
2. Pilihan form satu untuk kedua mode: ganti mode tidak mengubah Merk, Tipe, Firmware, BU, dan Lokasi.
3. Pilihan Mode tampil hanya bila Tipe terpilih dicentang "Boleh inject paralel" dan desktop mendukung Multi untuk Merk itu (Mikrotik butuh jembatan v23). Tipe yang tidak dicentang, atau katalog lama yang tidak memuat centangnya, hanya memakai Tunggal. **Menggantikan keputusan 2026-12-03** (spek bundel §9 butir 17) bahwa Tipe tak dicentang tetap boleh di Multi satu per satu. Tipe Ubiquiti yang masih perlu Multi harus dicentang di Data Item.
4. Mode awal Tunggal. Bila Merk atau Tipe diganti ke yang tidak boleh paralel, mode sungguh-sungguh kembali ke Tunggal (memilih Tipe paralel lagi tidak menghidupkan Multi diam-diam), dan Auto Inject dimatikan agar perangkat tidak langsung di-inject. Router tidak ditulis otomatis karenanya; peringatan "Terapkan mode" yang sudah ada menawarkannya. Operator yang menekan pilihan Mode sendiri mendapat alur lama (router belum sesuai = langsung ditawari).
5. Selama inject atau batch berjalan, mode dan isian terkunci. Batch yang berjalan SELALU tampil sebagai Multi, apa pun Tipe di form (mis. sesudah tampilan dimuat ulang sebelum katalog terbaca, atau centangnya dicabut di tengah batch), agar tombol Hentikan tidak hilang; isian form dipulihkan dari batch itu dan menang atas pilihan tersimpan.
6. Tombol ganda mode di navbar dihapus. **Menggantikan spek bundel §9 butir 52.** Perintah "Mode: Multi" di palet dan pintasan ganti mode hanya berlaku bila Mode dapat dipilih.
7. Pesan "Wajib diisi sebelum ..." dihapus di kedua mode (field wajib sudah bertanda merah). Inject dan Mulai tetap nonaktif sampai lengkap. Katalog yang belum tersinkron ditulis pada placeholder field.
8. Pesan penahan (mis. "Kabel Ethernet di adapter ... tidak tersambung") tampil di tempat yang sama di kedua mode, yaitu di bawah form seperti Tunggal, bukan di footer. Selama batch berjalan isinya alasan dari mesin Multi.
9. Penjaga proses utama tetap: Tipe yang tidak paralel tetap diproses satu per satu bila sampai ke mesin Multi.
10. Hanya satu mode yang hidup (disetujui pemilik produk, 2027-01-01; alasan: perangkat Tunggal tidak boleh dicoba login selagi Multi bekerja). Selama Multi, atau selama status batch belum terbaca sesudah tampilan dimuat ulang, perangkat Tunggal tidak di-ping, dibaca, dicoba login, atau dimintai kredensial, dan bacaan yang sedang berjalan dibuang. Kembali ke Tunggal memeriksa lagi dari nol. Ping router jump, jaringan, bundel, rotasi, dan inject Tunggal yang diteruskan tidak terpengaruh. Akibatnya inject Tunggal yang belum terverifikasi baru dipastikan sesudah kembali ke Tunggal. Mesin Multi sendiri hanya memindai dan login selama batch berjalan.

## B. Hasil inject susulan ke server (opsi C)

**Alasan pemilik:** tidak ada data yang tertinggal. Negara Indonesia sering baru terbaca sesudah baris disimpan (perangkat reboot), atau sesudah kiriman yang jawabannya putus.

**Pilihan yang ditimbang:** rute baru (dipilih); aksi Catatan yang sudah ada (ditolak: hanya teks, tidak terbaca sebagai hasil inject).

1. Yang dikirim hanya hasil **terverifikasi** (sukses dan negara Indonesia terbaca) yang belum ada di server.
2. Desktop mencatat baris Country Lock yang benar-benar tersimpan dengan hasil belum terverifikasi. Begitu SN yang sama terbaca bernegara Indonesia (aturan verifikasi yang sama dengan baris draft), hasilnya masuk antrean. Baris yang SN-nya belum pernah tersimpan lalu dihapus operator tidak pernah dicatat dan tidak pernah dikirim. Diubah (disetujui pemilik produk, 2027-01-01; alasan: SN yang sudah ada di server tidak boleh kehilangan hasilnya): SN yang tersimpan dan hasilnya ditunggu tetap menerima hasil baru, juga bila di-inject ulang lalu barisnya dihapus; baris yang dilepas dari kirimannya selagi berjalan ikut dicatat tersimpan; dan yang dicatat adalah baris Country Lock **atau** baris lain yang punya hasil inject (mis. SN di-scan manual lalu perangkatnya di-inject).
3. Baris yang tersimpan lewat kirim ulang, atau yang hasilnya berubah selagi kiriman berjalan, langsung diantrekan bila sudah terverifikasi; server yang membuang bila sudah ada. `inject` tetap tidak termasuk `sendKeyOf`.
4. Catatan dan antrean bertahan sesudah aplikasi ditutup dan sesudah keluar akun; dikirim di halaman mana pun saat masuk dan online. Pelaku pada riwayat = akun yang masuk saat terkirim.
5. Ditolak server (tidak ditemukan atau tanpa hak) = dicoba lagi berkala sampai 7 hari sejak hasil itu, lalu dibuang dengan pemberitahuan berisi SN-nya. Galat jaringan juga dicoba lagi, tanpa batas waktu: hasil dari komputer yang lama mati atau offline tetap dikirim dulu, baru dibuang bila ditolak. Yang masih menunggu verifikasi dibuang diam-diam sesudah 7 hari.
6. Server menambah kejadian riwayat baru "Hasil inject diperbarui"; catatan lama, status, posisi, laporan, dan stok tidak berubah. Kejadian ini tidak terikat laporan, jadi tidak tampil di halaman publik.
7. Hasil yang waktunya sama atau lebih lama daripada hasil inject terbaru serial itu tidak dicatat dan dijawab sukses. Dua kiriman serentak menghasilkan satu kejadian. Waktu hasil yang lebih dari 5 menit di depan jam server dijepit ke jam server, lewat rute ini maupun `serials.saveBatch`; waktu kiriman aslinya ikut disimpan sehingga hasil yang sama tidak tercatat dua kali. Waktu selalu disimpan sebagai ISO UTC; desktop sendiri memberi hasil terverifikasi waktu yang selalu sesudah waktu lama.
8. Hak: `serial: edit` di BU serial saat ini; di luar hak atau tidak ada = `NOT_FOUND` seragam. Server hanya menerima hasil sukses.
9. Mode Multi memperbarui waktu hasil saat negaranya terverifikasi, seperti Tunggal; tanpa itu server menganggapnya hasil lama. Ditambah (disetujui pemilik produk, 2027-01-01; alasan: batch atau aplikasi yang dimulai ulang tidak boleh membuat hasil tak pernah terverifikasi): perangkat `ready` yang tidak di-inject batch ini juga memverifikasi selama batch berjalan (negaranya dibaca batch itu, bukan ingatan perangkat), hanya bila hasil lamanya sukses dan belum terverifikasi. Di Tunggal, SN yang sudah tergeser dari 20 catatan perangkat, atau yang catatannya lebih lama daripada hasil yang ditunggu (mis. di-inject ulang lewat Multi), diverifikasi dengan aturan yang sama (hasil lama sukses, belum terverifikasi).
