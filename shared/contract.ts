import type { Assignment, LocationPermissionMap } from './assignments';
import type { ActivityKind, AuditTargetKind } from './audit';
import type {
  BatchResult,
  IdBatchInput,
  ListStatusFilter,
  RemoveBatchResult,
  RemoveResult,
  SoftDeleteInfo,
  StatusBatchInput,
} from './batch';
import type { BuAssignment, BuPermissionMap } from './business-units';
import type { ClArea, ClDriver, ClFileRole, ClIssue, ClSettings } from './countrylock-bundle';
import type {
  ApplyClBatchInput,
  ApplyClOperationInput,
  ApplyClOperationResult,
  ClBatchOperation,
  ClBatchPreviewDto,
  ClOperation,
  ClOperationPreviewDto,
} from './countrylock-operations';
import type {
  DashboardOptionsDto,
  DashboardOptionsInput,
  DashboardQueryInput,
  DashboardQueryOutput,
} from './dashboard';
import type {
  DashboardReportDto,
  DashboardReportListDto,
  DashboardReportPreviewDto,
  GetDashboardReportInput,
  SaveDashboardReportInput,
  SetDashboardReportEnabledInput,
} from './dashboard-report';
import type {
  CreateShareInput,
  DashboardShareDetailDto,
  DashboardShareDto,
  UpdateShareInput,
} from './dashboard-share';
import type { GuideProgressDto } from './guides';
import type { HandoverStatus } from './handover';
import type { ItemDetection } from './item-detect';
import type { ItemFilter } from './item-match';
import type { NotificationDto } from './notifications';
import type { OcrCommand, OcrReplyResult, OcrSnapshot } from './ocr-link';
import type { PartialPermissionMap, PermissionMap } from './permissions';
import type { PostelCondition, PostelRole } from './postel';
import type { QcAnswers, QcFormField } from './qc-form';
import type { QrExportStatus, QrLayout, QrLinkSource, QrNamePlacement, QrStyle } from './qrcode';
import type { EntryOutcome } from './serial-outcome';
import type { SerialQcPhotoDto } from './serial-qc-public';
import type {
  WarehouseDispatchKind,
  WarehouseDispatchMode,
  WarehouseDispatchStatus,
  WarehouseSubmitMode,
} from './serial-warehouse';
import type {
  SerialCustody,
  SerialEventType,
  SerialInject,
  SerialProofState,
  SerialRecordMode,
  SerialReportEventType,
  SerialStatus,
  ServiceBatchStage,
  ServiceDiagnosisStage,
} from './serials';
import type {
  GuideSort,
  StickerMarkTarget,
  StickerRule,
  StickerStatus,
  StickerSystemKind,
  StockCount,
  StockEntryKind,
} from './stickers';

export const ERROR_CODES = [
  'UNAUTHENTICATED',
  'FORBIDDEN',
  'NOT_FOUND',
  'VALIDATION',
  'CONFLICT',
  'UNAVAILABLE',
  'CLIENT_OUTDATED',
  'INTERNAL',
] as const;
export type ErrorCode = (typeof ERROR_CODES)[number];

export type UserStatus = 'active' | 'inactive';

export interface LocationAccessDto {
  id: string;
  code: string;
  name: string;
  /** Izin efektif user di lokasi ini (gabungan "Semua lokasi" dan penugasan lokasi). */
  permissions: LocationPermissionMap;
}

export interface BusinessUnitAccessDto extends BusinessUnitOptionDto {
  /** Izin efektif user di BU ini (gabungan "Semua BU" dan penugasan BU itu) untuk modul ber-BU. */
  permissions: BuPermissionMap;
  /**
   * BU sudah dihapus (soft delete). Entri TETAP ada karena BU terhapus tetap memberi hak (keputusan pemilik 9), tetapi
   * tidak boleh ditawarkan di pilihan/filter. Tak ada pada `me` lama = false.
   */
  deleted?: boolean;
}

export interface MeDto {
  email: string;
  name: string;
  isSuperAdmin: boolean;
  /**
   * Boleh membaca/mengubah penerima surel "Serial Number rusak" (`serialSettings.get|save`): dihitung server dengan
   * aturan penjaga rute itu (super admin, atau `serial: manage` pada SETIAP BU). Hanya untuk menampilkan menu.
   */
  canManageSerialSettings: boolean;
  /** Izin GLOBAL: hanya dari penugasan "Semua lokasi" (satu-satunya sumber modul `access`). */
  permissions: PermissionMap;
  /** Lokasi aktif yang boleh diakses, terurut menurut kode. */
  locations: LocationAccessDto[];
  /** BU yang user punya level apa pun atasnya (termasuk BU nonaktif), terurut menurut kode. */
  businessUnits: BusinessUnitAccessDto[];
  /**
   * Id SEMUA BU yang terhapus (soft delete), bukan hanya yang ada di penugasan user: syarat tulis "SEMUA BU item"
   * mengabaikan BU terhapus (keputusan pemilik 9), jadi web perlu mengenalinya juga untuk BU yang bukan miliknya
   * (item ber-BU {hidup, terhapus}). Hanya id; tidak sensitif. Opsional: salinan `me` tersimpan lama tak memuatnya.
   */
  deletedBusinessUnitIds?: string[];
  /**
   * Akun bersama (dipakai beberapa orang): panduan interaktif tetap ditawarkan, tetapi penandanya disimpan per
   * perangkat (bukan di server), jadi ditawarkan lagi di tiap perangkat.
   */
  sharedAccount: boolean;
  /** Bukti pencatat (30 hari) untuk baris draft desktop; bukan sesi, jangan masuk URL atau log. */
  recorder?: string;
}

export interface UserDto {
  id: string;
  email: string;
  name: string;
  status: UserStatus;
  assignments: Assignment[];
  /** Penugasan BU (`buId: null` = Semua BU); berlaku sama di semua lokasi. */
  buAssignments: BuAssignment[];
  /** Akun bersama (dipakai beberapa orang); lihat `MeDto.sharedAccount`. */
  sharedAccount: boolean;
  /**
   * Akun super admin (alamat `ADMIN_EMAIL`): tak dapat dihapus dan tak dinonaktifkan dari antarmuka. Opsional (aditif):
   * server yang lebih lama tak mengirimnya, dan klien menganggapnya bukan super admin. Penjaga tetap di server.
   */
  superAdmin?: boolean;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada pengguna terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
  /**
   * Id role pada penugasan (lokasi dan BU) yang sudah dihapus: form menampilkan "Terhapus" dan izin role itu tidak
   * berlaku. Selalu terisi dari server (kosong bila tak ada).
   */
  deletedRoleIds?: string[];
}

export interface RoleDto {
  id: string;
  name: string;
  description: string;
  permissions: PartialPermissionMap;
  /** Jumlah pengguna HIDUP yang memakai role ini (pengguna terhapus tak dihitung). */
  userCount: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada role terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}

export interface ListUsersInput {
  /** Bawaan = pengguna hidup (aktif + nonaktif). `deleted` hanya bagi `access: manage`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
}

export interface GetUserInput {
  id: string;
}

export interface ListRolesInput {
  /** Bawaan = role hidup. `deleted` hanya bagi `access: manage`; selain itu `FORBIDDEN`. Role tak punya status aktif/nonaktif. */
  status?: ListStatusFilter;
}

export interface GetRoleInput {
  id: string;
}

export interface AccessRequestDto {
  id: string;
  email: string;
  createdAt: string;
  /** Akun untuk email itu saat ini. */
  account: 'none' | 'active' | 'inactive' | 'deleted';
  user?: UserDto;
}

/** `items` = paling lama dulu, dibatasi server; `total` = semua yang menunggu. */
export interface AccessRequestListDto {
  items: AccessRequestDto[];
  total: number;
}

export interface ApproveAccessRequestInput {
  id: string;
  name: string;
  assignments: Assignment[];
  buAssignments: BuAssignment[];
  sharedAccount?: boolean;
  /** Versi akun yang sudah ada (wajib bila ada). */
  expectedUpdatedAt?: string;
}

export interface SaveUserInput {
  id?: string;
  /**
   * Versi (`updatedAt`) yang dilihat penyimpan, hanya untuk mengubah (ada `id`). Opsional demi klien lama; bila dikirim
   * dan tak sama dengan versi tersimpan = galat basi (412 lewat `If-Match`).
   */
  expectedUpdatedAt?: string;
  email: string;
  name: string;
  status: UserStatus;
  assignments: Assignment[];
  buAssignments: BuAssignment[];
  /** Tidak dikirim = tidak berubah (user baru: false). */
  sharedAccount?: boolean;
}

export interface MarkGuideInput {
  id: string;
  version: number;
}

export interface ResetGuideInput {
  id: string;
}

export interface SetUserStatusInput {
  id: string;
  status: UserStatus;
}

export interface SaveRoleInput {
  id?: string;
  /** Versi yang dilihat penyimpan (opsional; lihat `SaveUserInput.expectedUpdatedAt`). */
  expectedUpdatedAt?: string;
  name: string;
  description: string;
  permissions: PartialPermissionMap;
}

export interface DeleteRoleInput {
  id: string;
}

/** Snapshot field bisnis pada satu sisi perubahan; null = tidak ada (before pada create, after pada delete). */
export type AuditSnapshot = Record<string, unknown> | null;

export interface AuditEntryDto {
  id: string;
  ts: string;
  actor: string;
  action: string;
  target: string;
  before: AuditSnapshot;
  after: AuditSnapshot;
  /**
   * Entitas yang diubah entri ini (menaut ke View-nya). Hanya entri BARU yang memuatnya (kolom `audit_log.target_id`
   * terisi); entri lama dan aksi tanpa entitas (pengaturan) tidak punya `targetRef`.
   */
  targetRef?: { kind: AuditTargetKind; id: string };
}

export interface ListAuditInput {
  page?: number;
  /** Aksi persis, mis. `user.update`; kosong = semua. */
  action?: string;
  /** Kata kunci pada target atau pelaku. */
  query?: string;
}

export interface AuditPageDto {
  entries: AuditEntryDto[];
  total: number;
  page: number;
  pageSize: number;
}

export type LocationStatus = 'active' | 'inactive';

export interface LocationDto {
  id: string;
  /** Kode unik, huruf besar/angka/tanda hubung, maks. 10; tidak dapat diubah setelah dibuat. */
  code: string;
  name: string;
  status: LocationStatus;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada lokasi terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}

export interface ListLocationsInput {
  /** Bawaan = lokasi hidup. `deleted` hanya bagi `access: manage`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
}

export interface GetDashboardShareInput {
  id: string;
}

export interface GetLocationInput {
  id: string;
}

export interface SaveLocationInput {
  id?: string;
  /** Versi yang dilihat penyimpan (opsional; lihat `SaveUserInput.expectedUpdatedAt`). */
  expectedUpdatedAt?: string;
  code: string;
  name: string;
}

export interface SetLocationStatusInput {
  id: string;
  status: LocationStatus;
}

export type BusinessUnitStatus = 'active' | 'inactive';

export interface BusinessUnitRefDto {
  id: string;
  code: string;
  name: string;
}

/** Ringkasan BU untuk pemilih (Merk, form item): tanpa hitungan dan metadata. */
export interface BusinessUnitOptionDto extends BusinessUnitRefDto {
  status: BusinessUnitStatus;
  /** Id berkas logo BU; '' atau tak ada = tanpa logo. */
  logoFileId?: string;
  /**
   * True bila BU sudah dihapus (soft delete). BU terhapus tetap dikembalikan agar rujukan tersimpan dapat menampilkan
   * namanya, tetapi pemilih dan filter harus menyaringnya (tidak ditawarkan untuk pilihan baru).
   */
  deleted?: boolean;
}

export interface BusinessUnitDto extends BusinessUnitOptionDto {
  /** Id berkas logo; '' = tanpa logo. */
  logoFileId: string;
  /** Jumlah baris `item_business_units` (item yang bertaut ke BU ini). */
  itemCount: number;
  /** Jumlah user yang `bu_assignments`-nya memuat BU ini secara eksplisit atau "Semua BU". */
  userCount: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  /**
   * Ada hanya pada BU terhapus (soft delete); jejak penghapusan. Berbeda dari DTO lain: `deleted` pada BU adalah
   * penanda boolean (diwarisi `BusinessUnitOptionDto`, agar daftar BU tetap dapat dipakai sebagai pilihan), jadi jejaknya
   * ada di `deletedInfo`.
   */
  deletedInfo?: SoftDeleteInfo;
}

export interface ListBusinessUnitsInput {
  /** Bawaan = BU hidup. `deleted` hanya bagi `access: manage`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
}

export interface GetBusinessUnitInput {
  id: string;
}

export interface SaveBusinessUnitInput {
  id?: string;
  /** Versi yang dilihat penyimpan (opsional; lihat `SaveUserInput.expectedUpdatedAt`). */
  expectedUpdatedAt?: string;
  /** Huruf besar/angka/tanda hubung, maks. 10; tidak dapat diubah setelah dibuat. */
  code: string;
  name: string;
  /** Id berkas gambar logo; tak dikirim = tak diubah, '' = hapus logo. */
  logoFileId?: string;
}

export interface SetBusinessUnitStatusInput {
  id: string;
  status: BusinessUnitStatus;
}

export interface FileDto {
  id: string;
  mime: string;
  size: number;
  width: number;
  height: number;
}

/** Unggah gambar (kontrak REST): byte mentah; `mime` = Content-Type badan. */
export interface UploadFileInput {
  mime: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}

export interface GetFileInput {
  id: string;
  /** `thumb`, `original`, atau lebar (dibulatkan ke `FILE_SIZES`); hanya gambar. */
  size?: string;
}

/** Gambar pustaka stiker (tahap 3b-1): metadata; thumbnail diambil lewat `files.get?size=thumb`. */
export interface StickerGuideDto {
  id: string;
  name: string;
  mime: string;
  size: number;
  width: number;
  height: number;
  uploadedBy: string;
  uploadedByMe: boolean;
  createdAt: string;
  /** Jumlah item yang memakai gambar ini sebagai gambar acuan penempelan (penempatan di item). */
  usageCount: number;
  canRename: boolean;
  canRemove: boolean;
}

export interface ListStickerGuidesInput {
  search?: string;
  sort?: GuideSort;
  /** Hanya gambar yang diunggah pengguna ini. */
  mine?: boolean;
  /** Hanya gambar yang belum dipakai item mana pun. */
  unused?: boolean;
  cursor?: string;
  limit?: number;
}

export interface StickerGuidePageDto {
  items: StickerGuideDto[];
  nextCursor: string | null;
}

/**
 * Unggah gambar pustaka: gambar penuh sebagai bagian multipart `image`. `thumbMime` dan `thumbnail` hanya dikirim klien
 * lama dan diabaikan server (thumbnail dibuat server lewat `files.get?size=thumb`).
 */
export interface UploadStickerGuideInput {
  name: string;
  mime: string;
  /** @deprecated Diabaikan server. */
  thumbMime?: string;
  width: number;
  height: number;
  image: Uint8Array;
  /** @deprecated Diabaikan server. */
  thumbnail?: Uint8Array;
}

export interface RenameStickerGuideInput {
  id: string;
  name: string;
}

export interface RemoveStickerGuideInput {
  id: string;
}

export interface GetStickerGuideThumbInput {
  id: string;
}

export interface FileContentDto {
  /** Id berkas; untuk varian ukuran (`files.get?size=`) berisi `<id>-<lebar>` agar ETag tiap varian berbeda. */
  id: string;
  mime: string;
  bytes: Uint8Array;
}
export type ItemStatus = 'active' | 'inactive';

/** Penanda pada foto instruksi: posisi (permil 0..1000) dan sasarannya. */
export interface ItemStickerMarkDto {
  x: number;
  y: number;
  target: StickerMarkTarget;
  note: string;
}

/** Rotasi tampilan foto instruksi stiker (derajat searah jarum jam). */
export type PhotoRotation = 0 | 90 | 180 | 270;

export const PHOTO_ROTATIONS = [0, 90, 180, 270] as const;

/** Foto instruksi pada simpan item: gambar pustaka, catatan, label BU (murni tampilan), rotasi, dan penanda berurutan. */
export interface ItemStickerPhotoInput {
  guideId: string;
  caption: string;
  /** Label BU foto tunggal (kompatibilitas lama); bila `buIds` dikirim, `buIds` menang. */
  buId?: string | null;
  /** Label BU foto jamak (murni tampilan); boleh dari semua BU yang dimiliki hak user. */
  buIds?: string[];
  /** Rotasi tampilan foto (0, 90, 180, 270); bawaan 0 bila tidak dikirim. */
  rotation?: PhotoRotation;
  marks: ItemStickerMarkDto[];
}

/** Stiker hasil penerjemahan sasaran penanda. */
export interface ResolvedStickerDto {
  id: string;
  name: string;
  alias: string;
  /** Id berkas gambar stiker, atau `null`. */
  fileId: string | null;
  /** Kode BU stiker (terurut). */
  buCodes: string[];
  inactive: boolean;
  /** Ada (true) hanya bila stiker ini terhapus (penempatan lama tetap menampilkannya, bertanda "Terhapus"). */
  deleted?: true;
}

/** Penanda untuk tampilan: sasaran + nama + stiker yang cocok untuk BU item. */
export interface ItemStickerMarkView extends ItemStickerMarkDto {
  /** Nama stiker atau jenis sasaran. */
  targetName: string;
  resolved: ResolvedStickerDto[];
  /** Jenis tanpa stiker aktif yang cocok untuk BU item (peringatan; simpan tidak diblokir). */
  unresolved: boolean;
  /** Ada (true) hanya bila stiker atau jenis sasaran ini terhapus (rujukan tersimpan tetap tampil bertanda "Terhapus"). */
  targetDeleted?: true;
}

/** Stiker yang dibutuhkan item tanpa foto (tipe belum sempat difoto); sasaran sama dengan penanda foto. */
export interface ItemStickerNeedInput {
  target: ItemStickerMarkDto['target'];
  note: string;
}
export type ItemStickerNeedView = Omit<ItemStickerMarkView, 'x' | 'y'>;

export interface ItemStickerPhotoDto {
  guideId: string;
  guideName: string;
  /** Dimensi gambar pustaka (piksel). */
  width: number;
  height: number;
  caption: string;
  buId: string | null;
  buIds?: string[];
  /** Label BU terformat (`<kode> - <nama>`) sejajar dengan `buIds`. */
  buLabels?: string[];
  rotation: PhotoRotation;
  marks: ItemStickerMarkView[];
}

/** Pemakaian gambar pustaka oleh sebuah item (`stickerGuides.usages`). */
export interface GuideUsageDto {
  itemId: string;
  /** Nama tampilan item (merk + model). */
  label: string;
  status: ItemStatus;
}

export interface ListGuideUsagesInput {
  id: string;
}

export interface ItemAccessoryDto {
  name: string;
  /** Jumlah per unit. */
  qty: number;
}

/** Form QC kustom (modul `qcform`; spek serial-form-qc-custom §5). Status form = `ItemStatus`. */
export type QcFormStatus = 'active' | 'inactive';

export interface QcFormSummaryDto {
  id: string;
  name: string;
  status: QcFormStatus;
  /** Nomor versi terbaru (mulai 1). */
  version: number;
  fieldCount: number;
  /** Jumlah Tipe (item hidup) yang tertaut ke form ini, semua BU. */
  itemCount: number;
  /** Jumlah hasil pengisian (`serial_qc_results` hidup) milik form ini. */
  resultCount: number;
  updatedAt: string;
  /** Ada hanya pada form terhapus (soft delete). */
  deleted?: SoftDeleteInfo;
}

export interface QcFormItemDto {
  id: string;
  /** `<merk> <tipe>`. */
  label: string;
}

export interface QcFormDto {
  id: string;
  name: string;
  description: string;
  status: QcFormStatus;
  version: number;
  /** Id versi terbaru (`qc_form_versions.id`). */
  versionId: string;
  fields: QcFormField[];
  /** Tipe tertaut yang terlihat bagi pembaca (BU); Tipe di luar BU pembaca tidak disebut. */
  items: QcFormItemDto[];
  /** Jumlah SEMUA Tipe (item hidup) yang tertaut ke form ini, tanpa memandang BU pembaca. */
  itemCount?: number;
  resultCount: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  deleted?: SoftDeleteInfo;
}

export interface ListQcFormsInput {
  /** Bawaan = hidup (aktif + nonaktif). `deleted` hanya bagi `qcform: manage`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
  /** Cari menurut nama (bagian kata, tanpa beda huruf besar). */
  query?: string;
  cursor?: string;
  limit?: number;
}

export interface QcFormListDto {
  items: QcFormSummaryDto[];
  nextCursor: string | null;
}

export interface GetQcFormInput {
  id: string;
}

/** Satu versi isian Template Form QC (tak pernah berubah setelah terbit). */
export interface QcFormVersionDto {
  id: string;
  version: number;
  fields: QcFormField[];
  createdAt: string;
  createdBy: string;
}

export interface ListQcFormVersionsInput {
  id: string;
  /** Hanya versi bernomor lebih kecil dari ini (halaman berikutnya). */
  before?: number;
}

/** Terbaru di atas; `nextBefore` = nilai `before` halaman berikutnya, `null` bila habis. */
export interface QcFormVersionListDto {
  versions: QcFormVersionDto[];
  nextBefore: number | null;
}

export interface SaveQcFormInput {
  /** Kosong = buat baru. */
  id?: string;
  /** Wajib saat mengubah (If-Match); versi usang = konflik. */
  expectedUpdatedAt?: string;
  name: string;
  description: string;
  fields: QcFormField[];
  /** Tipe yang tertaut ke form ini (maks. 200); Tipe milik form lain dipindahkan, Tipe terlihat yang tak disebut dilepas. */
  itemIds: string[];
  /** Tak dikirim = tak berubah (form baru = `active`). */
  status?: QcFormStatus;
}

export interface SetQcFormStatusInput {
  id: string;
  status: QcFormStatus;
}

export interface ListQcFormItemOptionsInput {
  query?: string;
  /** Mengembalikan tepat Tipe ini (mengabaikan `query`/`cursor`/`limit`); maks. 50. */
  ids?: string[];
  cursor?: string;
  limit?: number;
}

export interface QcFormItemOptionDto {
  id: string;
  label: string;
  /** Form yang kini menaut Tipe ini; `''` = belum berform. Dasar peringatan pemindahan. */
  qcFormId: string;
  qcFormName: string;
}

export interface QcFormItemOptionsPageDto {
  items: QcFormItemOptionDto[];
  nextCursor: string | null;
}

export interface BrandDto {
  id: string;
  name: string;
  status: ItemStatus;
  /** Jumlah item HIDUP (aktif maupun nonaktif, tanpa yang terhapus; semua BU) yang memakai merk ini. */
  itemCount: number;
  updatedAt: string;
  /** BU bawaan merk (terurut menurut kode BU); hanya mengisi otomatis form item, tidak memberi hak apa pun. */
  businessUnitIds: string[];
  /** Ada hanya pada merk terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}

export interface ListBrandsInput {
  /** Bawaan = merk hidup (aktif + nonaktif). `deleted` hanya bagi `item: manage`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
}

export interface GetBrandInput {
  id: string;
}

export interface SaveBrandInput {
  id?: string;
  name: string;
  /** BU bawaan (boleh kosong, tanpa kembar). Mengubah merk menggantikan himpunan lama seluruhnya. */
  businessUnitIds: string[];
}

export interface SetBrandStatusInput {
  id: string;
  status: ItemStatus;
}

