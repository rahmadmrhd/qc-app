# Country Lock: router lebih cepat, port di luar bridge, hasil inject, dan kredensial perangkat

Keputusan pemilik produk, 2026-12-27 dan 2026-12-28. Dokumen ini menggantikan butir spek lama yang disebut di tiap bagian. Jembatan menjadi **v25**; `UI_MIN_BRIDGE_VERSION` tetap 12 (jembatan lama = tombol baru tidak tampil). Belum diuji di perangkat nyata (`docs/e2e-checklist-desktop.md` bagian X).

## 1. Kecepatan

- Perangkat yang sudah menjawab ping tetapi infonya belum terbaca di-ping ulang setelah 200 ms (sebelumnya 800 ms). Batas waktu ping tidak diturunkan.
- Sambungan TCP untuk membaca info dibatasi 1,5 detik; batas seluruh pembacaan tetap.
- MNDP: bila adapter Ethernet QC siap, aplikasi mengirim permintaan penemuan lewat adapter itu dan selesai lebih cepat; tanpa adapter tetap mendengar pasif 65 detik. Menggantikan "hanya mendengar, tak pernah mengirim" (spek fase 5a, spek bundel §9 butir 39). Penilaian kartu Router dan penolakan paket palsu tidak berubah.

## 2. Daftar port rotasi dan mode router

Alasan: port di luar bridge komputer tidak bisa dipakai tanpa mengatur router manual.

- Port ethernet yang punya konfigurasi sendiri (alamat IP, DHCP Client, DHCP Server, PPPoE Client, PPPoE Server, VLAN) tidak ditawarkan; dialog kandidat menyebut alasannya. Berlaku untuk rotasi Mode Tunggal dan daftar port mode router. Satu menu konfigurasi tak terbaca = tidak ada port yang ditawarkan.
- Port anggota bridge lain tetap ditawarkan untuk rotasi dengan peringatan, dan dipindahkan ke bridge komputer saat dipakai (lepas lalu tambah; gagal tambah = dikembalikan). Mode router juga menawarkannya (keputusan pemilik 2026-12-28): dialog menyebut bridge asalnya. Mode Multi, yang biasanya diterapkan tanpa dialog, membuka dialog konfirmasi bila ada port semacam itu; proses utama hanya memindahkan port bridge lain yang disebut dalam permintaan.
- Nama bridge dan port boleh berspasi di semua jalur (rotasi, mode router, penambahan port, setup): huruf, angka, spasi, titik, garis bawah, dan tanda hubung, maks. 64 karakter (keputusan pemilik 2026-12-28).
- Port di luar bridge tetap ditawarkan. Port komputer tidak pernah menjadi sasaran.
- Pilihan kandidat bawaan (belum pernah disimpan) = semua port tanpa konfigurasi sendiri selain port komputer, dan langsung dipakai tombol panah tanpa menekan "Terapkan".
- Daftar port dibaca ulang sesudah port ditambah atau dipindah.

## 3. Masukkan port tanpa IP ke bridge komputer

Alasan: router yang tersambung lewat port tanpa alamat IP tidak bisa dijangkau lewat IPv4. Mengubah butir "bukan tujuan" spek `2026-12-26-country-lock-router-kosong-design.md`.

- Kartu Router menampilkan tombol "Masukkan port ke bridge komputer…" bila MNDP menemukan router di port tanpa alamat. Tidak pernah otomatis: dialog konfirmasi menyebut port, bridge asal dan tujuan, serta peringatan bahwa port yang sengaja dipisahkan akan bergabung.
- Jalur: MAC-Telnet dengan username dan sandi router dari bundel. Aplikasi hanya melanjutkan bila router itu memegang alamat router bundel, nama port aman (`SAFE_INTERFACE_NAME`) dan port ethernet fisik, serta tanpa konfigurasi sendiri.
- Perubahan hanya keanggotaan bridge port itu (anggota bridge lain dilepas lalu ditambahkan; gagal tambah = dikembalikan). Sudah anggota bridge komputer = tidak ada yang ditulis.
- Ditolak selagi inject atau sinkron router berjalan. Hasil dibaca ulang lewat REST; belum terbukti = dilaporkan "belum bisa dipastikan".
- Sandi tidak masuk log, galat, atau renderer.
- Batas yang diterima: MAC-Telnet tidak membuktikan identitas router (protokolnya tak punya); port komputer lama tetap di bridge, sehingga Mode Tunggal dapat menampilkan keadaan "setengah", yang MENAHAN inject sampai operator memilih interface.

## 4. Hasil inject

Alasan: pembacaan ulang yang gagal (perangkat memulai ulang) bukan kegagalan inject.

- Berhasil bila semua baris skrip terkirim dan jalan tanpa galat. Gagal hanya bila ada baris yang galat atau sambungan putus sebelum baris terakhir.
- Pembacaan ulang gagal = berhasil dengan status "perlu dicek ulang" sampai perangkat dengan SN yang sama terbaca dengan negara Indonesia. Interface tidak maju otomatis selama itu. Berlaku untuk Tunggal dan Multi.
- Menggantikan: spek workbench 2026-12-07 ("sukses skrip lalu baca-ulang gagal = `failed`") dan aturan bukti pergerakan ping 2026-12-24. Bukti yang dipakai kini hanya negara Indonesia pada SN yang sama.
- Terbuka: batas waktu pada baris terakhir (Mikrotik tanpa keepalive) masih dihitung gagal.

