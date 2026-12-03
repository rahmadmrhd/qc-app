// Tes perintah `make:route` (planServerRoute + planWebQuery dalam satu rencana) di sistem berkas memori. Berkas titik
// sambung dan berkas modul contoh dibaca dari repo ASLI (tidak pernah ditulis).
import { describe, expect, test } from 'bun:test';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import command from './commands/make-route';
import { SERVER_GEN_PATHS } from './gen/server';
import { ROOT_DIR } from './lib/project';
import { at, type ExecCall, fakeExec, memoryFs, testContext } from './lib/testing';

const real = (rel: string): string =>
  readFileSync(join(ROOT_DIR, rel), 'utf8').replaceAll('\r\n', '\n');

function repoFiles(extra: Record<string, string> = {}): Record<string, string> {
  const files: Record<string, string> = {};
  for (const rel of Object.values(SERVER_GEN_PATHS)) files[at(rel)] = real(rel);
  for (const module of ['customer', 'sticker', 'access']) {
    const dir = `server/src/modules/${module}`;
    for (const file of readdirSync(join(ROOT_DIR, dir))) {
      if (file.endsWith('.ts')) files[at(`${dir}/${file}`)] = real(`${dir}/${file}`);
    }
  }
  files[at('web/src/modules/customer/queries.ts')] = real('web/src/modules/customer/queries.ts');
  return { ...files, ...extra };
}

async function run(argv: string[], files: Record<string, string> = repoFiles()) {
  const fs = memoryFs(files);
  const before = new Map(fs.files);
  const exec = fakeExec();
  const t = testContext(command, argv, { fs, exec });
  let code: number | undefined;
  let error: Error | undefined;
  try {
    code = await command.run(t.ctx);
  } catch (caught) {
    error = caught as Error;
  }
  const read = (rel: string) => fs.files.get(at(rel)) as string;
  return { ...t, fs, before, code, error, read, calls: exec.calls as ExecCall[] };
}

