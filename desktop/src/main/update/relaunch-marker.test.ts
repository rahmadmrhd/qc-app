import { existsSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { removeTempDirSync } from '../../../test-support/safe-rm';
import {
  consumeRelaunchMarker,
  RELAUNCH_MARKER_MAX_MS,
  writeRelaunchMarker,
} from './relaunch-marker';

const dirs: string[] = [];
afterEach(() => {
  for (const dir of dirs.splice(0)) removeTempDirSync(dir);
});
function marker(): string {
  const dir = mkdtempSync(join(tmpdir(), 'qc-mark-'));
  dirs.push(dir);
  return join(dir, 'relaunch-hidden.json');
}

it('penanda baru berlaku sekali saja', () => {
  const file = marker();
  expect(consumeRelaunchMarker(file)).toBe(false);
  expect(writeRelaunchMarker(file, 1000)).toBe(true);
  expect(consumeRelaunchMarker(file, 2000)).toBe(true);
  expect(consumeRelaunchMarker(file, 2000)).toBe(false);
});

it('basi, dari masa depan, atau rusak diabaikan dan dibuang', () => {
  const file = marker();
  writeRelaunchMarker(file, 1000);
  expect(consumeRelaunchMarker(file, 1001 + RELAUNCH_MARKER_MAX_MS)).toBe(false);
  writeRelaunchMarker(file, 5000);
  expect(consumeRelaunchMarker(file, 1000)).toBe(false);
  writeFileSync(file, 'rusak{');
  expect(consumeRelaunchMarker(file)).toBe(false);
  expect(existsSync(file)).toBe(false);
});

it('gagal ditulis = false', () => {
  expect(writeRelaunchMarker(join(marker(), 'tiada', 'x.json'))).toBe(false);
});
