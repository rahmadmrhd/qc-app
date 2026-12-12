-- Login akun kantor (LDAP): tautan akun dan aturan grup (spek docs/superpowers/specs/2026-12-04-login-ldap-design.md §11).
-- EXPAND-ONLY, kompatibel mundur dengan image sebelumnya: hanya dua tabel baru; tabel yang ada tidak berubah.
-- `ldap_links` = satu baris per akun yang pernah masuk lewat LDAP (kunci email, satu ID LDAP untuk satu email).
-- `ldap_group_rules` = grup LDAP yang memberi akses otomatis; `group_key` = nilai grup tanpa beda huruf dan spasi pinggir.
CREATE TABLE IF NOT EXISTS ldap_links (
  email VARCHAR(254) NOT NULL,
  ldap_id VARCHAR(255) NOT NULL,
  login VARCHAR(254) NOT NULL DEFAULT '',
  origin VARCHAR(16) NOT NULL DEFAULT '',
  rule_ids LONGTEXT NOT NULL DEFAULT '',
  linked_at VARCHAR(30) NOT NULL DEFAULT '',
  updated_at VARCHAR(30) NOT NULL DEFAULT '',
  PRIMARY KEY (email),
  UNIQUE KEY ldap_links_ldap_id (ldap_id)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;

CREATE TABLE IF NOT EXISTS ldap_group_rules (
  id CHAR(26) NOT NULL,
  group_value VARCHAR(512) NOT NULL,
  group_key VARCHAR(512) NOT NULL,
  description VARCHAR(255) NOT NULL DEFAULT '',
  assignments LONGTEXT NOT NULL DEFAULT '',
  bu_assignments LONGTEXT NOT NULL DEFAULT '',
  created_at VARCHAR(30) NOT NULL DEFAULT '',
  updated_at VARCHAR(30) NOT NULL DEFAULT '',
  updated_by VARCHAR(254) NOT NULL DEFAULT '',
  PRIMARY KEY (id),
  UNIQUE KEY ldap_group_rules_key (group_key)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