describe('make:route', () => {
  test('lintas lapis: kontrak, tabel rute, stub, tes, query web; izin diturunkan dari rute grup', async () => {
    const r = await run(['customer', 'arsip', '--verb', 'post']);
    expect(r.error).toBeUndefined();
    expect(r.code).toBe(0);
    expect(r.read(SERVER_GEN_PATHS.contract)).toContain("'customers.arsip'");
    expect(r.read(SERVER_GEN_PATHS.api)).toContain(
      "'customers.arsip': { verb: 'POST', path: '/customers/{id}/arsip' },",
    );
    expect(r.read('server/src/modules/customer/arsip.ts')).toContain('validateArsipCustomers');
    expect(r.read('server/src/modules/customer/arsip.rest.test.ts')).toContain('customers.arsip');
    expect(r.read('server/src/modules/customer/routes.ts')).toContain(
      "permission: { module: 'item', level: 'edit' }",
    );
    expect(r.read('web/src/modules/customer/queries.ts')).toContain(
      'export function useCustomersArsip()',
    );
    const out = r.stdout();
    expect(out).toContain('izin item:edit');
    expect(out).toContain('union eksplisit');
    expect(out).not.toContain('Id REST belum ada');
    expect(out).toContain('bun run qc sync');
    expect(out).toContain('bun run qc check:fast');
    expect(out).toContain('make:changelog both');
    expect(r.calls.map((call) => call.argv.slice(0, 3).join(' '))).toEqual([
      'bun x biome',
      'bun run api:snapshot',
    ]);
  });

  test('--dry-run tidak menulis dan tidak menjalankan apa pun', async () => {
    const r = await run(['customer', 'ringkasan', '--verb', 'GET', '--dry-run']);
    expect(r.code).toBe(0);
    expect(r.fs.writes).toEqual([]);
    expect(r.calls).toEqual([]);
    expect(r.stdout()).toContain('akan dibuat: server/src/modules/customer/ringkasan.ts');
    expect(r.stdout()).toContain('izin item:view');
  });

  test('id yang sudah ada ditolak dan diarahkan ke @2; aksi berversi ditolak', async () => {
    const existing = await run(['customer', 'list', '--verb', 'GET', '--path', 'customers/lain']);
    expect(existing.error?.message).toContain('"customers.list" sudah ada');
    expect((existing.error as Error & { hints: string[] }).hints.join(' ')).toContain(
      'customers.list@2',
    );
    expect(existing.fs.writes).toEqual([]);
    const versioned = await run(['customer', 'list@2', '--verb', 'GET']);
    expect(versioned.error?.message).toContain('@2');
    expect(versioned.fs.writes).toEqual([]);
  });

  test('sisi web menolak: sisi server juga tidak ditulis', async () => {
    const r = await run(
      ['customer', 'arsip', '--verb', 'POST'],
      repoFiles({
        [at('web/src/modules/customer/queries.ts')]: 'export function useCustomersArsip() {}\n',
      }),
    );
    expect(r.error?.message).toContain('sudah mengekspor');
    expect(r.fs.writes).toEqual([]);
    expect(r.fs.files).toEqual(r.before);
  });

  test('nama grup sebagai <modul>, modul bergrup banyak, dan modul tak dikenal', async () => {
    const group = await run(['stickerTypes', 'urutkan', '--verb', 'POST', '--dry-run']);
    expect(group.error).toBeUndefined();
    expect(group.stdout()).toContain('server/src/modules/sticker/urutkan.ts');
    expect(group.stdout()).toContain('Rute stickerTypes.urutkan');
    // Folder `access` memakai id tiga bagian: jangan diam-diam memilih grup dua bagian yang ada di sana.
    const nested = await run(['access', 'urutkan', '--verb', 'POST']);
    expect(nested.error?.message).toContain('tiga bagian');
    expect(nested.error?.message).toContain('businessUnits');
    expect(nested.fs.writes).toEqual([]);
    const two = repoFiles({
      [at('server/src/modules/gabung/routes.ts')]:
        "import type { RouteTable } from '@server/core/router';\n'stickers.x': {}\n'customers.y': {}\n",
    });
    const many = await run(['gabung', 'urutkan', '--verb', 'POST'], two);
    expect(many.error?.message).toContain('beberapa grup rute');
    const unknown = await run(['tidakada', 'urutkan', '--verb', 'POST']);
    expect(unknown.error?.message).toContain('tidak ditemukan');
    expect(unknown.fs.writes).toEqual([]);
  });

  test('tanpa modul web: server tetap dibuat, query web jadi langkah manual', async () => {
    const files = repoFiles();
    delete files[at('web/src/modules/customer/queries.ts')];
    const r = await run(['customer', 'arsip', '--verb', 'POST'], files);
    expect(r.code).toBe(0);
    expect(r.stdout()).toContain('Query web tidak dibuat');
  });

  test('--path tanpa garis miring awal diterima; jalur Windows dan jalur tak sah ditolak', async () => {
    const ok = await run(['customer', 'arsip', '--verb', 'POST', '--path', 'customers/arsip']);
    expect(ok.read(SERVER_GEN_PATHS.api)).toContain("path: '/customers/arsip'");
    for (const path of ['C:/Git/customers', '/a/../b', "/a'b", '/a/{orderId}', '//a']) {
      const r = await run(['customer', 'arsip', '--verb', 'POST', '--path', path]);
      expect(r.error, path).toBeDefined();
      expect(r.fs.writes, path).toEqual([]);
    }
  });

  test('opsi salah ditolak', async () => {
    const cases: Array<[string[], string]> = [
      [['customer', 'arsip'], '--verb wajib'],
      [['customer', 'arsip', '--verb', 'HEAD'], '--verb wajib'],
      [['customer', 'arsip', '--verb', 'POST', '--level', 'none'], '--level'],
      [['customer', 'arsip', '--verb', 'POST', '--status', '404'], '--status'],
      [['customer', 'arsip', '--verb', 'POST', '--permission', 'gizmo'], 'belum ada'],
      [['customer', 'arsip', '--verb', 'POST', '--permission', 'handover'], 'berlokasi'],
      [['customer', 'arsip', 'lagi', '--verb', 'POST'], 'Argumen berlebih'],
      [['customer', '--verb', 'POST'], 'nama aksi wajib'],
    ];
    for (const [argv, message] of cases) {
      const r = await run(argv);
      expect(r.error?.message, argv.join(' ')).toContain(message);
      expect(r.fs.writes, argv.join(' ')).toEqual([]);
    }
  });

  test('nama modul dan aksi yang bisa keluar dari folder proyek ditolak', async () => {
    for (const bad of ['../x', '..', 'a/b', 'a\\b', 'a.b', 'con', 'x y', 'C:\\x']) {
      for (const argv of [
        [bad, 'arsip', '--verb', 'POST'],
        ['customer', bad, '--verb', 'POST'],
      ]) {
        const r = await run(argv);
        expect(r.error?.name, JSON.stringify(argv)).toBe('UsageError');
        expect(r.fs.writes).toEqual([]);
      }
    }
  });
});
