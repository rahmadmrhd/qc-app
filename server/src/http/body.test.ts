import { describe, expect, test } from 'bun:test';
import { QC_FORM_ITEMS_MAX } from '@server/modules/qcform/validate';
import { API_ROUTES, toRequestParts } from '@shared/api';
import { ARRIVAL_LIMITS } from '@shared/arrival';
import { BATCH_MAX } from '@shared/batch';
import type { ApiId, ApiInput } from '@shared/contract';
import {
  CL_BINARY_MAX_BYTES,
  CL_FILES_MAX,
  CL_PATH_MAX,
  CL_TEXT_MAX_BYTES,
  FIRMWARE_CODE_MAX,
} from '@shared/countrylock-bundle';
import { CL_BATCH_TARGETS_MAX } from '@shared/countrylock-operations';
import { WIDGET_IDS } from '@shared/dashboard';
import { MARKDOWN_MAX_LENGTH, MAX_IMAGE_BYTES } from '@shared/files';
import { HANDOVER_LIMITS } from '@shared/handover';
import { ITEM_FILTER_LIMITS, type ItemFilter } from '@shared/item-match';
import { ITEM_LIMITS } from '@shared/items';
import { POSTEL_LIMITS } from '@shared/postel';
import { QC_FORM_LIMITS } from '@shared/qc-form';
import { DEFAULT_QR_LAYOUT, DEFAULT_QR_STYLE, QR_LIMITS } from '@shared/qrcode';
import { WAREHOUSE_BOX_LIMITS, WAREHOUSE_LIMITS } from '@shared/serial-warehouse';
import {
  SERIAL_LIMITS,
  SERIAL_PROOF_LIMITS,
  SERIAL_RECORDER_TOKEN_MAX,
  SERIAL_REPORT_LIMITS,
} from '@shared/serials';
import { GUIDE_LIMITS, INSTRUCTION_LIMITS, STICKER_LIMITS } from '@shared/stickers';
import { MAX_JSON_BODY_BYTES, MAX_REQUEST_BODY_BYTES } from './body';

// Batas JSON REST 2 MB (keputusan pemilik 2026-11-06): muatan sah terbesar tiap rute JSON harus muat dengan lega.
// Karakter terburuk di JSON = karakter kendali (`\u0001`, 6 byte per karakter); emoji hanya 4 byte.

const WORST_CHAR = String.fromCharCode(1);
const text = (chars: number) => WORST_CHAR.repeat(chars);
/** Teks 3-byte terburuk yang lolos validator (karakter kontrol 6-byte ditolak di label, bantuan, dan pilihan form QC). */
const kanji = (chars: number) => '\u6f22'.repeat(chars);
const UUID = '123e4567-e89b-12d3-a456-426614174000';
const ULID = '01j9z8x7w6v5t4s3r2q1p0n9m8';
const STAMP = '2026-11-06T00:00:00.000Z';
const RECORDER = 'r'.repeat(SERIAL_RECORDER_TOKEN_MAX);
/** Batch terbesar yang sah: `BATCH_MAX` id (panjang id maksimum 100). */
const BATCH_IDS = Array.from({ length: BATCH_MAX }, (_, index) => `${'i'.repeat(90)}-${index}`);

/** Filter terbesar yang sah: 20 kondisi sertakan + 20 kecualikan, pola 100 karakter (karakter kendali = 6 byte di JSON). */
const WORST_ITEM_FILTER: ItemFilter = {
  include: Array.from({ length: ITEM_FILTER_LIMITS.condsMax }, () => ({
    field: 'brandModel' as const,
    pattern: `${text(ITEM_FILTER_LIMITS.patternMax - 1)}a`,
  })),
  exclude: Array.from({ length: ITEM_FILTER_LIMITS.condsMax }, () => ({
    field: 'alias' as const,
    pattern: `${text(ITEM_FILTER_LIMITS.patternMax - 1)}a`,
  })),
};

type Inputs = { [M in ApiId]?: ApiInput<M> };

const importMode = (ip: string) => ({
  ip,
  ipServer: '10.0.0.1',
  connectVia: 'Target' as const,
  interfaceBridge: 'b'.repeat(60),
});
const importProfile = (brandId: string, driver: 'mikrotik' | 'ubiquiti') => ({
  brandId,
  driver,
  username: 'u'.repeat(60),
  password: 'p'.repeat(60),
  web: `http://${'w'.repeat(100)}/{ip}`,
  modes: { single: importMode('192.168.1.20'), multi: importMode('') },
  // Field NAT (dstAddress/outInterface/toAddresses) belum punya batas panjang khusus (`shared/countrylock-bundle.ts`);
  // default kosong di sini bukan klaim "ini muatan terbesar yang mungkin", sekadar memenuhi tipe.
  nat: { srcNat: null, dstNat: null },
});

const longList = <T>(count: number, make: (index: number) => T): T[] =>
  Array.from({ length: count }, (_, index) => make(index));

/** Form QC terisi terbesar: 60 jawaban x 2.000 karakter 3-byte (validator menghitung `.length` UTF-16) + failNote 1.000 karakter 4-byte. */
const WORST_QC_FORM = {
  versionId: UUID,
  answers: Object.fromEntries(
    longList(QC_FORM_LIMITS.fieldsMax, (index) => [
      `k${String(index).padStart(2, '0')}_${'a'.repeat(58)}`,
      '\u6f22'.repeat(QC_FORM_LIMITS.textareaMax),
    ]),
  ),
  verdict: 'fail' as const,
  failNote: '\u{1F600}'.repeat(QC_FORM_LIMITS.failNoteMax),
};

/** Operasi Country Lock terbesar yang diterima validator: 400 pilihan bentrok dan 50 folder baru. */
function worstClOperation(): ApiInput<'clOps.preview'> {
  const path = text(CL_PATH_MAX);
  return {
    type: 'move',
    target: { kind: 'folder', area: 'computer', path },
    toArea: 'router',
    toPath: path,
    onFolderClash: 'rename',
    onFileClash: Object.fromEntries(
      longList(CL_FILES_MAX, (index) => [`${text(96)}${1000 + index}`, 'overwrite' as const]),
    ),
    createFolders: longList(50, () => ({ area: 'computer' as const, path })),
  };
}

