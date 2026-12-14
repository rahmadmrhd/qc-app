// Fungsi murni navigasi kandidat rotasi interface (dipakai baris Interface dan palet perintah, Task 7 Step 19):
// satu definisi geser indeks ◀/▶ dengan wraparound, dibagi dua pemakai agar tak ada logika ganda.

import { describe, expect, test } from 'vitest';
import { shiftCandidate } from './rotation-nav';

describe('shiftCandidate', () => {
  test('daftar kosong: selalu null', () => {
    expect(shiftCandidate([], null, 'next')).toBeNull();
    expect(shiftCandidate([], 'ether2', 'prev')).toBeNull();
  });

  test('activePort null (belum pernah rotasi): "next" dan "prev" sama-sama mulai dari kandidat pertama', () => {
    expect(shiftCandidate(['ether2', 'ether3'], null, 'next')).toBe('ether2');
    expect(shiftCandidate(['ether2', 'ether3'], null, 'prev')).toBe('ether2');
  });

  test('next: maju satu, wrap ke awal setelah kandidat terakhir', () => {
    expect(shiftCandidate(['ether2', 'ether3', 'ether4'], 'ether2', 'next')).toBe('ether3');
    expect(shiftCandidate(['ether2', 'ether3', 'ether4'], 'ether4', 'next')).toBe('ether2');
  });

  test('prev: mundur satu, wrap ke akhir sebelum kandidat pertama', () => {
    expect(shiftCandidate(['ether2', 'ether3', 'ether4'], 'ether3', 'prev')).toBe('ether2');
    expect(shiftCandidate(['ether2', 'ether3', 'ether4'], 'ether2', 'prev')).toBe('ether4');
  });

  test('activePort tidak ada di daftar kandidat (mis. kandidat berubah): dianggap seperti belum ada posisi', () => {
    expect(shiftCandidate(['ether2', 'ether3'], 'ether9', 'next')).toBe('ether2');
    expect(shiftCandidate(['ether2', 'ether3'], 'ether9', 'prev')).toBe('ether2');
  });
});