/** Jenis stiker (katalog stiker, tahap 3a). */
export interface StickerTypeDto {
  id: string;
  name: string;
  rule: StickerRule;
  status: ItemStatus;
  /** Jenis sistem (`''` = jenis biasa): stiker dikelola aplikasi dan jenisnya tak dapat diubah lewat form katalog. */
  systemKind: StickerSystemKind;
  /** Minimum stok bawaan bagi stiker versi pertama pada jenis ini (0 = tanpa peringatan). */
  defaultMinQty: number;
  /** Aturan `bu` saja: stiker berlaku otomatis untuk semua item di BU yang tertaut (bukan hanya lewat penanda). */
  appliesToAllItems?: boolean;
  /** Jumlah stiker HIDUP (aktif, nonaktif, dan digantikan; tanpa yang terhapus) pada jenis ini. */
  stickerCount: number;
  /**
   * Batasan tipe item (include/exclude berpola, keputusan pemilik 2026-12-13); tak ada = berlaku bagi semua item
   * menurut aturan jenis. Hanya bermakna pada aturan `bu` dan `none`.
   */
  itemFilter?: ItemFilter;
  /**
   * Jumlah item hidup yang lolos `itemFilter`, dihitung atas item di BU yang boleh dibaca pemanggil (maks. 50.000 item
   * dibaca); hanya diisi bila jenis dibatasi dan hanya oleh `stickerTypes.list`/`get`/`save`.
   */
  restrictedItemCount?: number;
  updatedAt: string;
  /** Ada hanya pada jenis terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}

export interface ListStickerTypesInput {
  /** Bawaan = jenis hidup (aktif + nonaktif). `deleted` hanya bagi `sticker: manage`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
}

export interface GetStickerTypeInput {
  id: string;
}

export interface SaveStickerTypeInput {
  id?: string;
  /** `updatedAt` yang dilihat penyimpan; wajib saat `id` ada (usang = galat usang, 412 lewat If-Match). */
  expectedUpdatedAt?: string;
  name: string;
  /** Tak dapat diubah bila jenis sudah punya stiker. */
  rule: StickerRule;
  /**
   * Minimum stok bawaan stiker baru pada jenis ini (0 = tanpa peringatan); opsional (aditif, keputusan pemilik
   * 2026-11-25). Tak dikirim = tak diubah (jenis baru: 0). Mengubah nilainya butuh `sticker: manage` (sama dengan
   * Konfigurasi Stiker, kolom yang sama); selain itu `FORBIDDEN`.
   */
  defaultMinQty?: number;
  /** Hanya berarti pada aturan `bu`; tak dikirim = tak diubah. */
  appliesToAllItems?: boolean;
  /**
   * Batasan tipe item (aditif, keputusan pemilik 2026-12-13). Tak dikirim = tak diubah; filter kosong (tanpa kondisi)
   * = batasan dicabut. Ditolak untuk jenis sistem (`group`).
   */
  itemFilter?: ItemFilter;
}

export interface StickerTypeAffectedInput {
  /** Filter yang BELUM disimpan (pratinjau); kosong = semua item lolos. */
  filter: ItemFilter;
}

/** Satu item pada pratinjau "Tipe terdampak". */
export interface StickerTypeAffectedItemDto {
  id: string;
  brand: string;
  model: string;
  /** Ada bila item dikecualikan oleh pola exclude ini (`<medan>: <pola>` sudah dirangkai server). */
  excludedBy?: string;
}

export interface StickerTypeAffectedDto {
  /** Item hidup yang boleh dibaca pemanggil. */
  total: number;
  /** Yang lolos filter. */
  matched: number;
  /** Yang memenuhi include tetapi dikecualikan oleh exclude. */
  excluded: number;
  /** Maks. 100 baris: yang lolos dulu, lalu yang dikecualikan; urut merk + tipe. */
  items: StickerTypeAffectedItemDto[];
  /** Benar bila `items` terpotong 100 baris. */
  truncated: boolean;
}

export interface SetStickerTypeStatusInput {
  id: string;
  status: ItemStatus;
}

/** Stiker (katalog stiker, tahap 3a). `low` dihitung dari total stok semua lokasi (`isLowStock`). */
export interface StickerDto {
  id: string;
  typeId: string;
  typeName: string;
  name: string;
  /** Nama tampilan untuk tim QC; kosong bila tidak ada. */
  alias: string;
  fileId: string | null;
  /** Batas minimum stok (butir) total semua lokasi; 0 = tanpa peringatan. */
  minQty: number;
  /** `deprecated` = digantikan versi Manual Book yang lebih baru; hanya dapat menjadi nonaktif. */
  status: StickerStatus;
  /** BU tertaut (terurut menurut kode BU); kosong untuk jenis berrule `none` atau `group`. */
  businessUnitIds: string[];
  low: boolean;
  /**
   * Hanya stiker jenis sistem Manual Book: true bila ini versi TERBARU konfigurasinya (satu-satunya yang boleh
   * diaktifkan kembali setelah dinonaktifkan). False untuk stiker biasa dan versi yang sudah digantikan.
   */
  latestManualBookVersion: boolean;
  updatedAt: string;
  /** Ada hanya pada stiker terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
  /** Ada (true) hanya bila jenis stiker ini terhapus; stiker tetap ada dan tampil dengan nama jenisnya. */
  typeDeleted?: boolean;
  /** Hanya stiker jenis Postel: id catatan Postel yang masih hidup (tautan "Buka Postel"); tanpa nama, tanpa data lain. */
  postelId?: string;
  /** Hanya stiker jenis Manual Book: id konfigurasi QR yang masih hidup (tautan "Buka Manual Book"). */
  manualBookDesignId?: string;
}

export interface ListStickersInput {
  /**
   * Bawaan = stiker hidup (aktif, nonaktif, digantikan). `active` = status aktif; `inactive` = bukan aktif (nonaktif atau
   * digantikan, sama dengan syarat Hapus). `deleted` hanya bagi `sticker: manage`; selain itu `FORBIDDEN`.
   */
  status?: ListStatusFilter;
}

export interface GetStickerInput {
  id: string;
}

export interface SaveStickerInput {
  id?: string;
  /** `updatedAt` yang dilihat penyimpan; wajib saat `id` ada (usang = galat usang, 412 lewat If-Match). */
  expectedUpdatedAt?: string;
  /** Tak dapat diubah setelah stiker dibuat. */
  typeId: string;
  name: string;
  alias: string;
  fileId: string | null;
  /**
   * Wajib saat mengubah stiker. Saat membuat: tak dikirim = memakai minimum bawaan jenisnya (`defaultMinQty`).
   */
  minQty?: number;
  /** Jenis berrule `bu`: minimal satu; jenis berrule `none`: harus kosong. */
  businessUnitIds: string[];
  /**
   * Stok awal per lokasi, hanya saat membuat stiker (tak boleh bersama `id`). Server mencatat satu entri stok masuk
   * "Stok awal" per baris dalam batch yang sama dengan pembuatan stiker; butuh `stickerstock: edit` pada SETIAP
   * lokasi (satu lokasi tanpa hak = seluruh permintaan ditolak). Satu lokasi paling banyak satu baris (keputusan
   * pemilik 2026-11-25, diperluas ke banyak lokasi 2026-11-26).
   */
  openingStocks?: OpeningStockInput[];
}

export interface OpeningStockInput {
  locationId: string;
  /** Bilangan bulat 1 sampai `STICKER_LIMITS.qtyMax`. */
  quantity: number;
  /** Kunci idempoten per baris (UUID huruf kecil): kiriman ulang oleh pelaku yang sama mengembalikan stiker yang sudah dibuat. */
  clientId: string;
}

/** Pengaturan email ringkasan harian stok stiker menipis (Konfigurasi Stiker). */
export interface StickerAlertSettings {
  enabled: boolean;
  /** Kepada (To): maks. 20 alamat email sah dan unik. */
  recipients: string[];
  /** Tembusan (CC) dan tembusan tersembunyi (BCC): aturan sama; tak boleh sama dengan alamat di daftar lain. */
  cc: string[];
  bcc: string[];
  /** Jam (0-23, WIB) paling awal ringkasan dikirim pada hari itu. */
  digestHour: number;
  /** Selang minimum antar ringkasan (hari, 1-365): 1 = tiap hari bila ada stok menipis; bawaan 1. */
  intervalDays: number;
}

/** Jenis stiker beserta minimum bawaan stiker barunya, untuk halaman Konfigurasi Stiker. */
export interface StickerSettingsTypeDto {
  id: string;
  name: string;
  systemKind: StickerSystemKind;
  /** Minimum bawaan stiker baru jenis ini (butir); 0 = tanpa peringatan. */
  defaultMinQty: number;
}

export interface StickerSettingsDto {
  alert: StickerAlertSettings;
  types: StickerSettingsTypeDto[];
  /** Versi pengaturan email ('' bila belum pernah disimpan). */
  updatedAt: string;
  /** Server punya SMTP terkonfigurasi (tanpa itu ringkasan tak terkirim). */
  smtpConfigured: boolean;
}

export interface SaveStickerSettingsInput {
  /** `updatedAt` yang dilihat penyimpan ('' bila belum pernah disimpan); usang = galat usang (412 lewat If-Match). */
  expectedUpdatedAt: string;
  alert: StickerAlertSettings;
  /** Hanya jenis yang disebut yang diubah. Opsional: web tak lagi mengirimnya (minimum bawaan diatur di form Jenis). */
  defaults?: Array<{ typeId: string; defaultMinQty: number }>;
}

export interface SetStickerStatusInput {
  id: string;
  status: ItemStatus;
}

/** Satu baris halaman Stok Stiker untuk lokasi yang diminta (tanpa gambar contoh). */
export interface StickerStockDto {
  stickerId: string;
  /** Alias bila ada, selain itu nama stiker. */
  name: string;
  typeName: string;
  /** Status jenis: jenis nonaktif menolak stok masuk (keluar, koreksi, dan opname tetap boleh). */
  typeStatus: ItemStatus;
  status: StickerStatus;
  minQty: number;
  /** Menipis menurut total SEMUA lokasi (sama dengan `StickerDto.low`), bukan hanya lokasi yang diminta. */
  low: boolean;
  /** Jumlah butir di lokasi yang diminta saja. */
  total: number;
  /** Satu entri per lokasi yang diminta (urut permintaan); 0 bila belum ada stok. */
  byLocation: { locationId: string; qty: number }[];
}

export interface ListStickerStockInput {
  locationIds: string[];
}

export interface RecordStockInput {
  locationId: string;
  stickerId: string;
  kind: 'in' | 'out';
  /** Tepat satu dari `quantity` atau `count`. */
  quantity?: number;
  count?: StockCount;
  /** Wajib untuk `out`. */
  reason: string;
}

export interface AdjustStockInput {
  locationId: string;
  stickerId: string;
  /** Bertanda, bukan 0. */
  delta: number;
  /** Wajib. */
  reason: string;
}

/** Satu baris stok opname: hitungan fisik untuk satu stiker di satu lokasi. */
export interface OpnameRowInput {
  stickerId: string;
  locationId: string;
  /** Stok tersimpan yang dilihat penghitung; berbeda dari stok sekarang = usang (seluruh permintaan ditolak). */
  expectedQty: number;
  count: StockCount;
}

export interface OpnameInput {
  /** 1..100 baris, pasangan stiker x lokasi unik. */
  rows: OpnameRowInput[];
  /** Diturunkan server dari `rows` agar router memeriksa SEMUA lokasi; isian klien diabaikan. */
  locationIds?: string[];
}

/** Satu baris entri stok batch (masuk atau keluar): tepat satu dari `quantity` atau `count`. */
export interface RecordStockBatchRow {
  stickerId: string;
  locationId: string;
  quantity?: number;
  count?: StockCount;
  /**
   * Kunci idempoten (UUID huruf kecil), dibuat klien sebelum kiriman pertama dan dipakai ulang bila Simpan ditekan lagi
   * (redesain fase 4a, K1). Kiriman ulang oleh pelaku yang sama dijawab dengan entri yang sudah tersimpan tanpa menulis
   * lagi; milik pelaku lain, sebagian baris saja, atau stiker/lokasi berbeda = `CONFLICT`. Opsional (aditif).
   */
  clientId?: string;
}

/**
 * Entri stok masuk atau keluar untuk banyak stiker x lokasi sekaligus (1..100 baris, pasangan stiker x lokasi unik).
 * Atomik: satu baris melanggar = seluruh permintaan ditolak, tak ada yang tertulis.
 */
export interface RecordStockBatchInput {
  kind: 'in' | 'out';
  /** Wajib untuk `out`; satu alasan disalin ke setiap entri. */
  reason: string;
  rows: RecordStockBatchRow[];
  /** Diturunkan server dari `rows` agar router memeriksa SEMUA lokasi; isian klien diabaikan. */
  locationIds?: string[];
}

export interface AdjustStockBatchRow {
  stickerId: string;
  locationId: string;
  /** Bertanda, bukan 0. */
  delta: number;
  /** Kunci idempoten; lihat `RecordStockBatchRow.clientId`. */
  clientId?: string;
}

/** Koreksi stok untuk banyak stiker x lokasi sekaligus (atomik, 1..100 baris, pasangan unik, alasan wajib). */
export interface AdjustStockBatchInput {
  reason: string;
  rows: AdjustStockBatchRow[];
  /** Diturunkan server dari `rows` agar router memeriksa SEMUA lokasi; isian klien diabaikan. */
  locationIds?: string[];
}

export interface StockEntryDto {
  id: string;
  stickerId: string;
  locationId: string;
  kind: StockEntryKind;
  delta: number;
  qtyAfter: number;
  count: StockCount | null;
  reason: string;
  actor: string;
  ts: string;
  /**
   * Jumlah entri yang digabung menjadi baris ini. Hanya riwayat (`stickerStock.history`) yang menggabung entri jenis
   * `serial` (stiker + lokasi + pelaku + detik yang sama: `delta` dijumlah, `qtyAfter`/`ts`/`id` dari entri terakhir);
   * selain itu selalu 1.
   */
  entryCount: number;
}

export interface StockHistoryInput {
  locationIds: string[];
  stickerId?: string;
  cursor?: string;
  /** Bawaan 50, maksimum 200. */
  limit?: number;
}

export interface StockHistoryPageDto {
  entries: StockEntryDto[];
  nextCursor: string | null;
}

export interface ItemSummaryDto {
  id: string;
  brandId: string;
  /** Nama merk (dari tabel merk). */
  brand: string;
  model: string;
  isCountryLock: boolean;
  status: ItemStatus;
  aliases: string[];
  imageCount: number;
  /** Ada minimal satu penanda instruksi stiker. */
  hasInstructions: boolean;
  /** Item tergabung ke konfigurasi QR (Manual Book) yang sudah punya minimal satu versi (stiker Manual Book). */
  hasManualBook: boolean;
  /** Item tertaut ke catatan Postel yang ada (tanpa identitas catatan; dihitung untuk semua pembaca). */
  hasPostel: boolean;
  /** Semua BU item (bukan hanya yang terlihat user), terurut menurut kode. */
  businessUnits: BusinessUnitRefDto[];
  updatedAt: string;
  /** Ada hanya pada item terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
  /** True bila merk item ini terhapus (rujukan tampil dengan nama + "Terhapus"). */
  brandDeleted?: boolean;
}

/** Manual Book sebuah item: konfigurasi QR yang menaunginya dan versi terbarunya. */
export interface ItemManualBookDto {
  designId: string;
  /** Nama Manual Book (nama konfigurasi QR). */
  name: string;
  /** Versi terbaru. */
  version: number;
  /** Status stiker versi terbaru. */
  status: StickerStatus;
}

/** Postel sebuah item: catatan yang menaunginya dan nomor Aktifnya (kondisi dihitung terhadap tanggal WIB server). */
export interface ItemPostelDto {
  id: string;
  /** Nama catatan (turunan dari tipe semua item catatan). */
  name: string;
  /** Nomor sertifikat Aktif (seq terbesar). */
  number: string;
  /** Tanggal kedaluwarsa nomor Aktif, 'YYYY-MM-DD' (WIB). */
  expiresOn: string;
  condition: PostelCondition;
  /** Sisa hari sampai `expiresOn` (negatif = sudah lewat). */
  daysLeft: number;
}

/** Stiker yang terbawa otomatis pada item (aturan `bu` dengan `appliesToAllItems`), ditampilkan di form Item. */
export interface AutomaticStickerDto {
  id: string;
  name: string;
  typeName: string;
}
export interface ItemDto extends ItemSummaryDto {
  /** Hanya dari `items.get`: stiker terbawa otomatis untuk BU item (kosong bila tak ada). */
  autoStickers?: AutomaticStickerDto[];
  /** Null bila item belum punya Manual Book berversi. */
  manualBook: ItemManualBookDto | null;
  /** Diisi hanya bila pemanggil punya `sticker: view` dan item tertaut ke catatan Postel; selain itu null. */
  postel: ItemPostelDto | null;
  stickerPhotos: ItemStickerPhotoDto[];
  /** Stiker yang dibutuhkan tanpa foto; tidak dikirim server lama. */
  stickerNeeds?: ItemStickerNeedView[];
  accessories: ItemAccessoryDto[];
  /** Id berkas galeri (sheet `files`), urut. */
  attachments: string[];
  /** Detail Markdown. */
  detail: string;
  /** Kode firmware Country Lock (daftar dinamis `cl_firmwares`); '' = belum diisi atau bukan item Country lock. */
  firmware: string;
  /** Form QC tertaut (modul Form QC); tidak ada = tanpa form. Hanya dari `items.get`/`items.save`. */
  qcFormId?: string;
  /** Nama form tertaut (tetap diisi walau form terhapus; lihat `qcFormDeleted`). */
  qcFormName?: string;
  /** Form tertaut sudah dihapus (soft delete); nama tetap tampil. */
  qcFormDeleted?: true;
  /** Tipe boleh di-inject paralel di aplikasi desktop (Multi-Device); hanya bermakna bila `isCountryLock`, selain itu false. */
  parallelInject: boolean;
  /** Item wajib foto bukti pada Catat Serial (spek 2026-11-18); `proofMin` selalu 1 bila tidak wajib. */
  proofRequired: boolean;
  /** Jumlah foto bukti minimum (1 sampai `SERIAL_PROOF_LIMITS.perEntryMax`). */
  proofMin: number;
  /** Pcs per kardus untuk Stok Ready Gudang; 0 = belum diisi. */
  boxSize: number;
  /** Jumlah nomor serial per unit: 1 (bawaan) atau 2 (tipe berpasangan). Tidak ada = 1. */
  serialCount?: 1 | 2;
  createdAt: string;
  updatedBy: string;
}

export interface SaveItemInput {
  id?: string;
  /** `updatedAt` item saat form dimuat; bila sudah berbeda, simpan ditolak (CONFLICT) agar tidak menimpa ubahan orang lain. */
  expectedUpdatedAt?: string;
  /** Id merk yang sudah ada (merk baru dibuat lewat `brands.save`, bukan dari teks). */
  brandId: string;
  model: string;
  isCountryLock: boolean;
  /**
   * Kode firmware Country Lock; harus kode firmware HIDUP milik merk itu (`cl_firmwares`) atau '' dan hanya untuk item
   * Country lock (selain itu ditolak). Tidak dikirim = tak diubah (klien lama), dan dikosongkan bila item bukan Country
   * lock atau kodenya tak berlaku bagi merk baru.
   */
  firmware?: string;
  /**
   * Form QC tertaut: tidak dikirim = tak diubah; null atau '' = dilepas; selain itu harus id form HIDUP dan aktif
   * (VALIDATION "Form QC tidak ditemukan" pada `qcFormId`). Id yang sama dengan yang sudah tersimpan selalu diterima.
   */
  qcFormId?: string | null;
  /**
   * Boleh inject paralel (Multi-Device desktop); tidak dikirim = tak diubah (klien lama), item baru = false. Selalu
   * disimpan false bila item bukan Country lock (nilai dikirim diabaikan, bukan galat).
   */
  parallelInject?: boolean;
  /** Wajib foto bukti; tidak dikirim = tak diubah (klien lama), item baru = false. */
  proofRequired?: boolean;
  /** Minimum foto (1 sampai 5); tidak dikirim = tak diubah, item baru = 1; disimpan 1 bila `proofRequired` salah. */
  proofMin?: number;
  /** Pcs per kardus (0 sampai `WAREHOUSE_BOX_LIMITS.sizeMax`); tidak dikirim = tak diubah, item baru = 0. */
  boxSize?: number;
  /** Serial per unit: 1 atau 2 (tipe berpasangan); tidak dikirim = tak diubah, item baru = 1. */
  serialCount?: 1 | 2;
  aliases: string[];
  /** Instruksi stiker; PUT utuh (daftar kosong = tanpa instruksi). */
  stickerPhotos: ItemStickerPhotoInput[];
  /** Tidak dikirim = tidak diubah; dikirim = ganti semua. */
  stickerNeeds?: ItemStickerNeedInput[];
  accessories: ItemAccessoryDto[];
  attachments: string[];
  detail: string;
  /** BU item (minimal satu, tanpa kembar). */
  businessUnitIds: string[];
}

export interface GetItemInput {
  id: string;
}

export interface SetItemStatusInput {
  id: string;
  status: ItemStatus;
}

export interface CustomerDto {
  id: string;
  name: string;
  status: ItemStatus;
  updatedAt: string;
  /** Ada hanya pada customer terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}

export interface ListCustomersInput {
  /** Bawaan = customer hidup. `deleted` hanya bagi `item: manage`; selain itu `FORBIDDEN`. */
  status?: ListStatusFilter;
}

export interface GetCustomerInput {
  id: string;
}

export interface RenameCustomerInput {
  id: string;
  name: string;
}

export interface SetCustomerStatusInput {
  id: string;
  status: ItemStatus;
}

export interface HandoverOptionCustomerDto {
  id: string;
  name: string;
}

export interface HandoverOptionsDto {
  customers: HandoverOptionCustomerDto[];
  /** Nama customer nonaktif: dipakai form untuk memberi petunjuk sebelum simpan ditolak. */
  inactiveCustomerNames: string[];
}

/** Butir checklist tingkat atas pada catatan; `checked`/`by`/`at` berasal dari centang QC. */
export interface HandoverChecklistItemDto {
  index: number;
  text: string;
  checked: boolean;
  by: string;
  at: string;
}

export interface HandoverCommentDto {
  id: string;
  quote: string;
  before: string;
  after: string;
  body: string;
  author: string;
  at: string;
  /** Kutipan tak lagi ditemukan pada catatan (catatan disunting). */
  stale: boolean;
}

export interface HandoverDto {
  id: string;
  number: string;
  locationId: string;
  customerId: string;
  customerName: string;
  note: string;
  status: HandoverStatus;
  checklist: HandoverChecklistItemDto[];
  comments: HandoverCommentDto[];
  completedAt: string;
  completedBy: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada task terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}

export interface ListHandoversInput {
  locationIds: string[];
}

export interface GetHandoverInput {
  id: string;
  locationIds: string[];
}

export interface HandoverSaveBase {
  note: string;
  customerId: string;
  status: HandoverStatus;
}

export interface SaveHandoverInput {
  id?: string;
  /** `updatedAt` task saat form dimuat; bila sudah berbeda, simpan ditolak (CONFLICT) kecuali `base` menunjukkan hanya centang/komentar yang berubah. */
  expectedUpdatedAt?: string;
  /**
   * Keadaan task saat form ubah dibuka. Bila `updatedAt` sudah berbeda tetapi catatan, customer, dan status
   * (Selesai/Dibatalkan) sama dengan `base`, perubahan di antaranya hanya centang/komentar dan simpan tidak CONFLICT.
   */
  base?: HandoverSaveBase;
  locationId: string;
  /** Nama customer; yang belum ada dibuat saat task disimpan (FC2). */
  customerName: string;
  /** Catatan Markdown; butir "- [ ]" menjadi checklist. */
  note: string;
}

