import { describe, expect, test } from 'bun:test';
import {
  API_ROUTES,
  type ApiFieldIssue,
  contentDispositionOf,
  downloadOutput,
  etagMatches,
  etagOf,
  filenameFromDisposition,
  fillPath,
  formatEtag,
  fromRequestParts,
  parseIfMatch,
  parseQueryValue,
  routeShape,
  toRequestParts,
} from './api';
import type { ApiId, ApiInput } from './contract';
import { CL_CHUNK_BYTES } from './countrylock-bundle';
import { MAX_IMAGE_BYTES } from './files';
import { POSTEL_LIMITS } from './postel';
import { QR_LIMITS } from './qrcode';
import { GUIDE_LIMITS } from './stickers';

const IDS = Object.keys(API_ROUTES) as ApiId[];

/** Contoh input tiap id; `Record<ApiId, …>` memaksa kelengkapan lewat kompilator. */
const EXAMPLES: { [M in ApiId]: ApiInput<M> } = {
  'auth.me': null,
  'access.requests.list': null,
  'access.requests.approve': { id: 'r1', name: 'N', assignments: [], buAssignments: [] },
  'access.requests.reject': { id: 'r1' },
  'access.users.list': { status: 'deleted' },
  'access.users.save': {
    id: 'u1',
    email: 'a@b.co',
    name: 'A',
    status: 'active',
    assignments: [],
    buAssignments: [{ buId: 'b1', roleIds: ['r1'] }],
  },
  'access.users.get': { id: 'u1' },
  'access.users.setStatus': { id: 'u1', status: 'inactive' },
  'access.users.setStatusBatch': { ids: ['u1', 'u2'], status: 'inactive' },
  'access.users.remove': { id: 'u1' },
  'access.users.removeBatch': { ids: ['u1', 'u2'] },
  'access.users.restore': { id: 'u1' },
  'access.users.restoreBatch': { ids: ['u1', 'u2'] },
  'access.roles.list': { status: 'deleted' },
  'access.roles.get': { id: 'r1' },
  'access.roles.save': { id: 'r1', name: 'R', description: '', permissions: {} },
  'access.roles.delete': { id: 'r1' },
  'access.roles.removeBatch': { ids: ['r1', 'r2'] },
  'access.roles.restore': { id: 'r1' },
  'access.roles.restoreBatch': { ids: ['r1', 'r2'] },
  'access.audit.list': {
    cursor: 'c1',
    limit: 20,
    action: 'user.update',
    query: 'a b',
    actions: ['user.update', 'user.create'],
  },
  'activity.list': { kind: 'item', id: 'i1', cursor: 'c1', limit: 10 },
  'access.locations.list': { status: 'deleted' },
  'access.locations.get': { id: 'l1' },
  'access.locations.save': { id: 'l1', code: 'WH', name: 'Gudang' },
  'access.locations.setStatus': { id: 'l1', status: 'inactive' },
  'access.locations.setStatusBatch': { ids: ['l1', 'l2'], status: 'inactive' },
  'access.locations.remove': { id: 'l1' },
  'access.locations.removeBatch': { ids: ['l1', 'l2'] },
  'access.locations.restore': { id: 'l1' },
  'access.locations.restoreBatch': { ids: ['l1', 'l2'] },
  'access.businessUnits.list': { status: 'deleted' },
  'access.businessUnits.get': { id: 'b1' },
  'access.businessUnits.save': { id: 'b1', code: 'UM', name: 'Umum' },
  'access.businessUnits.setStatus': { id: 'b1', status: 'inactive' },
  'access.businessUnits.setStatusBatch': { ids: ['b1', 'b2'], status: 'inactive' },
  'access.businessUnits.remove': { id: 'b1' },
  'access.businessUnits.removeBatch': { ids: ['b1', 'b2'] },
  'access.businessUnits.restore': { id: 'b1' },
  'access.businessUnits.restoreBatch': { ids: ['b1', 'b2'] },
  'businessUnits.options': null,
  'files.upload': { mime: 'image/png', bytes: new Uint8Array([1, 2, 3]), width: 10, height: 20 },
  'files.get': { id: 'f1' },
  'stickerGuides.list': {
    search: 'kar%_\\',
    sort: 'nameAsc',
    mine: true,
    unused: false,
    cursor: 'c1',
    limit: 40,
  },
  'stickerGuides.upload': {
    name: 'Foto Kardus',
    mime: 'image/jpeg',
    thumbMime: 'image/webp',
    width: 800,
    height: 600,
    image: new Uint8Array([255, 216, 255]),
    thumbnail: new Uint8Array([82, 73, 70, 70]),
  },
  'stickerGuides.rename': { id: 'g1', name: 'Kardus Baru' },
  'stickerGuides.remove': { id: 'g1' },
  'stickerGuides.removeBatch': { ids: ['g1', 'g2'] },
  'stickerGuides.thumbnail': { id: 'g1' },
  'stickerGuides.usages': { id: 'g1' },
  'brands.list': { status: 'deleted' },
  'brands.save': { id: 'b1', name: 'Sony', businessUnitIds: ['bu1'] },
  'brands.get': { id: 'b1' },
  'brands.setStatus': { id: 'b1', status: 'inactive' },
  'brands.setStatusBatch': { ids: ['b1', 'b2'], status: 'inactive' },
  'brands.remove': { id: 'b1' },
  'brands.removeBatch': { ids: ['b1', 'b2'] },
  'brands.restore': { id: 'b1' },
  'brands.restoreBatch': { ids: ['b1', 'b2'] },
  'stickerSettings.get': null,
  'stickerSettings.save': {
    expectedUpdatedAt: '2026-11-09T00:00:00.000Z',
    alert: {
      enabled: true,
      recipients: ['a@contoh.com'],
      cc: [],
      bcc: [],
      digestHour: 8,
      intervalDays: 1,
    },
    defaults: [{ typeId: 'st1', defaultMinQty: 5 }],
  },
  'stickerTypes.list': { status: 'deleted' },
  'stickerTypes.get': { id: 'st1' },
  'stickerTypes.save': {
    id: 'st1',
    expectedUpdatedAt: '2026-11-09T00:00:00.000Z',
    name: 'QC',
    rule: 'bu',
  },
  'stickerTypes.setStatus': { id: 'st1', status: 'inactive' },
  'stickerTypes.setStatusBatch': { ids: ['st1', 'st2'], status: 'inactive' },
  'stickerTypes.remove': { id: 'st1' },
  'stickerTypes.removeBatch': { ids: ['st1', 'st2'] },
  'stickerTypes.restore': { id: 'st1' },
  'stickerTypes.restoreBatch': { ids: ['st1', 'st2'] },
  'stickerTypes.affectedItems': {
    filter: { include: [{ field: 'model', pattern: 'U-POE*' }], exclude: [] },
  },
  'stickers.list': { status: 'deleted' },
  'stickers.get': { id: 's1' },
  'stickers.save': {
    id: 's1',
    expectedUpdatedAt: '2026-11-09T00:00:00.000Z',
    typeId: 'st1',
    name: 'QC',
    alias: '',
    fileId: null,
    minQty: 0,
    businessUnitIds: ['bu1'],
  },
  'stickers.setStatus': { id: 's1', status: 'inactive' },
  'stickers.setStatusBatch': { ids: ['s1', 's2'], status: 'inactive' },
  'stickers.remove': { id: 's1' },
  'stickers.removeBatch': { ids: ['s1', 's2'] },
  'stickers.restore': { id: 's1' },
  'stickers.restoreBatch': { ids: ['s1', 's2'] },
  'stickerStock.list': { locationIds: ['l1', 'l2'] },
  'stickerStock.record': {
    locationId: 'l1',
    stickerId: 's1',
    kind: 'in',
    quantity: 5,
    reason: '',
  },
  'stickerStock.adjust': { locationId: 'l1', stickerId: 's1', delta: -2, reason: 'rusak' },
  'stickerStock.recordBatch': {
    kind: 'out',
    reason: 'kirim',
    rows: [
      { stickerId: 's1', locationId: 'l1', quantity: 3 },
      { stickerId: 's2', locationId: 'l1', count: { rows: [], loose: 4 } },
    ],
  },
  'stickerStock.adjustBatch': {
    reason: 'rusak',
    rows: [
      { stickerId: 's1', locationId: 'l1', delta: -2 },
      { stickerId: 's2', locationId: 'l2', delta: 5 },
    ],
  },
  'stickerStock.opname': {
    rows: [{ stickerId: 's1', locationId: 'l1', expectedQty: 10, count: { rows: [], loose: 12 } }],
  },
  'stickerStock.history': { locationIds: ['l1'], stickerId: 's1', cursor: 'c', limit: 20 },
  'customers.list': { status: 'deleted' },
  'customers.get': { id: 'c1' },
  'customers.rename': { id: 'c1', name: 'PT Maju' },
  'customers.setStatus': { id: 'c1', status: 'inactive' },
  'customers.setStatusBatch': { ids: ['c1', 'c2'], status: 'inactive' },
  'customers.remove': { id: 'c1' },
  'customers.removeBatch': { ids: ['c1', 'c2'] },
  'customers.restore': { id: 'c1' },
  'customers.restoreBatch': { ids: ['c1', 'c2'] },
  'handovers.options': { locationIds: ['l1', 'l2'] },
  'handovers.board': {
    locationIds: ['l1'],
    status: 'in_progress',
    cursor: 'x',
    limit: 3,
    customerId: 'c1',
    customerIds: ['c1', 'c2'],
  },
  'handovers.get': { id: 'h1', locationIds: ['l1'] },
  'handovers.save': {
    id: 'h1',
    expectedUpdatedAt: '2026-10-09T00:00:00.000Z',
    locationId: 'l1',
    customerName: 'PT Maju',
    note: '- [ ] a',
  },
  'handovers.saveBatch': { locationId: 'l1', tasks: [{ customerName: 'A', note: 'x' }] },
  'handovers.cancel': { id: 'h1', locationId: 'l1' },
  'handovers.remove': { id: 'h1', locationId: 'l1' },
  'handovers.restore': { id: 'h1', locationId: 'l1' },
  'handovers.reopen': { id: 'h1', locationId: 'l1' },
  'handovers.setCheck': { id: 'h1', locationId: 'l1', index: 0, text: 'a', checked: true },
  'handovers.setDone': { id: 'h1', locationId: 'l1' },
  'handovers.comment': {
    id: 'h1',
    locationId: 'l1',
    quote: '',
    before: '',
    after: '',
    body: 'halo',
  },
  'items.list': {
    cursor: 'c',
    limit: 10,
    query: 'sony',
    status: 'active',
    instruction: 'none',
    stickerId: 's1',
    typeId: 't1',
    stickerMode: 'missing',
    manualBook: 'has',
    postel: 'missing',
    brandId: 'b1',
    buId: 'u1',
    brandIds: ['b1', 'b2'],
    buIds: ['u1', 'u2'],
    typeIds: ['t1', 't2'],
  },
  'items.get': { id: 'i1' },
  'items.save': {
    id: 'i1',
    expectedUpdatedAt: '2026-10-09T00:00:00.000Z',
    brandId: 'b1',
    model: 'X',
    isCountryLock: false,
    aliases: [],
    stickerPhotos: [],
    accessories: [],
    attachments: [],
    detail: '',
    businessUnitIds: ['bu1'],
  },
  'items.setStatus': { id: 'i1', status: 'inactive' },
  'items.setStatusBatch': { ids: ['i1', 'i2'], status: 'inactive' },
  'items.remove': { id: 'i1' },
  'items.removeBatch': { ids: ['i1', 'i2'] },
  'items.restore': { id: 'i1' },
  'items.restoreBatch': { ids: ['i1', 'i2'] },
  'qrcodes.list': { status: 'deleted' },
  'qrcodes.get': { id: 'q1' },
  'qrcodes.versions': { id: 'q1' },
  'qrcodes.save': {
    id: 'q1',
    expectedUpdatedAt: '2026-10-09T00:00:00.000Z',
    name: 'Nama',
    presetId: 'p1',
    itemIds: ['i1', 'i2'],
    title: 'T',
    linkSource: 'url',
    link: 'https://x.id',
    documentId: '',
    subtitle: '',
    footer: '',
    logoFileId: '',
    layout: 'a' as never,
  },
  'qrcodes.delete': { id: 'q1' },
  'qrcodes.removeBatch': { ids: ['q1', 'q2'] },
  'qrcodes.restore': { id: 'q1' },
  'qrcodes.restoreBatch': { ids: ['q1', 'q2'] },
  'qrcodes.getDefaults': { status: 'deleted' },
  'qrcodes.getPreset': { id: 'p1' },
  'qrcodes.itemOptions': { query: 'a7', cursor: 'k', limit: 20 },
  'qrcodes.savePreset': {
    id: 'p1',
    expectedUpdatedAt: '2026-10-09T00:00:00.000Z',
    name: 'N',
    title: '',
    subtitle: '',
    footer: '',
    layout: 'a' as never,
    style: {} as never,
    defaultLogoId: '',
    buId: 'bu1',
    namePlacement: 'title',
  },
  'qrcodes.clonePreset': { id: 'p1', buId: 'bu2', name: 'Salinan' },
  'qrcodes.deletePreset': { id: 'p1' },
  'qrcodes.removePresetBatch': { ids: ['p1', 'p2'] },
  'qrcodes.restorePreset': { id: 'p1' },
  'qrcodes.restorePresetBatch': { ids: ['p1', 'p2'] },
  'qrcodes.saveLogoLibrary': {
    expectedUpdatedAt: '2026-10-09T00:00:00.000Z',
    logoFileIds: ['f1'],
  },
  'qrcodes.uploadPdf': {
    name: 'a.pdf',
    bytes: new Uint8Array([37, 80, 68, 70]),
    replaceDocumentId: 'd1',
  },
  'qrcodes.cloneFromDrive': { source: 'https://drive.google.com/x', replaceDocumentId: 'd1' },
  'qrcodes.export': {
    id: 'q1',
    expectedUpdatedAt: '2026-10-09T00:00:00.000Z',
    pdf: new Uint8Array([37, 80, 68, 70]),
    png: new Uint8Array([137, 80, 78, 71]),
    preview: new Uint8Array([137, 80, 78, 71]),
    reason: 'Logo diganti',
  },
  'qrcodes.file': { id: 'q1', kind: 'pdf' },
  'qcForms.itemOptions': { query: 'm5', ids: ['i1', 'i2'], cursor: 'k', limit: 10 },
  'qcForms.list': { status: 'deleted', query: 'sn', cursor: 'a', limit: 20 },
  'qcForms.get': { id: 'f1' },
  'qcForms.versions': { id: 'f1', before: 3 },
  'qcForms.save': {
    id: 'f1',
    expectedUpdatedAt: '2026-01-01T00:00:00.000Z',
    name: 'Form uji',
    description: '',
    fields: [
      {
        key: 'k1',
        type: 'text',
        label: 'Catatan',
        help: '',
        required: false,
        unit: '',
        options: [],
      },
    ],
    itemIds: ['i1'],
    status: 'active',
  },
  'qcForms.setStatus': { id: 'f1', status: 'inactive' },
  'qcForms.remove': { id: 'f1' },
  'qcForms.restore': { id: 'f1' },
  'postels.list': { status: 'deleted' },
  'postels.get': { id: 'p1' },
  'postels.save': {
    id: 'p1',
    expectedUpdatedAt: '2026-10-09T00:00:00.000Z',
    note: 'Catatan',
    itemIds: ['i1', 'i2'],
    numbers: [
      { id: 'n1', number: 'SN-001', expiresOn: '2027-03-01', link: 'https://x.id/1' },
      { number: 'SN-002', expiresOn: '2027-09-01', link: '' },
    ],
    attachmentIds: [],
  },
  'postels.remove': { id: 'p1' },
  'postels.removeBatch': { ids: ['p1', 'p2'] },
  'postels.restore': { id: 'p1' },
  'postels.restoreBatch': { ids: ['p1', 'p2'] },
  'postelSettings.get': null,
  'postelSettings.save': {
    expectedUpdatedAt: '2026-11-11T00:00:00.000Z',
    alert: {
      enabled: true,
      recipients: ['a@contoh.com'],
      cc: [],
      bcc: [],
      sendHour: 8,
      thresholds: [90, 60, 30],
      repeatEveryDays: 7,
    },
  },
  'postels.history': { id: 'p1', cursor: 'c1', limit: 20 },
  'postels.itemOptions': { query: 'm5', cursor: 'k', limit: 20 },
  'items.nameOptions': null,
  'serialWarehouse.itemOptions': { query: 'ax', buId: 'b1', ids: ['i1'], cursor: 'k', limit: 20 },
  'serialWarehouse.options': null,
  'serialWarehouse.serials': {
    itemId: 'i1',
    buIds: ['b1', 'b2'],
    locationId: 'l1',
    testDate: '2026-11-26',
    query: 'SN',
    hideRecordedBuId: 'b1',
    forMode: 'ready',
    cursor: 'k',
    limit: 50,
  },
  'serialWarehouse.lookup': { serials: ['SN-1'], ids: ['s1'], orderId: 'o1' },
  'serialWarehouse.orderOptions': {
    query: 'so-1',
    buId: 'b1',
    ids: ['o1'],
    cursor: 'k',
    limit: 20,
  },
  'serialWarehouse.handoverCandidates': {
    customerId: 'c1',
    customerName: 'Budi',
    query: 'ax',
    includeFinished: true,
    orderId: 'o1',
    itemId: 'i1',
    cursor: 'k',
    limit: 5,
  },
  'serialWarehouse.handoverContext': { handoverId: 'h1' },
  'serialWarehouse.submit': {
    clientId: '123e4567-e89b-12d3-a456-426614174000',
    chunkIndex: 0,
    header: {
      dispatchedOn: '2026-11-26',
      orderNumber: 'SO-1',
      buId: 'b1',
      customerName: 'Budi',
      itemId: 'i1',
      note: '',
      handoverIds: ['h1'],
      total: 1,
      chunkSize: 200,
    },
    rows: [{ kind: 'existing', serialId: 's1', serial: 'SN-1' }],
  },
  'serialWarehouse.dispatchSerials': { id: 'd1', cursor: '10', limit: 100 },
  'serialWarehouse.copyText': { id: 'd1' },
  'serialWarehouse.listOrders': {
    query: 'so',
    customerIds: ['c1'],
    buIds: ['b1'],
    from: '2026-11-01',
    to: '2026-11-30',
    status: 'pending',
    cursor: 'k',
    limit: 50,
  },
  'serialWarehouse.setLinks': {
    id: 'o1',
    expectedUpdatedAt: '2026-11-26T00:00:00.000Z',
    handoverIds: ['h1'],
  },
  'serialWarehouse.getOrder': { id: 'o1' },
  'serialWarehouse.readyList': {
    buIds: ['b1'],
    from: '2026-11-01',
    to: '2026-11-30',
    status: 'done',
    cursor: 'k',
    limit: 50,
  },
  'serialWarehouse.ready': { id: 'd1' },
  'serialWarehouse.dispatchList': { query: 'OUT', kind: 'order', buIds: ['b1'], limit: 10 },
  'serialWarehouse.readyStock': {
    buIds: ['b1'],
    itemIds: ['i1'],
    query: 'SN',
    cursor: '5',
    limit: 20,
    pickCount: 30,
  },
  'serialWarehouse.dispatchGet': { id: 'd1' },
  'serialWarehouse.dispatchUpdate': {
    id: 'd1',
    dispatchedOn: '2026-11-28',
    buId: 'bu1',
    boxStart: 1,
    boxSize: 10,
    note: 'Catatan',
    handoverIds: ['h1'],
  },
  'arrivals.list': {
    q: 'BM/UNF',
    brandIds: ['b1'],
    buIds: ['bu1'],
    itemIds: ['i1'],
    status: 'live',
    cursor: 'c1',
    limit: 50,
  },
  'arrivals.get': { id: 'a1' },
  'arrivals.rows': { id: 'a1', itemId: 'i1', q: 'BP26', cursor: '10', limit: 100 },
  'arrivals.checkSkus': {
    brandId: 'b1',
    buId: 'bu1',
    skus: ['U-PoE-EU', 'RD-5G30-LW'],
    skuMap: [{ sku: 'U-PoE+', itemId: '01j9z8x7w6v5t4s3r2q1p0n9m8' }],
  },
  'arrivals.checkSerials': { items: [{ serial: 'SN1', itemId: 'i1' }] },
  'arrivals.serials': {
    q: 'SN',
    groupBy: 'item-entry',
    buIds: ['bu1'],
    itemIds: ['i1'],
    entryId: 'a1',
    cursor: '50',
    limit: 50,
  },
  'arrivals.serialGroups': {
    q: 'SN',
    groupBy: 'item-entry',
    buIds: ['bu1'],
    itemIds: ['i1'],
    parentId: 'i1',
    cursor: '50',
    limit: 50,
  },
  'arrivals.typeOptions': { query: 'poe', ids: ['i1'], cursor: 'k', limit: 20 },
  'arrivals.itemOptions': {
    brandId: 'b1',
    buId: 'bu1',
    query: 'poe',
    ids: ['i1', 'i2'],
    cursor: 'k',
    limit: 20,
  },
  'arrivals.importStart': {
    clientId: '123e4567-e89b-12d3-a456-426614174000',
    arrivedOn: '2026-12-18',
    poNumber: 'PO-001',
    brandId: 'b1',
    buId: 'bu1',
    note: 'Catatan kedatangan',
    fileName: 'kedatangan.xlsx',
  },
  'arrivals.importRows': {
    id: 'a1',
    chunkIndex: 0,
    rows: [{ serial: 'BP26060403945', serial2: 'BP26060403946', sku: 'U-PoE-EU', cartonId: 'C1' }],
    skuMap: [{ sku: 'U-PoE+', itemId: '01j9z8x7w6v5t4s3r2q1p0n9m8' }],
  },
  'arrivals.importFinish': { id: 'a1', rowCount: 1 },
  'arrivals.update': {
    id: 'a1',
    expectedUpdatedAt: '2026-12-18T00:00:00.000Z',
    arrivedOn: '2026-12-18',
    poNumber: 'PO-002',
    note: 'Catatan baru',
  },
  'arrivals.remove': { id: 'a1' },
  'arrivals.restore': { id: 'a1' },
  'serials.itemOptions': { query: 'm5', cursor: 'k', limit: 20, itemIds: ['i1', 'i2'] },
  'serials.creatorOptions': { query: 'ra', ids: ['a@x.com'], cursor: 'a@x.com', limit: 20 },
  'serials.stickerOptions': { itemId: 'i1', buId: 'b1', serialId: 's1' },
  'serials.locationOptions': null,
  'serials.buOptions': null,
  'serials.serviceLocations': null,
  'serials.lookup': { serial: 'SN-1' },
  'serials.remove': { id: 's1' },
  'serials.removeBatch': { ids: ['s1', 's2'] },
  'serials.restore': { id: 's1' },
  'serials.restoreBatch': { ids: ['s1', 's2'] },
  'serials.fetchSheet': { url: 'https://docs.google.com/spreadsheets/d/abc/edit#gid=0' },
  'serials.reportNew': {
    serial: 'SN-1',
    itemId: 'i1',
    buId: 'b1',
    locationId: 'l1',
    message: 'Layar mati',
    occurredOn: '2026-11-14',
  },
  'serialServiceSettings.get': null,
  'serialServiceSettings.save': {
    expectedUpdatedAt: '2026-11-14T00:00:00.000Z',
    locationIds: ['l1'],
  },
  'serialCases.get': { id: 'c1' },
  'serialCases.list': {
    status: 'active',
    buId: 'b1',
    buIds: ['b1', 'b2'],
    statuses: ['reported', 'at_service'],
    query: 'LP-2026',
    cursor: 'c',
    limit: 20,
  },
  'serialReports.list': {
    status: 'active',
    buId: 'b1',
    buIds: ['b1', 'b2'],
    statuses: ['reported', 'diagnosis'],
    query: 'LP/UM',
    cursor: 'c',
    limit: 20,
  },
  'serialReports.create': {
    clientId: '123e4567-e89b-12d3-a456-426614174000',
    buId: 'b1',
    openedOn: '2026-12-16',
    note: 'Retak @SN-1',
    photoIds: ['f1'],
    units: [{ kind: 'existing', serialId: 's1', serial: 'SN-1', unitNote: '', unitPhotoIds: [] }],
  },
  'serialReports.get': { id: 'r1' },
  'serialReports.update': {
    id: 'r1',
    expectedUpdatedAt: '2026-12-16T00:00:00.000Z',
    note: 'Revisi catatan',
    photoIds: ['f1'],
  },
  'serialReports.addUnits': {
    id: 'r1',
    clientId: '123e4567-e89b-12d3-a456-426614174000',
    occurredOn: '2026-12-16',
    note: 'Tambah 1 unit',
    units: [
      {
        kind: 'new',
        serial: 'SN-2',
        itemId: 'i1',
        locationId: 'l1',
        unitNote: 'Rusak',
        unitPhotoIds: ['f2'],
      },
    ],
  },
  'serialReports.removeUnits': {
    id: 'r1',
    clientId: '123e4567-e89b-12d3-a456-426614174000',
    occurredOn: '2026-12-16',
    reason: 'Salah scan',
    serialIds: ['s1'],
  },
  'serialReports.updateUnit': {
    id: 'r1',
    caseId: 'c1',
    expectedUpdatedAt: '2026-12-16T00:00:00.000Z',
    unitNote: 'Catatan unit',
    unitPhotoIds: ['f2'],
  },
  'serialReports.actBatch': {
    id: 'r1',
    clientId: '123e4567-e89b-12d3-a456-426614174000',
    action: 'send',
    occurredOn: '2026-12-16',
    message: 'Kirim',
    toLocationId: 'l2',
    rows: [{ serialId: 's1' }],
  },
  'serialReports.serviceBatch': {
    id: 'r1',
    clientId: '123e4567-e89b-12d3-a456-426614174000',
    occurredOn: '2026-12-16',
    message: 'Update batch',
    rows: [{ serialId: 's1', stage: 'diagnosis', message: 'IC panas', photoIds: ['f3'] }],
  },
  'serials.get': { id: 's1' },
  'serialSettings.get': null,
  'serialSettings.save': {
    expectedUpdatedAt: '2026-11-12T00:00:00.000Z',
    alert: { enabled: true, recipients: ['a@contoh.com'], cc: [], bcc: [] },
  },
  'serials.history': { id: 's1', group: 'checks', caseId: 'c1', cursor: '12', limit: 50 },
  'serials.update': {
    id: 's1',
    expectedUpdatedAt: '2026-11-12T00:00:00.000Z',
    serial: 'SN-1',
    itemId: 'i1',
    testDate: '2026-11-12',
    sample: false,
    note: '',
    locationId: 'l1',
  },
  'serials.updateBatch': {
    rows: [{ id: 's1', expectedUpdatedAt: '2026-11-12T00:00:00.000Z', fields: { note: 'x' } }],
  },
  'serials.applyStickersBatch': {
    clientId: '0b9f6d3e-3c5a-4f4e-9d0e-5a1b2c3d4e5f',
    occurredOn: '2026-11-22',
    message: '',
    rows: [{ id: 's1', stickerIds: ['k1'] }],
  },
  'serials.act': {
    id: 's1',
    expectedUpdatedAt: '2026-11-12T00:00:00.000Z',
    action: 'recheck',
    occurredOn: '2026-11-12',
    message: 'ok',
    stickerIds: ['st1', 'st2'],
  },
  'serials.list': {
    query: '4C5E',
    serials: 'A\nB',
    buId: 'b1',
    itemId: 'i1',
    locationId: 'l1',
    status: 'good',
    custody: 'transit',
    buIds: ['b1', 'b2'],
    itemIds: ['i1', 'i2'],
    locationIds: ['l1', 'l2'],
    statuses: ['good', 'reported'],
    custodies: ['qc', 'transit'],
    from: '2026-11-01',
    to: '2026-11-12',
    createdBy: 'a@x.com',
    createdBys: ['a@x.com', 'b@x.com'],
    cursor: 'c',
    limit: 50,
  },
  'serials.lookupMany': { serials: ['SN-1', 'SN-2'] },
  'serials.rowStickerOptions': { itemId: 'i1', buId: 'b1', recorder: 'bukti' },
  'serials.typeCheck': { types: ['C9200'] },
  'serials.importPreview': { buId: 'b1', rows: [{ serial: 'SN-1', testDate: '2026-11-12' }] },
  'serials.updateInject': {
    serial: 'SN-1',
    inject: {
      outcome: 'success',
      at: '2026-11-12T00:00:00.000Z',
      model: 'hAP',
      country: 'indonesia',
      firmware: '7.1',
      interface: 'ether3',
    },
  },
  'serials.saveBatch': {
    rows: [
      {
        clientId: 'c0ffee00-1111-2222-3333-444455556666',
        serial: 'SN-1',
        itemId: 'i1',
        buId: 'b1',
        testDate: '2026-11-12',
        locationId: 'l1',
        sample: false,
        note: '',
        stickers: [{ stickerId: 's1', qty: 1 }],
      },
    ],
  },
  'serialProofs.upload': {
    mime: 'image/jpeg',
    bytes: new Uint8Array([255, 216, 255]),
    width: 640,
    height: 480,
  },
  'serialProofs.get': { id: 'p1' },
  'serialProofs.remove': { id: 'p1' },
  'serialProofs.retry': { id: 'p1' },
  'serialProofs.replace': { photoId: 'p1', newPhotoId: 'p2' },
  'serialProofs.restamp': { id: 's1' },
  'serialQcResults.get': { id: 'r1' },
  'serialQcResults.pdf': { id: 'r1' },
  'serialQcResults.regenerate': { id: 'r1' },
  'serialQcResults.revoke': { id: 'r1' },
  'postelFiles.upload': { mime: 'application/pdf', bytes: new Uint8Array([37, 80, 68, 70]) },
  'postelFiles.get': { id: 'f1' },
  'notifications.list': { limit: 30, before: '2026-11-12T00:00:00.000Z|n1' },
  'notifications.markRead': { id: 'n1' },
  'notifications.markAllRead': {},
  'desktop.handoff': {},
  'desktop.releases': null,
  'push.config': null,
  'push.subscribe': { endpoint: 'https://push.example.test/abc', p256dh: 'BP', auth: 'au' },
  'push.unsubscribe': { endpoint: 'https://push.example.test/abc' },
  'push.setPreference': { enabled: false },
  'push.deviceState': { endpoint: 'https://push.example.test/abc' },
  'push.setDeviceMuted': { endpoint: 'https://push.example.test/abc', muted: true },
  'push.reportPermission': { state: 'denied' },
  'push.status': null,
  'guides.list': null,
  'guides.mark': { id: 'dasar-layout', version: 1 },
  'guides.reset': { id: 'dasar-layout' },
  'jobs.get': { id: 'j1' },
  'exports.sheets': { tables: ['items'] },
  'dashboard.query': {
    filter: { buIds: ['bu1'], from: '2026-11-01', to: '2026-11-23' },
    widgets: [{ id: 'hs.created', filters: { status: ['done'] } }],
  },
  'dashboard.options': {
    kind: 'customers',
    query: 'cust',
    cursor: '50',
    limit: 25,
    ids: ['c1', 'c2'],
  },
  'dashboardShares.list': null,
  'dashboardShares.get': { id: 's1' },
  'dashboardShares.create': {
    title: 'Ringkasan',
    filter: { buIds: ['bu1'], from: '2026-11-01', to: '2026-11-23' },
    range: { mode: 'fixed', from: '2026-11-01', to: '2026-11-23' },
    widgets: [{ id: 'hs.created', filters: { status: ['done'] } }],
    offers: [],
    expiresInDays: 30,
  },
  'dashboardShares.update': {
    id: 's1',
    title: 'Ringkasan',
    filter: { buIds: ['bu1'], from: '2026-11-01', to: '2026-11-23' },
    range: { mode: 'fixed', from: '2026-11-01', to: '2026-11-23' },
    widgets: [{ id: 'hs.created', filters: { status: ['done'] } }],
    offers: [],
    expiresInDays: 30,
  },
  'dashboardShares.revoke': { id: 's1' },
  'dashboardReports.list': null,
  'dashboardReports.get': { id: 'r1' },
  'dashboardReports.save': {
    id: 'r1',
    name: 'Ringkasan harian',
    schedule: { frequency: 'weekly', hour: 8, weekday: 1, monthDay: 1 },
    period: 'lastWeek',
    filter: { buIds: ['bu1'], from: '2026-11-01', to: '2026-11-23' },
    widgets: [{ id: 'hs.created', filters: { status: ['done'] } }],
    offers: [],
    recipients: ['a@x.id'],
    linkDays: 14,
    expectedUpdatedAt: '2026-11-23T00:00:00.000Z',
  },
  'dashboardReports.setEnabled': { id: 'r1', enabled: false },
  'dashboardReports.remove': { id: 'r1' },
  'dashboardReports.sendTest': { id: 'r1' },
  'dashboardReports.preview': { id: 'r1' },
  'clOps.preview': {
    type: 'move',
    target: { kind: 'file', id: 'f1' },
    toArea: 'router',
    toPath: 'MIKROTIK/a.npk',
    onFileClash: { f1: 'overwrite' },
    createFolders: [{ area: 'router', path: 'MIKROTIK' }],
  },
  'clOps.apply': {
    operation: { type: 'delete', target: { kind: 'folder', area: 'router', path: 'MIKROTIK' } },
    token: 'a'.repeat(64),
  },
  'clOps.previewBatch': {
    type: 'move',
    targets: [
      { kind: 'file', id: 'f1' },
      { kind: 'folder', area: 'router', path: 'MIKROTIK' },
    ],
    toArea: 'router',
    toFolder: '',
    onFolderClash: { 'folder:router:mikrotik': 'merge' },
    onFileClash: { f1: 'rename' },
    createFolders: [{ area: 'router', path: 'MIKROTIK' }],
  },
  'clOps.applyBatch': {
    operation: { type: 'delete', targets: [{ kind: 'file', id: 'f1' }] },
    token: 'a'.repeat(64),
  },
  'clFolders.list': null,
  'clFolders.create': { area: 'router', path: 'MIKROTIK/ac' },
  'clFiles.list': null,
  'clFiles.get': { id: 'f1' },
  'clFiles.save': {
    path: 'mikrotik/AC.rsc',
    role: 'script',
    text: ':put {ipTarget}',
    message: 'ubah',
    baseSeq: 1,
    expectedUpdatedAt: '2026-11-28T00:00:00.000Z',
  },
  'clFiles.remove': { id: 'f1' },
  'clFiles.history': { id: 'f1' },
  'clFiles.revision': { id: 'f1', seq: '2' },
  'clFiles.revert': {
    id: 'f1',
    seq: 1,
    baseSeq: 3,
    expectedUpdatedAt: '2026-11-28T00:00:00.000Z',
    message: 'balik',
  },
  'clFirmwares.list': null,
  'clFirmwares.options': { brandId: 'b1' },
  'clBrands.options': { query: 'mik', ids: ['b1', 'b2'], cursor: 'Mikrotikb1', limit: 20 },
  'clFirmwares.save': {
    id: 'fw1',
    brandId: 'b1',
    code: 'XR',
    label: 'XR Firmware',
    scriptPath: 'ubiquiti/XR.sh',
    sort: 10,
    expectedUpdatedAt: '2026-11-28T00:00:00.000Z',
  },
  'clFirmwares.remove': { id: 'fw1' },
  'clUploads.start': {
    path: 'mikrotik/os.npk',
    role: 'router',
    size: 10,
    sha256: 'a'.repeat(64),
    replaceFileId: 'f1',
    baseSeq: 2,
  },
  'clUploads.chunk': { id: 'u1', idx: '0', bytes: new Uint8Array([1, 2, 3]) },
  'clUploads.finish': { id: 'u1' },
  'clBundles.draft': null,
  'clBundles.publish': { note: 'catatan' },
  'clBundles.list': null,
  'clBundles.get': { number: '1' },
  'clBundles.reactivate': { number: '1', note: 'kembali' },
  'clImport.run': {
    settings: {
      schema: 3,
      router: { ip: '10.0.0.1', username: 'admin', password: 'x', interfaceBridge: 'bridge1' },
      routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
      network: { computerIp: '10.0.0.5', prefixLength: 24 },
      profiles: [
        {
          brandId: 'b1',
          driver: 'mikrotik',
          username: 'admin',
          password: '',
          web: 'http://{ip}',
          modes: {
            single: {
              ip: '192.168.1.20',
              ipServer: '10.0.0.1',
              connectVia: 'Target',
              interfaceBridge: 'bridge1',
            },
            multi: {
              ip: '',
              ipServer: '10.0.0.1',
              connectVia: 'Target',
              interfaceBridge: 'bridge1',
            },
          },
          nat: { srcNat: null, dstNat: null },
        },
      ],
    },
    scripts: [{ path: 'mikrotik/AC.rsc', text: ':put 1', brandId: 'b1' }],
    firmwares: [{ brandId: 'b1', code: 'AC', label: 'AC', scriptPath: 'mikrotik/AC.rsc' }],
  },
  'ocrLink.computers': null,
  'ocrLink.code': { computerId: 'pc-1' },
  'ocrLink.claim': { code: 'A'.repeat(43) },
  'ocrLink.publish': {
    computerId: 'pc-1',
    snapshot: {
      session: 's1',
      mode: 'single',
      brandId: 'b1',
      brandName: 'Mikrotik',
      format: { username: '{user}', password: '{pass}', charset: 'upper' },
      source: 'phone',
      rows: [],
      more: 0,
    },
  },
  'ocrLink.reply': { computerId: 'pc-1', commandId: 'cmd-1', result: 'ok' },
  'ocrLink.command': {
    computerId: 'pc-1',
    proof: `v1.abc.1999999999.${'A'.repeat(43)}`,
    command: { id: 'cmd-1', type: 'camera', open: true },
  },
};

