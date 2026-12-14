import { describe, expect, test } from 'bun:test';
import {
  classifyNoteLines,
  compactKey,
  countBoundedMatches,
  type DetectableItem,
  detectItemsInNote,
  itemDisplayName,
  linesMentioningOtherItems,
  noteMentionsItem,
} from './item-detect';

const tenda: DetectableItem = { id: 'i1', brandName: 'Tenda', model: 'AX-300' };
const mercusys: DetectableItem = { id: 'i2', brandName: 'Mercusys', model: 'MR30G' };

describe('detectItemsInNote', () => {
  test('ejaan berbeda terdeteksi sama', () => {
    for (const text of ['Tenda AX-300', 'tenda ax 300', 'TENDA_AX300']) {
      const r = detectItemsInNote(`- [ ] ${text} 2 pcs`, [tenda]);
      expect(r.map((d) => d.itemId)).toEqual(['i1']);
    }
  });
  test('berbatas kata: AX300 tidak cocok di AX3000 atau MAX300', () => {
    const solo: DetectableItem = { id: 'x', brandName: '', model: 'AX300' };
    expect(detectItemsInNote('AX3000', [solo])).toEqual([]);
    expect(detectItemsInNote('MAX300', [solo])).toEqual([]);
    expect(detectItemsInNote('beli ax300 dua', [solo])).toHaveLength(1);
  });
  test('varian tipe saja dipakai bila unik', () => {
    const r = detectItemsInNote('AX-300 dua unit', [tenda, mercusys]);
    expect(r).toEqual([{ itemId: 'i1', lines: 1, by: 'model', ambiguous: false }]);
  });
  test('varian tipe tidak dipakai bila dua Item bertipe sama', () => {
    const lain: DetectableItem = { id: 'i3', brandName: 'Totolink', model: 'AX-300' };
    expect(detectItemsInNote('AX-300 dua unit', [tenda, lain])).toEqual([]);
    expect(detectItemsInNote('Tenda AX-300', [tenda, lain]).map((d) => d.itemId)).toEqual(['i1']);
  });
  test('nama rapat < 4 dilewati', () => {
    const pendek: DetectableItem = { id: 'p', brandName: '', model: 'A1' };
    expect(detectItemsInNote('A1 satu', [pendek])).toEqual([]);
  });
  test('dua Item bernama rapat sama keduanya ambiguous', () => {
    const a: DetectableItem = { id: 'a', brandName: 'Tenda', model: 'AX300' };
    const b: DetectableItem = { id: 'b', brandName: 'tenda', model: 'AX-300' };
    const r = detectItemsInNote('Tenda AX300', [a, b]);
    expect(r).toHaveLength(2);
    expect(r.every((d) => d.ambiguous)).toBe(true);
  });
  test('URL tautan dan gambar tidak menghasilkan kecocokan', () => {
    expect(detectItemsInNote('[lihat](http://x.com/tenda-ax300)', [tenda])).toEqual([]);
    expect(detectItemsInNote('![gambar](http://x.com/tenda-ax300.png)', [tenda])).toEqual([]);
  });
  test('lines menghitung baris, bukan kemunculan; urut lines menurun', () => {
    const note = 'Tenda AX300 Tenda AX300\nmr30g\nmercusys mr30g';
    const r = detectItemsInNote(note, [tenda, mercusys]);
    expect(r.map((d) => [d.itemId, d.lines])).toEqual([
      ['i2', 2],
      ['i1', 1],
    ]);
  });
  test('noteMentionsItem', () => {
    expect(noteMentionsItem('Tenda AX300', 'i1', [tenda, mercusys])).toBe(true);
    expect(noteMentionsItem('Tenda AX300', 'i2', [tenda, mercusys])).toBe(false);
  });
});

describe('pembantu', () => {
  test('nama tampilan dan kunci rapat', () => {
    expect(itemDisplayName({ brandName: 'Tenda', model: 'AX300' })).toBe('Tenda AX300');
    expect(itemDisplayName({ brandName: '', model: 'AX300' })).toBe('AX300');
    expect(compactKey('Tenda AX-300')).toBe('tendaax300');
  });
  test('countBoundedMatches', () => {
    expect(countBoundedMatches('ax 300 dan ax300', 'ax300')).toBe(2);
    expect(countBoundedMatches('ax 3000', 'ax300')).toBe(0);
  });
});

