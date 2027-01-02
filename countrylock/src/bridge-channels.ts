// Konstanta jembatan renderer <-> proses utama yang juga dibutuhkan preload. Dipisah dari
// `bridge-contract.ts` (yang memuat zod) agar bundel preload tetap kecil.

/**
 * Versi kontrak jembatan; renderer menolak jembatan di bawah `MIN_BRIDGE_VERSION`. v13: kemajuan sinkron bundel memuat
 * ukuran dan berkas yang sedang diunduh. Field-nya opsional, jadi UI lama mengabaikannya dan UI baru di jembatan lama
 * jatuh ke hitungan berkas: `UI_MIN_BRIDGE_VERSION` tidak naik. v14: `network` (jaringan komputer, fase 3); di jembatan
 * lama kartu jaringan tidak tampil dan tidak ada gerbang, jadi `UI_MIN_BRIDGE_VERSION` juga tidak naik. v15: `router`
 * (keadaan router jump, hanya-baca, fase 5a); di jembatan lama kartu Router tidak tampil, `UI_MIN_BRIDGE_VERSION` tidak naik.
 * v16: `deviceWeb` (penampil web perangkat di ruang kerja); di jembatan lama panel penampil tidak tampil, `UI_MIN_BRIDGE_VERSION`
 * tidak naik. v17: `credentials` (antrean kredensial tambahan bersama mode Tunggal dan Multi; `device.readInfo` dan `inject.run`
 * boleh tanpa kredensial); di jembatan lama UI memakai alur kredensial lama, `UI_MIN_BRIDGE_VERSION` tidak naik. v18:
 * `routerSync` (terapkan selisih router jump, langkah 3): `readDiff` membaca ulang router dan menghitung selisih,
 * `backupAndApply` mencadangkan keadaan aktual lalu menjalankan rencana yang sudah ditinjau operator; di jembatan
 * lama UI tak menawarkan dialog Terapkan, `UI_MIN_BRIDGE_VERSION` tidak naik. v19: `routerRotation` (rotasi
 * interface Mode Tunggal, fase 6 potongan): pindah port aktif ke router jump tanpa colok-cabut kabel; di
 * jembatan lama baris Interface tidak tampil, `UI_MIN_BRIDGE_VERSION` tidak naik. v20: `bundle.apply` (tombol Terapkan
 * untuk bundel yang diunduh selama inject); jembatan lama mengganti bundel sendiri, `UI_MIN_BRIDGE_VERSION` tidak naik.
 * v21: `routerRotation.moveTo` (ganti Merk beda bridge memindahkan port perangkat); di jembatan lama Merk beda bridge
 * tetap nonaktif selama ada port aktif, `UI_MIN_BRIDGE_VERSION` tidak naik. v22: berkas router `/temp`. v23: `routerMode`
 * (mode router Tunggal/Multi) dan `routerSetup` (router dari pabrik); di jembatan lama tombolnya tak ada,
 * `UI_MIN_BRIDGE_VERSION` tidak naik. v24: `routerSetup` juga menyiapkan router tanpa konfigurasi (`inspect` membawa
 * `kind`, `via`, `port`); jembatan lama mengabaikannya, `UI_MIN_BRIDGE_VERSION` tidak naik. v25: `auth.requestAccess`. v26: `credentials.tryDevice`
 * dan `routerPort`; di jembatan lama keduanya tidak tampil, `UI_MIN_BRIDGE_VERSION` tidak naik. v29: `terminal` (terminal SSH ke router jump dan perangkat); di jembatan lama tab dan
 * tombolnya tidak tampil, `UI_MIN_BRIDGE_VERSION` tidak naik. v30: unduh pembaruan terpisah dari pasang. v31: hasil inject Tunggal
 * disimpan sampai di-ack. v32: OCR Scan (`credentials.addScan`, `attemptSession`); di jembatan lama saklar OCR tidak tampil,
 * `UI_MIN_BRIDGE_VERSION` tidak naik. v33: OCR Link ponsel (`ocrLink.identity|rotate`, `source: 'ocr-phone'`); di jembatan
 * lama sumber Ponsel tidak tampil, `UI_MIN_BRIDGE_VERSION` tidak naik.
 */