export interface SaveHandoverBatchInput {
  locationId: string;
  /**
   * `clientId` (UUID huruf kecil) opsional = kunci idempoten per task: kirim ulang yang sama (antrean offline)
   * mengembalikan task yang sudah ada tanpa membuat duplikat. Bila ada pada sebagian task, dan sebagian sudah
   * tersimpan, permintaan ditolak `CONFLICT`.
   */
  tasks: Array<{ customerName: string; note: string; clientId?: string }>;
}

export interface HandoverRefInput {
  id: string;
  locationId: string;
}

export interface SetCheckInput extends HandoverRefInput {
  index: number;
  text: string;
  checked: boolean;
}

/** Hanya menyelesaikan task; task Selesai tidak dibuka kembali (lihat `handovers.reopen` untuk Dibatalkan). */
export type SetDoneInput = HandoverRefInput;

export interface AddCommentInput extends HandoverRefInput {
  /** Kutipan dari catatan; kosong = komentar umum (tanpa seleksi, tidak pernah usang). */
  quote: string;
  before: string;
  after: string;
  body: string;
  /** Kunci idempoten (UUID huruf kecil): kirim ulang yang sama mengembalikan task apa adanya tanpa komentar ganda. */
  clientId?: string;
}

// --- QR Code Label ---
/** Item yang tergabung ke satu konfigurasi QR (Manual Book); hanya item yang terlihat bagi pembaca. */
export interface QrDesignItemDto {
  id: string;
  brand: string;
  model: string;
  /** True bila item ini terhapus (soft delete): tampil bertanda "Terhapus", tak dihitung di `itemCount` mana pun. */
  deleted?: boolean;
}
export interface QrDesignDto {
  id: string;
  /** Nama Manual Book (dihasilkan dari item, boleh diedit); `''` = konfigurasi lama tanpa nama. */
  name: string;
  /** Bagian label yang menampung nama (terkunci ke nama); `''` = tidak ada. */
  namePlacement: QrNamePlacement | '';
  /** Preset asal (pembanding banner penyimpangan); `''` = tanpa preset. */
  presetId: string;
  /** Item yang tergabung dan terlihat bagi pembaca (BU), urut merk lalu tipe. */
  items: QrDesignItemDto[];
  /** Jumlah item tergabung yang tidak terlihat bagi pembaca (di luar BU-nya). */
  hiddenItemCount: number;
  /** Nomor versi stiker terbaru (0 = belum pernah melahirkan stiker). */
  stickerVersion: number;
  /** Status stiker versi terbaru; `''` bila belum ada stiker. */
  stickerStatus: StickerStatus | '';
  title: string;
  linkSource: QrLinkSource;
  /** Link efektif: URL yang diketik, atau URL berbagi PDF sumber. */
  link: string;
  documentId: string;
  documentName: string;
  subtitle: string;
  footer: string;
  logoFileId: string;
  layout: QrLayout;
  /** Gaya teks per bagian dan bingkai QR. */
  style: QrStyle;
  /** Isi tidak muat di kanvas 3 × 3 cm (dilaporkan peramban saat simpan): ekspor diblokir. */
  overflow: boolean;
  exportStatus: QrExportStatus;
  exportedAt: string;
  exportedBy: string;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada konfigurasi terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
  /** True bila preset asal (`presetId`) kini terhapus: tampil bertanda "Terhapus", tak memengaruhi perhitungan apa pun. */
  presetDeleted?: boolean;
}
/** Daftar konfigurasi QR: bawaan konfigurasi hidup; `deleted` = hanya yang terhapus, hanya bagi `qrcode: manage`. */
export interface ListQrDesignsInput {
  status?: 'live' | 'deleted';
}
export interface SaveQrDesignInput {
  id?: string;
  expectedUpdatedAt?: string;
  /** Nama Manual Book; wajib untuk konfigurasi baru. */
  name: string;
  /** Preset asal (`''` = tanpa preset); saat dibuat, penempatan nama disalin dari preset ini. */
  presetId: string;
  /**
   * Daftar item yang tergabung DI ANTARA item yang terlihat bagi penyimpan (daftar lengkapnya, bukan selisih); item
   * yang tak terlihat tetap terpasang dan tidak dikirim. Konfigurasi baru wajib minimal satu.
   */
  itemIds: string[];
  title: string;
  linkSource: QrLinkSource;
  link: string;
  documentId: string;
  subtitle: string;
  footer: string;
  logoFileId: string;
  layout: QrLayout;
  /** Kosong = pertahankan gaya yang ada (ubah) atau bawaan (buat). */
  style?: QrStyle;
  /** Hasil pengukuran tata letak di peramban; kosong = pertahankan nilai yang ada (bawaan false). */
  overflow?: boolean;
}
/** Satu konfigurasi default QR: nilai awal (semua isian kecuali sumber link) yang dipilih user saat membuat QR baru. */
export interface QrPresetDto {
  id: string;
  name: string;
  title: string;
  subtitle: string;
  footer: string;
  layout: QrLayout;
  style: QrStyle;
  /** Logo yang terpilih awal; kosong = tanpa logo. Harus bagian dari pustaka logo. */
  defaultLogoId: string;
  /** BU pemilik preset (satu preset per BU); `''` = preset lama tanpa BU (tidak ditarik otomatis). */
  buId: string;
  /** Bagian label yang menampung nama Manual Book (terkunci); `''` = preset lama tanpa penempatan. */
  namePlacement: QrNamePlacement | '';
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada preset terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}
/**
 * Masukan `qrcodes.getDefaults`: bawaan = preset hidup. `deleted` = hanya preset terhapus (pustaka logo tetap
 * dikembalikan), hanya bagi `qrcode: manage`; selain itu `FORBIDDEN`.
 */
export interface GetQrDefaultsInput {
  status?: 'live' | 'deleted';
}
/** Seluruh konfigurasi default dan pustaka logo bersama (dipilih user saat membuat/mengubah QR). */
export interface QrDefaultsDto {
  presets: QrPresetDto[];
  logoFileIds: string[];
  /** Versi pustaka logo; kosong bila belum pernah disimpan. */
  logoUpdatedAt: string;
}
export interface SaveQrPresetInput {
  id?: string;
  /** Wajib saat mengubah. */
  expectedUpdatedAt?: string;
  name: string;
  title: string;
  subtitle: string;
  footer: string;
  layout: QrLayout;
  style: QrStyle;
  defaultLogoId: string;
  /** BU pemilik (wajib, harus aktif; satu preset per BU). */
  buId: string;
  /** Bagian label yang menampung nama Manual Book. */
  namePlacement: QrNamePlacement;
}
/** Kloning preset ke BU lain: seluruh isi disalin kecuali BU dan nama. */
export interface ClonePresetInput {
  /** Preset sumber. */
  id: string;
  buId: string;
  name: string;
}
export interface SaveQrLogoLibraryInput {
  /** Wajib bila pustaka sudah pernah disimpan. */
  expectedUpdatedAt?: string;
  logoFileIds: string[];
}
export interface QrLogoLibraryDto {
  logoFileIds: string[];
  logoUpdatedAt: string;
}
/** Satu versi Manual Book sebuah konfigurasi QR (`qrcodes.versions`, terbaru dahulu). */
export interface QrVersionDto {
  stickerId: string;
  version: number;
  /** Nama stiker, `<nama Manual Book> v<n>`. */
  name: string;
  status: StickerStatus;
  /** Alasan ekspor ulang yang melahirkan versi ini ('' untuk versi pertama). */
  reason: string;
  createdAt: string;
  createdBy: string;
  /** Gambar contoh stiker (id berkas); null bila tak ada. */
  fileId: string | null;
}

export interface QrDesignRefInput {
  id: string;
}
/** Opsi item untuk pemilih di form QR: hanya item aktif yang terlihat bagi pengguna (BU). */
export interface QrItemOptionDto {
  id: string;
  brand: string;
  model: string;
  /** BU item (menentukan preset yang ditawarkan). */
  businessUnitIds: string[];
  /** Nama Manual Book tempat item sudah tergabung; `''` = belum tergabung. */
  manualBookName: string;
}
export interface ListQrItemOptionsInput {
  query?: string;
  cursor?: string;
  limit?: number;
}
export interface QrItemOptionsPageDto {
  items: QrItemOptionDto[];
  nextCursor: string | null;
}
export interface QrDocumentDto {
  id: string;
  name: string;
  link: string;
}
export interface UploadQrPdfInput {
  name: string;
  /** PDF mentah (badan permintaan). */
  bytes: Uint8Array;
  replaceDocumentId?: string;
}
/** Salin berkas Drive (link atau fileId) ke folder aplikasi sebagai PDF sumber. */
export interface CloneQrPdfInput {
  source: string;
  /** Ganti isi PDF sumber yang ada dengan berkas Drive ini (URL tetap) alih-alih membuat dokumen baru. */
  replaceDocumentId?: string;
}
/** Ekspor QR: PDF dan PNG hasil render klien sebagai bagian multipart `pdf` dan `png`. */
export interface ExportQrDesignInput {
  id: string;
  expectedUpdatedAt: string;
  pdf: Uint8Array;
  png: Uint8Array;
  /**
   * PNG kecil gambar contoh stiker (bagian multipart `preview`); wajib bila ekspor menghasilkan versi Manual Book
   * baru, diabaikan bila tidak (kosong = tidak ada).
   */
  preview: Uint8Array;
  /** Alasan perubahan label (query `reason`, maks. 500); wajib saat ekspor ulang yang menghasilkan versi baru. */
  reason: string;
}
export type QrFileKind = 'pdf' | 'png';
export interface QrFileInput {
  id: string;
  kind: QrFileKind;
}
export interface QrFileDto {
  filename: string;
  mime: string;
  bytes: Uint8Array;
  /** Versi isi (ETag): berubah tiap ekspor ulang. */
  etag: string;
}

// --- Postel (stiker 4b) ---
/** Satu nomor sertifikat sebuah catatan Postel; `role` dan `condition` dihitung (tidak disimpan). */
export interface PostelNumberDto {
  id: string;
  number: string;
  /** Tanggal kalender 'YYYY-MM-DD' (WIB); berlaku sampai akhir hari itu. */
  expiresOn: string;
  /** URL http(s) sertifikat; `''` = tanpa tautan. */
  link: string;
  /** `active` = nomor terbaru (seq terbesar), selain itu `old`. */
  role: PostelRole;
  condition: PostelCondition;
  /** Sisa hari sampai `expiresOn` menurut `today` (negatif = sudah lewat). */
  daysLeft: number;
}
/** Item yang tergabung ke satu catatan Postel; hanya item yang terlihat bagi pembaca (BU). */
export interface PostelItemDto {
  id: string;
  brand: string;
  model: string;
  /** True bila item ini terhapus (soft delete): tampil bertanda "Terhapus", tak dihitung di `itemCount`. */
  deleted?: boolean;
}
/** Lampiran catatan Postel (gambar atau PDF). */
export interface PostelAttachmentDto {
  id: string;
  mime: string;
  size: number;
  /** Nama unduhan turunan (`lampiran-<8 karakter akhir id>.<ekstensi>`). */
  filename: string;
}
/** Ringkasan satu catatan di daftar; kondisi dan sisa hari milik nomor Aktif. */
export interface PostelSummaryDto {
  id: string;
  /** Nama turunan dari tipe item-itemnya (tidak disimpan). */
  name: string;
  /** Jumlah SEMUA item catatan (termasuk yang tidak terlihat bagi pembaca). */
  itemCount: number;
  activeNumber: string;
  activeExpiresOn: string;
  condition: PostelCondition;
  daysLeft: number;
  oldNumberCount: number;
  /** SEMUA nomor catatan (Aktif dan Lama), urut `seq` menaik; bahan pencarian di klien. */
  numbers: string[];
  /** Model item yang berbeda (tanpa merk) dari SEMUA item catatan, termasuk yang tak terlihat; bahan pencarian. */
  models: string[];
  updatedAt: string;
  /** Ada hanya pada catatan terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}
export interface PostelDto {
  id: string;
  name: string;
  note: string;
  /** Urut `seq` menaik (nomor Aktif terakhir). */
  numbers: PostelNumberDto[];
  /** Item yang terlihat bagi pembaca (BU), urut merk lalu tipe. */
  items: PostelItemDto[];
  /** Jumlah SEMUA item catatan. */
  itemCount: number;
  /** Jumlah item tergabung yang tidak terlihat bagi pembaca (di luar BU-nya). */
  hiddenItemCount: number;
  attachments: PostelAttachmentDto[];
  /** Tanggal WIB server (`YYYY-MM-DD`): dasar `daysLeft` dan `condition`. */
  today: string;
  /** Ambang "segera habis" (ambang peringatan terbesar). */
  soonDays: number;
  createdAt: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada catatan terhapus (soft delete); jejak penghapusan. */
  deleted?: SoftDeleteInfo;
}
/** Daftar Postel: bawaan catatan hidup; `deleted` = hanya yang terhapus, hanya bagi `sticker: edit`. */
export interface ListPostelsInput {
  status?: 'live' | 'deleted';
}
export interface PostelListDto {
  postels: PostelSummaryDto[];
  today: string;
  soonDays: number;
}
export interface SavePostelNumberInput {
  /** Id nomor tersimpan milik catatan ini; tanpa id = nomor baru (menjadi Aktif). */
  id?: string;
  number: string;
  expiresOn: string;
  link: string;
}
/** PUT utuh: nomor, item (yang terlihat), dan lampiran diganti sesuai larik. */
/**
 * Pengaturan stiker katalog yang lahir bersama catatan Postel (hanya saat membuat; keputusan pemilik 2026-11-25: Postel
 * dibuat langsung dari form stiker). Tak dikirim = stiker bawaan (tanpa alias/gambar, minimum bawaan jenis, tanpa stok).
 */
export interface SavePostelStickerInput {
  alias?: string;
  /** Batas minimum stok; tak dikirim = minimum bawaan jenis Postel. */
  minQty?: number;
  fileId?: string | null;
  /** Stok awal per lokasi (izin `stickerstock: edit` pada tiap lokasi diperiksa server). */
  openingStocks?: OpeningStockInput[];
}

export interface SavePostelInput {
  id?: string;
  /** Wajib saat mengubah (If-Match); versi usang = konflik. */
  expectedUpdatedAt?: string;
  /** Hanya saat membuat catatan baru (tanpa `id`); ditolak saat mengubah. */
  sticker?: SavePostelStickerInput;
  note: string;
  itemIds: string[];
  numbers: SavePostelNumberInput[];
  attachmentIds: string[];
}
export interface GetPostelInput {
  id: string;
}
export interface RemovePostelInput {
  id: string;
}
export interface PostelItemOptionDto {
  id: string;
  brand: string;
  model: string;
  /** Nomor Aktif catatan Postel pemilik item; `''` = item belum tertaut ke Postel. */
  postelNumber: string;
}
export interface ListPostelItemOptionsInput {
  query?: string;
  cursor?: string;
  limit?: number;
}
export interface PostelItemOptionsPageDto {
  items: PostelItemOptionDto[];
  nextCursor: string | null;
}

/** Unggah lampiran Postel: byte mentah sebagai badan, MIME sebagai Content-Type (gambar atau PDF). */
export interface UploadPostelFileInput {
  mime: string;
  bytes: Uint8Array;
}
export interface GetPostelFileInput {
  id: string;
}
export interface PostelFileContentDto {
  id: string;
  mime: string;
  bytes: Uint8Array;
  /** Nama unduhan (`lampiran-<8 karakter akhir id>.<ekstensi>`). */
  filename: string;
}

// --- Keluar Gudang (grup serialWarehouse) ---
export interface WarehouseItemOptionDto {
  id: string;
  label: string;
  brandName: string;
  model: string;
  /** BU item yang termasuk BU ber-`serialwh: edit` pemanggil. */
  buIds: string[];
  proofRequired: boolean;
  proofMin: number;
  /** Pcs per kardus dari master Item (0 = belum diisi). */
  boxSize: number;
  /** Nomor per unit (`items.serial_count`): 2 = item berpasangan; tiada = 1. */
  serialCount?: 1 | 2;
  /** Item tertaut ke Form QC hidup aktif (peringatan di Catat Serial Gudang agar tim QC melengkapi form). */
  hasQcForm?: boolean;
}
export interface ListWarehouseItemOptionsInput {
  query?: string;
  buId?: string;
  ids?: string[];
  cursor?: string;
  limit?: number;
}
export interface WarehouseItemOptionsPageDto {
  items: WarehouseItemOptionDto[];
  nextCursor: string | null;
}
export interface WarehouseOptionsDto {
  /** Lokasi aktif hidup. */
  locations: { id: string; name: string }[];
  /** Customer aktif hidup. */
  customers: { id: string; name: string }[];
  inactiveCustomerNames: string[];
}
/** Pengeluaran SELESAI yang memuat serial ini. */
export interface WarehouseDispatchRefDto {
  /** Hanya bila BU SO terbaca pemanggil (`serialwh: view`); lintas BU tak terbaca = tak ada. */
  orderId?: string;
  /** Hanya bila BU SO terbaca pemanggil. */
  orderNumber?: string;
  /** Hanya bila BU SO terbaca pemanggil (BU tak terbaca tak pernah sama dengan BU pengguna). */
  buId?: string;
  buCode: string;
  dispatchedOn: string;
}
/** Pengungkapan minimal lintas BU: tanpa catatan, riwayat, pelaku, atau foto. */
export interface WarehouseSerialDto {
  id: string;
  serial: string;
  /** Nomor ke-2 unit berpasangan; tiada pada unit bernomor satu. */
  serial2?: string;
  itemId: string;
  itemLabel: string;
  buId: string;
  buCode: string;
  buName?: string;
  locationId: string;
  locationName: string;
  testDate: string;
  status: SerialStatus;
  custody: SerialCustody;
  whCreated: boolean;
  needsProof: boolean;
  /** Ada pengeluaran SELESAI serial ini di BU MANA PUN (dihitung server; sumber lencana "Tercatat WH"). */
  recorded: boolean;
  /** Nomor riwayat pengeluaran selesai yang mencatat serial ini pada BU terbaca pemanggil. */
  recordedNumbers?: string[];
  /** Sama dengan `recordedNumbers`, plus id riwayat (untuk tautan ke halaman detail). */
  recordedDispatches?: { id: string; number: string }[];
  /** Maks. 20 terbaru untuk BU terbaca (lengkap) + maks. 20 untuk BU tak terbaca (hanya `buCode` dan `dispatchedOn`). */
  dispatches: WarehouseDispatchRefDto[];
  /** Hanya bila input `orderId` dikirim: serial sudah ada di SO itu (pengeluaran pending atau selesai). */
  inOrder?: boolean;
}
export interface ListWarehouseSerialsInput {
  itemId: string;
  buIds?: string[];
  locationId?: string;
  testDate?: string;
  query?: string;
  hideRecordedBuId?: string;
  /**
   * Arti `hideRecordedBuId`: `order` (bawaan) = sembunyikan serial yang sudah punya pengeluaran SO selesai di BU itu;
   * `ready` = sembunyikan serial yang punya catatan WH selesai mana pun (mode apa pun, BU mana pun).
   */
  forMode?: WarehouseSubmitMode;
  cursor?: string;
  limit?: number;
}
export interface WarehouseSerialsPageDto {
  items: WarehouseSerialDto[];
  nextCursor: string | null;
}
/** Gabungan `serials` + `ids` maks. 200. */
export interface WarehouseLookupInput {
  serials?: string[];
  ids?: string[];
  orderId?: string;
}
export interface WarehouseLookupOutput {
  found: WarehouseSerialDto[];
}
export interface WarehouseOrderOptionDto {
  id: string;
  number: string;
  buId: string;
  buCode: string;
  buName?: string;
  customerId: string;
  customerName: string;
  lastDispatchedOn: string;
  /**
   * Lokasi SO: lokasi bersama semua task hidup (bukan Dibatalkan) yang tertaut ke SO, hanya bila semuanya satu lokasi
   * DAN lokasi itu terbaca pemanggil. Tanpa tautan, lokasi berbeda-beda, atau tak terbaca = tidak diisi.
   */
  locationId?: string;
}
export interface ListWarehouseOrderOptionsInput {
  query?: string;
  buId?: string;
  ids?: string[];
  cursor?: string;
  limit?: number;
}
export interface WarehouseOrderOptionsPageDto {
  items: WarehouseOrderOptionDto[];
  nextCursor: string | null;
}
export interface WarehouseSubmitHeader {
  /**
   * `note` (satu-satunya yang ditawarkan web sejak 2026-11-28) = catatan saja: sama dengan `ready` (tanpa `orderId`,
   * `orderNumber`/`customerName` kosong, `boxStart` dan `boxSize` wajib bersama) tetapi `handoverIds` boleh terisi, `note`
   * berisi Markdown (maks. 5.000 karakter), dan serial yang sama boleh dicatat ulang di catatan lain (tak masuk stok ready).
   * `order` (bawaan bila tiada) = Penjualan; `ready` = catat ready tanpa SO: `orderId` harus tiada, `orderNumber` dan
   * `customerName` kosong (`''`), `handoverIds` kosong (`[]`); selain itu `VALIDATION`. `buId` wajib (BU `serialwh: edit`).
   * Penjualan boleh TANPA No SO (`orderNumber: ''`, tanpa `orderId`): tidak membuat catatan SO, customer opsional
   * (hanya dicatat pada pengeluaran), tautan task boleh terisi. Dengan No SO, customer tetap wajib.
   */
  mode?: WarehouseSubmitMode;
  dispatchedOn: string;
  orderId?: string;
  orderNumber: string;
  buId: string;
  customerName: string;
  itemId: string;
  note: string;
  handoverIds: string[];
  total: number;
  chunkSize: number;
  /** Mode ready dan note: nomor kardus pertama dan pcs per kardus (wajib bersama); ditolak pada mode `order`. */
  boxStart?: number;
  boxSize?: number;
  /** Lokasi dialog konfirmasi (dipakai memotong stok stiker yang belum tertempel pada serial yang sudah ada). */
  locationId?: string;
  /** Checklist stiker dari dialog konfirmasi; tiada = perilaku bawaan (stiker bawaan untuk serial baru saja). */
  stickers?: SerialStickerPick[];
}
/**
 * Satu baris = satu UNIT. `serial2` (opsional) = nomor ke-2 unit berpasangan: wajib pada unit BARU dari item pair
 * (`items.serial_count` 2), ditolak bila item bernomor satu; pada unit yang sudah ada diabaikan (nomor dari server).
 */
export type WarehouseSubmitRow =
  | { kind: 'existing'; serialId: string; serial: string; serial2?: string }
  | {
      kind: 'new';
      clientId: string;
      serial: string;
      serial2?: string;
      locationId: string;
      testDate: string;
    };