describe('linesMentioningOtherItems', () => {
  test('hanya baris yang menyebut Item lain dan tidak menyebut Item terpilih', () => {
    const note = ['- [ ] Tenda AX-300 2 pcs', '- [ ] Mercusys MR30G 1 pcs', 'catatan bebas'].join(
      '\n',
    );
    expect(linesMentioningOtherItems(note, 'i1', [tenda, mercusys])).toEqual([
      'Mercusys MR30G 1 pcs',
    ]);
    expect(linesMentioningOtherItems(note, 'i2', [tenda, mercusys])).toEqual([
      'Tenda AX-300 2 pcs',
    ]);
  });
  test('baris yang menyebut dua Item hanya milik pemenangnya (terpanjang); tanpa katalog = kosong', () => {
    const line = 'Tenda AX-300 dan Mercusys MR30G';
    expect(linesMentioningOtherItems(line, 'i1', [tenda, mercusys])).toEqual([line]);
    expect(linesMentioningOtherItems(line, 'i2', [tenda, mercusys])).toEqual([]);
    expect(linesMentioningOtherItems('Mercusys MR30G', 'i1', [])).toEqual([]);
  });
});

describe('classifyNoteLines', () => {
  test('matched = baris Item terpilih, other = baris Item lain saja', () => {
    const note = ['- [ ] Tenda AX-300 2 pcs', '- [ ] Mercusys MR30G 1 pcs', 'bebas'].join('\n');
    expect(classifyNoteLines(note, 'i1', [tenda, mercusys])).toEqual({
      matched: ['Tenda AX-300 2 pcs'],
      other: ['Mercusys MR30G 1 pcs'],
    });
  });
});

const ids = (note: string, items: DetectableItem[]) =>
  detectItemsInNote(note, items).map((d) => d.itemId);

function ubnt(id: string, model: string, brandName = 'Ubiquiti'): DetectableItem {
  return { id, brandName, model };
}

