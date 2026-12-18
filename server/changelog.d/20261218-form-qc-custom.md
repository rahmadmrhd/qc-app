feat(qcform): modul Form QC kustom dengan builder isian, versi immutable, penautan Tipe dua arah, dan izin modul qcform
feat(serial): pencatatan dan cek ulang Serial Number Tipe berform QC, job PDF ber-QR otomatis, halaman publik bertoken dapat dicabut, dan dukungan Form QC di .qcsn
feat(desktop): katalog offline desktop kini membawa definisi Form QC aktif untuk pencatatan Serial Number tanpa jaringan
feat(serial): unduh PDF hasil Form QC di halaman publik, regenerasi PDF otomatis saat foto bukti gagal diunggah ulang, dan izin buat ulang PDF diselaraskan ke serial: manage
feat(serial): aksi cek ulang detail Serial membawa pengisian Form QC untuk Tipe berform, dan PDF hasil cek ulang pindah BU menampilkan BU asal serta tujuan
fix(serial): dialog laporan rusak wajib sebelum simpan baris Form QC Tidak lolos tanpa Lewati; serial lahir langsung reported atomik bersama LP, hasil QC, dan job PDF
fix(serial): perbaiki render PDF O(L), catatan foto tak tersedia, alir failNote, idempotensi job PDF, unduh berkas lama saat pending/failed, dan penerimaan draft form nonaktif/terhapus
fix(qcform): perketat validasi key/opsi, wajib qcform: edit saat ubah tautan di item, naikkan updated_at item/form asal saat pindah/hapus, hitung resultCount serial hidup, dan tambah label audit
feat(serial): tambah itemCount di QcFormDto, qcForm aktif pada lookupMany (termasuk item nonaktif), BU dan lokasi di halaman publik hasil QC, serta proofRequired/proofMin di katalog desktop
