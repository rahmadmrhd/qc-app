import type { SerialChangeDto } from './contract';
import type {
  SerialCustody,
  SerialEventType,
  SerialReportEventType,
  SerialStatus,
} from './serials';

/**
 * DTO halaman publik laporan rusak (tautan bertanda tangan, tanpa login; rancangan multi-unit LP). Bukan bagian
 * `ApiContract` (rute publik dilayani sub-aplikasi `/api/public`, bukan `API_ROUTES`): hanya tipe, daftar putih field.
 * TANPA angka stok, alamat surel pengguna, foto gagal internal, atau `data` kejadian mentah.
 */
export interface SerialPublicUnitDto {
  caseId: string;
  serialId: string;
  serial: string;
  /** Nomor ke-2 unit berpasangan; tidak ada bila unit bernomor satu. */
  serial2?: string;
  itemLabel: string;
  locationName: string;
  testDate: string;
  sample: boolean;
  status: SerialStatus;
  custody: SerialCustody;
  closedOn: string | null;
  outcome: 'good' | 'broken' | null;
  unitNote: string;
  unitPhotoIds: string[];
  lastServiceSummary?: {
    occurredOn: string;
    stage: string;
    actorName: string;
    messageSummary: string;
    photoCount: number;
  };
}

export interface SerialPublicReportUnitNoteDto {
  serial: string;
  serial2?: string;
  itemLabel: string;
  stage?: string;
  message: string;
  photoIds: string[];
  /** Perubahan khusus unit ini pada kartu batch multi-unit (hanya `{ field, from, to }`). */
  changes?: SerialChangeDto[];
}

export interface SerialPublicEventDto {
  id?: string;
  kind?: 'unit' | 'report' | 'batch';
  seq: number;
  type: SerialEventType | SerialReportEventType;
  occurredOn: string;
  createdAt?: string;
  actorName: string;
  actorTeam: 'qc' | 'service' | 'system';
  /** Markdown; gambar `qcfile:` dilayani lewat rute berkas bertoken. */
  message: string;
  changes: SerialChangeDto[];
  serial?: string;
  serials?: string[];
  photoIds?: string[];
  unitNotes?: SerialPublicReportUnitNoteDto[];
  leg?: string;
  fromLocationName?: string;
  toLocationName?: string;
  shipmentNote?: string;
  stage?: string;
}

export interface SerialPublicReportDto {
  reportId: string;
  /** `LP/<kode BU>/YYMM-iiii` (nomor lama `LP-YYYYMMDD-NNN` tetap sah). */
  number: string;
  buCode: string;
  buName: string;
  openedOn: string;
  closedOn: string | null;
  isOpen: boolean;
  outcome: 'good' | 'broken' | null;
  reporterName: string;
  /** Tanggal terakhir tautan berlaku (`YYYY-MM-DD`, WIB); `null` selama LP masih terbuka pada tautan v2. */
  expiresOn: string | null;
  /** Pemegang tautan sedang login dan berizin pada LP ini: UI mengarahkannya ke halaman biasa. */
  viewerCanOpen: boolean;
  /** Catatan global LP (Markdown). */
  note: string;
  /** Id berkas foto tingkat LP (`owner_type = 'serialreport'`). */
  photoIds: string[];
  /** Daftar seluruh unit tidak-dikeluarkan pada LP ini. */
  units: SerialPublicUnitDto[];
  /** Field kompatibilitas 1-unit untuk penampil/tes lama. */
  serialId: string;
  caseId: string;
  unit: {
    serial: string;
    /** Nomor ke-2 unit berpasangan; tidak ada bila unit bernomor satu. */
    serial2?: string;
    itemLabel: string;
    buCode: string;
    buName: string;
    locationName: string;
    testDate: string;
    sample: boolean;
    status: SerialStatus;
  };
  /** Kejadian dalam lingkup nomor LP ini saja, urut kronologis naik. */
  events: SerialPublicEventDto[];
}
