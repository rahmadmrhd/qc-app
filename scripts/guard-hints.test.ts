import { expect, test } from 'bun:test';
import { expectNoViolations, findLines, guardMessage, lineOf } from './guard-hints';

test('lineOf dan findLines memberi nomor baris mulai 1', () => {
  expect(lineOf('a\nb\nc', 0)).toBe(1);
  expect(lineOf('a\nb\nc', 2)).toBe(2);
  expect(lineOf('a\nb\nc', 4)).toBe(3);
  expect(findLines('x\n<select>\n<select>', /<select/)).toEqual([
    { text: '<select', line: 2 },
    { text: '<select', line: 3 },
  ]);
});

test('guardMessage memuat pelanggaran, "Cara memperbaiki:", dan "Rincian:"', () => {
  const message = guardMessage(['a.tsx:3: x'], {
    summary: 'Aturan contoh dilanggar',
    fix: ['langkah satu', 'langkah dua'],
    id: 'native-select',
  });
  expect(message).toContain('Aturan contoh dilanggar: 1 pelanggaran');
  expect(message).toContain('  - a.tsx:3: x');
  expect(message).toContain('Cara memperbaiki: langkah satu\n  langkah dua');
  expect(message).toContain('Rincian: docs/dev/guards.md#native-select');
});

test('guardMessage meringkas daftar panjang dan memakai docRef bila tanpa jangkar', () => {
  const many = Array.from({ length: 45 }, (_, i) => `v${i}`);
  const message = guardMessage(many, { summary: 's', fix: 'f', docRef: 'komentar di atas berkas' });
  expect(message).toContain('... dan 5 lainnya');
  expect(message).toContain('Rincian: komentar di atas berkas');
  expect(message).not.toContain('guards.md');
});

test('expectNoViolations lolos bila kosong dan melempar pesan lengkap bila ada', () => {
  expect(() => expectNoViolations([], { summary: 's', fix: 'f' })).not.toThrow();
  expect(() => expectNoViolations(['x'], { summary: 's', fix: 'f', id: 'api-snapshot' })).toThrow(
    /Cara memperbaiki: f[\s\S]*guards\.md#api-snapshot/,
  );
});