## 5. Kredensial perangkat target

Alasan: operator tidak perlu mengetik ulang.

- Login ditolak dan tak ada kredensial antrean yang cocok: Mode Tunggal menampilkan pesan dan membuka dialog kredensial sekali per perangkat (ditutup operator = tidak dibuka lagi untuk perangkat itu); Mode Multi membuka dialog yang sama (lihat butir Multi di bawah).
- Kredensial dari dialog diuji ke perangkat dulu; hanya yang berhasil masuk antrean dan diingat. Gagal = dialog tetap terbuka dengan pesan.
- Kredensial yang terbukti berhasil disimpan di disk, terenkripsi `safeStorage` di proses utama (`device-credentials.json`), satu entri per nomor seri (maksimum 200). Enkripsi tak tersedia = hanya memori. Tanpa sandi di `localStorage`, log, atau galat.
- Pencocokan sebelum login (keputusan pemilik 2026-12-28), karena nomor seri baru diketahui sesudah login: **MAC** menurut tabel ARP komputer, hanya 1 sandi terbaru; tanpa kecocokan MAC, maksimum **5 yang terakhir berhasil** menurut **interface router** (Mode Tunggal, karena alamat perangkat selalu sama) atau **alamat IP** (Multi). Alamat lewat NAT tidak dipakai untuk MAC (yang menjawab ARP adalah router). Interface belum diketahui = menurut alamat. Alamat selalu ikut dicocokkan bersama interface, karena nama interface dikirim renderer.
- Mode Multi memakai dan menyimpan kredensial yang diingat sama seperti Tunggal (keputusan pemilik 2026-12-28): sesudah bawaan dan antrean ditolak, sandi tersimpan diuji ke perangkat dan **hanya yang berhasil** masuk antrean.
- Dialog di Mode Multi (keputusan pemilik 2026-12-28, menggantikan "hanya pesan pada baris"): bila tak ada yang cocok, dialog kredensial yang sama dengan Tunggal terbuka untuk satu perangkat, sandinya diuji dulu, dan tidak pernah bertumpuk (tidak dibuka sendiri selagi ada dialog atau menu lain). Batal berlaku untuk semua perangkat yang saat itu ditolak. Tombol kunci pada aksi baris perangkat yang belum terbaca membuka dialog itu kapan saja, menggantikan tombol "Isi kredensial…". Pasangan yang sudah ada di antrean bila diisikan lagi dicoba lagi pada perangkat yang ditolak (hanya entri itu dan yang lebih baru; yang sudah ditolak tidak diulang). Perangkat yang tak menjawab saat sandi tersimpan dicoba: maksimum 3 kali, lalu dianggap ditolak. Sandi kosong ditolak dialog Multi (antrean tak menerimanya).
- Menghapus atau mengubah kredensial dari daftar juga membuang sandi lama itu dari disk (keputusan pemilik 2026-12-28).
- Daftar kredensial (keputusan pemilik 2026-12-28): tiap entri memuat badge nomor seri dan MAC perangkat yang pernah berhasil dengannya (maksimum 3, selebihnya "+N"); Tambah, Ubah, dan Hapus berupa tombol ikon; ada "Hapus semua" dengan konfirmasi, yang menghapus entri yang tampil beserta sandinya di disk. Sandi tersimpan yang belum masuk daftar tidak ikut terhapus.
- Menggantikan, khusus kredensial yang terbukti berhasil, aturan "kredensial tambahan hanya di memori" (spek Multi-Device dan bundel §9). Masa berlaku 30 menit kolam di memori tidak berubah; kredensial tersimpan masuk lagi ke kolam saat terbukti cocok.
- Tombol "Kredensial" di panel kontrol kini membuka dialog, atau menggulir ke daftar kredensial bila tak ada perangkat yang bisa diuji.
- Data perangkat Mode Multi juga diingat (keputusan pemilik 2026-12-28, alasan: baris yang dibuang sesudah 60 detik terputus membawa datanya ikut hilang): model, nomor seri, negara, log, dan log SSH disimpan di `multi-devices.json` (`userData`, maksimum 200, tanpa sandi), dikunci **MAC** saja (MAC selalu diketahui di Multi; mencocokkan menurut IP akan menampilkan data perangkat lain pada alamat yang dipakai ulang). Saat MAC itu muncul lagi, juga sesudah aplikasi dibuka ulang, datanya langsung tampil; status tetap dimulai dari "Menunggu" dan info dibaca ulang. Baris perangkat terputus tetap dibuang sesudah 60 detik.

- Isian form Multi (Merk, Tipe, Firmware, BU, Lokasi) dipulihkan dari batch yang berjalan di proses utama bila tampilan dipasang ulang (laporan pemilik 2026-12-28: isian kosong sesudah aplikasi di-minimize).

## 6. Tabel perangkat Multi (keputusan pemilik 2026-12-28)

- Kolom indikator ping dan negara ditambahkan.
- Badge status berwarna; saat inject berwarna biru (info) dengan ikon berputar.
- "Selesai" = sudah di-inject (sesi ini atau tercatat berhasil di draft) dan negara Indonesia terbaca, termasuk sesudah perangkat muncul lagi karena reboot. Inject berhasil yang negaranya belum Indonesia = "Perlu dicek ulang". Ini hanya tampilan: status mesin tidak berubah.