const ROUNDTRIP_IDS = IDS;

function issueOf(run: () => unknown): ApiFieldIssue {
  try {
    run();
  } catch (error) {
    return error as ApiFieldIssue;
  }
  throw new Error('seharusnya melempar');
}

function roundTrip<M extends ApiId>(id: M, input: ApiInput<M>) {
  const parts = toRequestParts(id, input);
  const create = API_ROUTES[id].create;
  const created = create !== undefined && parts.verb === create.verb && parts.path === create.path;
  const rebuilt = fromRequestParts(id, {
    params: pathParams(id, parts.path, created),
    query: parts.query,
    body: parts.body === undefined ? undefined : JSON.parse(JSON.stringify(parts.body)),
    raw: parts.raw,
    multipart: parts.multipart,
    ifMatch: parts.ifMatch,
    created,
  });
  return { parts, rebuilt };
}

/** Parameter jalur dibaca dari jalur terisi menurut templat (kebalikan `fillPath`). */
function pathParams(id: ApiId, filled: string, created: boolean) {
  const shape = routeShape(API_ROUTES[id], created);
  const names = [...shape.path.matchAll(/\{(\w+)\}/g)].map((match) => match[1] as string);
  const pattern = new RegExp(`^${shape.path.replace(/\{\w+\}/g, '([^/]+)')}$`);
  const found = pattern.exec(filled);
  const params: Record<string, string> = {};
  names.forEach((name, index) => {
    params[name] = decodeURIComponent(found?.[index + 1] ?? '');
  });
  return params;
}

