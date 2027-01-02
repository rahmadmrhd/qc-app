import { describe, expect, test } from 'bun:test';
import {
  fitSnapshot,
  OCR_LINK_CODE_RE,
  OCR_LINK_LIMITS,
  type OcrCommand,
  type OcrRow,
  type OcrSnapshot,
  parseOcrCommand,
  parseOcrSnapshot,
  utf8ByteLength,
} from './ocr-link';

function makeRow(id: number, overrides: Partial<OcrRow> = {}): OcrRow {
  return {
    id,
    username: 'op',
    password: `P${String(id).padStart(3, '0')}`,
    source: 'ocr-phone',
    state: 'waiting',
    ...overrides,
  };
}

function makeSnapshot(rows: OcrRow[], overrides: Partial<OcrSnapshot> = {}): OcrSnapshot {
  return {
    session: 'sess-1',
    mode: 'single',
    brandId: 'brand-1',
    brandName: 'Mikrotik',
    format: { username: '{username|user}', password: '{password|pass|pw}', charset: 'upper' },
    source: 'phone',
    rows,
    more: 0,
    ...overrides,
  };
}

describe('OCR_LINK_LIMITS dan kode QR', () => {
  test('konstanta batas sesuai spek dan rencana', () => {
    expect(OCR_LINK_LIMITS).toEqual({
      messageBytes: 65536,
      rows: 100,
      perSecond: 20,
      codeMs: 120_000,
      proofMs: 43_200_000,
      offlineMs: 10_000,
      computersPerUser: 3,
      phonesPerUser: 5,
    });
  });

  test('pola kode QR hanya menerima 43 karakter base64url', () => {
    expect(OCR_LINK_CODE_RE.test('A'.repeat(43))).toBe(true);
    expect(OCR_LINK_CODE_RE.test(`${'aZ09_-'.repeat(7)}x`)).toBe(true);
    expect(OCR_LINK_CODE_RE.test('A'.repeat(42))).toBe(false);
    expect(OCR_LINK_CODE_RE.test('A'.repeat(44))).toBe(false);
    expect(OCR_LINK_CODE_RE.test(`${'A'.repeat(42)}+`)).toBe(false);
    expect(OCR_LINK_CODE_RE.test(`${'A'.repeat(42)}=`)).toBe(false);
  });
});

describe('utf8ByteLength', () => {
  test('menghitung byte UTF-8 cocok dengan TextEncoder', () => {
    for (const s of ['', 'abc', 'café', '漢字', '😀', 'a\u0000b', '€'.repeat(50)]) {
      expect(utf8ByteLength(s)).toBe(new TextEncoder().encode(s).byteLength);
    }
  });
});

