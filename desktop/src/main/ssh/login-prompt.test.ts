import { describe, expect, test } from 'vitest';
import { isPlainPasswordPrompt, LOGIN_PROMPT_MESSAGE, PROMPT_MAX_LENGTH } from './login-prompt';

const one = (prompt: string) => isPlainPasswordPrompt([{ prompt }]);

describe('isPlainPasswordPrompt', () => {
  test.each([
    'Password:',
    'Password: ',
    'password',
    'PASSWORD?',
    'Enter password:',
    'Password for admin:',
    'Password for admin@router:',
    "admin@192.168.1.1's password:",
    "admin's password:",
    "ubnt's Password: ",
    "newton's password:",
    '(admin@router) Password:',
    'Kata sandi:',
    'passwd:',
  ])('satu pertanyaan sandi biasa: %j', (prompt) => {
    expect(one(prompt)).toBe(true);
  });

  test.each([
    '',
    'new password>',
    'New password:',
    'Retype new password:',
    'Confirm password:',
    'Password (again):',
    'Re-enter password:',
    'Current password:',
    '(current) UNIX password:',
    'Old password:',
    '(admin@router) New password:',
    'Verification code:',
    'Username:',
    'Your password has expired. New password:',
    "Enter admin's new password:",
    "admin's old password:",
    "admin's new password:",
    "admin's current password:",
    "Retype admin's password:",
    "Confirm admin's password:",
    "new admin's password:",
    "new's password:",
    "old's password:",
    "current's password:",
    "confirm's password:",
    "'s password:",
  ])('bukan: %j', (prompt) => {
    expect(one(prompt)).toBe(false);
  });

  test('lebih dari satu pertanyaan, atau tanpa pertanyaan, bukan satu pertanyaan sandi', () => {
    expect(isPlainPasswordPrompt([{ prompt: 'Password:' }, { prompt: 'Password:' }])).toBe(false);
    expect(isPlainPasswordPrompt([])).toBe(false);
  });

  // Teks pertanyaan berasal dari perangkat dan diuji di proses utama: panjangnya dibatasi.
  test('pertanyaan yang terlalu panjang tidak dijawab', () => {
    const prompt = (length: number) => `Password for ${'a'.repeat(length - 14)}:`;
    expect(prompt(PROMPT_MAX_LENGTH)).toHaveLength(PROMPT_MAX_LENGTH);
    expect(one(prompt(PROMPT_MAX_LENGTH))).toBe(true);
    expect(one(prompt(PROMPT_MAX_LENGTH + 1))).toBe(false);
    expect(one(`${'a'.repeat(PROMPT_MAX_LENGTH)}'s password:`)).toBe(false);
  });

  test('teks panjang penuh `@` tanpa spasi ditolak seketika', () => {
    const started = performance.now();
    expect(one('a@'.repeat(20_000))).toBe(false);
    expect(performance.now() - started).toBeLessThan(100);
  });

  test('pesan penolakan tidak terbaca sebagai kredensial ditolak', () => {
    expect(LOGIN_PROMPT_MESSAGE).not.toMatch(/permission denied|username|menolak kredensial/i);
  });
});
