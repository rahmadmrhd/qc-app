chore(dev): CLI bun run qc (doctor, env:init, guards, sync, check:fast) untuk developer
chore(dev): MariaDB lokal tanpa terowongan lewat qc db:up (Docker) atau qc db:provision (MariaDB sendiri)
chore(config): koneksi DB boleh ditulis terpisah (DB_HOST dkk, QC_TEST_DB_HOST dkk) selain bentuk URL
chore(db): migrasi baru bernama YYYYMMDDHHMMSS_nama.sql (stempel waktu UTC); nama NNNN_ lama dibekukan
change(db): berkas .sql bernama tidak sah di folder migrasi kini menggagalkan start server (dulu dilewati)
chore(deploy): pagar downgrade skema menerima nama migrasi berstempel waktu; deploy.sh disalin manual ke VPS
chore(dev): generator qc make:module, make:route, make:page, make:component, make:migration, make:changelog
test(guard): pesan penjaga arsitektur memuat cara memperbaiki; qc guard:soft-delete merawat daftar soft delete
chore(db): host IPv6 bertanda kurung pada URL koneksi MariaDB diteruskan ke driver tanpa kurung
chore(auth): server lokal ber-DEV_LOGIN_EMAIL menerbitkan kode login desktop tanpa Google
docs(dev): panduan developer di docs/dev/ dan README dengan mulai cepat tanpa terowongan
fix(auth): dev-login ditolak bagi perangkat lain yang masuk lewat proxy vite --host