export interface ReadyStockSerialDto {
  id: string;
  serial: string;
  boxId: string;
  boxNumber: number;
  capacity: number;
  recordedOn: string;
  /** Sedang di pengeluaran Penjualan yang belum selesai. */
  processing: boolean;
  /** Nilai mentah `serials.status` dan `serials.custody`; hanya `good` di `qc` yang boleh dipilih. */
  status: string;
  custody: string;
}
export interface ReadyStockBoxDto {
  id: string;
  number: number;
  capacity: number;
  remaining: number;
  kind: 'full' | 'loose';
  itemId: string;
  itemLabel: string;
  /** BU pemilik kardus (kode dan nama untuk tampilan; BU terhapus tetap terbaca). */
  buId: string;
  buCode: string;
  buName: string;
  serials: ReadyStockSerialDto[];
}
export interface ListReadyStockInput {
  buIds?: string[];
  itemIds?: string[];
  query?: string;
  cursor?: string;
  limit?: number;
  /** Bila diisi, `picked` memuat id serial pilihan otomatis (kardus penuh dulu) atas seluruh stok terfilter. */
  pickCount?: number;
}
export interface ReadyStockPageDto {
  boxes: ReadyStockBoxDto[];
  nextCursor: string | null;
  totals: { units: number; fullBoxes: number; looseBoxes: number; maxBoxNumber: number };
  /** Tipe yang ada di stok terbaca (BU terbaca, diiris `buIds`, tidak diiris `itemIds`), urut label: bahan filter Tipe. */
  itemFacets: { id: string; label: string }[];
  picked?: string[];
}
export interface WarehouseSubmitInput {
  clientId: string;
  chunkIndex: number;
  header: WarehouseSubmitHeader;
  rows: WarehouseSubmitRow[];
}
/** Baris yang dilewati pada pengeluaran (alasan generik per kategori; tanpa data lintas BU). */
export interface WarehouseSkippedRowDto {
  serial: string;
  reason: string;
}
export interface WarehouseSubmitOutput {
  dispatchId: string;
  /** Tiada pada pencatatan ready (tanpa SO). */
  orderId?: string;
  /** Tiada pada pencatatan ready (tanpa SO). */
  orderNumber?: string;
  status: WarehouseDispatchStatus;
  chunksReceived: number;
  chunkCount: number;
  /** Serial baru pada potongan ini (0 pada kiriman ulang). */
  created: number;
  /** Baris potongan ini yang dilewati (kiriman ulang potongan yang sama mengembalikan daftar yang sama). */
  skipped: WarehouseSkippedRowDto[];
  /** Hanya bila `status` = `done`: SN yang BERHASIL masuk, urut `seq`, untuk clipboard. */
  serials?: string[];
  /** Sejajar dengan `serials` (nomor ke-2 tiap unit, `''` bila bernomor satu); hanya bila ada unit berpasangan. */
  serials2?: string[];
  /** Hanya bila `status` = `done`: gabungan baris dilewati dari semua potongan pengeluaran. */
  skippedTotal?: WarehouseSkippedRowDto[];
}
export interface WarehouseOrderSummaryDto {
  id: string;
  number: string;
  buId: string;
  buCode: string;
  buName?: string;
  customerId: string;
  customerName: string;
  dispatchCount: number;
  serialCount: number;
  lastDispatchedOn: string;
  hasPending: boolean;
  handoverCount: number;
  createdAt: string;
  updatedAt: string;
}
export interface ListWarehouseOrdersInput {
  query?: string;
  customerIds?: string[];
  buIds?: string[];
  from?: string;
  to?: string;
  status?: 'pending' | 'done';
  cursor?: string;
  limit?: number;
}
export interface WarehouseOrdersPageDto {
  items: WarehouseOrderSummaryDto[];
  nextCursor: string | null;
}
export interface WarehouseDispatchDto {
  id: string;
  /** Nomor riwayat `OUT|RS/<kode BU>/<YYMM>-<urutan>`. */
  number: string;
  itemId: string;
  itemLabel: string;
  dispatchedOn: string;
  note: string;
  mode: WarehouseDispatchMode;
  status: WarehouseDispatchStatus;
  serialTotal: number;
  chunkCount: number;
  chunksReceived: number;
  createdCount: number;
  createdBy: string;
  createdAt: string;
  completedAt: string;
  cancelledAt: string;
}
export interface WarehouseLinkedHandoverDto {
  id: string;
  number: string;
  status: HandoverStatus;
  customerName: string;
  createdAt: string;
  /** `false` = hanya nomor, tanpa tautan. */
  readable: boolean;
}
export interface WarehouseOrderDto extends WarehouseOrderSummaryDto {
  createdBy: string;
  dispatches: WarehouseDispatchDto[];
  handovers: WarehouseLinkedHandoverDto[];
  /** `serialwh: edit` pada BU SO. */
  canEdit: boolean;
}
/** Pencatatan ready (tanpa SO): satu pengeluaran `mode ready`. */
export interface WarehouseReadyDto extends WarehouseDispatchDto {
  buId: string;
  buCode: string;
  /** Hanya bila BU itu terbaca pemanggil (selalu terbaca di rute ini). */
  buName?: string;
  /** `serialwh: edit` pada BU pencatatan. */
  canEdit: boolean;
}
export interface ListWarehouseReadyInput {
  buIds?: string[];
  from?: string;
  to?: string;
  status?: WarehouseDispatchStatus;
  cursor?: string;
  limit?: number;
}
export interface WarehouseReadyPageDto {
  items: WarehouseReadyDto[];
  nextCursor: string | null;
}
/** Satu pengeluaran Gudang pada riwayat gabungan: Penjualan (`order`, punya SO) atau Ready Stock (`ready`, tanpa SO). */
export interface WarehouseDispatchListItemDto {
  id: string;
  /** Nomor riwayat `OUT|RS|WH/<kode BU>/<YYMM>-<urutan>` (WH = catatan). */
  number: string;
  kind: WarehouseDispatchKind;
  /** Kosong pada Ready Stock dan pada Penjualan tanpa No SO. */
  orderId: string;
  orderNumber: string;
  buId: string;
  buCode: string;
  buName?: string;
  customerId: string;
  customerName: string;
  itemId: string;
  /** Tipe (merk dan model) barang. */
  itemLabel: string;
  /** Serial yang sudah tercatat pada pengeluaran ini. */
  serialCount: number;
  dispatchedOn: string;
  status: WarehouseDispatchStatus;
  /** Task Serah Terima tertaut pada SO (kosong pada Ready Stock). */
  handovers: WarehouseLinkedHandoverDto[];
  createdBy: string;
  createdAt: string;
}
export interface WarehouseDispatchDetailDto extends WarehouseDispatchListItemDto {
  note: string;
  completedAt: string;
  cancelledAt: string;
  chunkCount: number;
  chunksReceived: number;
  createdCount: number;
  /** Nomor kardus awal dan isi per kardus (mode `note`). */
  boxStart?: number;
  boxSize?: number;
  /** `serialwh: edit` pada BU pengeluaran. */
  canEdit: boolean;
}
export interface UpdateWarehouseDispatchInput {
  id: string;
  dispatchedOn: string;
  buId: string;
  boxStart: number;
  boxSize: number;
  note: string;
  handoverIds: string[];
}
export interface ListWarehouseDispatchesInput {
  /** Cari nomor riwayat, No SO, atau nama customer. */
  query?: string;
  kind?: WarehouseDispatchKind;
  customerIds?: string[];
  /** Tipe (Item) pengeluaran; jamak, hanya menyempit. */
  itemIds?: string[];
  buIds?: string[];
  from?: string;
  to?: string;
  status?: WarehouseDispatchStatus;
  cursor?: string;
  limit?: number;
}
export interface WarehouseDispatchesPageDto {
  items: WarehouseDispatchListItemDto[];
  nextCursor: string | null;
}
export interface GetWarehouseDispatchInput {
  id: string;
}
export interface GetWarehouseReadyInput {
  id: string;
}
export interface GetWarehouseOrderInput {
  id: string;
}
export interface ListWarehouseDispatchSerialsInput {
  id: string;
  cursor?: string;
  limit?: number;
}
export interface WarehouseDispatchSerialDto {
  /** Kardus (hanya pencatatan ready): id, nomor, kapasitas, dan isi kardus pada pencatatan ini. */
  boxId?: string;
  boxNumber?: number;
  capacity?: number;
  boxCount?: number;
  seq: number;
  serialId: string;
  serial: string;
  /** Nomor ke-2 unit berpasangan; tiada pada unit bernomor satu. */
  serial2?: string;
  createdNew: boolean;
  deleted: boolean;
}
export interface WarehouseDispatchSerialsPageDto {
  items: WarehouseDispatchSerialDto[];
  nextCursor: string | null;
}
export interface WarehouseCopyTextInput {
  id: string;
}
export interface WarehouseCopyTextOutput {
  text: string;
  count: number;
}
export interface ListWarehouseHandoverCandidatesInput {
  customerId?: string;
  customerName?: string;
  query?: string;
  /** Diterima demi klien lama; tidak berpengaruh lagi (Selesai selalu tampil, Dibatalkan selalu disembunyikan). */
  includeFinished?: boolean;
  /** Lokasi task; di luar lokasi terbaca pemanggil = daftar kosong. Tanpa ini = semua lokasi terbaca. */
  locationId?: string;
  orderId?: string;
  itemId?: string;
  cursor?: string;
  limit?: number;
}
export interface WarehouseHandoverCandidateDto {
  id: string;
  number: string;
  createdAt: string;
  preview: string;
  status: HandoverStatus;
  linked: boolean;
  mentionsItem: boolean;
  /** Catatan penuh dan checklist (untuk render hanya-baca dengan centang). */
  note: string;
  checklist: HandoverChecklistItemDto[];
  /** Teks polos baris catatan yang menyebut Item terpilih (`itemId`); kosong bila `itemId` tiada. */
  matchedLines: string[];
  /** Teks polos baris yang menyebut Item LAIN dan tidak menyebut Item terpilih (maks. 10); kosong bila `itemId` tiada. */
  mismatchLines: string[];
}
export interface WarehouseHandoverCandidatesDto {
  /** Tertaut ke `orderId` (terbaca), selalu di depan. */
  linked: WarehouseHandoverCandidateDto[];
  items: WarehouseHandoverCandidateDto[];
  nextCursor: string | null;
}
export interface SetWarehouseOrderLinksInput {
  id: string;
  expectedUpdatedAt: string;
  handoverIds: string[];
}
export interface ItemDetectionDto extends ItemDetection {
  label: string;
}
export interface WarehouseHandoverContextInput {
  handoverId: string;
}
/** Penjualan tanpa No SO yang menaut task ini (hanya baca; tidak dapat diubah dari sisi task). */
export interface WarehouseTaskSaleDto {
  /** Id pengeluaran. */
  dispatchId: string;
  /** Nomor riwayat `OUT/<kode BU>/<YYMM>-<urutan>`. */
  number: string;
  /** Label tampil: `Penjualan <tanggal keluar> <nomor riwayat>`. */
  label: string;
  dispatchedOn: string;
  /** `pending` atau `done` (yang dibatalkan tidak tampil). */
  status: WarehouseDispatchStatus;
  buId: string;
  buCode: string;
  buName?: string;
  /** Selalu kosong: tak ada catatan SO. */
  orderId: string;
}
export interface WarehouseHandoverContextDto {
  handover: {
    id: string;
    number: string;
    customerId: string;
    customerName: string;
    status: HandoverStatus;
  };
  /** SO tertaut task ini pada BU ber-`serialwh: edit`. */
  orders: WarehouseOrderOptionDto[];
  /** Penjualan tanpa No SO tertaut task ini (BU ber-`serialwh: edit`, tidak dibatalkan), terbaru dulu. */
  sales: WarehouseTaskSaleDto[];
  /** Item hidup aktif pada BU ber-`serialwh: edit`. */
  detected: ItemDetectionDto[];
}
/** Katalog nama Item untuk saran editor (5.15). */
export interface ItemNameOptionDto {
  id: string;
  brandName: string;
  model: string;
}
/** Maks. 5000; `truncated` bila lebih. */
export interface ItemNameOptionsDto {
  items: ItemNameOptionDto[];
  truncated: boolean;
}

// --- Country Lock: berkas draf bundel (fase 1; spek 2026-11-28-country-lock-sync-bundel-design.md §5.2) ---------------

/** Satu berkas draf Country Lock (teks atau biner); ukuran/hash/penulis dari revisi terbaru. */
/** Folder tersimpan di satu area; folder tetap ada walau tak berisi berkas. */
export interface ClFolderDto {
  id: string;
  area: ClArea;
  path: string;
  updatedAt: string;
}

export interface CreateClFolderInput {
  area: ClArea;
  path: string;
}

export interface ClFileDto {
  id: string;
  path: string;
  role: ClFileRole;
  kind: 'text' | 'binary';
  /** Nomor revisi terbaru. */
  headRev: number;
  size: number;
  sha256: string;
  /** ISO UTC; dasar `If-Match`/ETag penyimpanan. */
  updatedAt: string;
  /** Penulis revisi terbaru. */
  updatedBy: string;
  /** Berkas sudah dihapus (riwayatnya tetap). */
  removed: boolean;
  /**
   * Hanya berkas peran `router` (dan tak terhapus): firmware yang skripnya merujuk `/temp/<jalur berkas>`, tiap
   * entri `<Merk> / <kode>` (urut abjad; kosong = tak dirujuk skrip mana pun). Tidak ada untuk berkas lain.
   */
  usedBy?: string[];
}

export interface ClRevisionDto {
  seq: number;
  sha256: string;
  size: number;
  message: string;
  author: string;
  createdAt: string;
}

/** Berkas beserta isi teks terbaru (`null` untuk biner). */
export interface ClFileDetailDto extends ClFileDto {
  text: string | null;
}

export interface ClRevisionDetailDto extends ClRevisionDto {
  text: string | null;
}

export interface GetClFileInput {
  id: string;
}

export interface SaveClFileInput {
  path: string;
  role: ClFileRole;
  text: string;
  message?: string;
  /** Revisi terbaru yang dilihat editor; WAJIB untuk berkas yang sudah ada, kosong untuk berkas baru. */
  baseSeq?: number;
  /** `updatedAt` berkas yang dilihat editor (header `If-Match`); kosong untuk berkas baru. */
  expectedUpdatedAt?: string;
}

export type RemoveClFileInput = GetClFileInput;
export type ListClFileHistoryInput = GetClFileInput;

/** `seq` ikut jalur URL (`/revisions/{seq}`), jadi berupa teks angka. */
export interface GetClRevisionInput {
  id: string;
  seq: string;
}

export interface RevertClFileInput {
  id: string;
  /** Revisi lama yang isinya dijadikan revisi BARU. */
  seq: number;
  /** Revisi terbaru yang dilihat pemanggil; WAJIB. Tak sama dengan revisi terbaru sekarang = 412 (basi). */
  baseSeq: number;
  /** `updatedAt` berkas yang dilihat pemanggil (header `If-Match`); bila ada dan tak sama = 412. */
  expectedUpdatedAt?: string;
  message?: string;
}

/** Membuka sesi unggah biner bertahap (peran `router` saja). */
export interface StartClUploadInput {
  path: string;
  role: 'router';
  size: number;
  /** 64 heksadesimal huruf kecil. */
  sha256: string;
  /** Berkas yang akan diganti (Timpa, "Ganti berkas"): selesai ditolak bila ia dipindah atau dihapus. */
  replaceFileId?: string;
  /**
   * Revisi terbaru yang dilihat pengunggah; `0` = berkas BARU (tidak boleh menimpa yang sudah ada). Revisi lain yang
   * masuk sesudahnya membuat penyelesaian basi. Isi yang sama dengan revisi terbaru selalu diterima.
   */
  baseSeq?: number;
}

export interface ClUploadSessionDto {
  uploadId: string;
  /** Ukuran potongan yang harus dikirim klien (potongan terakhir boleh lebih kecil). */
  chunkBytes: number;
}

/** `idx` ikut jalur URL (`/chunks/{idx}`), jadi berupa teks angka. */
export interface ChunkClUploadInput {
  id: string;
  idx: string;
  bytes: Uint8Array;
}

export interface FinishClUploadInput {
  id: string;
}

/** Satu firmware Country Lock (daftar dinamis, spek §5.2); `inUseCount` = item hidup yang memakainya. */
export interface ClFirmwareDto {
  id: string;
  /** Id Merk pemilik firmware (`brands.id`). */
  brandId: string;
  /** Nama Merk saat ini; kosong bila `unmapped`. */
  brandName: string;
  code: string;
  label: string;
  /** Jalur berkas skrip (role `script`) di draf; `null` = belum punya skrip. */
  scriptPath: string | null;
  sort: number;
  inUseCount: number;
  updatedAt: string;
  /** Nilai Merk tersimpan bukan id Merk hidup (data lama yang belum terpetakan): tampil "Merk belum dipetakan". */
  unmapped?: boolean;
}

export interface ClFirmwareOptionDto {
  code: string;
  label: string;
}

/** Salah satu wajib: `brandId` menang; `brand` (klien lama) diterjemahkan lewat kunci Merk. */
export interface ListClFirmwareOptionsInput {
  brand?: ClDriver;
  brandId?: string;
}

export interface SaveClFirmwareInput {
  /** Tanpa `id` = firmware baru. */
  id?: string;
  brandId: string;
  code: string;
  label: string;
  scriptPath: string | null;
  /** Diabaikan server (firmware urut menurut label); masih diterima dari klien lama. */
  sort?: number;
  expectedUpdatedAt?: string;
}

/** Pilihan Merk (hanya Merk hidup) untuk form admin Country Lock. */
export interface ClBrandOptionDto {
  id: string;
  name: string;
  status: 'active' | 'inactive';
}

export interface ListClBrandOptionsInput {
  query?: string;
  /** Maks. 20 id: hanya meresolusi nama nilai terpilih (`query`/`cursor`/`limit` diabaikan). */
  ids?: string[];
  cursor?: string;
  /** 1-100, bawaan 50. */
  limit?: number;
}

export interface ListClBrandOptionsOutput {
  items: ClBrandOptionDto[];
  next: string | null;
}

export interface RemoveClFirmwareInput {
  id: string;
}

/** Firmware dalam foto bundel (tanpa id/urutan: mengikuti manifest skema 2). */
export interface ClBundleFirmwareDto {
  /** Id Merk (`brands.id`) yang tersimpan di manifest. */
  brandId: string;
  /** Nama Merk saat ini, diselesaikan server saat dibaca (bukan bagian manifest); kosong bila Merk sudah terhapus. */
  brandName: string;
  code: string;
  label: string;
  scriptPath: string | null;
}

/** Hasil validasi draf: berkas hidup, firmware, temuan, hash kandidat bundel, dan apakah berbeda dari bundel terbit terakhir. */
export interface ClDraftDto {
  files: ClFileDto[];
  firmwares: ClFirmwareDto[];
  issues: ClIssue[];
  /** Cara inject tiap skrip yang dipakai firmware (kunci `pathKey` jalur skrip; lihat `scriptDriversOf`). */
  scriptDrivers?: Record<string, ClDriver[]>;
  computerHash: string;
  routerHash: string;
  /** Berbeda dari bundel terbit terakhir (belum ada bundel = true). */
  changed: boolean;
}

export interface ClBundleDto {
  number: number;
  computerHash: string;
  routerHash: string;
  minApp: string;
  note: string;
  publishedBy: string;
  createdAt: string;
  /** Nomor bundel asal bila ini hasil mengaktifkan ulang bundel lama. */
  sourceNumber: number | null;
  fileCount: number;
}

export interface ClBundleDetailDto extends ClBundleDto {
  /** `fileId` = identitas berkas draf saat bundel terbit; tak ada bila tak diketahui (bundel lama). */
  files: { path: string; role: ClFileRole; sha256: string; size: number; fileId?: string }[];
  firmwares: ClBundleFirmwareDto[];
}

export interface PublishClBundleInput {
  note: string;
}

/** `number` ikut jalur URL, jadi berupa teks angka bulat positif. */
export interface GetClBundleInput {
  number: string;
}

export interface ReactivateClBundleInput {
  number: string;
  note: string;
}

/**
 * Impor sekali pakai dari `config.QC` dan folder skrip lama (diparse di web). Seluruh JSON permintaan dibatasi
 * `CL_IMPORT_MAX_JSON_BYTES`; impor lebih besar dipecah klien ke beberapa panggilan (idempoten: berkas yang sudah ada dilewati).
 */
export interface ImportClInput {
  /** Pengaturan skema 2: tiap `profiles[].brandId` harus Merk hidup. */
  settings: ClSettings;
  /** `brandId` = id Merk (hidup) pemilik skrip. */
  scripts: { path: string; text: string; brandId: string }[];
  firmwares: { brandId: string; code: string; label: string; scriptPath: string | null }[];
}

export interface ImportClResult {
  filesCreated: number;
  /** Berkas yang tidak dibuat (sudah ada: isinya sama, atau berbeda dan dilaporkan di `issues`). */
  filesSkipped: number;
  /** Firmware yang `scriptPath`-nya baru dikaitkan pada panggilan ini. */
  firmwaresLinked: number;
  issues: ClIssue[];
}

