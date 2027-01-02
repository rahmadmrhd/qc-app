import { expect, test, vi } from 'vitest';
import { forcePlainPaste } from './plain-paste';

const event = (dataText: string) => ({
  detail: { isHTML: true, raw: '<img src=x onerror=alert(1)>', dataText },
  preventDefault: vi.fn(),
});

test('tempelan HTML selalu dibaca sebagai teks biasa', () => {
  const paste = event('A\tB');
  forcePlainPaste(paste);
  expect(paste.detail).toMatchObject({ isHTML: false, raw: 'A\tB' });
  expect(paste.preventDefault).not.toHaveBeenCalled();
});

test('tanpa teks biasa, tempelan dibatalkan agar sel tidak terhapus', () => {
  const paste = event('');
  forcePlainPaste(paste);
  expect(paste.preventDefault).toHaveBeenCalled();
});
