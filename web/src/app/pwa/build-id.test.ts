import { BUILD_ID_HEADER } from '@shared/build-id';
import { afterEach, expect, test, vi } from 'vitest';
import { observeServerBuild } from './build-id';
import { isBuildChanged, resetOutdatedForTests } from './client-outdated';

afterEach(() => {
  resetOutdatedForTests();
  vi.unstubAllGlobals();
});

const headers = (id: string) => new Headers({ [BUILD_ID_HEADER]: id });

test('id server sama dengan id bundel: tak ada sinyal', () => {
  vi.stubGlobal('__QC_BUILD_ID__', 'abc123def456');
  observeServerBuild(headers('abc123def456'));
  expect(isBuildChanged()).toBe(false);
});

test('id server beda: sinyal versi baru menyala', () => {
  vi.stubGlobal('__QC_BUILD_ID__', 'abc123def456');
  observeServerBuild(headers('zzz999yyy888'));
  expect(isBuildChanged()).toBe(true);
});

test('header hilang, tak sah, atau tanpa id bundel diabaikan', () => {
  vi.stubGlobal('__QC_BUILD_ID__', 'abc123def456');
  observeServerBuild(new Headers());
  observeServerBuild(headers('BUKAN id!'));
  observeServerBuild(undefined);
  expect(isBuildChanged()).toBe(false);
});
