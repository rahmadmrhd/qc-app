import { beforeEach, describe, expect, test, vi } from 'vitest';

const execFile = vi.fn();
vi.mock('node:child_process', () => ({ execFile: (...args: unknown[]) => execFile(...args) }));

import { defaultRunner, encodeCommand, powershellPath } from './powershell';

beforeEach(() => {
  execFile.mockReset();
});

describe('powershellPath', () => {
  test('jalur absolut System32 dari SystemRoot', () => {
    expect(powershellPath({ SystemRoot: 'D:\\Win' })).toBe(
      'D:\\Win\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    );
  });

  test('tanpa SystemRoot jatuh ke C:\\Windows', () => {
    expect(powershellPath({})).toBe(
      'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe',
    );
  });
});

describe('defaultRunner', () => {
  test('menjalankan powershell.exe lewat jalur absolut, tanpa shell, dengan argumen berurutan', async () => {
    execFile.mockImplementation((_file, _args, _opts, cb) => cb(null, 'keluaran'));
    const out = await defaultRunner('Get-Date', { timeoutMs: 1234 });
    expect(out).toBe('keluaran');
    const [file, args, opts] = execFile.mock.calls[0] ?? [];
    expect(file).toBe(powershellPath());
    expect(String(file)).toMatch(
      /^[A-Za-z]:\\.*\\System32\\WindowsPowerShell\\v1\.0\\powershell\.exe$/,
    );
    expect(args).toEqual([
      '-NoProfile',
      '-NonInteractive',
      '-ExecutionPolicy',
      'Bypass',
      '-Command',
      'Get-Date',
    ]);
    expect(opts).toMatchObject({ windowsHide: true, timeout: 1234, encoding: 'utf8' });
    expect(opts.shell).toBeUndefined();
  });

  test('kode keluar bukan nol menolak dengan galat asli (code angka tetap ada)', async () => {
    const error = Object.assign(new Error('exit 3'), { code: 3 });
    execFile.mockImplementation((_f, _a, _o, cb) => cb(error, ''));
    await expect(defaultRunner('x', { timeoutMs: 1 })).rejects.toBe(error);
  });
});

describe('encodeCommand', () => {
  test('UTF-16LE base64', () => {
    expect(Buffer.from(encodeCommand('Ab'), 'base64').toString('utf16le')).toBe('Ab');
  });
});
