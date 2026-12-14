import { describe, expect, test } from 'bun:test';
import {
  alertDue,
  alertTarget,
  comparePostels,
  daysBetween,
  daysUntil,
  filterPostels,
  hasBidiControls,
  hasControlChars,
  isCalendarDate,
  isPostelRecipient,
  POSTEL_ALERT_DEFAULTS,
  POSTEL_LIMITS,
  postelCondition,
  postelName,
  postelRoles,
  stripControlChars,
  wibDateIso,
} from './postel';

describe('konstanta', () => {
  test('batas dan bawaan peringatan', () => {
    expect(POSTEL_LIMITS.nameMax).toBe(80);
    expect(POSTEL_LIMITS.attachmentMaxBytes).toBe(10_485_760);
    expect(POSTEL_ALERT_DEFAULTS).toEqual({
      enabled: false,
      recipients: [],
      sendHour: 8,
      thresholds: [90, 60, 30],
      repeatEveryDays: 7,
    });
  });
});

describe('wibDateIso', () => {
  test('tanggal WIB memakai offset +7 jam', () => {
    expect(wibDateIso(Date.parse('2026-11-10T16:59:59Z'))).toBe('2026-11-10');
    expect(wibDateIso(Date.parse('2026-11-10T17:00:00Z'))).toBe('2026-11-11');
  });
});

describe('isCalendarDate', () => {
  test('menerima tanggal kalender nyata', () => {
    expect(isCalendarDate('2028-02-29')).toBe(true);
    expect(isCalendarDate('2100-12-31')).toBe(true);
    expect(isCalendarDate('2000-01-01')).toBe(true);
  });
  test('menolak tanggal tidak nyata, format longgar, dan tahun di luar rentang', () => {
    for (const value of ['2027-02-29', '2026-13-01', '1999-12-31', '2101-01-01', '2026-1-5', '']) {
      expect(isCalendarDate(value)).toBe(false);
    }
  });
});

describe('daysBetween dan daysUntil', () => {
  test('selisih hari', () => {
    expect(daysUntil('2026-12-11', '2026-11-11')).toBe(30);
    expect(daysUntil('2026-11-11', '2026-11-11')).toBe(0);
    expect(daysUntil('2026-11-10', '2026-11-11')).toBe(-1);
    expect(daysUntil('2028-03-01', '2028-02-28')).toBe(2);
    expect(daysBetween('2026-11-11', '2026-12-11')).toBe(30);
  });
});

describe('postelCondition', () => {
  test('batas kondisi', () => {
    expect(postelCondition(0, 90)).toBe('soon');
    expect(postelCondition(90, 90)).toBe('soon');
    expect(postelCondition(91, 90)).toBe('valid');
    expect(postelCondition(-1, 90)).toBe('expired');
  });
});

describe('postelRoles', () => {
  test('seq terbesar = active, sisanya old', () => {
    expect(postelRoles([1, 3, 2])).toEqual(['old', 'active', 'old']);
    expect(postelRoles([])).toEqual([]);
  });
});

describe('alertTarget', () => {
  const t = [60, 90, 30];
  test('ambang terkecil yang sudah dicapai', () => {
    expect(alertTarget(100, t)).toBeNull();
    expect(alertTarget(90, t)).toBe(90);
    expect(alertTarget(75, t)).toBe(90);
    expect(alertTarget(60, t)).toBe(60);
    expect(alertTarget(30, t)).toBe(30);
    expect(alertTarget(10, t)).toBe(30);
    expect(alertTarget(0, t)).toBe(30);
  });
  test('kedaluwarsa = -1 dan tanpa ambang = null', () => {
    expect(alertTarget(-1, t)).toBe(-1);
    expect(alertTarget(10, [])).toBeNull();
  });
});