describe('tipe serupa: satu Item per baris', () => {
  const pro = ubnt('pro', 'U7-Pro');
  const max = ubnt('max', 'U7-Pro-Max');

  test('U7-Pro-Max hanya Max; U7 Pro hanya U7-Pro; u7pro max 2 unit Max', () => {
    expect(ids('U7-Pro-Max', [pro, max])).toEqual(['max']);
    expect(ids('U7 Pro', [pro, max])).toEqual(['pro']);
    expect(ids('u7pro max 2 unit', [pro, max])).toEqual(['max']);
    expect(ids('u7promax 2 unit', [pro, max])).toEqual(['max']);
    expect(ids('- [ ] Ubiquiti U7 Pro Max 3 pcs', [pro, max])).toEqual(['max']);
  });

  test('U7-Pro dan U7-Pro-Max di dua baris berbeda: keduanya', () => {
    const r = detectItemsInNote('U7-Pro 2 pcs\nU7-Pro-Max 1 pcs', [pro, max]);
    expect(r.map((d) => [d.itemId, d.lines, d.ambiguous]).sort()).toEqual([
      ['max', 1, false],
      ['pro', 1, false],
    ]);
  });

  test('U-POE, U-POE+, U-POE++: tiap baris tepat satu Item', () => {
    const catalog = [ubnt('a', 'U-POE'), ubnt('b', 'U-POE+'), ubnt('c', 'U-POE++')];
    expect(ids('U-POE++ 5 pcs', catalog)).toEqual(['c']);
    expect(ids('U-POE+ 5 pcs', catalog)).toEqual(['b']);
    expect(ids('U-POE 5 pcs', catalog)).toEqual(['a']);
    expect(ids('u-poe+', catalog)).toEqual(['b']);
    expect(ids('Ubiquiti U-POE+ x2', catalog)).toEqual(['b']);
  });

  test('spasi sebelum plus: U-POE + sama dengan U-POE+, bukan dua Item berbeda', () => {
    const catalog = [ubnt('a', 'U-POE'), ubnt('b', 'U-POE+'), ubnt('c', 'U-POE++')];
    expect(ids('U-POE + 5 pcs', catalog)).toEqual(['b']);
    expect(ids('U-POE + + 5 pcs', catalog)).toEqual(['c']);
    const detected = detectItemsInNote('U-POE + 5 pcs', catalog);
    expect(detected.map((d) => [d.itemId, d.ambiguous])).toEqual([['b', false]]);
  });

  test('plus selalu bagian tipe: A+B tak terdeteksi, A + B hanya mengenali tipe yang plus-nya tidak menempel', () => {
    const catalog = [ubnt('a', 'U7-Pro'), ubnt('b', 'U6-Lite')];
    expect(ids('U7-Pro+U6-Lite', catalog)).toEqual([]);
    // `+` berspasi dirapatkan ke tipe sebelumnya (`u7 pro+`), jadi U7-Pro tak lagi berbatas; U6-Lite tetap terbaca.
    expect(ids('U7-Pro + U6-Lite', catalog)).toEqual(['b']);
    expect(ids('U7-Pro\nU6-Lite', catalog).sort()).toEqual(['a', 'b']);
  });

  test('merk yang disebut menang bila dua merk bertipe sama; tanpa merk tak terdeteksi', () => {
    const a = ubnt('a', 'U7-Pro');
    const b = ubnt('b', 'U7-Pro', 'Clone');
    expect(ids('Ubiquiti U7-Pro', [a, b])).toEqual(['a']);
    expect(ids('Clone U7-Pro', [a, b])).toEqual(['b']);
    expect(ids('U7-Pro', [a, b])).toEqual([]);
  });

  test('varian panjang (-US) mengalahkan versi pendek, versi pendek tak cocok di dalamnya', () => {
    const base = { brandName: 'MikroTik' };
    const short = { id: 's', model: 'C53UiG+5HPaxD2HPaxD', ...base };
    const us = { id: 'u', model: 'C53UiG+5HPaxD2HPaxD-US', ...base };
    expect(ids('C53UiG+5HPaxD2HPaxD-US 1 pcs', [short, us])).toEqual(['u']);
    expect(ids('C53UiG+5HPaxD2HPaxD 1 pcs', [short, us])).toEqual(['s']);
  });

  test('2.5G tidak sama dengan 25G', () => {
    const g = ubnt('g', 'USW-Flex-2.5G-8-PoE');
    expect(ids('USW Flex 2.5G 8 PoE', [g])).toEqual(['g']);
    expect(ids('USW Flex 25G 8 PoE', [g])).toEqual([]);
  });

  test('baris kosong dan terlalu pendek', () => {
    expect(detectItemsInNote('', [pro, max])).toEqual([]);
    expect(detectItemsInNote('\n  \n', [pro, max])).toEqual([]);
    expect(ids('A1', [ubnt('p', 'A1')])).toEqual([]);
  });

  test('dua Item pada satu baris dengan panjang cocok sama: yang paling kiri menang', () => {
    const a = ubnt('a', 'ABCD1', 'X');
    const b = ubnt('b', 'EFGH2', 'Y');
    expect(ids('abcd1 dan efgh2', [a, b])).toEqual(['a']);
    expect(ids('efgh2 dan abcd1', [a, b])).toEqual(['b']);
  });

  test('merk+tipe mengalahkan tipe saja pada panjang dan posisi sama', () => {
    // Item m: tipe "Tenda AX300" (merk Foo) cocok lewat tipe saja; Item f: merk Tenda + tipe AX300 cocok lewat merk+tipe; keduanya "tendaax300".
    const modelOnly: DetectableItem = { id: 'm', brandName: 'Foo', model: 'Tenda AX300' };
    const full: DetectableItem = { id: 'f', brandName: 'Tenda', model: 'AX300' };
    expect(ids('Tenda AX300', [modelOnly, full])).toEqual(['f']);
    expect(ids('Foo Tenda AX300', [modelOnly, full])).toEqual(['m']);
  });

  test('classifyNoteLines: baris yang dimenangkan Item lain adalah other, bukan matched', () => {
    const note = ['U7-Pro-Max 2 pcs', 'U7-Pro 1 pcs'].join('\n');
    expect(classifyNoteLines(note, 'pro', [pro, max])).toEqual({
      matched: ['U7-Pro 1 pcs'],
      other: ['U7-Pro-Max 2 pcs'],
    });
    expect(classifyNoteLines(note, 'max', [pro, max])).toEqual({
      matched: ['U7-Pro-Max 2 pcs'],
      other: ['U7-Pro 1 pcs'],
    });
    expect(noteMentionsItem('U7-Pro-Max', 'pro', [pro, max])).toBe(false);
    expect(linesMentioningOtherItems('U7-Pro-Max', 'pro', [pro, max])).toEqual(['U7-Pro-Max']);
  });

  test('compactKey mempertahankan plus', () => {
    expect(compactKey('U-POE+')).toBe('upoe+');
    expect(compactKey('U7-Pro')).toBe(compactKey('U7 Pro'));
    expect(compactKey('U7-Pro')).toBe(compactKey('U7Pro'));
  });
});