export const BRIDGE_VERSION = 33;
export const OCR_BRIDGE_VERSION = 32;
export const OCR_LINK_BRIDGE_VERSION = 33;
export const MIN_BRIDGE_VERSION = 2;

/** Kanal `ipcMain.handle` (permintaan-jawaban): `qc:<grup>:<aksi>`. */
export const BRIDGE_CHANNELS = {
  devicePing: 'qc:device:ping',
  deviceReadInfo: 'qc:device:readInfo',
  deviceReadRouterInfo: 'qc:device:readRouterInfo',
  injectRun: 'qc:inject:run',
  injectCancel: 'qc:inject:cancel',
  injectActive: 'qc:inject:active',
  injectPending: 'qc:inject:pending',
  injectAck: 'qc:inject:ack',
  pendingList: 'qc:pending:list',
  pendingAdd: 'qc:pending:add',
  pendingRemove: 'qc:pending:remove',
  draftLoad: 'qc:draft:load',
  draftSave: 'qc:draft:save',
  authStatus: 'qc:auth:status',
  authLogin: 'qc:auth:login',
  authLogout: 'qc:auth:logout',
  authRequestAccess: 'qc:auth:requestAccess',
  uiReload: 'qc:ui:reload',
  catalogGet: 'qc:catalog:get',
  catalogRefresh: 'qc:catalog:refresh',
  catalogStatus: 'qc:catalog:status',
  // Bundel Country Lock dari server (jembatan v12, `BUNDLE_BRIDGE_VERSION`).
  bundleGet: 'qc:bundle:get',
  bundleApply: 'qc:bundle:apply',
  bundleSync: 'qc:bundle:sync',
  bundleStatus: 'qc:bundle:status',
  // Jaringan komputer (jembatan v14, `NETWORK_BRIDGE_VERSION`): adapter Ethernet QC dan IP bundel.
  networkStatus: 'qc:network:status',
  networkCheck: 'qc:network:check',
  networkApply: 'qc:network:apply',
  networkSetAdapter: 'qc:network:setAdapter',
  networkBypass: 'qc:network:bypass',
  // Router jump, hanya-baca (jembatan v15, `ROUTER_BRIDGE_VERSION`).
  routerStatus: 'qc:router:status',
  routerCheck: 'qc:router:check',
  // Terapkan selisih router jump, langkah 3 (jembatan v18, `ROUTER_SYNC_BRIDGE_VERSION`). Grup kanal "routersync"
  // (huruf kecil) sengaja beda dari grup "router" di atas -- fitur terpisah, hanya berbagi awalan nama properti.
  routerSyncReadDiff: 'qc:routersync:readDiff',
  routerSyncBackupAndApply: 'qc:routersync:backupAndApply',
  // Penampil web perangkat (jembatan v16, `DEVICE_WEB_BRIDGE_VERSION`). Argumen hanya sasaran (merk atau MAC), tak pernah URL.
  deviceWebOpen: 'qc:deviceweb:open',
  deviceWebReload: 'qc:deviceweb:reload',
  deviceWebClose: 'qc:deviceweb:close',
  deviceWebSetBounds: 'qc:deviceweb:setBounds',
  deviceWebSetVisible: 'qc:deviceweb:setVisible',
  deviceWebStatus: 'qc:deviceweb:status',
  deviceWebOpenExternal: 'qc:deviceweb:openExternal',
  // Antrean kredensial tambahan bersama (jembatan v17, `CREDENTIALS_BRIDGE_VERSION`). `credentialStatus` hanya
  // jumlah; `credentialList` mengembalikan `{id, username, password}` LENGKAP (keputusan pemilik produk
  // 2026-12-07, butir 63: membalik rancangan awal "sandi tak pernah keluar dari proses utama" — lihat
  // `docs/superpowers/specs/2026-12-07-country-lock-workbench-design.md` §5.10) agar panel kontrol dapat
  // menampilkan dan menyunting sandi tersimpan apa adanya, bukan disamarkan.
  credentialAdd: 'qc:credentials:add',
  credentialAddScan: 'qc:credentials:addScan',
  credentialStatus: 'qc:credentials:status',
  credentialList: 'qc:credentials:list',
  credentialUpdate: 'qc:credentials:update',
  credentialRemove: 'qc:credentials:remove',
  credentialTry: 'qc:credentials:try',
  ocrLinkIdentity: 'qc:ocrlink:identity',
  ocrLinkRotate: 'qc:ocrlink:rotate',
  routerPortInspect: 'qc:routerport:inspect',
  routerPortAdd: 'qc:routerport:add',
  // Mode Multi-Device (jembatan v9, `MULTI_BRIDGE_VERSION`).
  multiStart: 'qc:multi:start',
  multiStop: 'qc:multi:stop',
  multiScan: 'qc:multi:scan',
  multiSetConcurrency: 'qc:multi:setConcurrency',
  multiSetAutoInject: 'qc:multi:setAutoInject',
  multiInjectDevice: 'qc:multi:injectDevice',
  multiCancelDevice: 'qc:multi:cancelDevice',
  multiInjectAll: 'qc:multi:injectAll',
  multiStopQueue: 'qc:multi:stopQueue',
  multiCancelAll: 'qc:multi:cancelAll',
  multiAddCredential: 'qc:multi:addCredential',
  multiSetBlocked: 'qc:multi:setBlocked',
  multiSetRegistered: 'qc:multi:setRegistered',
  multiSnapshot: 'qc:multi:snapshot',
  multiPendingEvents: 'qc:multi:pendingEvents',
  multiAckInjected: 'qc:multi:ackInjected',
  multiOpenWeb: 'qc:multi:openWeb',
  // Pembaruan aplikasi dari layar penahan (jembatan v10, `APP_BRIDGE_VERSION`).
  appVersion: 'qc:app:version',
  appUpdate: 'qc:app:update',
  appCheck: 'qc:app:check',
  appOpenDownloads: 'qc:app:openDownloads',
  // Unduh-saja, pasang, dan progres pembaruan (jembatan v30, `APP_DOWNLOAD_BRIDGE_VERSION`).
  appDownload: 'qc:app:download',
  appInstall: 'qc:app:install',
  appState: 'qc:app:state',
  appReportUnsaved: 'qc:app:reportUnsaved',
  // Rotasi interface Mode Tunggal (jembatan v19, `ROUTER_ROTATION_BRIDGE_VERSION`). Grup kanal "routerrotation"
  // (huruf kecil semua di STRING kanal, pola sama dengan "routersync" di atas -- hanya KUNCI properti yang
  // camelCase) terpisah dari "router" (hanya-baca, v15) dan "routersync" (terapkan selisih, v18).
  routerRotationInterfaces: 'qc:routerrotation:interfaces',
  routerRotationCandidates: 'qc:routerrotation:candidates',
  routerRotationSetCandidates: 'qc:routerrotation:setCandidates',
  routerRotationSwitchTo: 'qc:routerrotation:switchTo',
  routerRotationMoveTo: 'qc:routerrotation:moveTo',
  routerRotationStatus: 'qc:routerrotation:status',
  routerModeStatus: 'qc:routermode:status',
  routerModeApply: 'qc:routermode:apply',
  routerSetupInspect: 'qc:routersetup:inspect',
  routerSetupEnableAdvanced: 'qc:routersetup:enableAdvanced',
  routerSetupRun: 'qc:routersetup:run',
  routerSetupDeviceMode: 'qc:routersetup:deviceMode',
  routerSetupRequestAdvanced: 'qc:routersetup:requestAdvanced',
  // Terminal SSH (jembatan v29, `TERMINAL_BRIDGE_VERSION`). Argumen hanya sasaran, tak pernah alamat atau sandi.
  terminalOpen: 'qc:terminal:open',
  terminalWrite: 'qc:terminal:write',
  terminalResize: 'qc:terminal:resize',
  terminalClose: 'qc:terminal:close',
} as const satisfies Record<string, string>;