describe('alertDue', () => {
  const base = {
    thresholds: [90, 60, 30],
    repeatEveryDays: 7,
    today: '2026-11-11',
    sentOn: '2026-11-10',
  };
  test('belum pernah dikirim: kirim sasaran', () => {
    expect(alertDue({ ...base, daysLeft: 75, sentThreshold: null, sentOn: '' })).toBe(90);
  });
  test('ambang yang sama sudah dikirim: tidak kirim lagi (bukan ujung)', () => {
    expect(alertDue({ ...base, daysLeft: 75, sentThreshold: 90 })).toBeNull();
    expect(alertDue({ ...base, daysLeft: 75, sentThreshold: 90, sentOn: '2026-10-01' })).toBeNull();
  });
  test('sasaran lebih kecil dari yang terkirim: kirim', () => {
    expect(alertDue({ ...base, daysLeft: 60, sentThreshold: 90 })).toBe(60);
    expect(alertDue({ ...base, daysLeft: -1, sentThreshold: 30 })).toBe(-1);
  });
  test('pengingat ulang di ujung setelah repeatEveryDays', () => {
    expect(alertDue({ ...base, daysLeft: 23, sentThreshold: 30, sentOn: '2026-11-04' })).toBe(30);
    expect(alertDue({ ...base, daysLeft: 23, sentThreshold: 30, sentOn: '2026-11-10' })).toBeNull();
    expect(
      alertDue({
        ...base,
        daysLeft: 23,
        sentThreshold: 30,
        sentOn: '2026-11-04',
        repeatEveryDays: 0,
      }),
    ).toBeNull();
    expect(alertDue({ ...base, daysLeft: -5, sentThreshold: -1, sentOn: '2026-11-04' })).toBe(-1);
  });
  test('ambang diubah: state berupa nilai ambang tetap dipahami', () => {
    expect(alertDue({ ...base, thresholds: [30], daysLeft: 25, sentThreshold: 60 })).toBe(30);
  });
  test('belum ada ambang tercapai: null', () => {
    expect(alertDue({ ...base, daysLeft: 100, sentThreshold: 30 })).toBeNull();
    expect(alertDue({ ...base, daysLeft: 100, sentThreshold: null, sentOn: '' })).toBeNull();
    expect(
      alertDue({ ...base, thresholds: [], daysLeft: 5, sentThreshold: null, sentOn: '' }),
    ).toBeNull();
  });
});

describe('postelName', () => {
  test('menggabungkan tipe model', () => {
    expect(postelName(['M5-400', 'M5-200'])).toBe('M5-200/400');
    expect(postelName(['U6-XG-B', 'U6-XG'])).toBe('U6-XG(-B)');
  });
  test('satu tipe, kosong, dan duplikat beda huruf besar', () => {
    expect(postelName(['M5-400'])).toBe('M5-400');
    expect(postelName([])).toBe('');
    expect(postelName(['  ', ''])).toBe('');
    expect(postelName(['m5-400', 'M5-400'])).toBe('m5-400');
  });
  test('tipe yang hanya beda plus tidak digabung (kunci tipe)', () => {
    const name = postelName(['U-POE', 'U-POE+', 'U-POE++']);
    expect(name).toContain('U-POE');
    expect(name).toContain('POE+');
    expect(name).toContain('POE++');
    expect(postelName(['U-POE+', 'U-POE +'])).toBe('U-POE+');
  });
  test('dipotong paling panjang 80 karakter berakhiran elipsis', () => {
    const models = Array.from({ length: 30 }, (_, i) => `AB${String(i).padStart(2, '0')}-XYZ`);
    const name = postelName(models);
    expect(name.length).toBeLessThanOrEqual(80);
    expect(name.length).toBeGreaterThan(70);
    expect(name.endsWith('…')).toBe(true);
    expect(postelName(['A-1', 'A-2'])).toBe('A-1/2');
  });
});

describe('filterPostels dan comparePostels', () => {
  const base = { numbers: [] as string[], models: [] as string[], activeExpiresOn: '2027-01-01' };
  const postels = [
    {
      ...base,
      id: 'a',
      name: 'M5-200/400',
      numbers: ['SN-OLD-1', 'SN-002'],
      models: ['M5-200', 'M5-400'],
      condition: 'valid' as const,
    },
    {
      ...base,
      id: 'b',
      name: 'U6-XG',
      numbers: ['XG-77'],
      models: ['U6-XG'],
      condition: 'soon' as const,
    },
    {
      ...base,
      id: 'c',
      name: 'AP-Pro',
      numbers: ['PRO-9'],
      models: ['AP-Pro'],
      condition: 'expired' as const,
    },
  ];
  const ids = (list: readonly { id: string }[]) => list.map((entry) => entry.id);

  test('query kosong atau spasi: semua; kondisi all', () => {
    expect(ids(filterPostels(postels, { query: '', condition: 'all' }))).toEqual(['a', 'b', 'c']);
    expect(ids(filterPostels(postels, { query: '   ', condition: 'all' }))).toEqual([
      'a',
      'b',
      'c',
    ]);
  });
  test('cocok pada nomor Lama, nomor Aktif, model, dan nama; tak peka huruf', () => {
    expect(ids(filterPostels(postels, { query: 'sn-old', condition: 'all' }))).toEqual(['a']);
    expect(ids(filterPostels(postels, { query: 'SN-002', condition: 'all' }))).toEqual(['a']);
    expect(ids(filterPostels(postels, { query: 'm5-400', condition: 'all' }))).toEqual(['a']);
    expect(ids(filterPostels(postels, { query: 'u6', condition: 'all' }))).toEqual(['b']);
    expect(ids(filterPostels(postels, { query: 'ap-pro', condition: 'all' }))).toEqual(['c']);
    expect(ids(filterPostels(postels, { query: 'tidak-ada', condition: 'all' }))).toEqual([]);
  });
  test('pencarian model membedakan tipe berplus', () => {
    const plus = [
      { ...base, id: 'p', name: 'U-POE+', models: ['U-POE+'], condition: 'valid' as const },
      { ...base, id: 'q', name: 'U-POE', models: ['U-POE'], condition: 'valid' as const },
    ];
    expect(ids(filterPostels(plus, { query: 'u-poe+', condition: 'all' }))).toEqual(['p']);
    expect(ids(filterPostels(plus, { query: 'u-poe', condition: 'all' }))).toEqual(['p', 'q']);
  });
  test('filter kondisi: soon hanya segera habis, expired hanya kedaluwarsa', () => {
    expect(ids(filterPostels(postels, { query: '', condition: 'soon' }))).toEqual(['b']);
    expect(ids(filterPostels(postels, { query: '', condition: 'expired' }))).toEqual(['c']);
    expect(ids(filterPostels(postels, { query: 'xg', condition: 'expired' }))).toEqual([]);
  });
  test('filter kondisi jamak: salah satu dari; kosong = semua; jamak menang atas condition tunggal', () => {
    expect(ids(filterPostels(postels, { query: '', conditions: ['soon', 'expired'] }))).toEqual([
      'b',
      'c',
    ]);
    expect(ids(filterPostels(postels, { query: '', conditions: ['valid'] }))).toEqual(['a']);
    expect(ids(filterPostels(postels, { query: '', conditions: [] }))).toEqual(['a', 'b', 'c']);
    expect(
      ids(filterPostels(postels, { query: '', condition: 'soon', conditions: ['expired'] })),
    ).toEqual(['c']);
    expect(ids(filterPostels(postels, { query: 'xg', conditions: ['soon', 'expired'] }))).toEqual([
      'b',
    ]);
    expect(ids(filterPostels(postels, { query: 'sn-old', conditions: ['soon'] }))).toEqual([]);
  });
  test('comparePostels: tanggal habis menaik, lalu nama, lalu id', () => {
    const a = { ...base, id: '1', name: 'B', activeExpiresOn: '2026-01-01' };
    const b = { ...base, id: '2', name: 'A', activeExpiresOn: '2027-01-01' };
    const c = { ...base, id: '3', name: 'A', activeExpiresOn: '2027-01-01' };
    expect(ids([b, c, a].sort(comparePostels))).toEqual(['1', '2', '3']);
  });
});

