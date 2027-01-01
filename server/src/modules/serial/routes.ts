import type { RouteTable } from '@server/core/router';
import { expectNull, validateIdBatch } from '@server/core/validate';
import { actOnSerial } from './act';
import { getSerialSettings, saveSerialSettings } from './alert';
import { getSerialCase, listSerialCases } from './case-list';
import { queryCreatorOptions } from './creator-options';
import { serialHistory } from './history';
import { previewSerialImport } from './import-preview';
import { fetchSheet, validateFetchSheet } from './import-sheet';
import { updateSerialInject } from './inject-update';
import {
  getProof,
  removeProof,
  replaceProof,
  restampProofs,
  retryProof,
  uploadProof,
} from './proof/service';
import {
  validateGetSerialProof,
  validateRemoveSerialProof,
  validateReplaceSerialProof,
  validateRestampSerialProofs,
  validateRetrySerialProof,
  validateUploadSerialProof,
} from './proof/validate';
import { lookupSerialsMany } from './recheck-entry';
import { RecorderResolver } from './recorder';
import { lookupSerials, reportNewSerial } from './report';
import { actSerialReportBatch, serviceBatchSerialReport } from './report-batch';
import { createSerialReport } from './report-create';
import {
  addSerialReportUnits,
  removeSerialReportUnits,
  updateSerialReport,
  updateSerialReportUnit,
} from './report-manage';
import { getSerialReport, listSerialReports } from './report-read';
import {
  validateAddSerialReportUnits,
  validateCreateSerialReport,
  validateGetSerialReport,
  validateRemoveSerialReportUnits,
  validateSerialReportActBatch,
  validateSerialReportList,
  validateSerialReportServiceBatch,
  validateUpdateSerialReport,
  validateUpdateSerialReportUnit,
} from './report-validate';
import {
  buOptions,
  getSerial,
  listSerials,
  locationOptions,
  queryItemOptions,
  saveSerialBatch,
  stickerOptions,
  updateSerial,
  updateSerialBatch,
} from './service';
import {
  effectiveServiceLocations,
  getServiceSettings,
  saveServiceSettings,
} from './service-locations';
import { removeSerial, removeSerialBatch, restoreSerial, restoreSerialBatch } from './soft-delete';
import { applyStickersBatch } from './stickers-batch';
import { checkSerialTypes } from './type-check';
import {
  validateApplyStickersBatch,
  validateGetSerial,
  validateGetSerialCase,
  validateListSerialCreatorOptions,
  validateListSerialItemOptions,
  validateSaveSerialBatch,
  validateSaveSerialServiceSettings,
  validateSaveSerialSettings,
  validateSerialAct,
  validateSerialCaseList,
  validateSerialHistory,
  validateSerialImportPreview,
  validateSerialList,
  validateSerialLookup,
  validateSerialLookupMany,
  validateSerialReportNew,
  validateSerialRowStickerOptions,
  validateSerialStickerOptions,
  validateSerialTypeCheck,
  validateUpdateSerial,
  validateUpdateSerialBatch,
  validateUpdateSerialInject,
} from './validate';

type SerialMethod =
  | 'serials.itemOptions'
  | 'serials.creatorOptions'
  | 'serials.buOptions'
  | 'serials.stickerOptions'
  | 'serials.rowStickerOptions'
  | 'serials.importPreview'
  | 'serials.typeCheck'
  | 'serials.locationOptions'
  | 'serials.serviceLocations'
  | 'serials.lookup'
  | 'serials.lookupMany'
  | 'serials.fetchSheet'
  | 'serials.reportNew'
  | 'serials.saveBatch'
  | 'serials.updateInject'
  | 'serials.get'
  | 'serials.list'
  | 'serials.remove'
  | 'serials.removeBatch'
  | 'serials.restore'
  | 'serials.restoreBatch'
  | 'serials.applyStickersBatch'
  | 'serials.update'
  | 'serials.updateBatch'
  | 'serials.act'
  | 'serials.history'
  | 'serialSettings.get'
  | 'serialSettings.save'
  | 'serialServiceSettings.get'
  | 'serialServiceSettings.save'
  | 'serialCases.list'
  | 'serialCases.get'
  | 'serialReports.list'
  | 'serialReports.create'
  | 'serialReports.get'
  | 'serialReports.update'
  | 'serialReports.addUnits'
  | 'serialReports.removeUnits'
  | 'serialReports.updateUnit'
  | 'serialReports.actBatch'
  | 'serialReports.serviceBatch'
  | 'serialProofs.upload'
  | 'serialProofs.get'
  | 'serialProofs.remove'
  | 'serialProofs.retry'
  | 'serialProofs.replace'
  | 'serialProofs.restamp';