describe('tabel rute', () => {
  test('jalur statis batch didaftarkan sebelum jalur {id}/restore dan {id} berverba sama', () => {
    const order = Object.keys(API_ROUTES);
    for (const model of ['items', 'brands']) {
      const at = (id: string) => order.indexOf(`${model}.${id}`);
      expect(at('restoreBatch')).toBeLessThan(at('restore'));
      expect(API_ROUTES[`${model}.restoreBatch` as ApiId].path).toBe(`/${model}/batch/restore`);
      expect(API_ROUTES[`${model}.restore` as ApiId].path).toBe(`/${model}/{id}/restore`);
      expect(API_ROUTES[`${model}.setStatusBatch` as ApiId].verb).toBe('POST');
      expect(API_ROUTES[`${model}.removeBatch` as ApiId].path).toBe(`/${model}/batch/delete`);
    }
  });

  test('fase 4b: jalur batch hapus/pulihkan QR, preset QR, dan Postel sebelum {id}/restore', () => {
    const order = Object.keys(API_ROUTES);
    const cases: [string, string, string][] = [
      ['qrcodes', 'restore', '/qrcodes'],
      ['qrcodes', 'restorePreset', '/qrcode-presets'],
      ['postels', 'restore', '/postels'],
    ];
    for (const [group, single, base] of cases) {
      const batch = single === 'restorePreset' ? 'restorePresetBatch' : `${single}Batch`;
      expect(order.indexOf(`${group}.${batch}`)).toBeLessThan(order.indexOf(`${group}.${single}`));
      expect(API_ROUTES[`${group}.${batch}` as ApiId].path).toBe(`${base}/batch/restore`);
      expect(API_ROUTES[`${group}.${single}` as ApiId].path).toBe(`${base}/{id}/restore`);
    }
    expect(API_ROUTES['qrcodes.removeBatch'].path).toBe('/qrcodes/batch/delete');
    expect(API_ROUTES['qrcodes.removePresetBatch'].path).toBe('/qrcode-presets/batch/delete');
    expect(API_ROUTES['qrcodes.getPreset'].path).toBe('/qrcode-presets/{id}');
    expect(API_ROUTES['postels.removeBatch'].path).toBe('/postels/batch/delete');
  });

  test('tiap id punya jalur+verba unik (termasuk jalur create)', () => {
    const seen = new Map<string, string>();
    for (const id of IDS) {
      const def = API_ROUTES[id];
      const pairs = [`${def.verb} ${def.path}`];
      if (def.create) pairs.push(`${def.create.verb} ${def.create.path}`);
      for (const pair of pairs) {
        expect(seen.get(pair), `${pair} dipakai ${seen.get(pair)} dan ${id}`).toBeUndefined();
        seen.set(pair, id);
      }
    }
  });

  test('rute PATCH (keluaran DTO ber-updatedAt) memberi ETag updatedAt', () => {
    // Pengecualian: ganti nama gambar pustaka (`StickerGuideDto` tanpa `updatedAt`, tanpa If-Match; spek 3b-1).
    const withoutEtag: ReadonlySet<ApiId> = new Set<ApiId>(['stickerGuides.rename']);
    const patches = IDS.filter((id) => API_ROUTES[id].verb === 'PATCH' && !withoutEtag.has(id));
    expect(patches.length).toBeGreaterThanOrEqual(5);
    for (const id of patches) expect(API_ROUTES[id].etag, id).toBe('updatedAt');
  });

  test('semua id kontrak API punya entri tabel (dan sebaliknya)', () => {
    expect(IDS).toHaveLength(Object.keys(EXAMPLES).length);
    expect([...IDS].sort()).toEqual(Object.keys(EXAMPLES).sort() as ApiId[]);
  });

  test('rute biner punya bentuk rinci (rawBody/multipart/download) sesuai penandanya', () => {
    for (const id of IDS) {
      const def = API_ROUTES[id];
      expect(def.binary === 'request').toBe(def.rawBody !== undefined);
      expect(def.binary === 'multipart').toBe(def.multipart !== undefined);
      expect(def.binary === 'response').toBe(def.download !== undefined);
    }
  });

  test('rute statis tidak tertutup rute berparameter yang lebih awal secara verba+kedalaman', () => {
    // /handovers/options dan /handovers/batch berbeda dari /handovers/{id}: keduanya literal pada segmen ke-2.
    expect(API_ROUTES['handovers.options'].path).toBe('/handovers/options');
    expect(API_ROUTES['handovers.saveBatch'].path).toBe('/handovers/batch');
    expect(API_ROUTES['handovers.get'].path).toBe('/handovers/{id}');
  });
});