/** Kanal peristiwa satu arah proses utama -> renderer (`webContents.send`); bukan `handle`. */
export const INJECT_PROGRESS_EVENT = 'qc:inject:progress';
/**
 * v31: hasil inject Tunggal disimpan proses utama sampai di-ack (`inject.pending|ack`) dan inject yang sedang berjalan
 * dapat dibaca (`inject.active`), agar selamat dari muat ulang tampilan. `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan.
 */
export const SINGLE_EVENT_BRIDGE_VERSION = 31;
/** Pesan catatan yang dibuat saat skrip mulai dan belum diganti hasil (mis. aplikasi mati di tengahnya). */
export const UNKNOWN_INJECT_MESSAGE = 'Hasil inject tidak diketahui';
/** `ActiveInject | null` (proses utama -> renderer). */
export const INJECT_ACTIVE_EVENT = 'qc:inject:activeState';
/** Peristiwa status login berubah (proses utama -> renderer); isinya hanya `AuthStatus`, tanpa token. */
export const AUTH_CHANGE_EVENT = 'qc:auth:change';
/** Bundel UI baru sudah diunduh dan diverifikasi (proses utama -> renderer); isinya `UiUpdateInfo`. */
export const UI_UPDATE_READY_EVENT = 'qc:ui:updateReady';
/**
 * Ada notifikasi baru dari aliran SSE proses utama (proses utama -> renderer). TANPA muatan: renderer hanya memuat
 * ulang lonceng lewat API (izin dan isi tetap dari jalur baca). Diperkenalkan di jembatan v4.
 */
