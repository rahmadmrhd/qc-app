// Bagian yang dipakai bersama `make:module` dan `make:route` (perangkai gen/server.ts + gen/web.ts): langkah sesudah
// `plan.apply()` dan pencetak daftar langkah berikutnya. Bukan perintah.
import type { PlanResult } from '../lib/files';
import type { Context, Output } from '../lib/types';
import { postApplySteps } from './server';

/** Baris pendek untuk satu perintah lanjutan (daftar berkas Biome diringkas jumlahnya). */
export function describeStep(argv: readonly string[]): string {
  const write = argv.indexOf('--write');
  if (argv.includes('biome') && write !== -1) {
    return `bunx biome check --write (${argv.length - write - 1} berkas)`;
  }
  return argv.join(' ');
}

/**
 * Menjalankan `postApplySteps(result)` (rapikan dengan Biome, buat ulang potret kontrak) lewat `ctx.exec`. Pada dry-run
 * hanya mencetak apa yang AKAN dijalankan. Mengembalikan perintah yang gagal (berkas sudah ditulis, jadi pemanggil
 * melaporkannya dengan kode keluar 1, bukan membatalkan).
 */
export async function runPostApply(ctx: Context, result: PlanResult): Promise<string[]> {
  if (result.dryRun) {
    const planned = postApplySteps({ ...result, dryRun: false });
    if (planned.length > 0) {
      ctx.out.line();
      ctx.out.dim(
        `(dry-run) sesudah menulis akan dijalankan: ${planned.map(describeStep).join('; ')}`,
      );
    }
    return [];
  }
  const failed: string[] = [];
  const steps = postApplySteps(result);
  if (steps.length > 0) ctx.out.line();
  for (const argv of steps) {
    ctx.out.step(`menjalankan: ${describeStep(argv)}`);
    const run = await ctx.exec.run(argv, { cwd: ctx.root });
    if (run.code === 0 && !run.notFound) continue;
    failed.push(argv.join(' '));
    ctx.out.error(`Gagal: ${describeStep(argv)}`);
    const detail = `${run.stdout}\n${run.stderr}`
      .split(/\r?\n/)
      .filter((line) => line.trim() !== '')
      .slice(-15);
    for (const line of detail) ctx.out.line(`    ${line}`);
  }
  return failed;
}

export function printSteps(out: Output, steps: readonly string[]): void {
  out.line();
  out.line('Langkah berikutnya:');
  for (const [i, step] of steps.entries()) out.line(`  ${i + 1}. ${step}`);
}

/** Kode keluar akhir: 1 bila ada perintah lanjutan yang gagal (dengan penjelasan apa yang harus diulang). */
export function finish(out: Output, failed: readonly string[]): number {
  if (failed.length === 0) return 0;
  out.line();
  out.error(
    'Berkas SUDAH ditulis, tetapi perintah lanjutan berikut gagal. Perbaiki penyebabnya lalu jalankan sendiri:',
  );
  for (const command of failed) out.line(`    ${command}`);
  return 1;
}
