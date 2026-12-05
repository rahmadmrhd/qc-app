change(countrylock): inject dikirim per baris lewat exec tanpa shell interaktif; baris gagal menghentikan inject
feat(desktop): pesan hasil inject per baris dan pra-periksa skrip sebelum menyambung
fix(desktop): pertanyaan saat login hanya dijawab bila berupa satu pertanyaan sandi biasa
change(desktop): tolak sebelum menyambung: blok/sambungan belum selesai, baris pengubah keadaan saja, /quit bukan di akhir, skrip tanpa perintah
change(desktop): pertanyaan login berbentuk "<pengguna>'s password:" dikenali; susunan baris shell yang rusak ditolak sebelum menyambung