/** Pembaca serial: level `view` pada `serial` ATAU `serialservice` (BU dibatasi handler). */
const READ_PERMISSION = {
  anyOf: [
    { module: 'serial', level: 'view' },
    { module: 'serialservice', level: 'view' },
  ],
} as const;

/**
 * Serial Number (modul ber-BU `serial`): izin rute memakai level global `serial` (tertinggi di antara penugasan BU);
 * pembatasan per BU dilakukan handler. Pemilih item terbuka bagi pembaca (`serial`/`serialservice: view`); pemilih stiker,
 * lokasi, dan pencatatan butuh `serial: edit`.
 */
export function serialRoutes(): Pick<RouteTable, SerialMethod> {
  return {
    // Terbuka bagi pembaca (filter item di daftar); cakupan BU dihitung handler.
    'serials.itemOptions': {
      permission: READ_PERMISSION,
      validate: validateListSerialItemOptions,
      handler: (input, ctx) => queryItemOptions(ctx.env, ctx.user, input),
    },
    // Pilihan filter "Dicatat oleh": pencatat serial yang boleh dibaca pemanggil (tanpa izin `access`).
    'serials.creatorOptions': {
      permission: READ_PERMISSION,
      validate: validateListSerialCreatorOptions,
      handler: (input, ctx) => queryCreatorOptions(ctx.env, ctx.user, input),
    },
    // Pemilih BU pencatatan: terbuka bagi pembaca seperti `serials.itemOptions`; cakupan BU dihitung handler.
    'serials.buOptions': {
      permission: READ_PERMISSION,
      validate: expectNull,
      handler: (_input, ctx) => buOptions(ctx.env, ctx.user),
    },
    // Dipakai juga dialog konfirmasi Catat Serial WH, jadi pemegang `serialwh: edit` ikut diizinkan (cabang di handler).
    'serials.stickerOptions': {
      permission: {
        anyOf: [
          { module: 'serial', level: 'edit' },
          { module: 'serialwh', level: 'edit' },
        ],
      },
      validate: validateSerialStickerOptions,
      handler: (input, ctx) => stickerOptions(ctx.env, ctx.user, input),
    },
    // Pilihan stiker baris draft milik pencatat lain (izin pencatat).
    'serials.rowStickerOptions': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSerialRowStickerOptions,
      handler: async ({ recorder, ...input }, ctx) => {
        const resolver = new RecorderResolver(ctx.env, ctx.user);
        const actor = await resolver.actorFor(recorder, input.buId, input.itemId);
        return stickerOptions(ctx.env, actor.effective, input);
      },
    },
    // Pratinjau halaman impor (menurut tanggal catat).
    'serials.typeCheck': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSerialTypeCheck,
      handler: (input, ctx) => checkSerialTypes(ctx.env, ctx.user, input),
    },
    'serials.importPreview': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSerialImportPreview,
      handler: (input, ctx) => previewSerialImport(ctx.env, ctx.user, input),
    },
    // Setiap lokasi aktif boleh dipilih (tanpa filter penugasan lokasi): lokasi pencatatan. Hanya pencatat (`serial: edit`);
    // tim servis tidak lagi memilih lokasi (kembali ke QC otomatis ke lokasi QC asal; laporan rusak 2026-11-14 §3 butir h).
    'serials.locationOptions': {
      permission: { module: 'serial', level: 'edit' },
      validate: expectNull,
      handler: (_input, ctx) => locationOptions(ctx.env),
    },
    // Lokasi servis efektif (konfigurasi tim servis) bagi pencatat: bahan dialog Kirim ke servis. Tidak memuat daftar
    // penerima surel dan tidak membuka `serialSettings.get`.
    'serials.serviceLocations': {
      permission: { module: 'serial', level: 'edit' },
      validate: expectNull,
      handler: async (_input, ctx) => ({ locations: await effectiveServiceLocations(ctx.env) }),
    },
    // Lapor Rusak (halaman dan tombol di detail): `serial: edit`; pencarian hanya pada BU yang boleh ditulis.
    'serials.lookup': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSerialLookup,
      handler: (input, ctx) => lookupSerials(ctx.env, ctx.user, input),
    },
    // Draft Catat: serial yang sudah ada (pengungkapan minimal lintas BU; spek serial unik se-sistem §5.4).
    'serials.lookupMany': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSerialLookupMany,
      handler: (input, ctx) => lookupSerialsMany(ctx.env, ctx.user, input),
    },
    // Impor draft Catat dari Google Spreadsheet publik; server tak memakai kredensial apa pun.
    'serials.fetchSheet': {
      // Dipakai juga impor Barang Masuk (spek 2026-12-26 §9); kuota percobaan satu untuk keduanya.
      permission: {
        anyOf: [
          { module: 'serial', level: 'edit' },
          { module: 'arrival', level: 'edit' },
        ],
      },
      validate: validateFetchSheet,
      handler: (input, ctx) => fetchSheet(ctx.env, ctx.user, input),
    },
    'serials.reportNew': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSerialReportNew,
      handler: (input, ctx) => reportNewSerial(ctx.env, input, ctx.user),
    },
    // Daftar Laporan: pembaca serial ATAU serialservice (BU dibatasi handler; tidak dibatasi status serial).
    'serialCases.list': {
      permission: READ_PERMISSION,
      validate: validateSerialCaseList,
      handler: (input, ctx) => listSerialCases(ctx.env, ctx.user, input),
    },
    // Detail laporan: izin yang sama dengan daftar; akses = hak baca serial induk (handler; serial terhapus = NOT_FOUND).
    'serialCases.get': {
      permission: READ_PERMISSION,
      validate: validateGetSerialCase,
      handler: (input, ctx) => getSerialCase(ctx.env, ctx.user, input),
    },
    // Laporan Rusak banyak unit (`serialReports.*`).
    'serialReports.list': {
      permission: READ_PERMISSION,
      validate: validateSerialReportList,
      handler: (input, ctx) => listSerialReports(ctx.env, ctx.user, input),
    },
    'serialReports.create': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateCreateSerialReport,
      handler: (input, ctx) => createSerialReport(ctx.env, ctx.user, input),
    },
    'serialReports.get': {
      permission: READ_PERMISSION,
      validate: validateGetSerialReport,
      handler: (input, ctx) => getSerialReport(ctx.env, ctx.user, input),
    },
    'serialReports.update': {
      permission: {
        anyOf: [
          { module: 'serial', level: 'edit' },
          { module: 'serialservice', level: 'edit' },
        ],
      },
      validate: validateUpdateSerialReport,
      handler: (input, ctx) => updateSerialReport(ctx.env, ctx.user, input),
    },
    'serialReports.addUnits': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateAddSerialReportUnits,
      handler: (input, ctx) => addSerialReportUnits(ctx.env, ctx.user, input),
    },
    'serialReports.removeUnits': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateRemoveSerialReportUnits,
      handler: (input, ctx) => removeSerialReportUnits(ctx.env, ctx.user, input),
    },
    'serialReports.updateUnit': {
      permission: {
        anyOf: [
          { module: 'serial', level: 'edit' },
          { module: 'serialservice', level: 'edit' },
        ],
      },
      validate: validateUpdateSerialReportUnit,
      handler: (input, ctx) => updateSerialReportUnit(ctx.env, ctx.user, input),
    },
    'serialReports.actBatch': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSerialReportActBatch,
      handler: (input, ctx) => actSerialReportBatch(ctx.env, ctx.user, input),
    },
    'serialReports.serviceBatch': {
      permission: { module: 'serialservice', level: 'edit' },
      validate: validateSerialReportServiceBatch,
      handler: (input, ctx) => serviceBatchSerialReport(ctx.env, ctx.user, input),
    },
    // Bukti foto QC: unggah, buang, dan coba lagi butuh `serial: edit` (global; BU diperiksa saat foto ditautkan pada
    // Simpan dan pada buang/coba lagi foto yang sudah punya serial). Ambil: pembaca serial atau serialservice; draft hanya
    // terbaca pengunggahnya dan selebihnya dibatasi BU serial (handler).
    'serialProofs.upload': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateUploadSerialProof,
      handler: (input, ctx) => uploadProof(ctx.env, input, ctx.user),
    },
    'serialProofs.get': {
      permission: READ_PERMISSION,
      validate: validateGetSerialProof,
      handler: (input, ctx) => getProof(ctx.env, input, ctx.user),
    },
    'serialProofs.remove': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateRemoveSerialProof,
      handler: (input, ctx) => removeProof(ctx.env, input, ctx.user),
    },
    'serialProofs.retry': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateRetrySerialProof,
      handler: (input, ctx) => retryProof(ctx.env, input, ctx.user),
    },
    // Unggah ulang (ganti foto bermasalah dengan unggahan draft baru): butuh `serial: edit`; hak atas foto lama = aturan
    // Buang/Coba lagi (`canManageProof`), diperiksa handler.
    'serialProofs.replace': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateReplaceSerialProof,
      handler: (input, ctx) => replaceProof(ctx.env, input, ctx.user),
    },
    // Perbarui cap semua foto serial: gerbang kasar `serial: manage`; hak pada BU saat ini diperiksa handler.
    'serialProofs.restamp': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateRestampSerialProofs,
      handler: (input, ctx) => restampProofs(ctx.env, input, ctx.user),
    },
    'serials.list': {
      permission: READ_PERMISSION,
      validate: validateSerialList,
      handler: (input, ctx) => listSerials(ctx.env, ctx.user, input),
    },
    // Hapus lunak dan pulihkan (fase 4d): gerbang kasar `serial: manage`; hak atas SEMUA BU riwayat tiap serial diperiksa
    // handler (di luar hak = `NOT_FOUND` seragam).
    'serials.remove': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateGetSerial,
      handler: (input, ctx) => removeSerial(ctx.env, input, ctx.user),
    },
    'serials.removeBatch': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateIdBatch,
      handler: (input, ctx) => removeSerialBatch(ctx.env, input, ctx.user),
    },
    'serials.restore': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateGetSerial,
      handler: (input, ctx) => restoreSerial(ctx.env, input, ctx.user),
    },
    'serials.restoreBatch': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateIdBatch,
      handler: (input, ctx) => restoreSerialBatch(ctx.env, input, ctx.user),
    },
    // Tempel stiker massal (keputusan pemilik 2026-11-22 K2): atomik; hak per baris (BU, status, posisi) dinilai handler
    // lewat tabel transisi yang sama dengan `serials.act`.
    'serials.applyStickersBatch': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateApplyStickersBatch,
      handler: (input, ctx) => applyStickersBatch(ctx.env, input, ctx.user),
    },
    'serials.history': {
      permission: READ_PERMISSION,
      validate: validateSerialHistory,
      handler: (input, ctx) => serialHistory(ctx.env, ctx.user, input),
    },
    'serials.get': {
      permission: READ_PERMISSION,
      validate: validateGetSerial,
      handler: (input, ctx) => getSerial(ctx.env, ctx.user, input),
    },
    'serials.update': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateUpdateSerial,
      handler: (input, ctx) => updateSerial(ctx.env, input, ctx.user),
    },
    'serials.updateBatch': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateUpdateSerialBatch,
      handler: (input, ctx) => updateSerialBatch(ctx.env, input, ctx.user),
    },
    // Gerbang kasar: `serial: edit` ATAU `serialservice: edit`. Modul yang berlaku per aksi ditentukan tabel transisi
    // (`shared/serial-flow.ts`) menurut STATUS serial pada BU-nya, dinilai di `act.ts`.
    'serials.act': {
      permission: {
        anyOf: [
          { module: 'serial', level: 'edit' },
          { module: 'serialservice', level: 'edit' },
        ],
      },
      validate: validateSerialAct,
      handler: (input, ctx) => actOnSerial(ctx.env, input, ctx.user),
    },
    // Penerima surel bersifat global: pemeriksaan "semua BU" ada di handler (`assertCanManageSerialSettings`).
    'serialSettings.get': {
      permission: { module: 'serial', level: 'manage' },
      validate: expectNull,
      handler: (_input, ctx) => getSerialSettings(ctx.env, ctx.user),
    },
    'serialSettings.save': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateSaveSerialSettings,
      handler: (input, ctx) => saveSerialSettings(ctx.env, input, ctx.user),
    },
    // Konfigurasi lokasi tim servis (global): hak yang sama dengan penerima surel, "semua BU" diperiksa di handler.
    'serialServiceSettings.get': {
      permission: { module: 'serial', level: 'manage' },
      validate: expectNull,
      handler: (_input, ctx) => getServiceSettings(ctx.env, ctx.user),
    },
    'serialServiceSettings.save': {
      permission: { module: 'serial', level: 'manage' },
      validate: validateSaveSerialServiceSettings,
      handler: (input, ctx) => saveServiceSettings(ctx.env, input, ctx.user),
    },
    'serials.updateInject': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateUpdateSerialInject,
      handler: (input, ctx) => updateSerialInject(ctx.env, input, ctx.user),
    },
    'serials.saveBatch': {
      permission: { module: 'serial', level: 'edit' },
      validate: validateSaveSerialBatch,
      handler: (input, ctx) => saveSerialBatch(ctx.env, input, ctx.user),
    },
  };
}
