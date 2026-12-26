-- Logo BU diisi SEKALI dari pustaka logo QR (keputusan pemilik 2026-12-26), berkas yang SAMA persis dengan yang sudah
-- dipakai konfigurasi, sehingga konfigurasi tidak perlu disimpan atau diekspor ulang dan tidak lahir versi Manual Book
-- baru. Hanya BU hidup tanpa logo; migrasi berjalan sekali, jadi logo yang nanti sengaja dihapus tidak kembali.
-- 1) logo awal preset QR milik BU itu.
UPDATE business_units bu
JOIN qr_presets p ON p.bu_id = bu.id AND p.deleted_at = ''
JOIN files f ON f.id = p.default_logo_id AND f.status = 'active' AND f.owner_type = 'qrlogo'
SET bu.logo_file_id = p.default_logo_id
WHERE bu.logo_file_id = '' AND bu.deleted_at = '';

-- 2) preset tanpa logo: logo konfigurasi QR ber-preset itu, hanya bila semuanya memakai satu logo yang sama.
UPDATE business_units bu
JOIN (
  SELECT p.bu_id, MIN(d.logo_file_id) AS logo_file_id
  FROM qr_designs d
  JOIN qr_presets p ON p.id = d.preset_id AND p.deleted_at = '' AND p.bu_id <> ''
  JOIN files f ON f.id = d.logo_file_id AND f.status = 'active' AND f.owner_type = 'qrlogo'
  WHERE d.deleted_at = ''
  GROUP BY p.bu_id
  HAVING COUNT(DISTINCT d.logo_file_id) = 1
) pick ON pick.bu_id = bu.id
SET bu.logo_file_id = pick.logo_file_id
WHERE bu.logo_file_id = '' AND bu.deleted_at = '';
