import { describe, expect, test } from 'vitest';
import { isPlainPasswordPrompt, LOGIN_PROMPT_MESSAGE } from './login-prompt';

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
  ])('bukan: %j', (prompt) => {
    expect(one(prompt)).toBe(false);
  });

  test('lebih dari satu pertanyaan, atau tanpa pertanyaan, bukan satu pertanyaan sandi', () => {
    expect(isPlainPasswordPrompt([{ prompt: 'Password:' }, { prompt: 'Password:' }])).toBe(false);
    expect(isPlainPasswordPrompt([])).toBe(false);
  });

  test('pesan penolakan tidak terbaca sebagai kredensial ditolak', () => {
    expect(LOGIN_PROMPT_MESSAGE).not.toMatch(/permission denied|username|menolak kredensial/i);
  });
});