describe('toRequestParts <-> fromRequestParts', () => {
  for (const id of ROUNDTRIP_IDS) {
    test(`${id}: bolak-balik mengembalikan input identik`, () => {
      const input = EXAMPLES[id];
      const { rebuilt } = roundTrip(id, input as never);
      expect(rebuilt).toEqual(input);
    });
  }

  test('save tanpa id memakai jalur create (POST), dengan id memakai PUT dan If-Match', () => {
    const created = toRequestParts('items.save', {
      brandId: 'b1',
      model: 'X',
      isCountryLock: false,
      aliases: [],
      stickerPhotos: [],
      accessories: [],
      attachments: [],
      detail: '',
      businessUnitIds: ['bu1'],
    });
    expect(created).toMatchObject({ verb: 'POST', path: '/items', ifMatch: undefined });
    const updated = toRequestParts('items.save', EXAMPLES['items.save'] as never);
    expect(updated).toMatchObject({
      verb: 'PUT',
      path: '/items/i1',
      ifMatch: '2026-10-09T00:00:00.000Z',
    });
    expect(updated.body).not.toHaveProperty('expectedUpdatedAt');
    expect(updated.body).not.toHaveProperty('id');
  });

  test('GET: semua field lewat query; list dipecah dan digabung dengan koma', () => {
    const parts = toRequestParts('handovers.board', {
      locationIds: ['l1', 'l2'],
      status: 'done',
      limit: 3,
    });
    expect(parts).toMatchObject({
      verb: 'GET',
      path: '/handovers',
      query: { locationIds: 'l1,l2', status: 'done', limit: '3' },
    });
    expect(parts.body).toBeUndefined();
    expect(
      fromRequestParts('handovers.board', {
        params: {},
        query: { locationIds: 'a,b', status: 'done' },
        body: undefined,
        created: false,
      }),
    ).toEqual({ locationIds: ['a', 'b'], status: 'done' });
  });

  test('id tanpa input (lists) menjadi null', () => {
    expect(
      fromRequestParts('guides.list', {
        params: {},
        query: {},
        body: undefined,
        created: false,
      }),
    ).toBeNull();
    expect(toRequestParts('guides.list', null)).toEqual({
      verb: 'GET',
      path: '/guides',
      query: {},
      ifMatch: undefined,
    });
  });

  test('id pada badan yang berbeda dari jalur menjadi galat; yang sama diterima', () => {
    const base = { params: { id: 'b1' }, query: {}, created: false };
    expect(
      issueOf(() => fromRequestParts('brands.save', { ...base, body: { id: 'b2', name: 'X' } })),
    ).toEqual({
      field: 'id',
      message: 'Nilai pada badan berbeda dari jalur',
    });
    expect(fromRequestParts('brands.save', { ...base, body: { id: 'b1', name: 'X' } })).toEqual({
      id: 'b1',
      name: 'X',
    });
  });

  test('jalur create menolak id yang terisi pada badan', () => {
    const run = () =>
      fromRequestParts('brands.save', {
        params: {},
        query: {},
        body: { id: 'b1', name: 'X' },
        created: true,
      });
    expect(issueOf(run).field).toBe('id');
  });

  test('If-Match dibaca dari header; nilai badan bernama sama dibuang', () => {
    const rebuilt = fromRequestParts('items.save', {
      params: { id: 'i1' },
      query: {},
      body: { expectedUpdatedAt: 'dari-badan', brand: 'X' },
      ifMatch: 'dari-header',
      created: false,
    });
    expect(rebuilt).toMatchObject({ expectedUpdatedAt: 'dari-header' });
    const tanpa = fromRequestParts('items.save', {
      params: { id: 'i1' },
      query: {},
      body: { expectedUpdatedAt: 'dari-badan', brand: 'X' },
      created: false,
    }) as Record<string, unknown>;
    expect(tanpa).not.toHaveProperty('expectedUpdatedAt');
  });

  test('__proto__/constructor/prototype di badan JSON tidak mengganti prototipe input dan tidak menyelundupkan nilai', () => {
    const body = JSON.parse(
      '{"brand":"X","__proto__":{"expectedUpdatedAt":"X","isAdmin":true},"constructor":{"a":1},"prototype":{"b":2}}',
    );
    const rebuilt = fromRequestParts('items.save', {
      params: { id: 'i1' },
      query: {},
      body,
      created: false,
    }) as Record<string, unknown>;
    expect(Object.getPrototypeOf(rebuilt)).toBe(Object.prototype);
    expect(rebuilt.expectedUpdatedAt).toBeUndefined();
    expect((rebuilt as { isAdmin?: unknown }).isAdmin).toBeUndefined();
    expect(Object.keys(rebuilt).sort()).toEqual(['brand', 'id']);
  });

  test('number dan boolean diparse; bukan angka menjadi galat', () => {
    expect(
      fromRequestParts('access.audit.list', {
        params: {},
        query: { limit: '25' },
        body: undefined,
        created: false,
      }),
    ).toEqual({ limit: 25 });
    for (const bad of ['abc', '', ' ', 'Infinity']) {
      expect(
        issueOf(() =>
          fromRequestParts('access.audit.list', {
            params: {},
            query: { limit: bad },
            body: undefined,
            created: false,
          }),
        ),
      ).toEqual({ field: 'limit', message: 'Harus berupa angka' });
    }
  });

  test('badan non-objek ditolak', () => {
    expect(
      issueOf(() =>
        fromRequestParts('brands.save', {
          params: { id: 'b1' },
          query: {},
          body: ['x'],
          created: false,
        }),
      ).field,
    ).toBe('body');
  });
});

