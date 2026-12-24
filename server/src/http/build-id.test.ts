import { afterEach, expect, test } from 'bun:test';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createApp } from '@server/app';
import { getRoutes } from '@server/routes';
import { BUILD_ID_HEADER } from '@shared/build-id';
import { removeTempDirSync } from '../../test-support/safe-rm';
import { readBuildId, resetBuildIdCacheForTests } from './build-id';

const dirs: string[] = [];
afterEach(() => {
  resetBuildIdCacheForTests();
  for (const dir of dirs.splice(0)) removeTempDirSync(dir);
});

function distWith(content: string | null): string {
  const dir = mkdtempSync(join(tmpdir(), 'qc-build-id-'));
  dirs.push(dir);
  if (content !== null) writeFileSync(join(dir, 'build-id.txt'), content);
  return dir;
}

test('readBuildId: id sah dibaca, berkas hilang atau isi tak sah = null', () => {
  expect(readBuildId(distWith('abc123def456\n'))).toBe('abc123def456');
  expect(readBuildId(distWith(null))).toBeNull();
  expect(readBuildId(distWith('BUKAN id!'))).toBeNull();
  expect(readBuildId(undefined)).toBeNull();
});

test('respons /api/v1/* membawa X-QC-Build; tanpa berkas id header tak dikirim', async () => {
  const app = createApp(getRoutes());
  const withId = await app.request('/api/v1/me', {}, { staticDir: distWith('abc123def456') });
  expect(withId.headers.get(BUILD_ID_HEADER)).toBe('abc123def456');
  const without = await app.request('/api/v1/me', {}, { staticDir: distWith(null) });
  expect(without.headers.get(BUILD_ID_HEADER)).toBeNull();
});