/**
 * Operasi massal Country Lock terbesar: semua sasaran folder berjalur penuh beserta pilihan bentroknya. Validatornya
 * menolak karakter kontrol, jadi karakter terburuk yang sah adalah huruf 3 byte per karakter.
 */
function worstClBatch(): ApiInput<'clOps.previewBatch'> {
  const wide = (chars: number) => String.fromCharCode(0x4e2d).repeat(chars);
  const path = wide(CL_PATH_MAX);
  return {
    type: 'move',
    targets: longList(CL_BATCH_TARGETS_MAX, () => ({
      kind: 'folder' as const,
      area: 'computer' as const,
      path,
    })),
    toArea: 'router',
    toFolder: path,
    onFolderClash: Object.fromEntries(
      longList(CL_BATCH_TARGETS_MAX, (index) => [
        `folder:computer:${wide(CL_PATH_MAX - 4)}${1000 + index}`,
        'rename' as const,
      ]),
    ),
    onFileClash: Object.fromEntries(
      longList(CL_BATCH_TARGETS_MAX, (index) => [
        `${wide(96)}${1000 + index}`,
        'overwrite' as const,
      ]),
    ),
    createFolders: longList(50, () => ({ area: 'computer' as const, path })),
  };
}

/** Satu muatan terburuk per id rute JSON bertubuh (penugasan: 500 lokasi x 20 peran, jauh di atas data nyata). */
const WORST: Inputs = {
  'access.users.save': {
    id: UUID,
    email: `${'a'.repeat(200)}@gmail.com`,
    name: text(100),
    status: 'active',
    assignments: longList(500, (index) => ({
      locationId: `${UUID}-${index}`,
      roleIds: longList(20, (role) => `${UUID}-${role}`),
    })),
    buAssignments: longList(200, (index) => ({
      buId: `${UUID}-${index}`,
      roleIds: longList(20, (role) => `${UUID}-${role}`),
    })),
  },
  'access.users.setStatus': { id: UUID, status: 'inactive' },
  'access.requests.approve': {
    id: UUID,
    name: text(100),
    expectedUpdatedAt: STAMP,
    assignments: longList(500, (index) => ({
      locationId: `${UUID}-${index}`,
      roleIds: longList(20, (role) => `${UUID}-${role}`),
    })),
    buAssignments: longList(200, (index) => ({
      buId: `${UUID}-${index}`,
      roleIds: longList(20, (role) => `${UUID}-${role}`),
    })),
  },
  'access.requests.reject': { id: UUID },
  // Country Lock: teks skrip maksimum (200 KB) berisi karakter terburuk yang lolos validator (tanda kutip: 1 byte -> 2 byte JSON;
  // karakter kontrol selain tab/LF/CR ditolak validator, jadi bukan escape 6-byte).
  'clFiles.save': {
    path: 'p'.repeat(CL_PATH_MAX),
    role: 'script',
    text: '"'.repeat(CL_TEXT_MAX_BYTES),
    message: text(200),
    baseSeq: 999_999_999,
    expectedUpdatedAt: STAMP,
  },
  'clFiles.revert': {
    id: UUID,
    seq: 999_999_999,
    baseSeq: 999_999_999,
    expectedUpdatedAt: STAMP,
    message: text(200),
  },
  'clUploads.start': {
    path: 'p'.repeat(CL_PATH_MAX),
    role: 'router',
    size: CL_BINARY_MAX_BYTES,
    sha256: 'f'.repeat(64),
    replaceFileId: 'i'.repeat(100),
    baseSeq: 999_999_999,
  },
  'clUploads.finish': { id: UUID },
  'clOps.preview': worstClOperation(),
  'clOps.apply': { operation: worstClOperation(), token: 'f'.repeat(64) },
  'clOps.previewBatch': worstClBatch(),
  'clOps.applyBatch': { operation: worstClBatch(), token: 'f'.repeat(64) },
  'clFolders.create': { area: 'computer', path: 'p'.repeat(CL_PATH_MAX) },
  'clBundles.publish': { note: text(200) },
  'clBundles.reactivate': { number: '999999999', note: text(200) },
  // Impor sekali pakai: muatan terbesar yang DITERIMA validator (<= CL_IMPORT_MAX_JSON_BYTES = 900 KB; tanda kutip = 2 byte
  // JSON per karakter). Muatan lebih besar ditolak VALIDATION oleh validator, bukan 413, sehingga klien memecah impor.
  'clImport.run': {
    settings: {
      schema: 3,
      router: {
        ip: '10.0.0.1',
        username: 'admin',
        password: 'p'.repeat(200),
        interfaceBridge: 'b',
      },
      routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
      profiles: [
        importProfile('a'.repeat(100), 'mikrotik'),
        importProfile('b'.repeat(100), 'ubiquiti'),
      ],
    },
    scripts: longList(4, (index) => ({
      path: `${'p'.repeat(190)}${index}.rsc`,
      text: '"'.repeat(100_000),
      brandId: 'a'.repeat(100),
    })),
    firmwares: longList(200, (index) => ({
      brandId: 'b'.repeat(100),
      code: `${'c'.repeat(FIRMWARE_CODE_MAX - 4)}${String(index).padStart(4, '0')}`,
      label: 'l'.repeat(120),
      scriptPath: `${'p'.repeat(190)}0.rsc`,
    })),
  },
  'clFirmwares.save': {
    id: UUID,
    brandId: UUID,
    code: 'c'.repeat(FIRMWARE_CODE_MAX),
    label: text(120),
    scriptPath: 'p'.repeat(CL_PATH_MAX),
    sort: 999_999_999,
    expectedUpdatedAt: STAMP,
  },
  'access.roles.save': {
    id: UUID,
    name: text(60),
    description: text(200),
    permissions: { access: 'manage', item: 'manage', qrcode: 'manage', handover: 'manage' },
  },
  'access.locations.save': { id: UUID, code: text(10), name: text(100) },
  'access.locations.setStatus': { id: UUID, status: 'inactive' },
  'access.businessUnits.save': { id: UUID, code: text(10), name: text(100) },
  'access.businessUnits.setStatus': { id: UUID, status: 'inactive' },
  'brands.save': {
    id: UUID,
    name: text(ITEM_LIMITS.brand),
    businessUnitIds: Array.from({ length: 50 }, () => UUID),
  },
  'brands.setStatus': { id: UUID, status: 'inactive' },
  'brands.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'brands.removeBatch': { ids: BATCH_IDS },
  'brands.restoreBatch': { ids: BATCH_IDS },
  'qrcodes.removeBatch': { ids: BATCH_IDS },
  'qrcodes.restoreBatch': { ids: BATCH_IDS },
  'qrcodes.removePresetBatch': { ids: BATCH_IDS },
  'qrcodes.restorePresetBatch': { ids: BATCH_IDS },
  'serials.removeBatch': { ids: BATCH_IDS },
  'serials.restoreBatch': { ids: BATCH_IDS },
  'postels.removeBatch': { ids: BATCH_IDS },
  'postels.restoreBatch': { ids: BATCH_IDS },
  'stickerSettings.save': {
    expectedUpdatedAt: STAMP,
    alert: {
      enabled: true,
      cc: [],
      bcc: [],
      recipients: Array.from(
        { length: STICKER_LIMITS.alertRecipientsMax },
        (_, i) => `u${i}-${'x'.repeat(40)}@contoh.com`,
      ),
      digestHour: 23,
      intervalDays: 1,
    },
    defaults: Array.from({ length: 200 }, () => ({
      typeId: UUID,
      defaultMinQty: STICKER_LIMITS.qtyMax,
    })),
  },
  'stickerTypes.save': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    name: text(STICKER_LIMITS.nameMax),
    rule: 'none',
    itemFilter: WORST_ITEM_FILTER,
  },
  'stickerTypes.affectedItems': { filter: WORST_ITEM_FILTER },
  'stickers.save': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    typeId: UUID,
    name: text(STICKER_LIMITS.nameMax),
    alias: text(STICKER_LIMITS.aliasMax),
    fileId: UUID,
    minQty: STICKER_LIMITS.qtyMax,
    businessUnitIds: Array.from({ length: 50 }, () => UUID),
  },
  'stickers.setStatus': { id: UUID, status: 'inactive' },
  'stickers.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'stickers.removeBatch': { ids: BATCH_IDS },
  'stickers.restoreBatch': { ids: BATCH_IDS },
  'stickerStock.record': {
    locationId: UUID,
    stickerId: UUID,
    kind: 'out',
    count: {
      rows: Array.from({ length: STICKER_LIMITS.countRows }, () => ({
        sheets: STICKER_LIMITS.qtyMax,
        perSheet: STICKER_LIMITS.qtyMax,
      })),
      loose: STICKER_LIMITS.qtyMax,
    },
    reason: text(STICKER_LIMITS.reasonMax),
  },
  'stickerStock.opname': {
    rows: Array.from({ length: STICKER_LIMITS.opnameRows }, () => ({
      stickerId: UUID,
      locationId: UUID,
      expectedQty: STICKER_LIMITS.qtyMax,
      count: {
        rows: Array.from({ length: STICKER_LIMITS.countRows }, () => ({
          sheets: STICKER_LIMITS.qtyMax,
          perSheet: STICKER_LIMITS.qtyMax,
        })),
        loose: STICKER_LIMITS.qtyMax,
      },
    })),
  },
  'stickerStock.recordBatch': {
    kind: 'out',
    reason: text(STICKER_LIMITS.reasonMax),
    rows: Array.from({ length: STICKER_LIMITS.opnameRows }, () => ({
      stickerId: UUID,
      locationId: UUID,
      count: {
        rows: Array.from({ length: STICKER_LIMITS.countRows }, () => ({
          sheets: STICKER_LIMITS.qtyMax,
          perSheet: STICKER_LIMITS.qtyMax,
        })),
        loose: STICKER_LIMITS.qtyMax,
      },
    })),
  },
  'stickerStock.adjustBatch': {
    reason: text(STICKER_LIMITS.reasonMax),
    rows: Array.from({ length: STICKER_LIMITS.opnameRows }, () => ({
      stickerId: UUID,
      locationId: UUID,
      delta: -STICKER_LIMITS.qtyMax,
    })),
  },
  'stickerStock.adjust': {
    locationId: UUID,
    stickerId: UUID,
    delta: -STICKER_LIMITS.qtyMax,
    reason: text(STICKER_LIMITS.reasonMax),
  },
  'stickerGuides.rename': { id: UUID, name: text(GUIDE_LIMITS.nameMax) },
  'stickerGuides.removeBatch': { ids: BATCH_IDS },
  'stickerTypes.setStatus': { id: UUID, status: 'inactive' },
  'stickerTypes.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'stickerTypes.removeBatch': { ids: BATCH_IDS },
  'stickerTypes.restoreBatch': { ids: BATCH_IDS },
  'customers.rename': { id: UUID, name: text(HANDOVER_LIMITS.customerName) },
  'customers.setStatus': { id: UUID, status: 'inactive' },
  'items.save': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    brandId: UUID,
    model: text(ITEM_LIMITS.model),
    isCountryLock: true,
    aliases: longList(ITEM_LIMITS.aliases, () => text(ITEM_LIMITS.alias)),
    stickerPhotos: longList(INSTRUCTION_LIMITS.photos, () => ({
      guideId: UUID,
      caption: text(INSTRUCTION_LIMITS.caption),
      buId: UUID,
      marks: longList(INSTRUCTION_LIMITS.marks, () => ({
        x: INSTRUCTION_LIMITS.coordMax,
        y: INSTRUCTION_LIMITS.coordMax,
        target: { kind: 'sticker' as const, stickerId: UUID },
        note: text(INSTRUCTION_LIMITS.markNote),
      })),
    })),
    stickerNeeds: longList(INSTRUCTION_LIMITS.needs, () => ({
      target: { kind: 'sticker' as const, stickerId: UUID },
      note: text(INSTRUCTION_LIMITS.markNote),
    })),
    accessories: longList(ITEM_LIMITS.accessories, () => ({
      name: text(ITEM_LIMITS.accessoryName),
      qty: ITEM_LIMITS.accessoryQty,
    })),
    attachments: longList(ITEM_LIMITS.attachments, () => UUID),
    detail: text(MARKDOWN_MAX_LENGTH),
    businessUnitIds: Array.from({ length: 50 }, () => UUID),
  },
  'items.setStatus': { id: UUID, status: 'inactive' },
  'items.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'items.removeBatch': { ids: BATCH_IDS },
  'items.restoreBatch': { ids: BATCH_IDS },
  'handovers.save': {
    id: UUID,
    locationId: UUID,
    customerName: text(HANDOVER_LIMITS.customerName),
    note: text(HANDOVER_LIMITS.note),
    expectedUpdatedAt: STAMP,
    base: {
      updatedAt: STAMP,
      customerName: text(HANDOVER_LIMITS.customerName),
      note: text(HANDOVER_LIMITS.note),
      cancelled: false,
      done: false,
    },
  } as never,
  'handovers.saveBatch': {
    locationId: UUID,
    tasks: longList(HANDOVER_LIMITS.batch, () => ({
      customerName: text(HANDOVER_LIMITS.customerName),
      note: text(HANDOVER_LIMITS.note),
      clientId: UUID,
    })),
  },
  'handovers.cancel': { id: UUID, locationId: UUID },
  'handovers.reopen': { id: UUID, locationId: UUID },
  'handovers.restore': { id: UUID, locationId: UUID },
  'handovers.setDone': { id: UUID, locationId: UUID },
  'handovers.setCheck': { id: UUID, locationId: UUID, index: 299, text: text(5000), checked: true },
  'handovers.comment': {
    id: UUID,
    locationId: UUID,
    quote: text(HANDOVER_LIMITS.comment),
    before: text(HANDOVER_LIMITS.comment),
    after: text(HANDOVER_LIMITS.comment),
    body: text(HANDOVER_LIMITS.comment),
    clientId: UUID,
  },
  'qrcodes.save': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    name: text(QR_LIMITS.manualBookName),
    presetId: UUID,
    itemIds: longList(QR_LIMITS.items, () => UUID),
    title: text(QR_LIMITS.title),
    linkSource: 'url',
    link: text(QR_LIMITS.link),
    documentId: UUID,
    subtitle: text(QR_LIMITS.subtitle),
    footer: text(QR_LIMITS.footer),
    logoFileId: UUID,
    layout: DEFAULT_QR_LAYOUT,
    style: DEFAULT_QR_STYLE,
    overflow: true,
  } as never,
  // Catatan dan kerusakan terpanjang berkarakter 4-byte (validator menghitung titik kode; karakter kontrol ditolak,
  // jadi bukan escape 6-byte).
  'serials.saveBatch': {
    rows: longList(SERIAL_LIMITS.batchRows, () => ({
      clientId: UUID,
      serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
      itemId: UUID,
      buId: UUID,
      testDate: '2026-11-12',
      locationId: UUID,
      sample: true,
      note: '😀'.repeat(SERIAL_LIMITS.noteMax),
      // Terburuk: catatan maksimum (4-byte) dan `source`.
      source: 'countrylock' as const,
      stickers: longList(20, () => ({ stickerId: UUID, qty: SERIAL_LIMITS.stickerQtyMax })),
      // Foto bukti QC: lima id per baris (`SERIAL_PROOF_LIMITS.perEntryMax`).
      proofPhotoIds: longList(SERIAL_PROOF_LIMITS.perEntryMax, () => UUID),
      recorder: RECORDER,
      sameDate: 'keep' as const,
    })),
    mode: 'import',
  },
  'serials.update': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
    itemId: UUID,
    testDate: '2026-11-12',
    sample: true,
    note: '\u6f22'.repeat(SERIAL_LIMITS.noteMax),
    locationId: UUID,
  },
  'serials.updateInject': {
    serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
    recorder: RECORDER,
    inject: {
      outcome: 'success',
      at: '2026-11-12T00:00:00.000Z',
      model: '\u6f22'.repeat(100),
      country: '\u6f22'.repeat(100),
      firmware: '\u6f22'.repeat(100),
      interface: '\u6f22'.repeat(100),
    },
  },
  'serials.updateBatch': {
    rows: longList(SERIAL_LIMITS.batchRows, () => ({
      id: UUID,
      expectedUpdatedAt: STAMP,
      fields: {
        serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
        itemId: UUID,
        testDate: '2026-11-12',
        sample: true,
        note: '\u6f22'.repeat(SERIAL_LIMITS.noteMax),
        locationId: UUID,
      },
    })),
  },
  'serials.act': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    // Terburuk: cek ulang tidak lolos (field terbanyak) dengan pesan 4-byte per karakter dan 20 stiker tercentang.
    action: 'recheck_fail',
    occurredOn: '2026-11-12',
    message: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    stickerIds: longList(SERIAL_LIMITS.picksMax, () => UUID),
    proofPhotoIds: longList(SERIAL_PROOF_LIMITS.perEntryMax, () => UUID),
    qcForm: WORST_QC_FORM,
  },
  'serials.applyStickersBatch': {
    clientId: UUID,
    occurredOn: '2026-11-12',
    message: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    rows: longList(BATCH_MAX, (index) => ({
      id: `${'i'.repeat(50)}-${index}`,
      stickerIds: longList(SERIAL_LIMITS.picksMax, () => UUID),
    })),
  },
  'serials.lookupMany': {
    serials: longList(SERIAL_LIMITS.batchRows, () => 'S'.repeat(SERIAL_LIMITS.serialMax)),
  },
  'serials.rowStickerOptions': { itemId: UUID, buId: UUID, serialId: UUID, recorder: RECORDER },
  'serials.typeCheck': { types: longList(SERIAL_LIMITS.batchRows, () => 't'.repeat(200)) },
  'serials.importPreview': {
    buId: UUID,
    rows: longList(SERIAL_LIMITS.batchRows, () => ({
      serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
      serial2: 'T'.repeat(SERIAL_LIMITS.serialMax),
      testDate: '2026-11-12',
    })),
  },
  'serialWarehouse.lookup': {
    serials: longList(WAREHOUSE_LIMITS.lookupMax, () => 'S'.repeat(SERIAL_LIMITS.serialMax)),
    ids: longList(WAREHOUSE_LIMITS.lookupMax, (index) => `${'i'.repeat(90)}-${index}`),
    orderId: UUID,
  },
  'serialWarehouse.submit': {
    clientId: UUID,
    chunkIndex: 0,
    header: {
      dispatchedOn: '2026-11-26',
      orderNumber: text(WAREHOUSE_LIMITS.orderNumberMax),
      buId: UUID,
      customerName: text(255),
      itemId: UUID,
      note: '\u{1F600}'.repeat(WAREHOUSE_LIMITS.noteMax),
      handoverIds: longList(WAREHOUSE_LIMITS.handoverLinksMax, (index) => `${UUID}-${index}`),
      total: WAREHOUSE_LIMITS.chunkMax,
      chunkSize: WAREHOUSE_LIMITS.chunkMax,
    },
    rows: longList(WAREHOUSE_LIMITS.chunkMax, (index) => ({
      kind: 'new' as const,
      clientId: UUID,
      serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
      locationId: `${UUID}-${index}`,
      testDate: '2026-11-26',
    })),
  },
  'serialWarehouse.dispatchUpdate': {
    id: UUID,
    dispatchedOn: '2026-11-26',
    buId: UUID,
    boxStart: 1,
    boxSize: WAREHOUSE_BOX_LIMITS.sizeMax,
    note: '\u{1F600}'.repeat(WAREHOUSE_LIMITS.noteMax),
    handoverIds: longList(WAREHOUSE_LIMITS.handoverLinksMax, (index) => `${UUID}-${index}`),
  },
  'serialWarehouse.setLinks': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    handoverIds: longList(WAREHOUSE_LIMITS.handoverLinksMax, (index) => `${UUID}-${index}`),
  },
  'serials.fetchSheet': {
    url: `https://docs.google.com/spreadsheets/d/${'a'.repeat(100)}/edit?${'q'.repeat(300)}`,
  },
  'serials.reportNew': {
    serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
    itemId: UUID,
    buId: UUID,
    locationId: UUID,
    message: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    photoIds: longList(SERIAL_REPORT_LIMITS.unitPhotosMax, () => UUID),
    occurredOn: '2026-11-14',
  },
  'serialReports.create': {
    clientId: UUID,
    buId: UUID,
    openedOn: '2026-11-14',
    note: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    photoIds: longList(SERIAL_REPORT_LIMITS.reportPhotosMax, () => UUID),
    units: longList(SERIAL_REPORT_LIMITS.unitsMax, (index) => ({
      recorder: RECORDER,
      kind: 'new' as const,
      serial: `${'S'.repeat(SERIAL_LIMITS.serialMax - 4)}-${index}`,
      serial2: `${'T'.repeat(SERIAL_LIMITS.serialMax - 4)}-${index}`,
      itemId: UUID,
      locationId: UUID,
      unitNote: '\u{1F600}'.repeat(SERIAL_REPORT_LIMITS.unitNoteMax),
      unitPhotoIds: longList(SERIAL_REPORT_LIMITS.unitPhotosMax, () => UUID),
    })),
  },
  'serialReports.update': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    note: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    photoIds: longList(SERIAL_REPORT_LIMITS.reportPhotosMax, () => UUID),
  },
  'serialReports.addUnits': {
    id: UUID,
    clientId: UUID,
    occurredOn: '2026-11-14',
    note: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    units: longList(SERIAL_REPORT_LIMITS.unitsMax, (index) => ({
      kind: 'new' as const,
      serial: `${'S'.repeat(SERIAL_LIMITS.serialMax - 4)}-${index}`,
      serial2: `${'T'.repeat(SERIAL_LIMITS.serialMax - 4)}-${index}`,
      itemId: UUID,
      locationId: UUID,
      unitNote: '\u{1F600}'.repeat(SERIAL_REPORT_LIMITS.unitNoteMax),
      unitPhotoIds: longList(SERIAL_REPORT_LIMITS.unitPhotosMax, () => UUID),
    })),
  },
  'serialReports.removeUnits': {
    id: UUID,
    clientId: UUID,
    occurredOn: '2026-11-14',
    reason: '\u{1F600}'.repeat(SERIAL_REPORT_LIMITS.removeReasonMax),
    serialIds: longList(SERIAL_REPORT_LIMITS.unitsMax, (index) => `${UUID}-${index}`),
  },
  'serialReports.updateUnit': {
    id: UUID,
    caseId: UUID,
    expectedUpdatedAt: '2026-11-14T00:00:00.000Z',
    unitNote: '\u{1F600}'.repeat(SERIAL_REPORT_LIMITS.unitNoteMax),
    unitPhotoIds: longList(SERIAL_REPORT_LIMITS.unitPhotosMax, () => UUID),
  },
  'serialReports.actBatch': {
    id: UUID,
    clientId: UUID,
    action: 'recheck_fail',
    occurredOn: '2026-11-14',
    message: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    toLocationId: UUID,
    shipmentNote: '\u{1F600}'.repeat(SERIAL_LIMITS.shipmentNoteMax),
    buId: UUID,
    rows: longList(SERIAL_REPORT_LIMITS.unitsMax, (index) => ({
      serialId: `${UUID}-${index}`,
      stickerIds: longList(SERIAL_LIMITS.picksMax, () => UUID),
    })),
  },
  'serialReports.serviceBatch': {
    id: UUID,
    clientId: UUID,
    occurredOn: '2026-11-14',
    message: '\u{1F600}'.repeat(SERIAL_LIMITS.messageMax),
    rows: longList(SERIAL_REPORT_LIMITS.unitsMax, (index) => ({
      serialId: `${UUID}-${index}`,
      stage: 'repairing' as const,
      message: '\u{1F600}'.repeat(SERIAL_REPORT_LIMITS.unitNoteMax),
      photoIds: longList(SERIAL_REPORT_LIMITS.unitPhotosMax, () => UUID),
    })),
  },
  // Konfigurasi lokasi servis: lokasi aktif sebanyak-banyaknya (jauh di atas data nyata).
  'serialServiceSettings.save': {
    expectedUpdatedAt: STAMP,
    locationIds: longList(500, () => UUID),
  },
  'postels.save': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    note: text(POSTEL_LIMITS.noteMax),
    itemIds: longList(POSTEL_LIMITS.itemsMax, () => UUID),
    numbers: longList(POSTEL_LIMITS.numbersMax, () => ({
      id: UUID,
      number: text(POSTEL_LIMITS.numberMax),
      expiresOn: '2100-12-31',
      link: text(POSTEL_LIMITS.linkMax),
    })),
    attachmentIds: longList(POSTEL_LIMITS.attachmentsMax, () => UUID),
  },
  // 20 penerima sepanjang 254 karakter (batas alamat).
  'serialSettings.save': {
    expectedUpdatedAt: STAMP,
    alert: {
      enabled: true,
      cc: [],
      bcc: [],
      recipients: longList(
        SERIAL_LIMITS.alertRecipientsMax,
        (index) => `${'x'.repeat(240 - String(index).length)}${index}@abcdefgh.com`,
      ),
    },
  },
  'postelSettings.save': {
    expectedUpdatedAt: STAMP,
    alert: {
      enabled: true,
      cc: [],
      bcc: [],
      recipients: longList(
        POSTEL_LIMITS.recipientsMax,
        (index) => `u${index}-${'x'.repeat(40)}@contoh.com`,
      ),
      sendHour: 23,
      thresholds: [730, 365, 90, 30, 1],
      repeatEveryDays: POSTEL_LIMITS.repeatDaysMax,
    },
  },
  'qrcodes.savePreset': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    name: text(QR_LIMITS.presetName),
    title: text(QR_LIMITS.title),
    subtitle: text(QR_LIMITS.subtitle),
    footer: text(QR_LIMITS.footer),
    layout: DEFAULT_QR_LAYOUT,
    style: DEFAULT_QR_STYLE,
    defaultLogoId: UUID,
    buId: UUID,
    namePlacement: 'footer',
  },
  'qrcodes.clonePreset': { id: UUID, buId: UUID, name: text(QR_LIMITS.presetName) },
  'qrcodes.saveLogoLibrary': {
    expectedUpdatedAt: STAMP,
    logoFileIds: longList(QR_LIMITS.logoLibrary, () => UUID),
  },
  'qrcodes.cloneFromDrive': { source: text(2000), replaceDocumentId: UUID },
  'serialProofs.retry': { id: UUID },
  'serialProofs.replace': { photoId: UUID, newPhotoId: UUID },
  'serialProofs.restamp': { id: UUID },
  'notifications.markRead': { id: UUID },
  'notifications.markAllRead': {},
  'desktop.handoff': {},
  'push.subscribe': { endpoint: text(2000), p256dh: text(200), auth: text(100) },
  'push.unsubscribe': { endpoint: text(2000) },
  'push.setPreference': { enabled: true },
  'push.deviceState': { endpoint: text(2000) },
  'push.setDeviceMuted': { endpoint: text(2000), muted: true },
  'push.reportPermission': { state: 'granted' },
  'guides.mark': { id: text(100), version: 1 },
  'guides.reset': { id: text(100) },
  'exports.sheets': { tables: longList(50, () => text(100)) },
  // Dashboard: semua widget (`WIDGET_IDS`, tanpa batas jumlah; maks. praktis) masing-masing dengan dua filter grup berisi 20 nilai terpanjang, plus filter global penuh.
  'dashboard.query': {
    filter: {
      buIds: longList(20, (index) => `${UUID}-${index}`),
      locationIds: longList(20, (index) => `${UUID}-${index}`),
      from: '2026-01-01',
      to: '2026-12-31',
    },
    widgets: longList(WIDGET_IDS.length, () => ({
      id: 'hs.created' as const,
      filters: {
        customer: longList(20, () => text(100)),
        status: longList(20, () => text(100)),
      },
    })),
  },
  // Tautan dashboard publik: judul terpanjang, semua widget (`WIDGET_IDS`) masing-masing dengan dua filter grup berisi 20 nilai terpanjang.
  'dashboardShares.create': {
    title: text(120),
    filter: {
      buIds: longList(20, (index) => `${UUID}-${index}`),
      locationIds: longList(20, (index) => `${UUID}-${index}`),
      from: '2026-01-01',
      to: '2026-12-31',
    },
    locationFiltered: true,
    range: { mode: 'fixed', from: '2026-01-01', to: '2026-12-31' },
    widgets: longList(WIDGET_IDS.length, () => ({
      id: 'hs.created' as const,
      filters: {
        customer: longList(20, () => text(100)),
        status: longList(20, () => text(100)),
      },
    })),
    offers: ['customer', 'item', 'stickerType', 'sticker'],
    expiresInDays: 365,
  },
  // Ubah tautan: isi sama dengan pembuatan ditambah id tautan.
  'dashboardShares.update': {
    id: UUID,
    title: text(120),
    filter: {
      buIds: longList(20, (index) => `${UUID}-${index}`),
      locationIds: longList(20, (index) => `${UUID}-${index}`),
      from: '2026-01-01',
      to: '2026-12-31',
    },
    locationFiltered: true,
    range: { mode: 'fixed', from: '2026-01-01', to: '2026-12-31' },
    widgets: longList(WIDGET_IDS.length, () => ({
      id: 'hs.created' as const,
      filters: {
        customer: longList(20, () => text(100)),
        status: longList(20, () => text(100)),
      },
    })),
    offers: ['customer', 'item', 'stickerType', 'sticker'],
    expiresInDays: 365,
  },
  'dashboardShares.revoke': { id: UUID },
  // Laporan terjadwal: nama terpanjang, semua widget (`WIDGET_IDS`) masing-masing dengan dua filter grup berisi 20 nilai terpanjang,
  // 20 penerima terpanjang (254 karakter), filter global penuh.
  'dashboardReports.save': {
    id: UUID,
    name: text(120),
    schedule: { frequency: 'monthly', hour: 23, weekday: 7, monthDay: 28 },
    period: 'lastMonth',
    filter: {
      buIds: longList(20, (index) => `${UUID}-${index}`),
      locationIds: longList(20, (index) => `${UUID}-${index}`),
      from: '2026-01-01',
      to: '2026-12-31',
    },
    locationFiltered: true,
    widgets: longList(WIDGET_IDS.length, () => ({
      id: 'hs.created' as const,
      filters: {
        customer: longList(20, () => text(100)),
        status: longList(20, () => text(100)),
      },
    })),
    offers: ['customer', 'item', 'stickerType', 'sticker'],
    recipients: longList(20, (index) => `${'a'.repeat(240)}${index}@x.id`),
    linkDays: 365,
    enabled: true,
    expectedUpdatedAt: STAMP,
  },
  'dashboardReports.setEnabled': { id: UUID, enabled: true },
  'dashboardReports.sendTest': { id: UUID },
  'access.users.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'access.users.removeBatch': { ids: BATCH_IDS },
  'access.users.restoreBatch': { ids: BATCH_IDS },
  'access.users.restore': { id: UUID },
  'access.roles.removeBatch': { ids: BATCH_IDS },
  'access.roles.restoreBatch': { ids: BATCH_IDS },
  'access.roles.restore': { id: UUID },
  'access.locations.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'access.locations.removeBatch': { ids: BATCH_IDS },
  'access.locations.restoreBatch': { ids: BATCH_IDS },
  'access.locations.restore': { id: UUID },
  'access.businessUnits.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'access.businessUnits.removeBatch': { ids: BATCH_IDS },
  'access.businessUnits.restoreBatch': { ids: BATCH_IDS },
  'access.businessUnits.restore': { id: UUID },
  'customers.setStatusBatch': { ids: BATCH_IDS, status: 'inactive' },
  'customers.removeBatch': { ids: BATCH_IDS },
  'customers.restoreBatch': { ids: BATCH_IDS },
  'customers.restore': { id: UUID },
  'brands.restore': { id: UUID },
  'items.restore': { id: UUID },
  'serials.restore': { id: UUID },
  'qrcodes.restore': { id: UUID },
  'postels.restore': { id: UUID },
  'stickers.restore': { id: UUID },
  'stickerTypes.restore': { id: UUID },
  'qrcodes.restorePreset': { id: UUID },
  'qcForms.save': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    name: text(200),
    description: text(2000),
    fields: longList(QC_FORM_LIMITS.fieldsMax, (index) => ({
      key: `k${String(index).padStart(2, '0')}_${'a'.repeat(58)}`,
      type: 'multi' as const,
      label: kanji(QC_FORM_LIMITS.labelMax),
      help: kanji(QC_FORM_LIMITS.helpMax),
      required: true,
      unit: '',
      options: longList(
        QC_FORM_LIMITS.optionsMax,
        (opt) => `${kanji(QC_FORM_LIMITS.labelMax - 3)}-${String(opt).padStart(2, '0')}`,
      ),
    })),
    itemIds: longList(QC_FORM_ITEMS_MAX, (index) => `${UUID}-${index}`),
    status: 'active',
  },
  'qcForms.setStatus': { id: UUID, status: 'inactive' },
  'qcForms.restore': { id: UUID },
  'serialQcResults.regenerate': { id: UUID },
  'serialQcResults.revoke': { id: UUID },
  'arrivals.checkSkus': {
    brandId: UUID,
    buId: UUID,
    skus: longList(500, () => '\u6f22'.repeat(ARRIVAL_LIMITS.skuMax)),
    skuMap: longList(500, () => ({ sku: '\u6f22'.repeat(ARRIVAL_LIMITS.skuMax), itemId: ULID })),
  },
  'arrivals.checkSerials': {
    items: longList(100, () => ({ serial: '\u6f22'.repeat(256), itemId: ULID })),
  },
  'arrivals.importStart': {
    clientId: UUID,
    arrivedOn: '2026-12-18',
    poNumber: '\u6f22'.repeat(ARRIVAL_LIMITS.poMax),
    brandId: UUID,
    buId: UUID,
    note: '\u{1F600}'.repeat(ARRIVAL_LIMITS.noteMax),
    fileName: '\u6f22'.repeat(255),
  },
  // Potongan impor Barang Masuk: 500 baris + 500 pasang skuMap (karakter kontrol ditolak validator).
  'arrivals.importRows': {
    id: UUID,
    chunkIndex: 999,
    rows: longList(ARRIVAL_LIMITS.chunkRows, () => ({
      serial: 'S'.repeat(SERIAL_LIMITS.serialMax),
      serial2: 'T'.repeat(SERIAL_LIMITS.serialMax),
      sku: '\u6f22'.repeat(ARRIVAL_LIMITS.skuMax),
      cartonId: '\u6f22'.repeat(ARRIVAL_LIMITS.cartonMax),
    })),
    skuMap: longList(500, () => ({ sku: '\u6f22'.repeat(ARRIVAL_LIMITS.skuMax), itemId: ULID })),
  },
  'arrivals.importFinish': { id: UUID, rowCount: 999_999 },
  'arrivals.update': {
    id: UUID,
    expectedUpdatedAt: STAMP,
    arrivedOn: '2026-12-18',
    poNumber: '\u6f22'.repeat(ARRIVAL_LIMITS.poMax),
    note: '\u{1F600}'.repeat(ARRIVAL_LIMITS.noteMax),
  },
  'arrivals.restore': { id: UUID },
  'ocrLink.code': { computerId: UUID },
  'ocrLink.claim': { code: 'A'.repeat(43) },
  'ocrLink.publish': {
    computerId: UUID,
    snapshot: {
      session: UUID,
      mode: 'multi',
      brandId: UUID,
      brandName: 'Mikrotik',
      format: { username: '{username|user}', password: '{password|pass|pw}', charset: 'mixed' },
      source: 'phone',
      rows: longList(50, (index) => ({
        id: index + 1,
        username: 'u'.repeat(128),
        password: 'p'.repeat(256),
        source: 'ocr-phone' as const,
        state: 'waiting' as const,
        altIndex: 1,
        altTotal: 3,
        original: 'o'.repeat(256),
        serial: 'S'.repeat(128),
      })),
      more: 50,
    },
  },
  'ocrLink.reply': { computerId: UUID, commandId: UUID, result: 'already-rejected' },
  'ocrLink.command': {
    computerId: UUID,
    proof: `v1.${'f'.repeat(64)}.1999999999.${'A'.repeat(43)}`,
    command: {
      id: UUID,
      type: 'add',
      username: 'u'.repeat(128),
      password: 'p'.repeat(256),
      seen: longList(10, () => 's'.repeat(256)),
      charset: 'mixed',
      picked: true,
    },
  },
};

