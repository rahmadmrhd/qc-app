import { expect, test } from 'vitest';
import type { StagingRow } from './draft';
import { forgetSavedRows, markRowsSaved, unsaved } from './saved-rows';

test('baris tersimpan disaring sampai diimpor lagi', () => {
  const rows = [{ clientId: 'a' }, { clientId: 'b' }] as StagingRow[];
  markRowsSaved(rows);
  expect(unsaved(rows)).toEqual([]);
  forgetSavedRows(['a']);
  expect(unsaved(rows)).toEqual([rows[0]]);
});