describe('isPostelRecipient', () => {
  test('menerima satu alamat polos', () => {
    expect(isPostelRecipient('a@b.co')).toBe(true);
    expect(isPostelRecipient('nama.belakang+tag@mail.example.com')).toBe(true);
  });
  test('menolak banyak penerima, kurung sudut, spasi, dan terlalu panjang', () => {
    for (const bad of [
      'x,a@b.co',
      'a@b.co,c@d.co',
      'a@b.co;c@d.co',
      'Nama <a@b.co>',
      '<a@b.co>',
      'a@b.co c@d.co',
      'a@b',
      'a@b.c',
      '',
      `${'a'.repeat(250)}@b.co`,
    ])
      expect(isPostelRecipient(bad)).toBe(false);
  });
});

describe('hasControlChars dan stripControlChars', () => {
  test('mendeteksi newline, kontrol, pemisah Unicode, dan bidi', () => {
    const bad = [
      'a\nb',
      'a\rb',
      'a\tb',
      'a\u0000b',
      'a\u007Fb',
      'a\u0085b',
      'a\u2028b',
      'a\u2029b',
      'a\u202Eb',
      'a\u2067b',
    ];
    for (const text of bad) expect(hasControlChars(text)).toBe(true);
    expect(hasControlChars('SN-001/AB 12 é')).toBe(false);
  });
  test('stripControlChars mengganti dengan spasi tunggal', () => {
    expect(stripControlChars('SN-1\nBcc: x@y.co\u202E')).toBe('SN-1 Bcc: x@y.co');
    expect(stripControlChars('aman')).toBe('aman');
  });
});

describe('hasBidiControls', () => {
  test('menolak tiap pengatur arah teks Unicode', () => {
    const codes = [0x061c, 0x200e, 0x200f, 0x202a, 0x202b, 0x202c, 0x202d, 0x202e];
    for (let code = 0x2066; code <= 0x2069; code++) codes.push(code);
    for (const code of codes) {
      expect(hasBidiControls(`abc${String.fromCharCode(code)}def`)).toBe(true);
    }
  });

  test('baris baru dan huruf Arab/Ibrani biasa lolos', () => {
    expect(hasBidiControls('baris satu\nbaris dua\r\n\ttab')).toBe(false);
    expect(hasBidiControls('مرحبا بالعالم')).toBe(false);
    expect(hasBidiControls('שלום עולם')).toBe(false);
    expect(hasBidiControls('')).toBe(false);
    // Batas rentang: karakter tepat di luar tidak ikut.
    expect(hasBidiControls(String.fromCharCode(0x2029))).toBe(false);
    expect(hasBidiControls(String.fromCharCode(0x202f))).toBe(false);
    expect(hasBidiControls(String.fromCharCode(0x206a))).toBe(false);
  });
});