export interface ApiContract {
  'auth.me': { input: null; output: MeDto };
  /** Permintaan akses yang menunggu (spek 2026-12-26 §4). `user` (isi awal persetujuan) hanya bagi `access: manage`. */
  'access.requests.list': { input: null; output: AccessRequestListDto };
  'access.requests.approve': { input: ApproveAccessRequestInput; output: UserDto };
  'access.requests.reject': { input: GetUserInput; output: { id: string } };
  'access.users.list': { input: ListUsersInput | null; output: UserDto[] };
  /** Pengguna terhapus hanya bagi `access: manage`; selain itu `NOT_FOUND`. */
  'access.users.get': { input: GetUserInput; output: UserDto };
  'access.users.save': { input: SaveUserInput; output: UserDto };
  'access.users.setStatus': { input: SetUserStatusInput; output: UserDto };
  /** Batch atomik (maks. `BATCH_MAX` id): satu gagal = tidak ada yang berubah; akun pemanggil di dalamnya menolak seluruhnya. */
  'access.users.setStatusBatch': { input: StatusBatchInput; output: BatchResult<UserDto> };
  /** Hapus lunak: hanya pengguna Nonaktif, bukan akun sendiri/super admin; hapus ulang = sukses tanpa audit. */
  'access.users.remove': { input: GetUserInput; output: RemoveResult };
  'access.users.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  /** Pulihkan: kembali Nonaktif. */
  'access.users.restore': { input: GetUserInput; output: UserDto };
  'access.users.restoreBatch': { input: IdBatchInput; output: BatchResult<UserDto> };
  'access.roles.list': { input: ListRolesInput | null; output: RoleDto[] };
  /** Role terhapus hanya bagi `access: manage`; selain itu `NOT_FOUND`. */
  'access.roles.get': { input: GetRoleInput; output: RoleDto };
  'access.roles.save': { input: SaveRoleInput; output: RoleDto };
  /** Sejak soft delete: hapus LUNAK (bentuk keluaran tetap). Role hanya bila tak dipakai pengguna hidup. */
  'access.roles.delete': { input: DeleteRoleInput; output: { id: string } };
  'access.roles.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'access.roles.restore': { input: GetRoleInput; output: RoleDto };
  'access.roles.restoreBatch': { input: IdBatchInput; output: BatchResult<RoleDto> };
  'access.audit.list': { input: ListAuditPageInput; output: AuditCursorPageDto };
  /** Riwayat aktivitas satu record (nama field saja); tak terbaca = `NOT_FOUND` seragam. */
  'activity.list': { input: ListActivityInput; output: ActivityPageDto };
  'access.locations.list': { input: ListLocationsInput | null; output: LocationDto[] };
  /** Lokasi terhapus hanya bagi `access: manage`; selain itu `NOT_FOUND`. */
  'access.locations.get': { input: GetLocationInput; output: LocationDto };
  'access.locations.save': { input: SaveLocationInput; output: LocationDto };
  'access.locations.setStatus': { input: SetLocationStatusInput; output: LocationDto };
  'access.locations.setStatusBatch': { input: StatusBatchInput; output: BatchResult<LocationDto> };
  'access.locations.remove': { input: GetLocationInput; output: RemoveResult };
  'access.locations.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'access.locations.restore': { input: GetLocationInput; output: LocationDto };
  'access.locations.restoreBatch': { input: IdBatchInput; output: BatchResult<LocationDto> };
  'access.businessUnits.list': { input: ListBusinessUnitsInput | null; output: BusinessUnitDto[] };
  /** BU terhapus hanya bagi `access: manage`; selain itu `NOT_FOUND`. */
  'access.businessUnits.get': { input: GetBusinessUnitInput; output: BusinessUnitDto };
  'access.businessUnits.save': { input: SaveBusinessUnitInput; output: BusinessUnitDto };
  'access.businessUnits.setStatus': { input: SetBusinessUnitStatusInput; output: BusinessUnitDto };
  'access.businessUnits.setStatusBatch': {
    input: StatusBatchInput;
    output: BatchResult<BusinessUnitDto>;
  };
  'access.businessUnits.remove': { input: GetBusinessUnitInput; output: RemoveResult };
  'access.businessUnits.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'access.businessUnits.restore': { input: GetBusinessUnitInput; output: BusinessUnitDto };
  'access.businessUnits.restoreBatch': {
    input: IdBatchInput;
    output: BatchResult<BusinessUnitDto>;
  };
  /** Daftar BU ringkas untuk pemilih; izin `item: view` (user tanpa `access: view`). BU terhapus ikut, bertanda `deleted`. */
  'businessUnits.options': { input: null; output: BusinessUnitOptionDto[] };
  'files.upload': { input: UploadFileInput; output: FileDto };
  'files.get': { input: GetFileInput; output: FileContentDto };
  'stickerGuides.list': { input: ListStickerGuidesInput; output: StickerGuidePageDto };
  'stickerGuides.upload': { input: UploadStickerGuideInput; output: StickerGuideDto };
  'stickerGuides.rename': { input: RenameStickerGuideInput; output: StickerGuideDto };
  'stickerGuides.remove': { input: RemoveStickerGuideInput; output: { id: string } };
  'stickerGuides.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'stickerGuides.thumbnail': { input: GetStickerGuideThumbInput; output: FileContentDto };
  'stickerGuides.usages': { input: ListGuideUsagesInput; output: GuideUsageDto[] };
  'qcForms.itemOptions': { input: ListQcFormItemOptionsInput; output: QcFormItemOptionsPageDto };
  'qcForms.versions': { input: ListQcFormVersionsInput; output: QcFormVersionListDto };
  'qcForms.list': { input: ListQcFormsInput | null; output: QcFormListDto };
  'qcForms.get': { input: GetQcFormInput; output: QcFormDto };
  'qcForms.save': { input: SaveQcFormInput; output: QcFormDto };
  'qcForms.setStatus': { input: SetQcFormStatusInput; output: QcFormDto };
  'qcForms.remove': { input: GetQcFormInput; output: RemoveResult };
  'qcForms.restore': { input: GetQcFormInput; output: QcFormDto };
  'brands.list': { input: ListBrandsInput | null; output: BrandDto[] };
  /** Merk terhapus hanya bagi `item: manage`; selain itu `NOT_FOUND`. */
  'brands.get': { input: GetBrandInput; output: BrandDto };
  'brands.save': { input: SaveBrandInput; output: BrandDto };
  'brands.setStatus': { input: SetBrandStatusInput; output: BrandDto };
  /** Batch atomik (maks. `BATCH_MAX` id): satu gagal = tidak ada yang berubah; status sama = bukan galat. */
  'brands.setStatusBatch': { input: StatusBatchInput; output: BatchResult<BrandDto> };
  /** Hapus lunak: hanya merk Nonaktif; hapus ulang = sukses tanpa audit. */
  'brands.remove': { input: GetBrandInput; output: RemoveResult };
  'brands.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  /** Pulihkan: kembali Nonaktif. */
  'brands.restore': { input: GetBrandInput; output: BrandDto };
  'brands.restoreBatch': { input: IdBatchInput; output: BatchResult<BrandDto> };
  'stickerTypes.list': { input: ListStickerTypesInput | null; output: StickerTypeDto[] };
  'stickerTypes.get': { input: GetStickerTypeInput; output: StickerTypeDto };
  'stickerTypes.save': { input: SaveStickerTypeInput; output: StickerTypeDto };
  'stickerTypes.setStatus': { input: SetStickerTypeStatusInput; output: StickerTypeDto };
  'stickerTypes.setStatusBatch': { input: StatusBatchInput; output: BatchResult<StickerTypeDto> };
  'stickerTypes.remove': { input: GetStickerTypeInput; output: RemoveResult };
  'stickerTypes.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'stickerTypes.restoreBatch': { input: IdBatchInput; output: BatchResult<StickerTypeDto> };
  'stickerTypes.restore': { input: GetStickerTypeInput; output: StickerTypeDto };
  /** Pratinjau item yang terdampak sebuah filter tipe (belum disimpan); hanya item yang boleh dibaca pemanggil. */
  'stickerTypes.affectedItems': { input: StickerTypeAffectedInput; output: StickerTypeAffectedDto };
  'stickerSettings.get': { input: null; output: StickerSettingsDto };
  'stickerSettings.save': { input: SaveStickerSettingsInput; output: StickerSettingsDto };
  'stickers.list': { input: ListStickersInput | null; output: StickerDto[] };
  'stickers.get': { input: GetStickerInput; output: StickerDto };
  'stickers.save': { input: SaveStickerInput; output: StickerDto };
  'stickers.setStatus': { input: SetStickerStatusInput; output: StickerDto };
  'stickers.setStatusBatch': { input: StatusBatchInput; output: BatchResult<StickerDto> };
  'stickers.remove': { input: GetStickerInput; output: RemoveResult };
  'stickers.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'stickers.restoreBatch': { input: IdBatchInput; output: BatchResult<StickerDto> };
  'stickers.restore': { input: GetStickerInput; output: StickerDto };
  'stickerStock.list': { input: ListStickerStockInput; output: StickerStockDto[] };
  'stickerStock.record': { input: RecordStockInput; output: StockEntryDto };
  'stickerStock.adjust': { input: AdjustStockInput; output: StockEntryDto };
  /** Atomik, 1..100 baris; hasil urut masukan (satu entri per baris). */
  'stickerStock.recordBatch': { input: RecordStockBatchInput; output: StockEntryDto[] };
  /** Atomik, 1..100 baris; hasil urut masukan (satu entri per baris). */
  'stickerStock.adjustBatch': { input: AdjustStockBatchInput; output: StockEntryDto[] };
  'stickerStock.opname': { input: OpnameInput; output: StockEntryDto[] };
  'stickerStock.history': { input: StockHistoryInput; output: StockHistoryPageDto };
  'customers.list': { input: ListCustomersInput | null; output: CustomerDto[] };
  /** Customer terhapus hanya bagi `item: manage`; selain itu `NOT_FOUND`. */
  'customers.get': { input: GetCustomerInput; output: CustomerDto };
  'customers.rename': { input: RenameCustomerInput; output: CustomerDto };
  'customers.setStatus': { input: SetCustomerStatusInput; output: CustomerDto };
  'customers.setStatusBatch': { input: StatusBatchInput; output: BatchResult<CustomerDto> };
  /** Hapus lunak: hanya customer Nonaktif; hapus ulang = sukses tanpa audit. */
  'customers.remove': { input: GetCustomerInput; output: RemoveResult };
  'customers.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  /** Pulihkan: kembali Nonaktif. */
  'customers.restore': { input: GetCustomerInput; output: CustomerDto };
  'customers.restoreBatch': { input: IdBatchInput; output: BatchResult<CustomerDto> };
  'handovers.options': { input: ListHandoversInput; output: HandoverOptionsDto };
  'handovers.board': { input: BoardPageInput; output: BoardPageDto };
  'handovers.get': { input: GetHandoverInput; output: HandoverDto };
  'handovers.save': { input: SaveHandoverInput; output: HandoverDto };
  /** Maks. 30 task per permintaan (`HANDOVER_BATCH_MAX`), atomik: gagal = tidak ada yang tersimpan. */
  'handovers.saveBatch': { input: SaveHandoverBatchInput; output: HandoverDto[] };
  'handovers.cancel': { input: HandoverRefInput; output: HandoverDto };
  'handovers.reopen': { input: HandoverRefInput; output: HandoverDto };
  'handovers.setCheck': { input: SetCheckInput; output: HandoverDto };
  'handovers.setDone': { input: SetDoneInput; output: HandoverDto };
  'handovers.remove': { input: HandoverRefInput; output: RemoveResult };
  'handovers.restore': { input: HandoverRefInput; output: HandoverDto };
  'handovers.comment': { input: AddCommentInput; output: HandoverDto };
  'items.list': { input: ListItemsPageInput; output: ItemPageDto };
  'items.get': { input: GetItemInput; output: ItemDto };
  'items.save': { input: SaveItemInput; output: ItemDto };
  'items.setStatus': { input: SetItemStatusInput; output: ItemDto };
  /** Batch atomik (maks. `BATCH_MAX` id): `manage` pada SEMUA BU tiap item; di luar hak = seluruh permintaan `NOT_FOUND`. */
  'items.setStatusBatch': { input: StatusBatchInput; output: BatchResult<ItemDto> };
  /** Hapus lunak: hanya item Nonaktif; hapus ulang = sukses tanpa audit. */
  'items.remove': { input: GetItemInput; output: RemoveResult };
  'items.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  /** Pulihkan: kembali Nonaktif; ditolak generik bila merk+tipe/nama lainnya kini dipakai item hidup. */
  'items.restore': { input: GetItemInput; output: ItemDto };
  'items.restoreBatch': { input: IdBatchInput; output: BatchResult<ItemDto> };
  /** Konfigurasi terhapus hanya bagi `qrcode: manage` (`status=deleted`; selain itu `FORBIDDEN`). */
  'qrcodes.list': { input: ListQrDesignsInput | null; output: QrDesignDto[] };
  'qrcodes.get': { input: QrDesignRefInput; output: QrDesignDto };
  'qrcodes.versions': { input: QrDesignRefInput; output: QrVersionDto[] };
  'qrcodes.save': { input: SaveQrDesignInput; output: QrDesignDto };
  /** Hapus lunak (id dan bentuk lama tetap; perilaku beralih dari hapus keras). */
  'qrcodes.delete': { input: QrDesignRefInput; output: QrDesignRefInput };
  'qrcodes.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'qrcodes.restore': { input: QrDesignRefInput; output: QrDesignDto };
  'qrcodes.restoreBatch': { input: IdBatchInput; output: BatchResult<QrDesignDto> };
  'qrcodes.getDefaults': { input: GetQrDefaultsInput | null; output: QrDefaultsDto };
  /** Preset terhapus hanya bagi `qrcode: manage`; selain itu `NOT_FOUND`. */
  'qrcodes.getPreset': { input: QrDesignRefInput; output: QrPresetDto };
  'qrcodes.itemOptions': { input: ListQrItemOptionsInput; output: QrItemOptionsPageDto };
  'qrcodes.savePreset': { input: SaveQrPresetInput; output: QrPresetDto };
  'qrcodes.clonePreset': { input: ClonePresetInput; output: QrPresetDto };
  'qrcodes.deletePreset': { input: QrDesignRefInput; output: QrDesignRefInput };
  'qrcodes.removePresetBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'qrcodes.restorePreset': { input: QrDesignRefInput; output: QrPresetDto };
  'qrcodes.restorePresetBatch': { input: IdBatchInput; output: BatchResult<QrPresetDto> };
  'qrcodes.saveLogoLibrary': { input: SaveQrLogoLibraryInput; output: QrLogoLibraryDto };
  'qrcodes.uploadPdf': { input: UploadQrPdfInput; output: QrDocumentDto };
  'qrcodes.cloneFromDrive': { input: CloneQrPdfInput; output: QrDocumentDto };
  'qrcodes.export': { input: ExportQrDesignInput; output: ExportQrJobDto };
  'qrcodes.file': { input: QrFileInput; output: QrFileDto };
  /** Catatan terhapus hanya bagi `sticker: edit` (`status=deleted`; selain itu `FORBIDDEN`). */
  'postels.list': { input: ListPostelsInput | null; output: PostelListDto };
  'postels.get': { input: GetPostelInput; output: PostelDto };
  'postels.save': { input: SavePostelInput; output: PostelDto };
  /** Hapus lunak (id dan bentuk lama tetap; perilaku beralih dari hapus keras). */
  'postels.remove': { input: RemovePostelInput; output: null };
  'postels.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'postels.restore': { input: GetPostelInput; output: PostelDto };
  'postels.restoreBatch': { input: IdBatchInput; output: BatchResult<PostelDto> };
  'postels.history': { input: ListPostelHistoryInput; output: AuditCursorPageDto };
  'postelSettings.get': { input: null; output: PostelSettingsDto };
  'postelSettings.save': { input: SavePostelSettingsInput; output: PostelSettingsDto };
  'postels.itemOptions': { input: ListPostelItemOptionsInput; output: PostelItemOptionsPageDto };
  'items.nameOptions': { input: null; output: ItemNameOptionsDto };
  'serials.itemOptions': { input: ListSerialItemOptionsInput; output: SerialItemOptionsPageDto };
  'serials.creatorOptions': {
    input: ListSerialCreatorOptionsInput;
    output: SerialCreatorOptionsPageDto;
  };
  'serials.stickerOptions': { input: SerialStickerOptionsInput; output: SerialStickerOptionsDto };
  'serials.rowStickerOptions': {
    input: SerialStickerOptionsInput & { recorder: string };
    output: SerialStickerOptionsDto;
  };
  'serials.importPreview': {
    /** Maks. 200 baris. */
    input: { buId: string; rows: { serial: string; serial2?: string; testDate: string }[] };
    /** Urut masukan. */
    output: { rows: { outcome: EntryOutcome; currentBuCode?: string }[] };
  };
  /** Pencocokan teks Tipe dari berkas impor (spek 2027-01-01 §5). Maks. 200 teks; jawaban urut masukan. */
  'serials.typeCheck': { input: { types: string[] }; output: { types: SerialTypeCheckDto[] } };
  'serials.locationOptions': { input: null; output: SerialLocationOptionsDto };
  'serials.buOptions': { input: null; output: SerialBuOptionsDto };
  'serials.serviceLocations': { input: null; output: SerialLocationOptionsDto };
  'serials.lookup': { input: SerialLookupInput; output: SerialLookupOutput };
  'serials.lookupMany': { input: SerialLookupManyInput; output: SerialLookupManyOutput };
  'serials.fetchSheet': { input: FetchSheetInput; output: FetchSheetResult };
  'serials.reportNew': { input: SerialReportNewInput; output: SerialDto };
  'serials.saveBatch': { input: SaveSerialBatchInput; output: SaveSerialBatchOutput };
  'serials.updateInject': { input: UpdateSerialInjectInput; output: UpdateSerialInjectOutput };
  'serials.get': { input: GetSerialInput; output: GetSerialOutput };
  'serials.list': { input: SerialListInput; output: SerialListOutput };
  'serials.remove': { input: GetSerialInput; output: RemoveResult };
  'serials.removeBatch': { input: IdBatchInput; output: RemoveBatchResult };
  'serials.restore': { input: GetSerialInput; output: SerialDto };
  'serials.restoreBatch': { input: IdBatchInput; output: BatchResult<SerialDto> };
  'serials.update': { input: UpdateSerialInput; output: SerialDto };
  'serials.updateBatch': { input: UpdateSerialBatchInput; output: UpdateSerialBatchOutput };
  'serials.act': { input: SerialActInput; output: SerialDto };
  'serials.applyStickersBatch': {
    input: ApplyStickersBatchInput;
    output: ApplyStickersBatchOutput;
  };
  'serials.history': { input: SerialHistoryInput; output: SerialHistoryOutput };
  'serialSettings.get': { input: null; output: SerialSettingsDto };
  'serialSettings.save': { input: SaveSerialSettingsInput; output: SerialSettingsDto };
  'serialServiceSettings.get': { input: null; output: SerialServiceSettingsDto };
  'serialServiceSettings.save': {
    input: SaveSerialServiceSettingsInput;
    output: SerialServiceSettingsDto;
  };
  'serialCases.list': { input: SerialCaseListInput; output: SerialCaseListOutput };
  /** Detail satu laporan; serial induk tak terbaca/terhapus atau id tak ada = `NOT_FOUND` seragam. */
  'serialCases.get': { input: GetSerialCaseInput; output: SerialCaseDetailDto };
  'serialReports.list': { input: SerialReportListInput; output: SerialReportListOutput };
  'serialReports.create': { input: CreateSerialReportInput; output: SerialReportDetailDto };
  'serialReports.get': { input: GetSerialReportInput; output: SerialReportDetailDto };
  'serialReports.update': { input: UpdateSerialReportInput; output: SerialReportDetailDto };
  'serialReports.addUnits': { input: AddSerialReportUnitsInput; output: SerialReportDetailDto };
  'serialReports.removeUnits': {
    input: RemoveSerialReportUnitsInput;
    output: SerialReportDetailDto;
  };
  'serialReports.updateUnit': { input: UpdateSerialReportUnitInput; output: SerialReportDetailDto };
  'serialReports.actBatch': { input: SerialReportActBatchInput; output: SerialReportDetailDto };
  'serialReports.serviceBatch': {
    input: SerialReportServiceBatchInput;
    output: SerialReportDetailDto;
  };
  'serialWarehouse.itemOptions': {
    input: ListWarehouseItemOptionsInput;
    output: WarehouseItemOptionsPageDto;
  };
  'serialWarehouse.options': { input: null; output: WarehouseOptionsDto };
  'serialWarehouse.serials': {
    input: ListWarehouseSerialsInput;
    output: WarehouseSerialsPageDto;
  };
  'serialWarehouse.lookup': { input: WarehouseLookupInput; output: WarehouseLookupOutput };
  'serialWarehouse.orderOptions': {
    input: ListWarehouseOrderOptionsInput;
    output: WarehouseOrderOptionsPageDto;
  };
  'serialWarehouse.handoverCandidates': {
    input: ListWarehouseHandoverCandidatesInput;
    output: WarehouseHandoverCandidatesDto;
  };
  'serialWarehouse.handoverContext': {
    input: WarehouseHandoverContextInput;
    output: WarehouseHandoverContextDto;
  };
  'serialWarehouse.submit': { input: WarehouseSubmitInput; output: WarehouseSubmitOutput };
  'serialWarehouse.dispatchSerials': {
    input: ListWarehouseDispatchSerialsInput;
    output: WarehouseDispatchSerialsPageDto;
  };
  'serialWarehouse.copyText': { input: WarehouseCopyTextInput; output: WarehouseCopyTextOutput };
  'serialWarehouse.listOrders': {
    input: ListWarehouseOrdersInput;
    output: WarehouseOrdersPageDto;
  };
  'serialWarehouse.setLinks': { input: SetWarehouseOrderLinksInput; output: WarehouseOrderDto };
  'serialWarehouse.getOrder': { input: GetWarehouseOrderInput; output: WarehouseOrderDto };
  'serialWarehouse.readyList': { input: ListWarehouseReadyInput; output: WarehouseReadyPageDto };
  'serialWarehouse.ready': { input: GetWarehouseReadyInput; output: WarehouseReadyDto };
  'serialWarehouse.dispatchList': {
    input: ListWarehouseDispatchesInput;
    output: WarehouseDispatchesPageDto;
  };
  'serialWarehouse.readyStock': { input: ListReadyStockInput; output: ReadyStockPageDto };
  'serialWarehouse.dispatchGet': {
    input: GetWarehouseDispatchInput;
    output: WarehouseDispatchDetailDto;
  };
  'serialWarehouse.dispatchUpdate': {
    input: UpdateWarehouseDispatchInput;
    output: WarehouseDispatchDetailDto;
  };
  'arrivals.list': { input: ListArrivalsInput; output: ArrivalsPageDto };
  'arrivals.get': { input: GetArrivalInput; output: ArrivalDto };
  'arrivals.rows': { input: ListArrivalRowsInput; output: ArrivalRowsPageDto };
  'arrivals.checkSkus': { input: CheckArrivalSkusInput; output: ArrivalSkuCheckDto[] };
  'arrivals.checkSerials': { input: CheckArrivalSerialsInput; output: ArrivalSerialCheckDto[] };
  'arrivals.serials': { input: ListArrivalSerialsInput; output: ArrivalSerialsPageDto };
  'arrivals.serialGroups': {
    input: ListArrivalSerialGroupsInput;
    output: ArrivalSerialGroupsPageDto;
  };
  'arrivals.typeOptions': {
    input: ListArrivalTypeOptionsInput;
    output: ArrivalTypeOptionsPageDto;
  };
  'arrivals.itemOptions': { input: ListArrivalItemOptionsInput; output: ArrivalItemOptionsPageDto };
  'arrivals.importStart': { input: ImportArrivalStartInput; output: ImportArrivalStartOutput };
  'arrivals.importRows': { input: ImportArrivalRowsInput; output: ImportArrivalRowsOutput };
  'arrivals.importFinish': { input: ImportArrivalFinishInput; output: ArrivalDto };
  'arrivals.update': { input: UpdateArrivalInput; output: ArrivalDto };
  'arrivals.remove': { input: RemoveArrivalInput; output: { id: string } };
  'arrivals.restore': { input: RestoreArrivalInput; output: ArrivalDto };
  'serialProofs.upload': { input: UploadSerialProofInput; output: SerialProofPhotoDto };
  'serialProofs.get': { input: GetSerialProofInput; output: SerialProofContentDto };
  'serialProofs.remove': { input: RemoveSerialProofInput; output: { id: string } };
  'serialProofs.retry': { input: RetrySerialProofInput; output: SerialProofPhotoDto };
  'serialProofs.replace': { input: ReplaceSerialProofInput; output: SerialProofPhotoDto };
  'serialProofs.restamp': { input: RestampSerialProofsInput; output: RestampSerialProofsResult };
  'serialQcResults.get': { input: GetSerialQcResultInput; output: SerialQcResultDto };
  'serialQcResults.pdf': { input: GetSerialQcResultInput; output: SerialQcResultPdfDto };
  'serialQcResults.regenerate': { input: GetSerialQcResultInput; output: SerialQcResultDto };
  'serialQcResults.revoke': { input: GetSerialQcResultInput; output: SerialQcResultDto };
  'postelFiles.upload': { input: UploadPostelFileInput; output: PostelAttachmentDto };
  'postelFiles.get': { input: GetPostelFileInput; output: PostelFileContentDto };
  'notifications.list': { input: ListNotificationsInput; output: NotificationListDto };
  'notifications.markRead': { input: MarkNotificationReadInput; output: { ok: true } };
  'notifications.markAllRead': { input: Record<string, never>; output: { count: number } };
  'push.config': { input: null; output: PushConfigDto };
  'push.subscribe': { input: PushSubscribeInput; output: { ok: true } };
  'push.unsubscribe': { input: PushUnsubscribeInput; output: { ok: true } };
  'push.setPreference': { input: PushPreferenceInput; output: { enabled: boolean } };
  'push.deviceState': { input: PushUnsubscribeInput; output: PushDeviceStateDto };
  'push.setDeviceMuted': { input: PushDeviceMutedInput; output: PushDeviceStateDto };
  'push.reportPermission': { input: PushPermissionInput; output: { ok: true } };
  'push.status': { input: null; output: PushUserStatusDto[] };
  'desktop.handoff': { input: Record<string, never>; output: DesktopHandoffDto };
  'desktop.releases': { input: null; output: DesktopReleasesDto };
  'guides.list': { input: null; output: GuideProgressDto[] };
  'guides.mark': { input: MarkGuideInput; output: GuideProgressDto[] };
  'guides.reset': { input: ResetGuideInput; output: GuideProgressDto[] };
  'jobs.get': { input: GetJobInput; output: JobDto };
  'exports.sheets': { input: ExportSheetsInput; output: ExportSheetsJobDto };
  'dashboard.query': { input: DashboardQueryInput; output: DashboardQueryOutput };
  'dashboard.options': { input: DashboardOptionsInput; output: DashboardOptionsDto };
  /** Tautan dashboard publik; semuanya butuh `dashboard: manage`. `url` hanya untuk pembagi dan super admin. */
  'dashboardShares.list': { input: null; output: DashboardShareDto[] };
  'dashboardShares.get': { input: GetDashboardShareInput; output: DashboardShareDetailDto };
  'dashboardShares.create': { input: CreateShareInput; output: DashboardShareDto };
  'dashboardShares.update': { input: UpdateShareInput; output: DashboardShareDto };
  'dashboardShares.revoke': { input: GetDashboardShareInput; output: { ok: true } };
  /** Laporan dashboard terjadwal lewat surel; semuanya butuh `dashboard: manage`, hak ubah hanya pemilik/super admin. */
  'dashboardReports.list': { input: null; output: DashboardReportListDto };
  'dashboardReports.get': { input: GetDashboardReportInput; output: DashboardReportDto };
  'dashboardReports.save': { input: SaveDashboardReportInput; output: DashboardReportDto };
  'dashboardReports.setEnabled': {
    input: SetDashboardReportEnabledInput;
    output: DashboardReportDto;
  };
  'dashboardReports.remove': { input: GetDashboardReportInput; output: { ok: true } };
  'dashboardReports.sendTest': { input: GetDashboardReportInput; output: { ok: true } };
  'dashboardReports.preview': {
    input: GetDashboardReportInput;
    output: DashboardReportPreviewDto;
  };
  'clOps.preview': { input: ClOperation; output: ClOperationPreviewDto };
  'clOps.apply': { input: ApplyClOperationInput; output: ApplyClOperationResult };
  'clOps.previewBatch': { input: ClBatchOperation; output: ClBatchPreviewDto };
  'clOps.applyBatch': { input: ApplyClBatchInput; output: ApplyClOperationResult };
  'clFolders.list': { input: null; output: ClFolderDto[] };
  'clFolders.create': { input: CreateClFolderInput; output: ClFolderDto };
  'clFiles.list': { input: null; output: ClFileDto[] };
  'clFiles.get': { input: GetClFileInput; output: ClFileDetailDto };
  'clFiles.save': { input: SaveClFileInput; output: ClFileDetailDto };
  'clFiles.remove': { input: RemoveClFileInput; output: null };
  'clFiles.history': { input: ListClFileHistoryInput; output: ClRevisionDto[] };
  'clFiles.revision': { input: GetClRevisionInput; output: ClRevisionDetailDto };
  'clFiles.revert': { input: RevertClFileInput; output: ClFileDetailDto };
  'clFirmwares.list': { input: null; output: ClFirmwareDto[] };
  'clFirmwares.options': { input: ListClFirmwareOptionsInput; output: ClFirmwareOptionDto[] };
  'clBrands.options': { input: ListClBrandOptionsInput; output: ListClBrandOptionsOutput };
  'clFirmwares.save': { input: SaveClFirmwareInput; output: ClFirmwareDto };
  'clFirmwares.remove': { input: RemoveClFirmwareInput; output: null };
  'clUploads.start': { input: StartClUploadInput; output: ClUploadSessionDto };
  'clUploads.chunk': { input: ChunkClUploadInput; output: { received: number } };
  'clUploads.finish': { input: FinishClUploadInput; output: ClFileDto };
  'clBundles.draft': { input: null; output: ClDraftDto };
  'clBundles.publish': { input: PublishClBundleInput; output: ClBundleDto };
  'clBundles.list': { input: null; output: ClBundleDto[] };
  'clBundles.get': { input: GetClBundleInput; output: ClBundleDetailDto };
  'clBundles.reactivate': { input: ReactivateClBundleInput; output: ClBundleDto };
  'clImport.run': { input: ImportClInput; output: ImportClResult };
  'ocrLink.computers': { input: null; output: OcrComputerDto[] };
  'ocrLink.code': { input: OcrCodeInput; output: OcrCodeOutput };
  'ocrLink.claim': { input: OcrClaimInput; output: OcrClaimOutput };
  'ocrLink.publish': { input: OcrPublishInput; output: null };
  'ocrLink.reply': { input: OcrReplyInput; output: null };
  'ocrLink.command': { input: OcrCommandInput; output: null };
}

