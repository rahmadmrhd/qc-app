import { expect, test, vi } from 'vitest';
import { createAccountWatch } from './account-watch';

test('hanya akun yang keluar atau berganti yang memicu; status yang baru dimuat tidak', () => {
  const onLeave = vi.fn();
  const watch = createAccountWatch(null, onLeave);
  watch(null);
  watch('a@qc.test');
  watch('A@qc.test');
  expect(onLeave).not.toHaveBeenCalled();
  watch('b@qc.test');
  expect(onLeave).toHaveBeenCalledTimes(1);
  watch(null);
  expect(onLeave).toHaveBeenCalledTimes(2);
  watch('c@qc.test');
  expect(onLeave).toHaveBeenCalledTimes(2);
});
