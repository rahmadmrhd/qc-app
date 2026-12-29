-- Instruksi stiker tanpa foto (keputusan pemilik 2026-12-25): stiker atau jenis stiker yang dibutuhkan sebuah item dapat
-- dicatat walau tipenya belum sempat difoto. Sasarannya sama dengan `item_sticker_marks`, tanpa foto dan posisi.
--
-- EXPAND-ONLY, kompatibel mundur: hanya menambah tabel baru; image sebelumnya tidak mengenalnya. Idempoten.

CREATE TABLE IF NOT EXISTS item_sticker_needs (
  id VARCHAR(100) NOT NULL,
  item_id VARCHAR(100) NOT NULL,
  -- Sasaran: tepat satu dari stiker atau jenis terisi (yang lain '').
  sticker_id VARCHAR(100) NOT NULL DEFAULT '',
  type_id VARCHAR(100) NOT NULL DEFAULT '',
  note VARCHAR(255) NOT NULL DEFAULT '',
  -- Urutan dalam item (dari urutan larik input).
  seq INT NOT NULL DEFAULT 0,
  PRIMARY KEY (id),
  KEY item_sticker_needs_item (item_id, seq),
  CONSTRAINT item_sticker_needs_item_fk FOREIGN KEY (item_id) REFERENCES items (id) ON DELETE CASCADE,
  CONSTRAINT item_sticker_needs_target_check CHECK ((sticker_id <> '') + (type_id <> '') = 1)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_nopad_bin;