export type ApiId = keyof ApiContract;
export type ApiInput<M extends ApiId> = ApiContract[M]['input'];
export type ApiOutput<M extends ApiId> = ApiContract[M]['output'];

export type AuthErrorCode = 'NOT_WHITELISTED' | 'LOGIN_FAILED';

/** Halaman berkursor; `nextCursor` null = halaman terakhir. */
export interface BoardPageInput {
  locationIds: string[];
  /** Kolom kanban yang dimuat (status turunan, termasuk `cancelled`). */
  status: HandoverStatus;
  cursor?: string;
  /** Bawaan 20, maksimum 50; klien memuat lanjutan lewat kursor. */
  limit?: number;
  /** Hanya task milik customer ini (keputusan pemilik 2026-11-21); hak lokasi pemanggil tetap berlaku. */
  customerId?: string;
  /** Filter jamak OPSIONAL: bila dikirim bersama field tunggal di atas, yang jamak menang; daftar tak kosong, tanpa duplikat, maks. 20 nilai; hanya menyempit (hak baca pemanggil tetap berlaku). Pengganti `customerId`. */
  customerIds?: string[];
  /** Hanya task yang DIBUAT pada rentang hari WIB ini (`YYYY-MM-DD`, inklusif; boleh salah satu saja). */
  from?: string;
  to?: string;
  /**
   * `true` = kolom berisi task TERHAPUS (dikelompokkan menurut status kolomnya), hanya dari lokasi tempat pemanggil
   * memegang `handover: manage`; selain itu `FORBIDDEN`. Bawaan: hanya task hidup.
   */
  deleted?: boolean;
}

export interface BoardPageDto {
  items: HandoverDto[];
  nextCursor: string | null;
  /** Jumlah task pada kolom itu (judul kolom). */
  total: number;
}

export interface ListItemsPageInput {
  cursor?: string;
  /** Bawaan 20, maksimum 50. */
  limit?: number;
  /** Pencarian kunci (awalan/substring), opsional. */
  query?: string;
  /**
   * Bawaan = item hidup (aktif + nonaktif; `all` sama). `deleted` = hanya item terhapus, hanya bagi pemegang
   * `item: manage` pada minimal satu BU (selain itu `FORBIDDEN`) dan terbatas pada BU ber-`manage` itu.
   */
  status?: ListStatusFilter;
  /** `none` = hanya item tanpa instruksi stiker. */
  instruction?: 'none';
  /** Filter item menurut penanda ke stiker tertentu (bersama `stickerMode`). */
  stickerId?: string;
  /** Filter item menurut jenis stiker (bersama `stickerMode`). */
  typeId?: string;
  stickerMode?: 'has' | 'missing';
  /** `has` = hanya item ber-Manual Book; `missing` = hanya yang belum (definisi sama dengan `hasManualBook`). */
  manualBook?: 'has' | 'missing';
  /** `has` = hanya item ber-Postel; `missing` = hanya yang belum (definisi sama dengan `hasPostel`). */
  postel?: 'has' | 'missing';
  /** Hanya item bermerk ini (satu id). Merk terhapus tetap sah sebagai filter (tautan jumlah item dari View merk). */
  brandId?: string;
  /** Hanya item yang tergabung di BU ini (satu id); tetap dibatasi BU yang boleh dilihat pemanggil. */
  buId?: string;
  /** Filter jamak OPSIONAL: bila dikirim bersama field tunggal di atas, yang jamak menang; daftar tak kosong, tanpa duplikat, maks. 20 nilai; hanya menyempit (hak baca pemanggil tetap berlaku). Pengganti `brandId`. */
  brandIds?: string[];
  /** Pengganti `buId` (item tergabung di salah satu BU itu). */
  buIds?: string[];
  /** Pengganti `typeId` (bersama `stickerMode`; salah satu jenis cocok); tak boleh bersama `stickerId`. */
  typeIds?: string[];
}

export interface ItemPageDto {
  items: ItemSummaryDto[];
  nextCursor: string | null;
}

/** Pengaturan email peringatan masa berlaku Postel (terpisah dari pengaturan stok stiker). */
export interface PostelAlertSettings {
  enabled: boolean;
  /** Kepada (To): maks. 20 alamat email sah dan unik. */
  recipients: string[];
  /** Tembusan (CC) dan tembusan tersembunyi (BCC): aturan sama; tak boleh sama dengan alamat di daftar lain. */
  cc: string[];
  bcc: string[];
  /** Jam (0-23, WIB) paling awal ringkasan dikirim pada hari itu. */
  sendHour: number;
  /** Hari sebelum habis; 1-5 nilai bulat 1-730, unik, disimpan menurun. */
  thresholds: number[];
  /** 0 = tidak mengulang; selain itu pengingat ulang tiap N hari di ambang terkecil (maks. 365). */
  repeatEveryDays: number;
}

export interface PostelSettingsDto {
  alert: PostelAlertSettings;
  /** Versi pengaturan ('' bila belum pernah disimpan). */
  updatedAt: string;
  /** Server punya SMTP terkonfigurasi (tanpa itu ringkasan tak terkirim). */
  smtpConfigured: boolean;
}

export interface SavePostelSettingsInput {
  /** `updatedAt` yang dilihat penyimpan ('' bila belum pernah disimpan); usang = galat usang (412 lewat If-Match). */
  expectedUpdatedAt: string;
  alert: PostelAlertSettings;
}

/** Riwayat perubahan satu catatan Postel (log audit per target); halaman terbaru dahulu. */
export interface ListPostelHistoryInput {
  id: string;
  cursor?: string;
  /** Bawaan 20, maksimum 50. */
  limit?: number;
}

export interface ListAuditPageInput {
  cursor?: string;
  /** Bawaan 20, maksimum 50. */
  limit?: number;
  /** Aksi persis, mis. `user.update`; kosong = semua. */
  action?: string;
  /** Kata kunci pada target atau pelaku. */
  query?: string;
  /** Filter jamak OPSIONAL: bila dikirim bersama field tunggal di atas, yang jamak menang; daftar tak kosong, tanpa duplikat, maks. 20 nilai; hanya menyempit (hak baca pemanggil tetap berlaku). Pengganti `action` (salah satu aksi); tiap nilai maks. 40 karakter. */
  actions?: string[];
}

export interface AuditCursorPageDto {
  entries: AuditEntryDto[];
  nextCursor: string | null;
}

/**
 * Riwayat aktivitas satu record (panel kanan View). Bukan `access.audit.list`: hanya untuk record yang boleh dibaca
 * pemanggil (izin dan batas BU/lokasi sama dengan rute `get` View record itu). Serial memakai `serials.history`.
 */
export interface ListActivityInput {
  kind: ActivityKind;
  id: string;
  cursor?: string;
  /** Bawaan 10, maksimum 50. */
  limit?: number;
}

/** Satu entri aktivitas: TANPA nilai sebelum/sesudah (hanya NAMA field yang berubah). */
export interface ActivityEntryDto {
  id: string;
  ts: string;
  actor: string;
  /** Aksi audit, mis. `item.update`, `handover.check`. */
  action: string;
  /** Nama field yang berubah (dari perbedaan snapshot sebelum/sesudah); kosong/tiada = tak diketahui. */
  changedFields?: string[];
}

export interface ActivityPageDto {
  entries: ActivityEntryDto[];
  nextCursor: string | null;
  hasMore: boolean;
}

// --- Serial Number (tahap 5a) ---

/** Pilihan stiker pada satu serial: jumlah per stiker (1..`SERIAL_LIMITS.stickerQtyMax`). */
export interface SerialStickerPick {
  stickerId: string;
  qty: number;
}
export type SerialStickerStatus = 'active' | 'inactive' | 'deprecated';
export interface SerialStickerDto {
  stickerId: string;
  name: string;
  alias: string;
  qty: number;
  /** Status stiker saat ini; jumlah stiker `inactive` tidak dapat dinaikkan pada cek ulang (`deprecated` boleh). */
  stickerStatus: SerialStickerStatus;
}
/** Satu perubahan field pada kejadian `data_changed`; `null` = kosong. */
export interface SerialChangeDto {
  field: string;
  from: string | null;
  to: string | null;
}
export interface SerialEventDto {
  id: string;
  /** Kasus tidak lolos yang dimiliki kejadian ini; `null` = di luar kasus. */
  caseId: string | null;
  seq: number;
  type: SerialEventType;
  occurredOn: string;
  createdAt: string;
  actorName: string;
  actorTeam: 'qc' | 'service' | 'system';
  /** Markdown, boleh kosong. */
  message: string;
  changes: SerialChangeDto[];
  data: Record<string, unknown>;
  /** Bukti foto QC kejadian ini (hanya `recorded`/`recheck*`; kosong pada jenis lain). */
  proofPhotos: SerialProofPhotoDto[];
  /** Hasil Form QC yang dibuat bersama kejadian ini (`recorded`/`recheck`); tiada bila tanpa form. */
  qcResultId?: string;
}
/** Satu foto bukti QC (tanpa nama berkas sementara dan data cap). */
export interface SerialProofPhotoDto {
  id: string;
  state: SerialProofState;
  mime: string;
  size: number;
  /** Perubahan terakhir foto (ISO UTC); penanda agar gambar yang capnya diperbarui dimuat ulang. */
  updatedAt?: string;
  width: number;
  height: number;
  /** Nama unduhan yang disarankan. */
  filename: string;
  /** Alasan singkat bila `failed`, atau bila cap foto `done` gagal diperbarui (foto lama tetap berlaku); selain itu `null`. */
  error: string | null;
  /**
   * Pemanggil boleh Coba lagi/Buang foto ini: memegang `serial: edit` SAAT INI (izin rute) DAN (pelaku yang menyimpannya,
   * atau `serial: manage` pada BU serialnya).
   */
  canManage: boolean;
  /**
   * Boleh Coba lagi: `canManage` (termasuk `serial: edit` saat ini) DAN `failed` DAN bukan gagal karena ukuran gambar (kegagalan ukuran deterministik:
   * hanya Buang). Rute `serialProofs.retry` menolak (`CONFLICT`) bila `false`.
   */
  canRetry: boolean;
  /** Waktu foto menjadi `failed` (ISO UTC; = `updated_at` saat gagal); `null` bila belum `failed`. */
  failedAt: string | null;
  /** Batas buang otomatis foto `failed` (`failedAt` + `SERIAL_PROOF_LIMITS.failedRetentionDays` hari, ISO UTC); `null` bila belum `failed`. */
  expiresAt: string | null;
  /** Versi sebelum cap diperbarui, terbaru lebih dulu (dibaca lewat `files.get`); tiada = belum pernah diperbarui. */
  previous?: { fileId: string; replacedAt: string }[];
}
/** Unggah foto bukti (multipart; gambar sudah dikecilkan di browser). */
export interface UploadSerialProofInput {
  mime: string;
  bytes: Uint8Array;
  width: number;
  height: number;
}
export interface GetSerialProofInput {
  id: string;
  /** `thumb`, `original`, atau lebar (lihat `GetFileInput.size`); hanya berlaku untuk foto `done` (hasil bercap). */
  size?: string;
}
export interface SerialProofContentDto {
  id: string;
  mime: string;
  bytes: Uint8Array;
  filename: string;
}
export interface RemoveSerialProofInput {
  id: string;
}
export interface RetrySerialProofInput {
  id: string;
}
/** Unggah ulang (ganti foto bermasalah): `photoId` = foto `failed`, `newPhotoId` = unggahan `draft` pengganti. */
export interface ReplaceSerialProofInput {
  photoId: string;
  newPhotoId: string;
}
/** Perbarui cap semua foto bukti satu Serial Number (`id`) menurut datanya saat ini. */
export interface RestampSerialProofsInput {
  id: string;
}
export interface RestampSerialProofsResult {
  /** Banyak foto yang masuk antrean; 0 = semuanya masih diproses dari permintaan sebelumnya. */
  count: number;
}
export interface SerialSummaryDto {
  id: string;
  buId: string;
  buCode: string;
  /** Nama BU; bersama `buCode` membentuk label `<kode> - <nama>` (`formatBuLabel`). */
  buName?: string;
  serial: string;
  /** Nomor serial ke-2 unit berpasangan; kosong/tidak ada bila unit hanya bernomor satu. */
  serial2?: string;
  itemId: string;
  itemLabel: string;
  testDate: string;
  sample: boolean;
  locationId: string;
  locationName: string;
  status: SerialStatus;
  custody: SerialCustody;
  /** Tujuan pengiriman yang sedang berjalan (custody `transit`), selain itu `null`. */
  transitToLocationId: string | null;
  transitToLocationName: string | null;
  /** Tanggal kirim (`YYYY-MM-DD`) pengiriman yang berjalan. */
  transitOn: string | null;
  /** Nomor kasus yang sedang terbuka (`LP/<BU>/YYMM-iiii`; nomor lama `LP-YYYYMMDD-NNN` tetap sah), bila ada. */
  openCaseNumber: string | null;
  /** Id laporan induk LP (`serial_reports.id`) untuk kasus yang sedang terbuka, bila ada. */
  openReportId?: string | null;
  /** Entri serial ini (Tambah/Cek ulang) punya bukti foto QC. */
  hasProofPhotos: boolean;
  /** Jumlah foto bukti QC entri serial ini yang `failed` (0 = tak ada; bahan badge "Foto bermasalah"). */
  proofProblemCount: number;
  /** Jumlah foto bukti yang capnya masih diproses; aditif (server lama tak mengirim). */
  proofPendingCount?: number;
  createdAt: string;
  /** Ada hanya pada serial terhapus (soft delete), hanya bagi pemegang hak Pulihkan; jejak penghapusan. */
  deleted?: SoftDeleteInfo;
  /**
   * Hanya pada daftar (`serials.list`): pemanggil boleh Hapus/Pulihkan serial ini (`serial: manage` pada SEMUA BU
   * riwayatnya, dihitung server). Isyarat tampilan; server tetap berwenang.
   */
  canManage?: boolean;
  /** Hanya pada daftar: serial ini dibuat dari Keluar Gudang (WH). */
  whCreated?: boolean;
  /** Hanya pada daftar: serial ini sudah masuk pengeluaran Keluar Gudang yang SELESAI ("Tercatat WH"). */
  whRecorded?: boolean;
  /** Hanya pada daftar: dibuat dari Keluar Gudang, Item wajib foto, dan foto bukti belum cukup ("Butuh foto"). */
  needsProof?: boolean;
  /** Hanya pada daftar: serial hidup dibuat dari Keluar Gudang, Item berform QC hidup aktif, dan belum punya hasil Form QC ("Butuh form QC"). */
  needsQcForm?: boolean;
  /** PDF hasil Form QC TERBARU (hanya `serials.list`); tiada bila belum ada hasil. `available` = berkasnya dapat diunduh. */
  qcPdf?: { id: string; state: 'pending' | 'ready' | 'failed'; available: boolean };
}
/** Laporan rusak (`serial_cases`): satu episode kegagalan. */
export interface SerialCaseDto {
  id: string;
  /** `LP/<kode BU>/YYMM-iiii` (nomor lama `LP-YYYYMMDD-NNN` tetap sah). */
  number: string;
  openedOn: string;
  closedOn: string | null;
  outcome: 'good' | 'broken' | null;
  /** Id laporan induk (`serial_reports.id`), bila sudah terhubung. */
  reportId?: string;
  /** Waktu unit dikeluarkan dari laporan (ISO UTC); tiada/null bila aktif atau selesai normal. */
  removedAt?: string | null;
  removedReason?: string;
}
export interface SerialDto extends SerialSummaryDto {
  /** Riwayat BU serial (urut `firstAt`); BU saat ini = baris dengan `leftAt` kosong. */
  buHistory: SerialBuHistoryDto[];
  note: string;
  recordedLocationId: string;
  stickers: SerialStickerDto[];
  openCaseId: string | null;
  /** Asal pengiriman yang sedang berjalan. */
  transitFromLocationId: string | null;
  transitFromLocationName: string | null;
  openCase: SerialCaseDto | null;
  /** Semua kasus serial ini, terbaru dulu. */
  cases: SerialCaseDto[];
  /** Keterangan Barang Masuk (kedatangan terbaru yang memuat serial ini), bila ada. */
  arrival?: SerialArrivalDto | null;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  /** Hasil Form QC TERBARU (hidup) serial ini; hanya dari `serials.get`. */
  qcResult?: SerialQcResultSummaryDto;
}
/** Hasil Form QC satu unit serial (jawaban beserta definisi versi yang dipakai). */
export interface SerialQcResultSummaryDto {
  id: string;
  versionId: string;
  formName: string;
  version: number;
  verdict: 'pass' | 'fail';
  failNote: string;
  answers: QcAnswers;
  fields: QcFormField[];
  pdfState: 'pending' | 'ready' | 'failed';
  /** Berkas PDF tersedia untuk diunduh (`pdf_file_id <> ''`; tetap `true` saat dibuat ulang bila PDF lama masih ada). */
  pdfAvailable: boolean;
  /** `APP_ORIGIN/hasil-qc/<token>`; tiada bila tautan dicabut. */
  publicUrl?: string;
  createdAt: string;
  createdBy: string;
}
/** Hasil Form QC lengkap (`serialQcResults.*`): ringkasan + nomor unit, label Tipe, tanggal uji, dan foto bukti. */
export interface SerialQcResultDto extends SerialQcResultSummaryDto {
  serialId: string;
  /** Satu nomor, atau dua nomor pada unit berpasangan. */
  serials: string[];
  itemLabel: string;
  /** `YYYY-MM-DD`. */
  testDate: string;
  /** Tautan publik sudah dicabut (`publicUrl` tiada). */
  revoked: boolean;
  /** Foto bukti entri ini (`done`); `id` = id berkas, dibaca lewat `files.get`. */
  photos: SerialQcPhotoDto[];
}
export interface GetSerialQcResultInput {
  id: string;
}
/** Unduhan PDF hasil Form QC (`serialQcResults.pdf`; tersedia selama `pdfAvailable` = `true`, termasuk saat dibuat ulang bila PDF lama masih ada). */
export interface SerialQcResultPdfDto {
  id: string;
  mime: string;
  bytes: Uint8Array;
  /** Nama unduhan: `qc-<SN>.pdf`, dibersihkan. */
  filename: string;
}
/** Satu baris pada `serials.saveBatch`; `clientId` = kunci idempoten per baris. */
export interface SerialRowInput {
  clientId: string;
  serial: string;
  itemId: string;
  buId: string;
  testDate: string;
  locationId: string;
  sample: boolean;
  note: string;
  /** Nomor serial ke-2: wajib pada item berpasangan (`serialCount` 2) untuk catatan BARU, ditolak pada item bernomor satu. */
  serial2?: string;
  /** Asal catatan; disimpan di `data` kejadian `recorded`. Bawaan `manual`. */
  source?: 'manual' | 'countrylock';
  /** Hasil inject Country Lock perangkat ini; disimpan di `data.inject` kejadian `recorded`/`recheck`. */
  inject?: SerialInject;
  /**
   * Stiker yang ditempel. TIDAK dikirim (undefined) = SEMUA stiker yang berlaku bagi (item, BU) dengan `defaultQty`
   * (sama dengan bawaan web dan `.qcsn`); `[]` eksplisit = tanpa stiker. Maks. 20 pilihan eksplisit.
   */
  stickers?: SerialStickerPick[];
  /** Id foto bukti `draft` milik pengunggah (maks. `SERIAL_PROOF_LIMITS.perEntryMax`). */
  proofPhotoIds?: string[];
  /** Hasil Form QC: WAJIB pada item berform, ditolak pada item tanpa form. Satu hasil per unit (pair = satu baris). */
  qcForm?: SerialRowQcForm;
  /** Bukti pencatat baris (`MeDto.recorder` saat baris dibuat). */
  recorder?: string;
  /** Hanya mode `import`: tanggal sama di BU beda, tetap di BU sekarang atau pindah. */
  sameDate?: 'keep' | 'move';
}
/** Jawaban Form QC satu baris; `versionId` boleh versi lama (versi usang diterima). */
export interface SerialRowQcForm {
  versionId: string;
  answers: QcAnswers;
  verdict: 'pass' | 'fail';
  failNote: string;
}
export type SerialRowResult = {
  clientId: string;
  /** `rechecked`: serial sudah ada, entri ini menjadi cek ulang lolos pada catatan itu (`id` = serial yang sama). */
  result: 'created' | 'rechecked' | 'duplicate' | 'invalid' | 'error';
  message: string;
  id?: string;
  serial?: string;
};
/** Hasil inject terverifikasi yang baru diketahui sesudah serial tersimpan. */
export interface UpdateSerialInjectInput {
  /** Nomor ke-1 atau ke-2 unit. */
  serial: string;
  inject: SerialInject;
  /** Bukti pencatat baris (`MeDto.recorder` saat baris dibuat). */
  recorder?: string;
}