export const NOTIFICATIONS_CHANGE_EVENT = 'qc:notifications:changed';
/** Katalog Tipe offline berubah (proses utama -> renderer); isinya hanya `CatalogStatus`. Diperkenalkan di jembatan v5. */
export const CATALOG_CHANGE_EVENT = 'qc:catalog:changed';
/**
 * Snapshot mesin Multi-Device berubah (proses utama -> renderer); isinya `MultiSnapshot` (tanpa sandi). Diperkenalkan
 * di jembatan v9.
 */
export const MULTI_CHANGE_EVENT = 'qc:multi:changed';
/**
 * Jembatan paling rendah yang punya `multi` (mode Multi-Device Ubiquiti, 2026-11-19). UI menyembunyikan mode Multi bila
 * jembatannya lebih rendah; `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan (mode tunggal tetap jalan di jembatan lama).
 */
export const MULTI_BRIDGE_VERSION = 9;
/**
 * Jembatan paling rendah yang punya `app` (versi terpasang, "Perbarui sekarang" tanpa dialog, buka halaman unduhan):
 * dipakai layar penahan saat versi aplikasi di bawah `minClient` server. Renderer memeriksa versinya sebelum memakai;
 * `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan (UI yang lebih baru tetap jalan di aplikasi lama, hanya tanpa layar itu).
 */
export const APP_BRIDGE_VERSION = 10;
/**
 * Jembatan v25: `auth.requestAccess` dan `AuthStatus.accessRequest` (permintaan akses dari halaman login). Di jembatan
 * lama tombolnya tidak muncul, `UI_MIN_BRIDGE_VERSION` tidak naik.
 */
export const ACCESS_REQUEST_BRIDGE_VERSION = 25;
/**
 * Jembatan paling rendah yang mengisi `AuthStatus.error` (login ditolak server: `LOGIN_FAILED` atau `NOT_WHITELISTED`,
 * 2026-11-24). UI yang lebih baru tetap jalan di jembatan lama dengan pesan login gagal yang umum (field `undefined`);
 * `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan.
 */
export const AUTH_ERROR_BRIDGE_VERSION = 11;
/** Maks. id peristiwa `injected` per panggilan `multi.ackInjected` (renderer meng-ack per potongan sebesar ini). */
export const MULTI_ACK_MAX = 500;
/** Jembatan paling rendah yang punya `catalog` (katalog Tipe offline); UI yang lebih baru memeriksa versinya sebelum memakai. */
export const CATALOG_BRIDGE_VERSION = 5;
/**
 * Jalur gambar katalog di origin `app://qc`: `/catalog-files/<id>` disajikan proses utama dari cache lokal (id divalidasi
 * ketat; tak ada jalur berkas yang melewati jembatan).
 */
export const CATALOG_FILES_PATH = '/catalog-files/';
/**
 * Jembatan paling rendah yang menerima BU dan lokasi pada `pending.add` (`buId`/`buLabel`/`locationId`/`locationLabel`):
 * skema argumennya ketat, jadi UI yang lebih baru hanya mengirim field itu (dan hanya menampilkan pilihannya) bila
 * jembatannya sudah v6.
 */
export const PENDING_TARGET_BRIDGE_VERSION = 6;
/**
 * Jembatan paling rendah yang menerima `itemId` dan `clientId` pada `pending.add` (bahan unggah ke Serial Number, Fase 5):
 * UI yang lebih baru hanya mengirim field itu dan hanya mengaktifkan tombol Unggah bila jembatannya sudah v7.
 */
