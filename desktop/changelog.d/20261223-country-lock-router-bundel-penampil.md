fix(countrylock): NAT diterapkan ke router sebelum DHCP sehingga tidak tertahan DHCP yang gagal
fix(countrylock): bundel baru diperiksa tiap menit dan progresnya tampil di bilah status tanpa membuka ulang aplikasi
feat(countrylock): halaman perangkat terbuka sendiri saat ping hijau dan dibuka ulang saat ping pulih
change(countrylock): sinkron router hanya dari info Router di bilah status, berwarna peringatan bila belum sinkron
feat(countrylock): bundel baru selama inject atau batch hanya diunduh lalu menunggu tombol Terapkan bundel atau aplikasi dibuka kembali
change(countrylock): unduhan bundel tidak lagi menahan inject di batch Multi yang sedang berjalan
feat(countrylock): info Router memperingatkan bila semua DHCP Server di satu bridge nonaktif
feat(countrylock): ganti Merk beda bridge memindahkan port perangkat di router setelah konfirmasi
feat(countrylock): port perangkat menyusul otomatis ke bridge Merk di panel begitu router terhubung lagi
feat(countrylock): pemindahan port otomatis bertanya dulu bila nomor seri router berbeda