describe('fillPath, etag, If-Match', () => {
  test('fillPath meng-encode nilai dan menolak parameter kosong', () => {
    expect(fillPath('/qrcodes/{id}/files/{kind}', { id: 'a/b c', kind: 'pdf' })).toBe(
      '/qrcodes/a%2Fb%20c/files/pdf',
    );
    expect(() => fillPath('/items/{id}', {})).toThrow();
  });

  test('etagOf mengambil field keluaran; kosong bila tak ada', () => {
    expect(etagOf('items.get', { updatedAt: 't1' } as never)).toBe('t1');
    expect(etagOf('items.get', { updatedAt: '' } as never)).toBeUndefined();
    expect(etagOf('brands.list', [] as never)).toBeUndefined();
    expect(etagOf('qrcodes.saveLogoLibrary', { logoUpdatedAt: 'x' } as never)).toBe('x');
  });

  test('formatEtag/parseIfMatch/etagMatches', () => {
    expect(formatEtag('a"b')).toBe('"ab"');
    expect(parseIfMatch('"abc"')).toBe('abc');
    expect(parseIfMatch('abc')).toBe('abc');
    for (const ignored of ['*', '"a", "b"', '', '  ', null, undefined, '""']) {
      expect(parseIfMatch(ignored)).toBeUndefined();
    }
    expect(etagMatches('"abc"', 'abc')).toBe(true);
    expect(etagMatches('W/"abc", "z"', 'abc')).toBe(true);
    expect(etagMatches('*', 'abc')).toBe(true);
    expect(etagMatches('"abd"', 'abc')).toBe(false);
    expect(etagMatches(null, 'abc')).toBe(false);
  });
});

