import { expect, test } from 'vitest';
import { countCached, loadPrecacheKeys, precacheKeys } from './download-progress';

const SW =
  'e.precacheAndRoute([{url:"index.html",revision:"abc"},{url:"assets/a-1.js",revision:null}],{});';
const URL_SW = 'https://qc.test/sw.js';
const KEYS = ['https://qc.test/index.html?__WB_REVISION__=abc', 'https://qc.test/assets/a-1.js'];

function fakeWin(over: object): Window {
  return over as unknown as Window;
}

test('kunci pra-cache sama dengan bentuk yang ditulis Workbox', () => {
  expect(precacheKeys(SW, URL_SW)).toEqual(KEYS);
});

test('sw.js tidak terbaca: daftar kosong, bukan galat', async () => {
  const failing = fakeWin({ fetch: async () => Promise.reject(new Error('putus')) });
  expect(await loadPrecacheKeys(failing, URL_SW)).toEqual([]);
  expect(await loadPrecacheKeys(fakeWin({}), URL_SW)).toEqual([]);
});

test('hanya entri versi baru yang dihitung, entri lama dan cache lain diabaikan', async () => {
  const stores: Record<string, string[]> = {
    'workbox-precache-v2-https://qc.test/': [
      'https://qc.test/index.html?__WB_REVISION__=lama',
      KEYS[1] as string,
    ],
    'qc-assets': [KEYS[0] as string],
  };
  const caches = {
    keys: async () => Object.keys(stores),
    open: async (name: string) => ({
      keys: async () => (stores[name] ?? []).map((url) => ({ url })),
    }),
  };
  expect(await countCached(fakeWin({ caches }), KEYS)).toBe(1);
  expect(await countCached(fakeWin({}), KEYS)).toBeUndefined();
});
