// Tipe penampil web perangkat (ruang kerja Country Lock): murni, tanpa I/O.

/** Sasaran penampil dari renderer: merk tunggal (profil bundel) atau satu perangkat Multi (MAC). Renderer tak pernah mengirim URL. */
export type DeviceWebTarget = { kind: 'single'; brandId: string } | { kind: 'multi'; mac: string };

/** Keadaan muat halaman perangkat di penampil. */
export type DeviceWebState = 'idle' | 'loading' | 'loaded' | 'failed';

/** Status penampil yang dikirim proses utama ke renderer (tanpa isi halaman). */
export interface DeviceWebStatus {
  state: DeviceWebState;
  host: string | null;
  visible: boolean;
  error: string | null;
}

/** Kotak letak dalam piksel (CSS dari renderer, DIP di proses utama). */
export interface Rect {
  x: number;
  y: number;
  width: number;
  height: number;
}