const BODY_VERBS = new Set(['POST', 'PUT', 'PATCH']);

/** Id rute JSON bertubuh: bukan biner, verba tulis berbadan (termasuk varian `create`). */
function jsonBodyRouteIds(): ApiId[] {
  return (Object.keys(API_ROUTES) as ApiId[]).filter((id) => {
    const def = API_ROUTES[id];
    if (def.rawBody !== undefined || def.multipart !== undefined) return false;
    return BODY_VERBS.has(def.verb) || BODY_VERBS.has(def.create?.verb ?? '');
  });
}

describe('batas badan', () => {
  test('setiap rute JSON bertubuh punya muatan terburuk di tabel tes (rute baru wajib ditambahkan)', () => {
    expect(Object.keys(WORST).sort()).toEqual(jsonBodyRouteIds().sort());
  });

  test('muatan sah terbesar tiap rute JSON jauh di bawah 2 MB', () => {
    const sizes: Array<[string, number]> = [];
    for (const id of Object.keys(WORST) as ApiId[]) {
      const parts = toRequestParts(id, WORST[id] as never);
      const bytes = new TextEncoder().encode(JSON.stringify(parts.body ?? null)).length;
      sizes.push([id, bytes]);
      expect(bytes, id).toBeLessThan(MAX_JSON_BODY_BYTES);
    }
    // Invarian ruang minimal 2x berlaku untuk semua rute KECUALI `serials.saveBatch`.
    const SAVE_BATCH = 'serials.saveBatch';
    const QC_FORM_SAVE = 'qcForms.save';
    const max = Math.max(
      ...sizes.filter(([id]) => id !== SAVE_BATCH && id !== QC_FORM_SAVE).map(([, bytes]) => bytes),
    );
    expect(max * 2).toBeLessThan(MAX_JSON_BODY_BYTES);
    // Pengecualian (keputusan pemilik 2026-11-13): 200 baris x catatan dan kerusakan sepenuhnya emoji 4-byte
    // (~1,29 MB, 61% batas) bukan skenario nyata, jadi margin 2x tidak dipaksakan. Batas atas konkret ~1,3 MB tetap
    // menangkap regresi ukuran (mis. baris atau batas karakter bertambah) sebelum menyentuh 2 MB.
    const saveBatchBytes = sizes.find(([id]) => id === SAVE_BATCH)?.[1] ?? 0;
    expect(saveBatchBytes).toBeGreaterThan(0);
    expect(saveBatchBytes).toBeLessThanOrEqual(1_300_000);
    // `qcForms.save` (form QC terbesar: 60 isian x 30 pilihan x 200 karakter 3-byte, admin saja) ~1,3 MB: bukan form nyata,
    // batas atas konkret tetap menjaga regresi ukuran.
    const qcFormSaveBytes = sizes.find(([id]) => id === QC_FORM_SAVE)?.[1] ?? 0;
    expect(qcFormSaveBytes).toBeGreaterThan(0);
    expect(qcFormSaveBytes).toBeLessThanOrEqual(1_500_000);
  });

  test('form QC terisi terbesar: satu form muat jauh di bawah 2 MB; rute banyak-baris dibatasi 413 dan klien memecah', () => {
    // `WORST_QC_FORM` (60 jawaban x 2.000 karakter 3-byte + failNote emoji) ~360 KB per form. Rute banyak-baris yang
    // membawa `qcForm` per baris (`serials.saveBatch` 200, `serialReports.create`/`addUnits` 100) secara teoretis
    // melewati 2 MB bila SEMUA baris memuat form terbesar. Itu bukan skenario nyata dan tetap aman: kernel menjawab 413
    // (tak ada tulis separuh jalan) dan klien `saveBatch` memecah kiriman menurut ukuran (`toBatches`). Batas ini
    // dicatat di spek Form QC bagian 10 (batas diketahui) dan sengaja tidak dijaga dengan batas byte baru di validator.
    const single = new TextEncoder().encode(JSON.stringify(WORST_QC_FORM)).length;
    expect(single * 2).toBeLessThan(MAX_JSON_BODY_BYTES);
    const act = toRequestParts('serials.act', WORST['serials.act'] as never);
    const actBytes = new TextEncoder().encode(JSON.stringify(act.body ?? null)).length;
    expect(actBytes * 2).toBeLessThan(MAX_JSON_BODY_BYTES);
  });

  test('batas JSON 2 MB; batas global Bun.serve diturunkan dari tabel rute biner', () => {
    expect(MAX_JSON_BODY_BYTES).toBe(2 * 1024 * 1024);
    const binaryMax = Math.max(
      ...Object.values(API_ROUTES).flatMap((def) => [
        def.rawBody?.maxBytes ?? 0,
        def.multipart?.maxBytes ?? 0,
      ]),
    );
    // Terbesar = unggah gambar pustaka (gambar 10 MB + thumbnail 40 KB + 64 KB ruang multipart), di atas PDF QR 10 MB.
    expect(binaryMax).toBe(MAX_IMAGE_BYTES + GUIDE_LIMITS.thumbMaxBytes + 64 * 1024);
    expect(binaryMax).toBeGreaterThan(QR_LIMITS.documentMaxBytes);
    expect(MAX_REQUEST_BODY_BYTES).toBeGreaterThan(binaryMax);
    // Tanpa ketergantungan pada batas 16 MB lama: global = rute biner terbesar + overhead.
    expect(MAX_REQUEST_BODY_BYTES).toBe(binaryMax + 64 * 1024);
    expect(MAX_REQUEST_BODY_BYTES).toBeLessThan(16 * 1024 * 1024);
  });
});