describe('fitSnapshot', () => {
  test('101 baris dipotong menjadi 100 baris dan more: 1', () => {
    const rows = Array.from({ length: 101 }, (_, i) => makeRow(i + 1));
    const fitted = fitSnapshot(makeSnapshot(rows));
    expect(fitted.rows).toHaveLength(100);
    expect(fitted.more).toBe(1);
    expect(fitted.rows.map((r) => r.id)).toEqual(Array.from({ length: 100 }, (_, i) => i + 1));
    expect(utf8ByteLength(JSON.stringify(fitted))).toBeLessThanOrEqual(
      OCR_LINK_LIMITS.messageBytes,
    );
  });

  test('more bawaan tetap dijumlahkan dengan baris yang dipotong', () => {
    const rows = Array.from({ length: 105 }, (_, i) => makeRow(i + 1));
    const fitted = fitSnapshot(makeSnapshot(rows, { more: 3 }));
    expect(fitted.rows).toHaveLength(100);
    expect(fitted.more).toBe(8);
  });

  test('100 baris dengan nilai panjang 256 karakter tetap <= 65536 byte dan rows + more === 100', () => {
    const longVal = 'Z'.repeat(256);
    const longUser = 'U'.repeat(128);
    const rows = Array.from({ length: 100 }, (_, i) =>
      makeRow(i + 1, {
        username: longUser,
        password: longVal,
        original: longVal,
        serial: 'SN1234567890',
      }),
    );
    const fitted = fitSnapshot(makeSnapshot(rows));
    const bytes = utf8ByteLength(JSON.stringify(fitted));
    expect(bytes).toBeLessThanOrEqual(OCR_LINK_LIMITS.messageBytes);
    expect(fitted.rows.length + fitted.more).toBe(100);
    expect(fitted.rows.length).toBeGreaterThan(0);
    expect(fitted.more).toBeGreaterThan(0);
  });

  test('nilai multibyte UTF-8 dihitung menurut byte, bukan panjang string', () => {
    const wide = '漢'.repeat(256);
    const rows = Array.from({ length: 100 }, (_, i) =>
      makeRow(i + 1, { password: wide, original: wide }),
    );
    const fitted = fitSnapshot(makeSnapshot(rows));
    const bytes = utf8ByteLength(JSON.stringify(fitted));
    expect(bytes).toBeLessThanOrEqual(OCR_LINK_LIMITS.messageBytes);
    expect(fitted.rows.length + fitted.more).toBe(100);
  });

  test('hasil fitSnapshot tetap <= 64 KB saat dibungkus amplop computerId terpanjang dan lolos parseOcrSnapshot', () => {
    const longVal = 'Z'.repeat(256);
    const longUser = 'U'.repeat(128);
    const rows = Array.from({ length: 100 }, (_, i) =>
      makeRow(i + 1, { username: longUser, password: longVal, original: longVal }),
    );
    const fitted = fitSnapshot(makeSnapshot(rows));
    const envelope = { computerId: 'c'.repeat(64), snapshot: fitted };
    expect(utf8ByteLength(JSON.stringify(envelope))).toBeLessThanOrEqual(
      OCR_LINK_LIMITS.messageBytes,
    );
    expect(parseOcrSnapshot(fitted)).toEqual(fitted);
  });
});

describe('parseOcrSnapshot', () => {
  test('potret sah diterima dan field di luar daftar (mis. devices) dibuang', () => {
    const raw = {
      ...makeSnapshot([
        {
          ...makeRow(1, { altIndex: 1, altTotal: 3, original: 'A0B', serial: 'SN-1' }),
          devices: [{ serial: 'SN-EXTRA' }],
          extraRow: 'buang',
        } as OcrRow,
      ]),
      devices: [{ ip: '10.0.0.2', serial: 'SN-1' }],
      extraTop: true,
    };
    const parsed = parseOcrSnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed && 'devices' in parsed).toBe(false);
    expect(parsed && 'extraTop' in parsed).toBe(false);
    expect(parsed?.rows[0]).toEqual({
      id: 1,
      username: 'op',
      password: 'P001',
      source: 'ocr-phone',
      state: 'waiting',
      altIndex: 1,
      altTotal: 3,
      original: 'A0B',
      serial: 'SN-1',
    });
    expect(parsed?.rows[0] && 'devices' in parsed.rows[0]).toBe(false);
  });

  test('menolak > 100 baris, karakter kontrol, panjang melebihi batas, dan enum tak dikenal', () => {
    const tooMany = makeSnapshot(Array.from({ length: 101 }, (_, i) => makeRow(i + 1)));
    expect(parseOcrSnapshot(tooMany)).toBeNull();
    expect(parseOcrSnapshot(makeSnapshot([makeRow(1, { password: 'a\nb' })]))).toBeNull();
    expect(parseOcrSnapshot(makeSnapshot([makeRow(1, { password: 'a'.repeat(257) })]))).toBeNull();
    expect(parseOcrSnapshot(makeSnapshot([makeRow(1, { username: 'u'.repeat(129) })]))).toBeNull();
    expect(
      parseOcrSnapshot(makeSnapshot([makeRow(1, { source: 'lain' as OcrRow['source'] })])),
    ).toBeNull();
    expect(
      parseOcrSnapshot(makeSnapshot([makeRow(1, { state: 'lain' as OcrRow['state'] })])),
    ).toBeNull();
    expect(parseOcrSnapshot(makeSnapshot([], { mode: 'lain' as OcrSnapshot['mode'] }))).toBeNull();
    expect(
      parseOcrSnapshot(makeSnapshot([], { source: 'lain' as OcrSnapshot['source'] })),
    ).toBeNull();
    expect(parseOcrSnapshot(makeSnapshot([], { more: -1 }))).toBeNull();
    expect(parseOcrSnapshot(null)).toBeNull();
    expect(parseOcrSnapshot([])).toBeNull();
  });

  test('menolak potret valid secara struktur tetapi melebihi 64 KB byte', () => {
    const longVal = 'Z'.repeat(256);
    const longUser = 'U'.repeat(128);
    const big = makeSnapshot(
      Array.from({ length: 100 }, (_, i) =>
        makeRow(i + 1, { username: longUser, password: longVal, original: longVal }),
      ),
    );
    expect(parseOcrSnapshot(big)).toBeNull();
  });
});

