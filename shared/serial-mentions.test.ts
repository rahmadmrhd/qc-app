import { describe, expect, test } from 'bun:test';
import {
  extractMentionTokens,
  filterMentionCandidates,
  findUnknownMentions,
  type SerialMentionCandidate,
  splitTextWithMentions,
} from './serial-mentions';

const CANDIDATES: SerialMentionCandidate[] = [
  { serial: 'SN001', itemLabel: 'Tenda AX300' },
  { serial: 'SN002A', serial2: 'SN002B', itemLabel: 'MikroTik hAP ac2' },
  { serial: 'AABBCCDDEEFF', itemLabel: 'TP-Link Archer C6' },
];

describe('filterMentionCandidates', () => {
  const [c0, c1, c2] = CANDIDATES as [
    SerialMentionCandidate,
    SerialMentionCandidate,
    SerialMentionCandidate,
  ];
  test('kosong mengembalikan seluruh kandidat', () => {
    expect(filterMentionCandidates(CANDIDATES, '')).toEqual(CANDIDATES);
    expect(filterMentionCandidates(CANDIDATES, '   ')).toEqual(CANDIDATES);
  });

  test('mencocokkan SN 1, SN 2, dan tipe/merk Item termasuk kata kunci berspasi', () => {
    expect(filterMentionCandidates(CANDIDATES, 'sn001')).toEqual([c0]);
    expect(filterMentionCandidates(CANDIDATES, 'SN002B')).toEqual([c1]);
    expect(filterMentionCandidates(CANDIDATES, 'Tenda AX300')).toEqual([c0]);
    expect(filterMentionCandidates(CANDIDATES, 'tendaax')).toEqual([c0]);
    expect(filterMentionCandidates(CANDIDATES, 'aa:bb:cc')).toEqual([c2]);
  });
});

describe('extractMentionTokens & findUnknownMentions', () => {
  test('mengekstrak token serial tanpa duplikat, mengabaikan surel dan kode', () => {
    const md = [
      'Unit @SN001 dan @aa:bb:cc:dd:ee:ff, cek juga (@SN002B).',
      'Email pengirim admin@example.com bukan mention.',
      'Di kode `@FAKECODE` dan:',
      '```',
      '@FENCEDCODE',
      '```',
      'Sisa @SN001 dan @TIDAKADA.',
    ].join('\n');
    expect(extractMentionTokens(md)).toEqual(['SN001', 'AABBCCDDEEFF', 'SN002B', 'TIDAKADA']);
    expect(findUnknownMentions(md, ['SN001', 'SN002A', 'SN002B', 'AABBCCDDEEFF'])).toEqual([
      'TIDAKADA',
    ]);
  });
});

describe('splitTextWithMentions', () => {
  test('memecah hanya mention yang ada di daftar sah sambil menjaga tanda baca dan surel', () => {
    const known = new Set(['SN001', 'AABBCCDDEEFF']);
    expect(
      splitTextWithMentions(
        'Cek @sn001, @aa:bb:cc:dd:ee:ff! Jangan ubah admin@example.com atau @LAIN.',
        known,
      ),
    ).toEqual([
      { kind: 'text', value: 'Cek ' },
      { kind: 'mention', value: '@sn001', serial: 'SN001' },
      { kind: 'text', value: ', ' },
      { kind: 'mention', value: '@aa:bb:cc:dd:ee:ff', serial: 'AABBCCDDEEFF' },
      { kind: 'text', value: '! Jangan ubah admin@example.com atau @LAIN.' },
    ]);
  });
});