export const PENDING_UPLOAD_BRIDGE_VERSION = 7;
/** Jembatan paling rendah yang punya `notifications.onChange`; UI lama/baru tetap berjalan tanpanya (hanya polling). */
export const NOTIFICATIONS_BRIDGE_VERSION = 4;
/**
 * Jembatan paling rendah yang punya `draft` (draft Catat Serial Number di SQLite proses utama; Catat Serial Number
 * bersama, 2026-11-18). UI yang dibangun dari repo ini memakainya, jadi `UI_MIN_BRIDGE_VERSION` mengikutinya.
 */
export const DRAFT_BRIDGE_VERSION = 8;
/**
 * Batas baris snapshot draft (sama dengan `SERIAL_LIMITS.tableRows`; dijaga tes web) dan ukuran JSON-nya.
 * 32 MiB (naik dari 8 MiB untuk Form QC): menampung satu batch penuh (200 baris) jawaban form batas maksimum
 * (60 isian x 2000 karakter + catatan tidak lolos) maupun 1000 baris berform ukuran wajar, sambil tetap membatasi
 * memori IPC dari renderer.
 */
export const DRAFT_MAX_ROWS = 1000;
export const DRAFT_MAX_BYTES = 32 * 1024 * 1024;
/**
 * Status sinkron bundel Country Lock berubah (proses utama -> renderer); isinya hanya `BundleStatus`, tanpa token.
 * Diperkenalkan di jembatan v12.
 */
export const BUNDLE_CHANGE_EVENT = 'qc:bundle:changed';
/**
 * Jembatan paling rendah yang punya `bundle` (bundel Country Lock dari server: pengaturan, firmware, dan skrip). Jembatan
 * ini juga MENGHAPUS `package.*` dan `multi.prepareBridge`, jadi UI yang dibangun dari repo ini mensyaratkannya
 * (`UI_MIN_BRIDGE_VERSION`).
 */
export const BUNDLE_BRIDGE_VERSION = 12;
/** Jembatan paling rendah yang punya `bundle.apply`; `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan. */
export const BUNDLE_APPLY_BRIDGE_VERSION = 20;
/** Status jaringan komputer berubah (proses utama -> renderer); isinya hanya `NetworkStatus`. Diperkenalkan di jembatan v14. */
export const NETWORK_CHANGE_EVENT = 'qc:network:changed';
/**
 * Jembatan paling rendah yang punya `network` (pemeriksaan dan perbaikan IP bundel di adapter Ethernet, gerbang inject).
 * UI memeriksa versinya sebelum menampilkan kartu jaringan; `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan.
 */
export const NETWORK_BRIDGE_VERSION = 14;
/** Status router jump berubah (proses utama -> renderer); isinya hanya `RouterStatus`, tanpa sandi. Diperkenalkan di jembatan v15. */
export const ROUTER_CHANGE_EVENT = 'qc:router:changed';
/**
 * Jembatan paling rendah yang punya `router` (pemeriksaan router jump hanya-baca). UI memeriksa versinya sebelum menampilkan
 * kartu Router; `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan.
 */
export const ROUTER_BRIDGE_VERSION = 15;
/** Status penampil web perangkat berubah (proses utama -> renderer); isinya hanya `DeviceWebStatus`. Diperkenalkan di jembatan v16. */
export const DEVICE_WEB_CHANGE_EVENT = 'qc:deviceweb:changed';
/**
 * Jembatan paling rendah yang punya `deviceWeb` (penampil halaman web perangkat di dalam aplikasi). UI memeriksa versinya
 * sebelum menampilkan panel; `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan.
 */
export const DEVICE_WEB_BRIDGE_VERSION = 16;
/** Antrean kredensial berubah (proses utama -> renderer); isinya hanya `CredentialStatusDto` (jumlah, tanpa sandi). Jembatan v17. */
export const CREDENTIALS_CHANGE_EVENT = 'qc:credentials:changed';
/**
 * Jembatan paling rendah yang punya `credentials` (antrean kredensial tambahan di proses utama, dibagi mode Tunggal dan
 * Multi) dan menerima `device.readInfo`/`inject.run` tanpa kredensial. UI memeriksa versinya; `UI_MIN_BRIDGE_VERSION` TIDAK
 * dinaikkan.
 */