describe('parseOcrCommand', () => {
  test('semua tipe perintah sah diterima dan field berlebih dibuang', () => {
    const samples: OcrCommand[] = [
      {
        id: 'c1',
        type: 'add',
        username: 'admin',
        password: 'X01',
        seen: ['XO1'],
        charset: 'upper',
        picked: false,
      },
      {
        id: 'c2',
        type: 'update',
        session: 'sess-1',
        rowId: 5,
        username: 'admin',
        password: 'X02',
      },
      { id: 'c3', type: 'remove', session: 'sess-1', rowId: 5 },
      {
        id: 'c4',
        type: 'format',
        brandId: 'brand-1',
        username: '{user}',
        password: '{pass}',
        charset: 'mixed',
      },
      { id: 'c5', type: 'camera', open: true },
    ];
    for (const cmd of samples) {
      expect(parseOcrCommand({ ...cmd, extra: 'buang' })).toEqual(cmd);
    }
  });

  test('menolak karakter kontrol, panjang berlebih, seen > 10, tipe tak dikenal, dan nilai salah', () => {
    const baseAdd = {
      id: 'c1',
      type: 'add',
      username: 'admin',
      password: 'X01',
      seen: [],
      charset: 'upper',
      picked: true,
    };
    expect(parseOcrCommand(null)).toBeNull();
    expect(parseOcrCommand([])).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, type: 'unknown' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, id: '' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, username: '   ' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, username: 'u'.repeat(129) })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, password: '' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, password: 'p'.repeat(257) })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, password: 'a\u0000b' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, password: 'a\nb' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, password: 'a\u007fb' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, password: 'a\u0085b' })).toBeNull();
    expect(
      parseOcrCommand({ ...baseAdd, seen: Array.from({ length: 11 }, (_, i) => `s${i}`) }),
    ).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, seen: ['ok\tb'] })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, charset: 'lower' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, picked: 'yes' })).toBeNull();
    expect(parseOcrCommand({ ...baseAdd, manual: true })).toMatchObject({ manual: true });
    expect(parseOcrCommand({ ...baseAdd, manual: 'ya' })).not.toHaveProperty('manual');
    expect(
      parseOcrCommand({
        id: 'c2',
        type: 'update',
        session: '',
        rowId: 1,
        username: 'a',
        password: 'b',
      }),
    ).toBeNull();
    expect(
      parseOcrCommand({
        id: 'c2',
        type: 'update',
        session: 's1',
        rowId: 0,
        username: 'a',
        password: 'b',
      }),
    ).toBeNull();
    expect(parseOcrCommand({ id: 'c3', type: 'remove', session: 's1', rowId: 1.5 })).toBeNull();
    expect(
      parseOcrCommand({
        id: 'c4',
        type: 'format',
        brandId: '',
        username: '{u}',
        password: '{p}',
        charset: 'upper',
      }),
    ).toBeNull();
    expect(parseOcrCommand({ id: 'c5', type: 'camera', open: 1 })).toBeNull();
  });
});