export interface UpdateSerialInjectOutput {
  /** `false` = hasil yang sama atau lebih baru sudah tercatat. */
  recorded: boolean;
}

export interface SaveSerialBatchInput {
  rows: SerialRowInput[];
  /**
   * Mode Catat. `new`: serial yang sudah tercatat dijawab `duplicate` (kiriman ulang ber-`clientId` sama tetap sukses);
   * `recheck` atau tidak dikirim: serial yang sudah ada menjadi cek ulang (perilaku klien lama).
   * `import`: keputusan menurut tanggal catat (`entryOutcome`).
   */
  mode?: SerialRecordMode | 'import';
}
export interface SaveSerialBatchOutput {
  results: SerialRowResult[];
}
export interface GetSerialInput {
  id: string;
}
export interface GetSerialOutput {
  serial: SerialDto;
  /** Maks. 500 kejadian TERBARU, terbaru di atas (`seq` menurun). */
  events: SerialEventDto[];
  /** Ada kejadian lebih lama yang tidak dimuat (hanya 500 terbaru yang dikembalikan). */
  eventsTruncated: boolean;
  /**
   * Semua foto bukti QC `failed` entri ini (urut unggah; maks. 5 per entri dan dibuang otomatis sesudah 14 hari), terlepas
   * dari terpotongnya `events`: bahan banner "Foto bukti bermasalah" (tombol Unggah ulang dan batas buang). Foto yang sama
   * tetap muncul di `proofPhotos` kejadiannya bila kejadian itu dimuat. Tidak ada di halaman publik.
   */
  problemPhotos: SerialProofPhotoDto[];
}
export interface SerialListInput {
  /** Awalan serial (dinormalisasi). */
  query?: string;
  /** Teks tempelan, satu serial per baris (maks. 200 baris sebelum normalisasi): hanya yang persis cocok. */
  serials?: string;
  buId?: string;
  itemId?: string;
  locationId?: string;
  status?: SerialStatus;
  /** Posisi (custody): `qc`, `transit`, atau `service`. */
  custody?: SerialCustody;
  /** Rentang `test_date` inklusif (`YYYY-MM-DD`). */
  from?: string;
  to?: string;
  createdBy?: string;
  /** Pengganti `createdBy`: pembuat catatan PERTAMA serial (email), salah satu dari daftar; jamak menang atas tunggal, maks. 20, tanpa duplikat. */
  createdBys?: string[];
  /** Filter jamak OPSIONAL: bila dikirim bersama field tunggal di atas, yang jamak menang; daftar tak kosong, tanpa duplikat, maks. 20 nilai; hanya menyempit (hak baca pemanggil tetap berlaku). Pengganti `buId` (serial pernah/ada di salah satu BU itu). */
  buIds?: string[];
  /** Pengganti `itemId`. */
  itemIds?: string[];
  /** Pengganti `locationId`. */
  locationIds?: string[];
  /** Pengganti `status` (status alur serial). */
  statuses?: SerialStatus[];
  /** Pengganti `custody`. */
  custodies?: SerialCustody[];
  /**
   * `true` = hanya serial TERHAPUS (soft delete), terbatas pada serial yang boleh dipulihkan pemanggil (`serial: manage`
   * pada semua BU dalam riwayatnya); tanpa BU ber-`manage` = `FORBIDDEN`. Bawaan: hanya serial hidup. Kunci terpisah
   * dari `status` (status alur serial) agar kontrak lama tak berubah arti.
   */
  deleted?: boolean;
  /** `yes` = hanya serial yang sudah tercatat di pengeluaran Keluar Gudang selesai, `no` = yang belum. */
  whRecorded?: 'yes' | 'no';
  /** `true` = hanya serial "Butuh foto". */
  needsProof?: boolean;
  /** `true` = hanya serial "Butuh form QC". */
  needsQcForm?: boolean;
  cursor?: string;
  limit?: number;
}
export interface SerialListOutput {
  items: SerialSummaryDto[];
  nextCursor: string | null;
}
/** Bidang catatan serial yang boleh diubah (BU, status, dan stiker tidak). */
export interface SerialEditable {
  serial: string;
  /** Mengisi/mengganti nomor ke-2; unit berpasangan tak boleh kembali bernomor satu. */
  serial2?: string;
  itemId: string;
  testDate: string;
  sample: boolean;
  note: string;
  locationId: string;
}
export interface UpdateSerialInput extends SerialEditable {
  id: string;
  expectedUpdatedAt: string;
}
export interface UpdateSerialBatchRowInput {
  id: string;
  expectedUpdatedAt: string;
  fields: Partial<SerialEditable>;
}
export interface UpdateSerialBatchInput {
  rows: UpdateSerialBatchRowInput[];
}
export interface UpdateSerialBatchRowResult {
  id: string;
  result: 'updated' | 'duplicate' | 'stale' | 'invalid' | 'error';
  message: string;
  updatedAt?: string;
}
export interface UpdateSerialBatchOutput {
  results: UpdateSerialBatchRowResult[];
}
interface SerialActBase {
  id: string;
  expectedUpdatedAt: string;
  /** Tanggal kejadian `YYYY-MM-DD`, tidak di masa depan. */
  occurredOn: string;
  /** Markdown, maks. `SERIAL_LIMITS.messageMax`. */
  message: string;
}
/**
 * Aksi pada serial (rancangan laporan rusak 2026-11-14 §4.1). `serialservice` hanya menindak serial berstatus
 * `at_service`/`diagnosis`/`service_repair`; jenis pengiriman/penerimaan diturunkan server dari status. `message` wajib pada
 * `note`, `report_failure`, `declare_broken`, `recheck_fail`, dan `recheck` hasil gagal; pada aksi lain opsional.
 */
export type SerialActInput =
  | (SerialActBase & { action: 'note' })
  | (SerialActBase & {
      action: 'declare_broken' | 'report_failure';
      /** Lampiran foto terpisah (`owner_type = 'serial'`, maks. 5). */
      photoIds?: string[];
    })
  | (SerialActBase & {
      action: 'send' | 'receive';
      /**
       * `send`: lokasi tujuan servis (wajib bila konfigurasi servis punya lebih dari satu lokasi aktif, selain itu
       * kosong atau sama dengan satu-satunya lokasi). `receive` (QC): lokasi hanya bila lokasi QC asal sudah nonaktif.
       */
      toLocationId?: string;
      /**
       * Hanya `send`, opsional: ekspedisi, nomor resi, atau nama pengantar (satu baris, maks. `shipmentNoteMax`).
       * Disimpan di riwayat kirim; tidak pernah tampil di halaman publik.
       */
      shipmentNote?: string;
    })
  | (SerialActBase & {
      action: 'service_diagnosis';
      stage: ServiceDiagnosisStage;
      /** Lampiran foto terpisah (`owner_type = 'serial'`, maks. 5). */
      photoIds?: string[];
    })
  | (SerialActBase & {
      action: 'recheck';
      /** Bawaan `pass`. `fail` membuka laporan (catatan wajib). */
      result?: 'pass' | 'fail';
      /**
       * Hanya hasil `pass`: BU tujuan (kosong = BU saat ini). BU aktif mana pun yang boleh ditulis pengguna,
       * atau BU saat ini. Hasil `fail` menolak field ini.
       */
      buId?: string;
      /** Stiker yang DICENTANG: tiap id menambah 1 pada jumlah tempel dan memotong stok 1 di lokasi cek ulang. */
      stickerIds?: string[];
      /** Id foto bukti `draft` milik pengunggah (maks. `SERIAL_PROOF_LIMITS.perEntryMax`). */
      proofPhotoIds?: string[];
      /** Hasil Form QC: wajib pada item berform aktif, ditolak pada item tanpa form; verdict harus cocok dengan hasil. */
      qcForm?: SerialRowQcForm;
    })
  | (SerialActBase & {
      action: 'recheck_pass' | 'recheck_fail';
      /** Hanya `recheck_pass` (memindahkan BU, kosong = BU saat ini); `recheck_fail` menolaknya. */
      buId?: string;
      stickerIds?: string[];
      proofPhotoIds?: string[];
      /** Hasil Form QC: wajib pada item berform aktif, ditolak pada item tanpa form; verdict harus cocok dengan aksi. */
      qcForm?: SerialRowQcForm;
    })
  | (SerialActBase & {
      action: 'apply_stickers';
      /**
       * Tempel stiker (keputusan pemilik 2026-11-22, K1): tiap id menambah 1 pada jumlah tempel dan memotong stok 1 di
       * lokasi unit, tanpa hasil cek dan tanpa mengubah status/posisi/laporan. Minimal 1, maks. `SERIAL_LIMITS.picksMax`.
       */
      stickerIds: string[];
    });
export type SerialActAction = SerialActInput['action'];
/**
 * Tempel stiker massal (`serials.applyStickersBatch`, keputusan pemilik 2026-11-22, K2): ATOMIK (satu baris gagal = semua
 * batal; galat menyebut nomor serialnya) dan idempoten lewat `clientId` (UUID huruf kecil, dibuat SEKALI per permintaan
 * dan dipakai ulang saat kirim ulang): server menulis `serial_events.client_id = <clientId>:<serialId>`.
 */
export interface ApplyStickersBatchInput {
  clientId: string;
  /** Tanggal kejadian `YYYY-MM-DD`, tidak di masa depan (sama untuk semua baris). */
  occurredOn: string;
  /** Catatan opsional (Markdown, maks. `SERIAL_LIMITS.messageMax`), sama untuk semua baris. */
  message: string;
  /** 1..`BATCH_MAX` baris, id serial unik; tiap baris minimal satu stiker (maks. `SERIAL_LIMITS.picksMax`). */
  rows: { id: string; stickerIds: string[] }[];
}
/** Id serial yang ditempeli (urut masukan), juga pada kiriman ulang yang sudah tersimpan. */
export interface ApplyStickersBatchOutput {
  ids: string[];
}
/** Riwayat per serial (tab linimasa): kursor = `seq` terakhir. */
export interface SerialHistoryInput {
  id: string;
  group?: 'all' | 'checks' | 'changes';
  /** Hanya kejadian kasus ini (kasus milik serial lain = hasil kosong). */
  caseId?: string;
  cursor?: string;
  limit?: number;
}
export interface SerialHistoryOutput {
  events: SerialEventDto[];
  nextCursor: string | null;
  /**
   * `all` = jumlah ENTRI pada "Semua Riwayat" (kejadian lepas satu per kejadian, tiap laporan = SATU kartu laporan);
   * `checks`/`changes` per kejadian; `byCase` = jumlah seluruh kejadian per laporan.
   */
  counts: { all: number; checks: number; changes: number; byCase: Record<string, number> };
}
export interface SerialAlertSettings {
  enabled: boolean;
  /** Kepada (To). */
  recipients: string[];
  /** Tembusan (CC) dan tembusan tersembunyi (BCC). */
  cc: string[];
  bcc: string[];
}
export interface SerialSettingsDto {
  alert: SerialAlertSettings;
  updatedAt: string;
  /** SMTP sudah diatur di server. */
  smtpConfigured: boolean;
}
export interface SaveSerialSettingsInput {
  expectedUpdatedAt: string;
  alert: SerialAlertSettings;
}
/** Pengaturan lokasi tim servis (global, ETag `updatedAt` sendiri). Kosong = semua lokasi aktif. */
export interface SerialServiceSettingsDto {
  locationIds: string[];
  /** Kosong sebelum pernah disimpan. */
  updatedAt: string;
}
export interface SaveSerialServiceSettingsInput {
  expectedUpdatedAt: string;
  locationIds: string[];
}
/** Pencarian Serial Number untuk Lapor Rusak (BU yang boleh ditulis pengguna). */
export interface SerialLookupInput {
  serial: string;
}
export interface SerialLookupMatchDto {
  id: string;
  buId: string;
  buCode: string;
  /** Nama BU; bersama `buCode` membentuk label `<kode> - <nama>` (`formatBuLabel`). */
  buName?: string;
  itemLabel: string;
  serial: string;
  /** Nomor serial ke-2 unit berpasangan (kosong/tidak ada = unit bernomor satu). */
  serial2?: string;
  status: SerialStatus;
  custody: SerialCustody;
  locationName: string;
  /** Laporan aktif serial ini, bila ada (Lapor rusak ditolak; UI menautkan ke laporan itu). */
  openCaseId: string | null;
  openCaseNumber: string | null;
  updatedAt: string;
}
export interface SerialLookupOutput {
  matches: SerialLookupMatchDto[];
  /**
   * Serial ada tetapi BU saat ini di luar hak tulis pengguna: hanya kode BU itu yang diungkap (Lapor Rusak
   * menampilkan peringatan). `null` = tidak ada serial, atau serial ada dan dapat ditulis (ada di `matches`).
   */
  elsewhere: { buCode: string } | null;
}
/** Impor draft Catat: spreadsheet publik ("siapa saja yang punya link") diambil server sebagai .xlsx. */
export interface FetchSheetInput {
  url: string;
}
export interface FetchSheetResult {
  bytes: Uint8Array;
  mime: string;
  /** Judul spreadsheet dari Google (dipakai menebak bulan dan tahun). */
  filename: string;
}
/** Draft Catat: serial yang sudah ada dicari sekaligus (maks. `SERIAL_LIMITS.batchRows`). */
export interface SerialLookupManyInput {
  serials: string[];
}
/**
 * Serial yang sudah tercatat, DENGAN pengungkapan minimal lintas BU (spek serial unik se-sistem §5.4/§7): item, BU saat
 * ini, status; tanpa catatan, riwayat, nama lokasi, atau pelaku.
 */
export interface SerialExistingDto {
  /** Serial ternormalisasi (kunci pencocokan di draft). */
  serial: string;
  /** Semua nomor unit (urut slot); setiap nomor menjadi kunci pencocokan di draft. Tidak ada = `[serial]`. */
  serials?: string[];
  id: string;
  itemId: string;
  itemLabel: string;
  buId: string;
  buCode: string;
  /** Nama BU; bersama `buCode` membentuk label `<kode> - <nama>` (`formatBuLabel`). */
  buName?: string;
  status: SerialStatus;
  hasOpenCase: boolean;
  /** Item serial ini wajib foto bukti QC pada cek ulang, dan jumlah minimumnya. */
  proofRequired: boolean;
  proofMin: number;
  /** BU yang boleh dipilih pengguna pada cek ulang (BU tulisnya dikurangi BU yang pernah ditinggalkan serial ini). */
  recheckBuIds: string[];
  /**
   * Hanya bila BU saat ini serial terbaca pengguna (selain itu tidak ada, pengungkapan tetap minimal): lokasi unit saat ini
   * dan kejadian terbaru (waktu ISO + nama pelaku), untuk peringatan scan ulang di Catat.
   */
  custody?: SerialCustody;
  openCaseId?: string;
  openReportId?: string;
  openReportNumber?: string;
  unitLocationId?: string;
  unitLocationLabel?: string;
  /** Tanggal uji dan Sample tersimpan (gerbang yang sama dengan `unitLocationId`); pembanding baris Cek ulang di Catat. */
  testDate?: string;
  sample?: boolean;
  lastEventAt?: string;
  lastActorName?: string;
  /**
   * Hasil Form QC TERBARU unit ini (nilai awal cek ulang; versi + jawaban + isian versi itu). Hanya bila BU saat ini
   * serial terbaca pengguna (gerbang yang sama dengan `unitLocationId`) dan unit pernah punya hasil form.
   */
  qcResult?: {
    versionId: string;
    version: number;
    answers: QcAnswers;
    fields: QcFormField[];
    verdict: 'pass' | 'fail';
  };
  /**
   * Definisi Form QC AKTIF terbaru milik Tipe serial ini (tidak bergantung pada status/BU item di `serials.itemOptions`).
   * Hanya bila BU saat ini serial terbaca pengguna (gerbang yang sama dengan `qcResult`/`unitLocationId`).
   */
  qcForm?: SerialItemQcFormDto;
}
export interface SerialTypeCheckDto {
  text: string;
  /** `match`/`warn`: satu Item; `multi`: semua yang cocok; `missing`: saran (maks. 5). */
  status: 'match' | 'warn' | 'multi' | 'missing';
  items: {
    itemId: string;
    label: string;
    model: string;
    serialCount: 1 | 2;
    /** `item: edit` pada semua BU Item (syarat "Samakan nama"). */
    canRename: boolean;
  }[];
}
export interface SerialLookupManyOutput {
  found: SerialExistingDto[];
}
/** Satu BU yang pernah memegang serial (`leftAt` kosong = BU saat ini). */
export interface SerialBuHistoryDto {
  buId: string;
  buCode: string;
  /** Nama BU; bersama `buCode` membentuk label `<kode> - <nama>` (`formatBuLabel`). */
  buName?: string;
  firstAt: string;
  leftAt: string;
}
/** Lapor Rusak untuk Serial Number yang belum tercatat: serial dibuat langsung berstatus Dilaporkan. */
export interface SerialReportNewInput {
  serial: string;
  /** Wajib bila Item berpasangan (`serialCount` 2). */
  serial2?: string;
  itemId: string;
  buId: string;
  locationId: string;
  /** Markdown tanpa gambar, wajib. */
  message: string;
  /** Foto lampiran terpisah (`owner_type = 'serial'`, maks. 5). */
  photoIds?: string[];
  /** Tanggal laporan `YYYY-MM-DD` (bukan di masa depan); jadi tanggal uji. */
  occurredOn: string;
}
export interface SerialCaseListInput {
  /** `active` = laporan terbuka, `closed` = sudah selesai. */
  status?: 'active' | 'closed';
  buId?: string;
  /** Filter jamak OPSIONAL: bila dikirim bersama field tunggal di atas, yang jamak menang; daftar tak kosong, tanpa duplikat, maks. 20 nilai; hanya menyempit (hak baca pemanggil tetap berlaku). Pengganti `buId`. */
  buIds?: string[];
  /** Filter status unit (pilihan banyak). */
  statuses?: SerialStatus[];
  /** Awalan nomor LP atau serial. */
  query?: string;
  cursor?: string;
  limit?: number;
}
export interface SerialCaseRowDto {
  id: string;
  /** Id laporan induk (`serial_reports.id`), bila ada. */
  reportId?: string;
  /** Nomor LP induk (sama dengan `number` pada laporan tunggal lama). */
  reportNumber?: string;
  /** `LP/<kode BU>/YYMM-iiii` (nomor lama `LP-YYYYMMDD-NNN` tetap sah). */
  number: string;
  serialId: string;
  serial: string;
  /** Nomor serial ke-2 unit berpasangan (kosong/tidak ada = unit bernomor satu). */
  serial2?: string;
  buId: string;
  buCode: string;
  /** Nama BU; bersama `buCode` membentuk label `<kode> - <nama>` (`formatBuLabel`). */
  buName?: string;
  itemLabel: string;
  /** Status serial sekarang. */
  status: SerialStatus;
  custody: SerialCustody;
  openedOn: string;
  closedOn: string | null;
  outcome: 'good' | 'broken' | null;
  /** Ringkasan catatan kerusakan unit, bila ada. */
  unitNote?: string;
  /** Waktu unit dikeluarkan dari laporan, bila dikeluarkan. */
  removedAt?: string | null;
  removedReason?: string;
  /** Hari kalender (WIB) sejak status serial terakhir berubah. */
  daysInStatus: number;
  /** Nama lokasi serial sekarang (kosong bila tidak dikenal). */
  locationName: string;
  /** Hari kalender (WIB) dari laporan dibuka sampai ditutup (atau sampai hari ini bila masih aktif). */
  durationDays: number;
  /** Email pelapor (`created_by`). */
  reporter: string;
  /** Baris pertama catatan laporan sebagai teks polos, maks. `SERIAL_LIMITS.reportSummaryMax` karakter. */
  summary: string;
}
export interface GetSerialCaseInput {
  id: string;
}
/**
 * Detail satu laporan: baris daftar + penutup (kosong bila belum ditutup; turunan kejadian `declare_broken` atau
 * `recheck_pass` pada laporan itu) + status Serial kini (sama dengan `status`).
 */
export interface SerialCaseDetailDto extends SerialCaseRowDto {
  /** Nama pelaku kejadian penutup; tiada bila laporan belum ditutup. */
  closedBy?: string;
  /** Tim pelaku penutup (`qc` | `service` | `system`). */
  closedByTeam?: string;
  /** Status Serial sekarang. */
  serialStatus: SerialStatus;
}
export interface SerialCaseListOutput {
  items: SerialCaseRowDto[];
  nextCursor: string | null;
}

// --- Laporan Rusak Banyak Unit (grup serialReports) ---

export type SerialReportUnitInput =
  | {
      kind: 'existing';
      serialId: string;
      serial: string;
      serial2?: string;
      /** Tanggal uji cek ulang (YYYY-MM-DD, <= hari ini WIB); menjadi `occurred_on` kejadian & tanggal di PDF/publik (bawaan: tanggal laporan). */
      testDate?: string;
      /** Lokasi cek ulang (menjadi lokasi unit dan lokasi asal laporan; tanpa ini memakai lokasi unit saat ini). */
      locationId?: string;
      /** Id stiker yang ditempel pada cek ulang (+1 per stiker, memotong stok 1 di lokasi cek ulang). */
      stickerIds?: string[];
      /** Catatan baris/kejadian cek ulang (opsional; tidak memuat gambar). */
      note?: string;
      /** Id foto bukti QC `draft` milik pengunggah (maks. `SERIAL_PROOF_LIMITS.perEntryMax`). */
      proofPhotoIds?: string[];
      /** Hasil Form QC dengan verdict `'fail'`; tersimpan atomik bersama laporan, kejadian, dan job PDF. */
      qcForm?: SerialRowQcForm;
      unitNote: string;
      unitPhotoIds: string[];
      recorder?: string;
    }
  | {
      kind: 'new';
      /** Kunci idempoten baris serial (`serials.client_id`); tanpa ini server memakai `lapor-<serialId>`. */
      clientId?: string;
      serial: string;
      serial2?: string;
      itemId: string;
      locationId: string;
      /** Tanggal uji (YYYY-MM-DD, <= hari ini dan <= `openedOn`); bawaan `openedOn`. */
      testDate?: string;
      sample?: boolean;
      /** Catatan serial (berbeda dari `unitNote` yang menjadi catatan kerusakan pada LP). */
      serialNote?: string;
      /** Stiker yang ditempel pada pencatatan awal (opsional; tanpa ini = tanpa stiker). */
      stickers?: SerialStickerPick[];
      /** Id foto bukti QC `draft` milik pengunggah (maks. `SERIAL_PROOF_LIMITS.perEntryMax`). */
      proofPhotoIds?: string[];
      /** Hasil Form QC dengan verdict `'fail'`; tersimpan atomik bersama serial, LP, dan job PDF. */
      qcForm?: SerialRowQcForm;
      unitNote: string;
      unitPhotoIds: string[];
      recorder?: string;
    };

export interface CreateSerialReportInput {
  clientId: string;
  buId: string;
  openedOn: string;
  note: string;
  photoIds: string[];
  units: SerialReportUnitInput[];
}

