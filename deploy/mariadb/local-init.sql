-- Skema dan akun MariaDB untuk MESIN PENGEMBANG (bukan produksi/staging/VPS). Dua cara memakainya:
--   * Docker: dipasang compose.dev.yml ke /docker-entrypoint-initdb.d, jadi berjalan otomatis SEKALI saat volume
--     qc-local-db-data pertama kali dibuat (`bun run qc db:up`; ulang dari nol dengan `bun run qc db:reset --yes`).
--   * MariaDB 11.8 yang dipasang sendiri tanpa Docker: `bun run qc db:provision` menjalankan berkas ini lewat akun admin
--     MariaDB-mu. Aman diulang (idempoten).
--
-- Kata sandi di bawah HANYA untuk DB di mesinmu sendiri, bukan rahasia (tertulis di repositori). Jangan memakai nilai
-- ini di server mana pun yang dapat diakses orang lain.
--
-- Akunnya ber-host '%' (boleh dari alamat mana pun). Pada jalur Docker port hanya di-publish ke 127.0.0.1 (compose.dev.yml).
-- MariaDB yang dipasang sendiri TIDAK dijamin begitu (di Windows installernya umumnya mendengarkan di semua antarmuka):
-- pasang bind-address=127.0.0.1 di bagian [mysqld] my.ini / my.cnf. `bun run qc db:provision` dan `bun run qc doctor`
-- memperingatkan bila server mendengarkan di luar loopback.
--
-- Hak meniru deploy/mariadb/grants-dev.sql (VPS dev): qc_dev hanya atas skema qc_dev, qc_test hanya atas skema berpola
-- qc_test_% (skema tes sementara dan qc_test_template); tidak ada hak global.

CREATE DATABASE IF NOT EXISTS `qc_dev` CHARACTER SET utf8mb4 COLLATE utf8mb4_nopad_bin;

CREATE USER IF NOT EXISTS 'qc_dev'@'%' IDENTIFIED BY 'qc_dev_local';
CREATE USER IF NOT EXISTS 'qc_test'@'%' IDENTIFIED BY 'qc_test_local';

-- CREATE USER IF NOT EXISTS tidak mengubah kata sandi akun yang sudah ada; ALTER USER memastikan kata sandinya sama
-- dengan yang ditulis `bun run qc env:init`, jadi menjalankan ulang berkas ini selalu memulihkan keadaan yang diharapkan.
ALTER USER 'qc_dev'@'%' IDENTIFIED BY 'qc_dev_local';
ALTER USER 'qc_test'@'%' IDENTIFIED BY 'qc_test_local';

-- Aplikasi dev dan `bun run db:seed`: hanya skema qc_dev.
GRANT ALL PRIVILEGES ON `qc_dev`.* TO 'qc_dev'@'%';

-- Tes server: skema `qc_test_<epoch>_<acak>` sementara dan `qc_test_template`. `\_` = garis bawah harfiah pada pola GRANT
-- (tanpa escape, `_` berarti "satu karakter apa saja" dan hak meluas ke skema lain).
GRANT ALL PRIVILEGES ON `qc\_test\_%`.* TO 'qc_test'@'%';

FLUSH PRIVILEGES;
