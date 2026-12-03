// Tes `qc check:fast`: urutan tahap (typecheck, Biome, penjaga), --skip-typecheck, dan ringkasan/kode keluar.
import { describe, expect, test } from 'bun:test';
import checkFast, { LINT_TASK, TYPECHECK_TASKS } from './commands/check-fast';
import { GUARDS } from './lib/guards';
import { fakeExec, testContext } from './lib/testing';
import { UsageError } from './lib/types';

const key = (argv: readonly string[]): string => argv.join(' ');

describe('qc check:fast', () => {
  test('urutan: semua typecheck, lalu Biome, lalu penjaga; semua lolos = kode 0', async () => {
    const exec = fakeExec();
    const t = testContext(checkFast, [], { exec });
    expect(await checkFast.run(t.ctx)).toBe(0);
    const calls = exec.calls.map((call) => key(call.argv));
    const tsc = TYPECHECK_TASKS.length;
    expect(new Set(calls.slice(0, tsc))).toEqual(
      new Set(TYPECHECK_TASKS.map((task) => key(task.argv))),
    );
    expect(calls[tsc]).toBe(key(LINT_TASK.argv));
    expect(calls).toHaveLength(tsc + 1 + GUARDS.length);
    expect(t.stdout()).toContain('Ringkasan check:fast');
    expect(t.stdout()).toContain('Semua pemeriksaan tanpa DB lolos');
    // Prasyarat tes ber-DB bukan hanya terowongan pemilik.
    expect(t.stdout()).toContain('bun run qc db:up');
    expect(t.stdout()).toContain('bun run qc db:provision');
    expect(t.stdout()).not.toContain('tunnel harus hidup');
  });

  test('typecheck mencakup semua paket yang punya skrip typecheck', () => {
    const ids = TYPECHECK_TASKS.map((task) => task.id).sort();
    expect(ids).toEqual([
      'tsc:countrylock',
      'tsc:desktop',
      'tsc:scripts',
      'tsc:server',
      'tsc:shared',
      'tsc:web',
    ]);
  });

  test('--skip-typecheck melewati typecheck dan menyebutnya di ringkasan', async () => {
    const exec = fakeExec();
    const t = testContext(checkFast, ['--skip-typecheck'], { exec });
    expect(await checkFast.run(t.ctx)).toBe(0);
    const calls = exec.calls.map((call) => key(call.argv));
    expect(calls[0]).toBe(key(LINT_TASK.argv));
    expect(calls).toHaveLength(1 + GUARDS.length);
    expect(t.stdout()).toContain('dilewati');
    expect(t.stdout()).toContain('--skip-typecheck');
  });

  test('gagal di satu tahap tidak menghentikan tahap berikutnya; kode 1 dengan ringkasan per tahap', async () => {
    const tscWeb = TYPECHECK_TASKS.find((task) => task.id === 'tsc:web');
    const exec = fakeExec({
      [key(tscWeb?.argv ?? [])]: { code: 2, stdout: 'src/a.ts(3,1): error TS2322: tipe salah' },
      [key(LINT_TASK.argv)]: { code: 1, stderr: 'format: berkas x.ts tidak sesuai' },
    });
    const t = testContext(checkFast, [], { exec });
    expect(await checkFast.run(t.ctx)).toBe(1);
    expect(exec.calls).toHaveLength(TYPECHECK_TASKS.length + 1 + GUARDS.length);
    const out = t.stdout();
    expect(out).toContain('GAGAL tsc:web');
    expect(out).toContain('error TS2322');
    expect(out).toContain('GAGAL biome');
    expect(out).toContain('Bantu  : Perbaiki otomatis yang aman');
    expect(out).toMatch(/GAGAL\s+Typecheck \(gagal: tsc:web\)/);
    expect(out).toMatch(/GAGAL\s+Biome/);
    expect(out).toMatch(/lolos\s+Penjaga arsitektur/);
    expect(t.stderr()).toContain('docs/dev/guards.md');
  });

  test('penjaga gagal: jangkar tercetak dan kode 1', async () => {
    const page = GUARDS.find((guard) => guard.id === 'page-frame');
    const exec = fakeExec({
      [key(page?.argv ?? [])]: { code: 1, stdout: 'error: halaman x tanpa kerangka' },
    });
    const t = testContext(checkFast, ['--skip-typecheck'], { exec });
    expect(await checkFast.run(t.ctx)).toBe(1);
    expect(t.stdout()).toContain('docs/dev/guards.md#page-frame');
  });

  test('argumen berlebih dan --parallel salah = UsageError', async () => {
    await expect(checkFast.run(testContext(checkFast, ['sisa']).ctx)).rejects.toBeInstanceOf(
      UsageError,
    );
    await expect(
      checkFast.run(testContext(checkFast, ['--parallel', '0']).ctx),
    ).rejects.toBeInstanceOf(UsageError);
  });
});
