// Tautan entri Log Audit ke entitasnya (keputusan pemilik 2026-11-20, redesain §5 butir 20). Murni.
//
// `audit_log.target_id` diisi penulis audit untuk entitas ber-View; jenis entitas TIDAK disimpan, melainkan diturunkan
// dari awalan `action` lewat peta tunggal di sini. Entri lama (tanpa `target_id`) dan aksi tanpa entitas (pengaturan,
// pustaka, ekspor) tidak memuat `targetRef`.

export type AuditTargetKind =
  | 'item'
  | 'brand'
  | 'customer'
  | 'sticker'
  | 'stickerType'
  | 'qrDesign'
  | 'qrPreset'
  | 'postel'
  | 'user'
  | 'role'
  | 'location'
  | 'businessUnit'
  | 'dashboardShare'
  | 'dashboardReport'
  | 'qcForm'
  | 'serial'
  | 'serialReport'
  | 'handover'
  | 'warehouseOrder'
  | 'warehouseReady'
  | 'arrival';

/**
 * Jenis entitas yang riwayatnya dibaca lewat `activity.list` (panel aktivitas View). Serial dan LP TIDAK termasuk:
 * riwayatnya dibaca dari `serial_events` / `serial_report_events`.
 */
export type ActivityKind = Exclude<AuditTargetKind, 'serial' | 'serialReport'>;

export const ACTIVITY_KINDS: readonly ActivityKind[] = [
  'item',
  'brand',
  'customer',
  'sticker',
  'stickerType',
  'qrDesign',
  'qrPreset',
  'postel',
  'user',
  'role',
  'location',
  'businessUnit',
  'handover',
  'warehouseOrder',
  'warehouseReady',
  'arrival',
  'dashboardShare',
  'dashboardReport',
  'qcForm',
];

/** Awalan aksi (sebelum titik pertama) -> jenis entitas. Awalan BU memang `businessunit` (huruf kecil semua). */
const PREFIX_KINDS: Readonly<Record<string, AuditTargetKind>> = {
  item: 'item',
  brand: 'brand',
  customer: 'customer',
  sticker: 'sticker',
  stickerType: 'stickerType',
  qrcode: 'qrDesign',
  postel: 'postel',
  user: 'user',
  role: 'role',
  location: 'location',
  businessunit: 'businessUnit',
  serial: 'serial',
  serialreport: 'serialReport',
  handover: 'handover',
  // Keluar Gudang: semua aksi `serialwh.*` bertarget id catatan SO (panel aktivitas detail SO di Riwayat).
  serialwh: 'warehouseOrder',
  qcform: 'qcForm',
};

/**
 * Aksi LENGKAP -> jenis entitas, untuk awalan yang dipakai beberapa jenis entitas atau fitur (awalan `dashboard`
 * memuat aksi tautan dan laporan terjadwal, jadi dipetakan per aksi, bukan per awalan).
 */
const ACTION_KINDS: Readonly<Record<string, AuditTargetKind>> = {
  // Keluar Gudang mode ready: bertarget id PENGELUARAN (bukan SO). `serialwh.dispatch_cancel` ikut awalan `warehouseOrder`
  // dan diterima log ready lewat `activity.list` (id target berbeda, jadi tak bercampur).
  'serialwh.ready_create': 'warehouseReady',
  'serialwh.ready_done': 'warehouseReady',
  'arrival.import': 'arrival',
  'arrival.update': 'arrival',
  'arrival.delete': 'arrival',
  'arrival.restore': 'arrival',
  'dashboard.share_create': 'dashboardShare',
  'dashboard.share_update': 'dashboardShare',
  'dashboard.share_revoke': 'dashboardShare',
  'dashboard.share_expire': 'dashboardShare',
  'dashboard.report_create': 'dashboardReport',
  'dashboard.report_update': 'dashboardReport',
  'dashboard.report_delete': 'dashboardReport',
  'dashboard.report_pause': 'dashboardReport',
  'dashboard.report_resume': 'dashboardReport',
  'dashboard.report_send_test': 'dashboardReport',
};

/**
 * Aksi berawalan entitas yang BUKAN perubahan satu entitas ber-View (pengaturan global, pustaka, dokumen PDF QR):
 * tidak membawa `target_id` dan tidak punya `targetRef`.
 */
export const AUDIT_NON_ENTITY_ACTIONS: ReadonlySet<string> = new Set([
  'sticker.settings',
  'postel.settings',
  'serial.settings',
  'serial.service_locations',
  'qrcode.logo_library_update',
  'qrcode.pdf_upload',
  'qrcode.pdf_clone',
  'files.sweep_unattached',
]);

/** Jenis entitas yang diubah oleh `action`, atau `undefined` bila aksi itu tak menaut ke entitas ber-View. */
export function auditTargetKind(action: string): AuditTargetKind | undefined {
  if (AUDIT_NON_ENTITY_ACTIONS.has(action)) return undefined;
  const exact = ACTION_KINDS[action];
  if (exact !== undefined) return exact;
  const dot = action.indexOf('.');
  if (dot <= 0) return undefined;
  const prefix = action.slice(0, dot);
  if (prefix === 'qrcode' && action.slice(dot + 1).startsWith('preset_')) return 'qrPreset';
  return PREFIX_KINDS[prefix];
}
