/**
 * Keterangan di dialog hapus catatan Postel. Hapus bersifat lunak: item tidak dilepas dari catatan, hanya dihitung
 * "Belum ada Postel" selama catatan terhapus dan tersambung lagi saat dipulihkan.
 */
export function postelDeleteUsage(itemCount: number): string {
  return `Memuat ${itemCount} tipe. Selama catatan terhapus, tipe dianggap belum ber-Postel; saat dipulihkan, tipe tersambung kembali (bila belum dipasang ke catatan lain).`;
}