describe('parseQueryValue', () => {
  test('boolean: true dan false diparse, nilai lain menjadi galat', () => {
    expect(parseQueryValue('aktif', 'boolean', 'true')).toBe(true);
    expect(parseQueryValue('aktif', 'boolean', 'false')).toBe(false);
    for (const bad of ['yes', 'TRUE', '1', '']) {
      expect(issueOf(() => parseQueryValue('aktif', 'boolean', bad))).toEqual({
        field: 'aktif',
        message: 'Harus true atau false',
      });
    }
  });

  test('number, list, dan string', () => {
    expect(parseQueryValue('n', 'number', '-2.5')).toBe(-2.5);
    expect(parseQueryValue('l', 'list', '')).toEqual([]);
    expect(parseQueryValue('l', 'list', 'a,b')).toEqual(['a', 'b']);
    expect(parseQueryValue('s', 'string', '')).toBe('');
  });
});

describe('rute biner', () => {
  test('files.upload: byte menjadi badan mentah, mime menjadi Content-Type, lebar/tinggi lewat query', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const parts = toRequestParts('files.upload', {
      mime: 'image/png',
      bytes,
      width: 10,
      height: 20,
    });
    expect(parts).toMatchObject({
      verb: 'POST',
      path: '/files',
      query: { width: '10', height: '20' },
      raw: { data: bytes, contentType: 'image/png' },
    });
    expect(parts.body).toBeUndefined();
  });

  test('qrcodes.uploadPdf: Content-Type tetap application/pdf; name dan replaceDocumentId lewat query', () => {
    const parts = toRequestParts('qrcodes.uploadPdf', EXAMPLES['qrcodes.uploadPdf']);
    expect(parts).toMatchObject({
      path: '/qrcode-documents',
      query: { name: 'a.pdf', replaceDocumentId: 'd1' },
      raw: { contentType: 'application/pdf' },
    });
  });

  test('qrcodes.export: tiga bagian multipart, reason di query, If-Match dari expectedUpdatedAt, tanpa badan JSON', () => {
    const parts = toRequestParts('qrcodes.export', EXAMPLES['qrcodes.export']);
    expect(parts.path).toBe('/qrcodes/q1/exports');
    expect(Object.keys(parts.multipart ?? {})).toEqual(['pdf', 'png', 'preview']);
    expect(parts.query).toEqual({ reason: 'Logo diganti' });
    expect(parts.ifMatch).toBe('2026-10-09T00:00:00.000Z');
    expect(parts.body).toBeUndefined();
  });

  test('input biner tanpa byte yang sah melempar galat pemrograman', () => {
    expect(() =>
      toRequestParts('files.upload', { mime: 'image/png', width: 1, height: 1 } as never),
    ).toThrow();
    expect(() =>
      toRequestParts('qrcodes.export', {
        id: 'q1',
        expectedUpdatedAt: 'x',
        pdf: new Uint8Array(),
        reason: '',
      } as never),
    ).toThrow();
  });

  test('batas ukuran tiap rute memakai konstanta yang ada (tidak dinaikkan)', () => {
    expect(API_ROUTES['files.upload'].rawBody?.maxBytes).toBe(MAX_IMAGE_BYTES);
    expect(API_ROUTES['serialProofs.upload'].rawBody?.maxBytes).toBe(MAX_IMAGE_BYTES);
    expect(API_ROUTES['clUploads.chunk'].rawBody?.maxBytes).toBe(CL_CHUNK_BYTES + 1024);
    expect(API_ROUTES['postelFiles.upload'].rawBody?.maxBytes).toBe(
      POSTEL_LIMITS.attachmentMaxBytes,
    );
    expect(API_ROUTES['postelFiles.upload'].rawBody?.maxBytes).toBe(MAX_IMAGE_BYTES);
    expect(API_ROUTES['qrcodes.uploadPdf'].rawBody?.maxBytes).toBe(QR_LIMITS.documentMaxBytes);
    // multipart = batas total isi berkas + 64 KB ruang batas bagian dan header
    expect(API_ROUTES['qrcodes.export'].multipart?.maxBytes).toBe(
      QR_LIMITS.exportMaxBytes + QR_LIMITS.previewMaxBytes + 64 * 1024,
    );
    expect(API_ROUTES['qrcodes.export'].multipart?.maxBytes).toBe(8_978_432);
    // pustaka gambar: gambar penuh + thumbnail + 64 KB ruang batas bagian dan header
    expect(API_ROUTES['stickerGuides.upload'].multipart?.maxBytes).toBe(
      MAX_IMAGE_BYTES + GUIDE_LIMITS.thumbMaxBytes + 65_536,
    );
    expect(API_ROUTES['stickerGuides.upload'].multipart?.maxBytes).toBe(10_592_256);
  });

  test('stickerGuides.upload: bagian image dan thumbnail, metadata lewat query, tanpa badan JSON', () => {
    const parts = toRequestParts('stickerGuides.upload', EXAMPLES['stickerGuides.upload']);
    expect(parts).toMatchObject({
      verb: 'POST',
      path: '/sticker-guides',
      query: {
        name: 'Foto Kardus',
        mime: 'image/jpeg',
        thumbMime: 'image/webp',
        width: '800',
        height: '600',
      },
    });
    expect(Object.keys(parts.multipart ?? {})).toEqual(['image', 'thumbnail']);
    expect(parts.body).toBeUndefined();
    expect(API_ROUTES['stickerGuides.upload'].status).toBe(201);
    expect(API_ROUTES['stickerGuides.upload'].location).toBe('/sticker-guides/{id}');
  });

  test('stickerGuides.thumbnail: unduhan tak berubah (immutable) dengan echo id', () => {
    expect(API_ROUTES['stickerGuides.thumbnail']).toMatchObject({
      verb: 'GET',
      path: '/sticker-guides/{id}/thumbnail',
      etag: 'id',
      binary: 'response',
      download: { bytesField: 'bytes', mimeField: 'mime', echo: ['id'], cache: 'immutable' },
    });
  });

  test('Content-Disposition: cadangan ASCII, filename* UTF-8, tanpa kutip/CRLF; terurai kembali', () => {
    const header = contentDispositionOf('Label "Gudang" \u00e9\r\nx.pdf');
    expect(header).not.toContain('\r');
    expect(header).not.toContain('\n');
    expect(header).toMatch(/^attachment; filename="[\x20-\x7e]*"; filename\*=UTF-8''/);
    expect(filenameFromDisposition(header)).toBe('Label _Gudang_ \u00e9__x.pdf');
    expect(filenameFromDisposition(null)).toBe('');
    expect(filenameFromDisposition(contentDispositionOf(''))).toBe('berkas');
  });

  test('downloadOutput: byte, mime tanpa parameter, nama berkas, echo id, ETag tanpa kutip', () => {
    const bytes = new Uint8Array([9]);
    const headers = new Headers({
      'content-type': 'application/pdf; charset=binary',
      'content-disposition': contentDispositionOf('a b.pdf'),
      etag: '"v1"',
    });
    expect(downloadOutput('qrcodes.file', { id: 'q1', kind: 'pdf' }, headers, bytes)).toEqual({
      filename: 'a b.pdf',
      mime: 'application/pdf',
      bytes,
      etag: 'v1',
    });
    expect(
      downloadOutput(
        'files.get',
        { id: 'f1' },
        new Headers({ 'content-type': 'image/png' }),
        bytes,
      ),
    ).toEqual({ id: 'f1', mime: 'image/png', bytes });
  });
});

test('stickerGuides.upload: bagian thumbnail opsional (pensiun), image tetap wajib', () => {
  const base = { name: 'A', mime: 'image/png', width: 1, height: 1 };
  const image = new Uint8Array([1]);
  const parts = toRequestParts('stickerGuides.upload', { ...base, image });
  expect(Object.keys(parts.multipart ?? {})).toEqual(['image']);
  expect(parts.query).not.toHaveProperty('thumbMime');
  const legacy = toRequestParts('stickerGuides.upload', {
    ...base,
    thumbMime: 'image/webp',
    image,
    thumbnail: new Uint8Array([2]),
  });
  expect(Object.keys(legacy.multipart ?? {})).toEqual(['image', 'thumbnail']);
  expect(() => toRequestParts('stickerGuides.upload', base as never)).toThrow();
});