export const CREDENTIALS_BRIDGE_VERSION = 17;
/**
 * Progres eksekusi rencana penerapan router jump berubah (proses utama -> renderer); isinya langkah yang sudah
 * selesai dan yang tersisa (`ApplyStep[]` masing-masing, tanpa sandi). Diperkenalkan di jembatan v18.
 */
export const ROUTER_SYNC_PROGRESS_EVENT = 'qc:routersync:progress';
/**
 * Jembatan paling rendah yang punya `routerSync` (terapkan selisih router jump, langkah 3: `readDiff`,
 * `backupAndApply`, `onProgress`). UI memeriksa versinya sebelum menampilkan dialog Terapkan; `UI_MIN_BRIDGE_VERSION`
 * TIDAK dinaikkan.
 */
export const ROUTER_SYNC_BRIDGE_VERSION = 18;
/**
 * Jembatan paling rendah yang punya `routerRotation` (pindah port aktif Mode Tunggal ke router jump tanpa
 * colok-cabut kabel). UI memeriksa versinya sebelum menampilkan baris Interface; `UI_MIN_BRIDGE_VERSION` TIDAK
 * dinaikkan.
 */
export const ROUTER_ROTATION_BRIDGE_VERSION = 19;
/** Jembatan paling rendah yang punya `routerRotation.moveTo` (pindah port perangkat ke bridge Merk lain). */
export const ROUTER_BRAND_MOVE_BRIDGE_VERSION = 21;
/** Kemajuan kiriman berkas `/temp` (proses utama -> renderer); isinya `RouterFileSyncProgress`. */
export const ROUTER_FILES_PROGRESS_EVENT = 'qc:routersync:files';
/** Jembatan paling rendah yang mengirim berkas router (`routerSync.readDiff().files`, `onFileProgress`). */
export const ROUTER_FILES_BRIDGE_VERSION = 22;
/** Jembatan paling rendah yang punya `routerMode` dan `routerSetup`. */
export const ROUTER_MODE_BRIDGE_VERSION = 23;
/** Jembatan paling rendah yang menyiapkan router kosong. */
export const ROUTER_BLANK_BRIDGE_VERSION = 24;
/** v26: `credentials.tryDevice` (uji lalu ingat kredensial perangkat target). */
export const CREDENTIAL_TRY_BRIDGE_VERSION = 26;
/** v26: `routerPort.inspect|add` (masukkan port tanpa IP ke bridge komputer). */
export const ROUTER_PORT_BRIDGE_VERSION = 26;
/** v27: `app.check` (cek versi beserta catatan rilis, tanpa mengunduh). */
export const UPDATE_CHECK_BRIDGE_VERSION = 27;
/** v28: `deviceWeb.openExternal` (buka alamat penampil di peramban sistem). */
export const DEVICE_WEB_EXTERNAL_BRIDGE_VERSION = 28;
/** v29: `terminal` (terminal SSH di panel bawah). UI memeriksa versinya; `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan. */
export const TERMINAL_BRIDGE_VERSION = 29;
/** Keluaran sesi terminal (proses utama -> renderer): `{ id, data }`, `data` byte mentah (UTF-8 bisa terpotong). */
export const TERMINAL_DATA_EVENT = 'qc:terminal:data';
/** Keadaan sesi terminal (proses utama -> renderer): `TerminalStatusDto`, tanpa sandi atau teks galat. */
export const TERMINAL_STATUS_EVENT = 'qc:terminal:status';
/**
 * v30: progres unduhan pembaruan, unduh terpisah dari pasang, dan laporan "isian belum tersimpan" dari renderer (dipakai
 * pasang saat jendela ditutup). UI memeriksa versinya; `UI_MIN_BRIDGE_VERSION` TIDAK dinaikkan.
 */
export const APP_DOWNLOAD_BRIDGE_VERSION = 30;
export const APP_UPDATE_EVENT = 'qc:app:updateState';
/** v30: "Hentikan" sedang berjalan (`true`) atau sudah selesai/batal (`false`). */
export const APP_STOPPING_EVENT = 'qc:app:stopping';
/** Panjang maksimum satu `terminal.write`; renderer memecah tempelan yang lebih panjang. */
export const TERMINAL_WRITE_MAX = 4096;