export interface SerialReportListInput {
  status?: 'active' | 'closed';
  buId?: string;
  buIds?: string[];
  statuses?: SerialStatus[];
  query?: string;
  cursor?: string;
  limit?: number;
}

export interface SerialReportSummaryDto {
  id: string;
  number: string;
  buId: string;
  buCode: string;
  buName: string;
  openedOn: string;
  closedOn: string | null;
  isOpen: boolean;
  durationDays: number;
  reporter: string;
  reporterName: string;
  summary: string;
  activeUnitCount: number;
  totalUnitCount: number;
  removedUnitCount: number;
  statusCounts: Partial<Record<SerialStatus, number>>;
  outcomeCounts: { good: number; broken: number; removed: number };
  photoCount: number;
  lastActivityAt: string;
  updatedAt: string;
}

export interface SerialReportListOutput {
  items: SerialReportSummaryDto[];
  nextCursor: string | null;
}

export interface SerialReportServiceSummaryDto {
  occurredOn: string;
  stage: string;
  actorName: string;
  messageSummary: string;
  /** Catatan servis/rusak terakhir utuh (Markdown; catatan bersama bila catatan barisnya kosong); `messageSummary` hanya baris pertamanya, dipotong. */
  message?: string;
  photoCount: number;
}

export interface SerialReportUnitDto {
  caseId: string;
  caseNumber: string;
  serialId: string;
  serial: string;
  serial2?: string;
  itemId: string;
  itemLabel: string;
  status: SerialStatus;
  custody: SerialCustody;
  locationId: string;
  locationName: string;
  transitToLocationId: string | null;
  transitToLocationName: string | null;
  transitOn: string | null;
  daysInStatus: number;
  openedOn: string;
  closedOn: string | null;
  outcome: 'good' | 'broken' | null;
  unitNote: string;
  unitPhotoIds: string[];
  removedAt: string | null;
  removedBy: string;
  removedReason: string;
  canRemove: boolean;
  bornFromReport: boolean;
  lastServiceSummary?: SerialReportServiceSummaryDto;
  updatedAt: string;
}

export interface SerialReportTimelineUnitDto {
  caseId: string;
  serialId: string;
  serial: string;
  serial2?: string;
  itemLabel: string;
  stage?: string;
  message?: string;
  photoIds?: string[];
  /** Perubahan khusus unit ini pada kartu batch multi-unit (mis. lokasi/stiker berbeda antar unit). */
  changes?: SerialChangeDto[];
}

export interface SerialReportTimelineItemDto {
  id: string;
  kind: 'batch' | 'unit' | 'report';
  seq: number;
  type: SerialEventType | SerialReportEventType;
  occurredOn: string;
  createdAt: string;
  actorName: string;
  actorTeam: 'qc' | 'service' | 'system';
  message: string;
  changes: SerialChangeDto[];
  units: SerialReportTimelineUnitDto[];
  photoIds: string[];
  proofPhotos: SerialProofPhotoDto[];
  data: Record<string, unknown>;
}

export interface SerialReportDetailDto extends SerialReportSummaryDto {
  note: string;
  photoIds: string[];
  units: SerialReportUnitDto[];
  timeline: SerialReportTimelineItemDto[];
  canEditReport: boolean;
  canManageUnits: boolean;
  canServiceAct: boolean;
  canQcAct: boolean;
  redirectedFromCaseId?: string;
  highlightSerialId?: string;
}

export interface GetSerialReportInput {
  id: string;
}

export interface UpdateSerialReportInput {
  id: string;
  expectedUpdatedAt: string;
  note: string;
  photoIds: string[];
}

export interface AddSerialReportUnitsInput {
  id: string;
  clientId: string;
  occurredOn: string;
  note: string;
  units: SerialReportUnitInput[];
}

export interface RemoveSerialReportUnitsInput {
  id: string;
  clientId: string;
  occurredOn: string;
  reason: string;
  serialIds: string[];
}

export interface UpdateSerialReportUnitInput {
  id: string;
  caseId: string;
  expectedUpdatedAt: string;
  unitNote: string;
  unitPhotoIds: string[];
}

export interface SerialReportActBatchInput {
  id: string;
  clientId: string;
  action: 'send' | 'receive' | 'recheck_pass' | 'recheck_fail';
  occurredOn: string;
  message: string;
  toLocationId?: string;
  shipmentNote?: string;
  buId?: string;
  rows: {
    serialId: string;
    stickerIds?: string[];
    qcForm?: SerialRowQcForm;
    proofPhotoIds?: string[];
  }[];
}

export interface SerialReportServiceBatchRowInput {
  serialId: string;
  stage: ServiceBatchStage;
  message: string;
  photoIds: string[];
}

export interface SerialReportServiceBatchInput {
  id: string;
  clientId: string;
  occurredOn: string;
  message: string;
  rows: SerialReportServiceBatchRowInput[];
}
/** Item yang dapat dipilih pencatat serial (hanya bidang yang dibutuhkan), dengan BU yang boleh ia tulis. */
export interface SerialItemOptionDto {
  id: string;
  /** "Merk Model". */
  label: string;
  /** Tipe tanpa merk; dipakai mencocokkan kolom Tipe pada impor Excel. */
  model?: string;
  buIds: string[];
  buOptions: { id: string; code: string; name?: string }[];
  /** Item wajib foto bukti pada Catat Serial (spek 2026-11-18); `proofMin` selalu 1 bila tidak wajib. */
  proofRequired: boolean;
  /** Jumlah foto bukti minimum (1 sampai 5). */
  proofMin: number;
  /** Serial per unit (1 atau 2); tidak ada = 1. */
  serialCount?: 1 | 2;
  /**
   * Form QC tertaut: hanya bila `items.qc_form_id` menunjuk form HIDUP dan aktif; isian = versi TERBARU form itu.
   * Tiada = Tipe tanpa form (alur Catat lama).
   */
  qcForm?: SerialItemQcFormDto;
}
/** Definisi Form QC (versi terbaru) yang dibutuhkan dialog Catat. */
export interface SerialItemQcFormDto {
  formId: string;
  name: string;
  versionId: string;
  version: number;
  fields: QcFormField[];
}
export interface ListSerialItemOptionsInput {
  query?: string;
  cursor?: string;
  limit?: number;
  /**
   * Maks. 50 id item. Bila ada (juga kosong), hasilnya tepat item-item itu yang aktif dan beririsan dengan BU dalam
   * cakupan pengguna: pencatat = BU ber-level `serial: edit`; pembaca saja = BU ber-level view atau lebih pada
   * `serial`/`serialservice` (id lain tidak dikembalikan, tanpa galat); `query`, `cursor`, dan `limit` diabaikan.
   */
  itemIds?: string[];
}
export interface SerialItemOptionsPageDto {
  items: SerialItemOptionDto[];
  nextCursor: string | null;
}
/** Pilihan filter "Dicatat oleh": pencatat serial yang boleh dibaca pemanggil. */
export interface ListSerialCreatorOptionsInput {
  /** Cari nama atau email; minimal 2 karakter bila diisi (tanpa = semua, berkursor). */
  query?: string;
  /** Maks. 20 email: hanya meresolusi nama nilai terpilih (hasil = pencatat yang boleh dibaca; `query`/`cursor`/`limit` diabaikan). */
  ids?: string[];
  cursor?: string;
  /** 1-100, bawaan 50. */
  limit?: number;
}
export interface SerialCreatorOptionDto {
  /** Email pencatat (nilai yang dikirim ke `createdBys`). */
  email: string;
  /** Nama pengguna; bila tak ada baris pengguna hidup = email. */
  name: string;
}
export interface SerialCreatorOptionsPageDto {
  items: SerialCreatorOptionDto[];
  nextCursor: string | null;
}
/** Lokasi aktif yang boleh dipilih saat mencatat serial (tanpa penugasan lokasi: spek §3 butir 3, §11 butir 8). */
export interface SerialLocationOptionDto {
  id: string;
  code: string;
  name: string;
}
export interface SerialLocationOptionsDto {
  /** Semua lokasi AKTIF, urut kode. */
  locations: SerialLocationOptionDto[];
}
/** Business Unit aktif yang boleh dipilih saat mencatat serial (BU serial tidak lagi dibatasi pada BU item; spek 2026-11-18 butir N). */
export interface SerialBuOptionDto {
  id: string;
  code: string;
  name: string;
}
export interface SerialBuOptionsDto {
  /** BU AKTIF tempat user berlevel `serial: edit` (pembaca saja: BU yang boleh dibacanya), urut kode. */
  businessUnits: SerialBuOptionDto[];
}
export interface SerialStickerOptionsInput {
  itemId: string;
  buId: string;
  /**
   * OPSIONAL: serial yang sudah ada yang akan dicek ulang (draft Catat, dialog Cek ulang). Bila diisi dan serial itu
   * bertipe `itemId`, `buId` termasuk BU yang boleh dipilih pada cek ulang (BU saat ini atau BU yang belum pernah terlibat)
   * dan boleh ditulis pengguna, maka syarat "item aktif dan terlihat" TIDAK diterapkan (jalur cek ulang memakai item
   * catatan sebagai acuan). Selain itu perilaku biasa (`NOT_FOUND`), tanpa membedakan penyebabnya.
   */
  serialId?: string;
}
export interface SerialStickerOptionsDto {
  stickers: ApplicableStickerDto[];
}
/** Stiker yang berlaku bagi item pada sebuah BU (bahan daftar centang). */
export interface ApplicableStickerDto {
  id: string;
  name: string;
  alias: string;
  typeName: string;
  /** Jumlah awal saat tercentang; selalu 1. */
  defaultQty: number;
}

export type JobKind =
  | 'qr_export'
  | 'sheets_export'
  | 'cleanup_qr'
  | 'db_backup'
  | 'backup_verify'
  | 'serial_alert'
  | 'serial_proof'
  | 'serial_qc_pdf';
export type JobStatus = 'queued' | 'running' | 'done' | 'failed';

export interface GetJobInput {
  id: string;
}

export interface JobDto {
  id: string;
  kind: JobKind;
  status: JobStatus;
  /** 0-100. */
  progress: number;
  result?: string;
  error?: string;
}

/** Ekspor QR kini berupa pekerjaan latar; PDF/PNG dikirim klien lewat unggahan terpisah (Task 3.3). */
export interface ExportQrJobDto {
  jobId: string;
}

/** Ekspor tabel database ke Spreadsheet (job latar); `tables` kosong/tidak ada = semua tabel yang diizinkan. */
/** Lonceng notifikasi Serah Terima (spek 2026-11-12). `limit` bawaan 30, dibatasi maksimum 100. */
export interface ListNotificationsInput {
  limit?: number;
  /** Kursor `createdAt|id` dari `nextCursor` halaman sebelumnya. */
  before?: string;
}
export interface NotificationListDto {
  items: NotificationDto[];
  /** Jumlah belum dibaca di lokasi yang masih berhak dibaca pemanggil. */
  unread: number;
  nextCursor: string | null;
}
export interface MarkNotificationReadInput {
  id: string;
}

/** Push notifikasi (spek 2026-11-12 §5.2). */
export interface PushConfigDto {
  /** Push tersedia (kunci VAPID terkonfigurasi di server). */
  enabled: boolean;
  /** Kunci publik VAPID (teks URL-safe) untuk `pushManager.subscribe`; kosong bila tidak tersedia. */
  publicKey: string;
  /** Preferensi push pemanggil (bawaan aktif); lonceng tidak terpengaruh. */
  userEnabled: boolean;
}
export interface PushSubscribeInput {
  endpoint: string;
  p256dh: string;
  auth: string;
}
export interface PushUnsubscribeInput {
  endpoint: string;
}
export interface PushPreferenceInput {
  enabled: boolean;
}
/** Push dimatikan per perangkat: `endpoint` = langganan peramban perangkat itu (kunci bersama `(endpoint, akun)`). */
export interface PushDeviceMutedInput {
  endpoint: string;
  muted: boolean;
}
export interface PushDeviceStateDto {
  /** Perangkat itu punya langganan untuk akun pemanggil. */
  registered: boolean;
  /** Push dimatikan di perangkat itu (selalu false bila belum terdaftar). */
  muted: boolean;
}
export type PushPermissionState = 'granted' | 'denied' | 'default';
export interface PushPermissionInput {
  state: PushPermissionState;
}
/** Status push per pengguna: dihitung dari hasil pengiriman nyata; tanpa pengenal perangkat atau rincian galat. */
export type PushUserState = 'active' | 'none' | 'failing' | 'disabled' | 'denied';
export interface PushUserStatusDto {
  email: string;
  name: string;
  state: PushUserState;
}

export interface ExportSheetsInput {
  tables?: string[];
}
export type ExportSheetsJobDto = ExportQrJobDto;

/**
 * Tiket serah-terima peramban -> aplikasi desktop (`desktop.handoff`): bertanda tangan, sekali pakai, berlaku 60 detik,
 * terikat ke akun pemanggil. `email` hanya untuk ditampilkan (petunjuk di tautan `qc://`); penukarannya di server
 * (`POST /auth/desktop/handoff`) menentukan akun yang sah.
 */
export interface DesktopHandoffDto {
  ticket: string;
  email: string;
}

/** Satu installer sebuah versi desktop; `url` mengarah ke rute publik `/api/desktop/app-file/<versi>/<nama>`. */
export interface DesktopReleaseFileDto {
  arch: 'x64' | 'arm64';
  name: string;
  size: number;
  /** SHA-512 isi berkas, heksadesimal huruf kecil 128 karakter (sama dengan keluaran `Get-FileHash -Algorithm SHA512`). */
  sha512: string;
  url: string;
}

/** Satu versi aplikasi desktop yang terlihat dan masih didukung server (daftar unduhan, `desktop.releases`). */
export interface DesktopReleaseDto {
  version: string;
  /** ISO 8601 UTC. */
  publishedAt: string;
  /** Catatan rilis versi ini (teks biasa untuk pengguna). */
  changelog: string;
  files: DesktopReleaseFileDto[];
}

/** `enabled` = false bila folder rilis belum dikonfigurasi; daftar terbaru di atas, maks. 50. */
export interface DesktopReleasesDto {
  enabled: boolean;
  releases: DesktopReleaseDto[];
}

/** Status entry Barang Masuk: `draft` (impor belum selesai) atau `active` (aktif/selesai). */
export type ArrivalEntryStatus = 'draft' | 'active';

/** Ringkasan satu entry Barang Masuk (daftar dan dasar detail). */
export interface ArrivalSummaryDto {
  id: string;
  /** Nomor entry `BM/<kode BU>/<YYMM>-<NNNN>`. */
  number: string;
  status: ArrivalEntryStatus;
  /** Tanggal kedatangan WIB (`YYYY-MM-DD`). */
  arrivedOn: string;
  poNumber: string;
  brandId: string;
  brandName: string;
  buId: string;
  buCode: string;
  buName: string;
  fileName: string;
  rowCount: number;
  itemCount: number;
  cartonCount: number;
  createdAt: string;
  createdBy: string;
  updatedAt: string;
  updatedBy: string;
  /** Ada hanya pada entry terhapus (soft delete). */
  deleted?: SoftDeleteInfo;
}

/** Ringkasan satu tipe di detail entry Barang Masuk (urut `itemName`). */
export interface ArrivalGroupDto {
  itemId: string;
  itemName: string;
  count: number;
  /** Jumlah baris serial yang sudah tercatat hidup DAN boleh dibaca pemanggil (`readableSerialSql`). */
  recordedCount: number;
}

/** Detail entry Barang Masuk. */
export interface ArrivalDto extends ArrivalSummaryDto {
  note: string;
  groups: ArrivalGroupDto[];
  /** `arrival: edit` pada BU entry (isyarat tampilan; server tetap berwenang). */
  canEdit: boolean;
}

/** Satu baris serial pada detail entry Barang Masuk. */
export interface ArrivalRowDto {
  id: string;
  serial: string;
  sku: string;
  itemId: string;
  itemName: string;
  cartonId: string;
  /** Id serial hidup bernomor sama yang boleh dibaca pemanggil; `null` berarti belum tercatat atau tak terbaca pemanggil. */
  serialId: string | null;
}

export type ArrivalSkuStatus = 'match' | 'warn' | 'mapped' | 'missing';

/** Hasil pemeriksaan satu SKU unik terhadap Item Brand dan BU entry. */
export interface ArrivalSkuCheckDto {
  sku: string;
  key: string;
  status: ArrivalSkuStatus;
  itemId: string | null;
  itemName: string | null;
  /** Pcs per kardus (`items.box_size`) tipe yang cocok; 0 = belum diisi. Tidak ada bila `itemId` null. */
  itemBoxSize?: number;
  suggestions: Array<{ itemId: string; name: string }>;
}

/** Keterangan kedatangan pada detail Serial Number (`SerialDto.arrival`). */
export interface SerialArrivalDto {
  entryId: string;
  number: string;
  arrivedOn: string;
  poNumber: string;
  brandName: string;
  buLabel: string;
  cartonId: string;
  sku: string;
  /** Id tipe rujukan pada entry kedatangan terbaru. */
  itemId: string;
  /** Nama tipe rujukan pada entry kedatangan terbaru (cadangan `sku` bila model kosong). */
  itemName: string;
  /** `true` bila pemanggil punya `arrival: view` pada BU entry ini. */
  canOpen: boolean;
  /** Entry lain yang juga memuat serial ini, terbaru dulu (maks. 10). */
  others: Array<{
    entryId: string;
    number: string;
    arrivedOn: string;
    itemName: string;
  }>;
}

export interface ListArrivalsInput {
  q?: string;
  brandIds?: string[];
  buIds?: string[];
  status?: 'live' | 'deleted';
  /** Filter Tipe: entry yang memuat salah satu item ini. */
  itemIds?: string[];
  cursor?: string;
  limit?: number;
}

export interface ArrivalsPageDto {
  items: ArrivalSummaryDto[];
  nextCursor: string | null;
}

export interface GetArrivalInput {
  id: string;
}

export interface ListArrivalRowsInput {
  id: string;
  itemId?: string;
  q?: string;
  cursor?: string;
  limit?: number;
}

export interface ArrivalRowsPageDto {
  items: ArrivalRowDto[];
  nextCursor: string | null;
}

/** Pemetaan manual sementara satu SKU ke Item untuk satu sesi impor (tidak disimpan antar impor; keputusan pemilik 2026-12-18). */
export interface ArrivalSkuMapEntry {
  sku: string;
  itemId: string;
}

export interface CheckArrivalSkusInput {
  brandId: string;
  buId: string;
  skus: string[];
  skuMap?: ArrivalSkuMapEntry[];
}

/** Satu pemeriksaan gerbang tipe: nomor serial (belum/sudah dinormalisasi) terhadap Item yang dipilih. */
export interface CheckArrivalSerialsInput {
  /** Maks. 100 pasang. */
  items: Array<{ serial: string; itemId: string }>;
}

/** Hasil gerbang tipe per masukan (urutan sama dengan masukan); `message` siap tampil bila `ok` false. */
export interface ArrivalSerialCheckDto {
  serial: string;
  itemId: string;
  ok: boolean;
  message?: string;
}

/** Urutan pengelompokan daftar serial lintas entry: Kode BM lalu Tipe, atau Tipe lalu Kode BM. */
export type ArrivalSerialGroupBy = 'entry-item' | 'item-entry';

export interface ListArrivalSerialsInput {
  /** Cari nomor serial (ternormalisasi) atau Carton ID. */
  q?: string;
  groupBy?: ArrivalSerialGroupBy;
  buIds?: string[];
  /** Filter Tipe. */
  itemIds?: string[];
  /** Hanya serial satu entry (isi grup tampilan Per Serial). */
  entryId?: string;
  cursor?: string;
  limit?: number;
}

export interface ListArrivalSerialGroupsInput {
  q?: string;
  groupBy?: ArrivalSerialGroupBy;
  buIds?: string[];
  itemIds?: string[];
  /** Id grup tingkat 1 (entry atau item menurut `groupBy`); tiada = minta tingkat 1. */
  parentId?: string;
  cursor?: string;
  /** 1-50, bawaan 50. */
  limit?: number;
}

export interface ArrivalSerialGroupDto {
  /** Id entry atau id item. */
  id: string;
  kind: 'entry' | 'item';
  /** Nomor entry atau nama tipe. */
  label: string;
  /** Hanya grup entry. */
  arrivedOn?: string;
  /** Jumlah serial sebenarnya di grup menurut filter. */
  count: number;
}

export interface ArrivalSerialGroupsPageDto {
  items: ArrivalSerialGroupDto[];
  nextCursor: string | null;
}

export interface ListArrivalTypeOptionsInput {
  query?: string;
  /** Maks. 20 id: meresolusi nama tipe terpilih. */
  ids?: string[];
  cursor?: string;
  limit?: number;
}

export interface ArrivalTypeOptionsPageDto {
  items: { id: string; label: string }[];
  nextCursor: string | null;
}

export interface ArrivalSerialRowDto extends ArrivalRowDto {
  entryId: string;
  entryNumber: string;
  arrivedOn: string;
  buCode: string;
}

export interface ArrivalSerialsPageDto {
  items: ArrivalSerialRowDto[];
  nextCursor: string | null;
}

export interface ListArrivalItemOptionsInput {
  brandId: string;
  buId: string;
  query?: string;
  /** Maks. 20 id: meresolusi label item terpilih (`query`/`cursor`/`limit` diabaikan). */
  ids?: string[];
  cursor?: string;
  /** 1-50, bawaan 50. */
  limit?: number;
}

export interface ArrivalItemOptionDto {
  id: string;
  model: string;
  brandName: string;
  active: boolean;
  /** Pemanggil boleh mengubah Item ini (level edit pada SEMUA BU Item); dihitung server. */
  canEdit: boolean;
}

export interface ArrivalItemOptionsPageDto {
  items: ArrivalItemOptionDto[];
  nextCursor: string | null;
}

export interface ImportArrivalStartInput {
  clientId: string;
  arrivedOn: string;
  poNumber: string;
  brandId: string;
  buId: string;
  note: string;
  fileName: string;
}

export interface ImportArrivalStartOutput {
  entryId: string;
}

export interface ImportArrivalRowInput {
  serial: string;
  serial2?: string;
  sku: string;
  cartonId: string;
}

export interface ImportArrivalRowsInput {
  id: string;
  chunkIndex: number;
  rows: ImportArrivalRowInput[];
  skuMap?: ArrivalSkuMapEntry[];
}

export interface ImportArrivalRowsOutput {
  accepted: number;
  duplicates: number;
  invalid: number;
}

export interface ImportArrivalFinishInput {
  id: string;
  rowCount: number;
}

export interface UpdateArrivalInput {
  id: string;
  expectedUpdatedAt: string;
  arrivedOn: string;
  poNumber: string;
  note: string;
}

export interface RemoveArrivalInput {
  id: string;
}

export interface RestoreArrivalInput {
  id: string;
}

export interface OcrComputerDto {
  computerId: string;
  name: string;
  phoneConnected: boolean;
  /** Berganti tiap "Putuskan"; dikirim ponsel pada alirannya. */
  linkId: string;
}

export interface OcrCodeInput {
  computerId: string;
}

export interface OcrCodeOutput {
  code: string;
  expiresAt: string;
}

export interface OcrClaimInput {
  code: string;
}

export interface OcrClaimOutput {
  computerId: string;
  name: string;
  linkId: string;
  proof: string;
}

export interface OcrPublishInput {
  computerId: string;
  snapshot: OcrSnapshot;
  /** Naik tiap kiriman; server membuang potret yang tiba terlambat. */
  seq?: number;
}

export interface OcrReplyInput {
  computerId: string;
  commandId: string;
  result: OcrReplyResult;
}

export interface OcrCommandInput {
  computerId: string;
  proof?: string;
  linkId?: string;
  command: OcrCommand;
}
