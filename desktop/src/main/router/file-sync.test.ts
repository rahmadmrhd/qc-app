import { createHash } from 'node:crypto';
import {
  type BundleRouterFile,
  planRouterFiles,
  type RouterFileSyncProgress,
} from '@countrylock/router';
import { afterEach, describe, expect, test } from 'vitest';
import {
  type FakeMode,
  type FakeRouterRest,
  startFakeRouterRest,
} from '../../../test-support/fake-router-rest';
import { type FakeSshServer, startFakeSshServer } from '../../../test-support/fake-ssh-server';
import { syncRouterFiles } from './file-sync';

const PASSWORD = 'sandi-rahasia';
const closers: (() => Promise<void>)[] = [];
afterEach(async () => {
  for (const close of closers.splice(0)) await close();
});

const blob = (text: string) => {
  const data = Buffer.from(text);
  return { data, sha256: createHash('sha256').update(data).digest('hex') };
};
const file = (path: string, text: string): BundleRouterFile => {
  const { data, sha256 } = blob(text);
  return { path, sha256, size: data.length };
};

async function setup(opts: {
  onRouter?: Record<string, string>;
  record?: Record<string, string>;
  free?: string;
  mode?: (path: string) => FakeMode | undefined;
  sshPassword?: string;
}) {
  const ssh: FakeSshServer = await startFakeSshServer({
    username: 'admin',
    password: opts.sshPassword ?? PASSWORD,
    shell: 'routeros',
  });
  for (const [path, text] of Object.entries(opts.onRouter ?? {})) {
    ssh.files.set(`/temp/${path}`, Buffer.from(text));
    if (path.includes('/')) ssh.folders.add(`/temp/${path.slice(0, path.lastIndexOf('/'))}`);
  }
  const rest: FakeRouterRest = await startFakeRouterRest(opts.mode, {
    resource: {
      version: '7.22.2 (stable)',
      'board-name': 'RB850Gx2',
      'free-hdd-space': opts.free ?? '300000000',
    },
    scripts: opts.record
      ? [{ '.id': '*F', name: 'qc-files', source: JSON.stringify({ v: 1, files: opts.record }) }]
      : [],
    files: () => [
      ...[...ssh.folders]
        .filter((path) => path !== '')
        .map((path) => ({ name: path.slice(1), type: 'directory' })),
      ...[...ssh.files].map(([path, data]) => ({
        name: path.slice(1),
        size: String(data.length),
        type: '.bin file',
      })),
    ],
  });
  closers.push(
    () => ssh.close(),
    () => rest.close(),
  );
  const blobs = new Map<string, Buffer>();
  const record = () => {
    const entry = rest.records('/rest/system/script').find((s) => s.name === 'qc-files');
    return entry ? (JSON.parse(String(entry.source)).files as Record<string, string>) : null;
  };
  const run = async (
    texts: Record<string, string>,
    over: Partial<Parameters<typeof syncRouterFiles>[0]> = {},
  ) => {
    const files = Object.entries(texts).map(([path, text]) => file(path, text));
    for (const text of Object.values(texts)) blobs.set(blob(text).sha256, Buffer.from(text));
    const facts = {
      record: opts.record ? JSON.stringify({ v: 1, files: opts.record }) : null,
      listing: [...ssh.files].map(([path, data]) => ({ name: path.slice(1), size: data.length })),
    };
    return syncRouterFiles({
      host: '127.0.0.1',
      port: rest.port,
      sshPort: ssh.port,
      username: 'admin',
      password: PASSWORD,
      files,
      approved: planRouterFiles(files, facts),
      readBlob: (sha) => blobs.get(sha) ?? null,
      stallMs: 3000,
      ...over,
    });
  };
  const content = () =>
    Object.fromEntries([...ssh.files].map(([path, data]) => [path, data.toString()]));
  return { ssh, rest, record, run, content };
}

describe('syncRouterFiles', () => {
  test('mengirim yang baru dan berubah, membuat folder bertingkat, menghapus yang terkelola saja', async () => {
    const t = await setup({
      onRouter: { 'sama.bin': 'sama', 'ganti.cfg': 'lama', 'buang.bin': 'x', 'orang.txt': 'milik' },
      record: {
        'sama.bin': blob('sama').sha256,
        'ganti.cfg': blob('lama').sha256,
        'buang.bin': blob('x').sha256,
      },
    });
    const seen: RouterFileSyncProgress[] = [];
    const result = await t.run(
      { 'sama.bin': 'sama', 'ganti.cfg': 'isi baru', 'a/b/baru.bin': 'baru' },
      { onProgress: (p) => seen.push(p) },
    );
    expect(result).toEqual({ ok: true, sent: 2, removed: 1 });
    expect(t.content()).toEqual({
      '/temp/sama.bin': 'sama',
      '/temp/ganti.cfg': 'isi baru',
      '/temp/a/b/baru.bin': 'baru',
      '/temp/orang.txt': 'milik',
    });
    expect(t.record()).toEqual({
      'sama.bin': blob('sama').sha256,
      'ganti.cfg': blob('isi baru').sha256,
      'a/b/baru.bin': blob('baru').sha256,
    });
    expect(seen.at(-1)).toEqual({
      path: 'a/b/baru.bin',
      index: 1,
      total: 2,
      sentBytes: 4,
      size: 4,
    });
  });

  test('putus di tengah: berkas yang belum terkirim tidak tercatat sah, sisa .qc-part dibersihkan berikutnya', async () => {
    const t = await setup({
      onRouter: { a: 'lama' },
      record: { a: blob('lama').sha256 },
    });
    const result = await t.run({ a: 'baru' }, { onProgress: () => t.ssh.dropConnections() });
    expect(result).toMatchObject({ ok: false, sent: 0, reason: 'transfer', path: 'a' });
    expect(t.record()).toEqual({ a: '' });
    expect(t.content()['/temp/a']).toBe('lama');

    t.ssh.files.set('/temp/a.qc-part', Buffer.from('sep'));
    const files = [file('a', 'baru')];
    const again = await t.run(
      { a: 'baru' },
      {
        approved: planRouterFiles(files, {
          record: JSON.stringify({ v: 1, files: { a: '' } }),
          listing: [{ name: 'temp/a', size: 4 }],
        }),
      },
    );
    expect(again).toEqual({ ok: true, sent: 1, removed: 0 });
    expect(t.content()).toEqual({ '/temp/a': 'baru' });
  });

  test('router berubah sejak ditinjau: tidak menulis apa pun', async () => {
    const t = await setup({ onRouter: { a: 'lama' } });
    const result = await t.run({ a: 'baru' }, { approved: { send: [], remove: [], clean: true } });
    expect(result).toMatchObject({ ok: false, reason: 'drift' });
    expect(t.record()).toBeNull();
    expect(t.content()).toEqual({ '/temp/a': 'lama' });
  });

  test('ruang tidak cukup atau berkas lokal rusak: router tidak disentuh', async () => {
    const penuh = await setup({ free: '1000' });
    expect(await penuh.run({ a: 'x' })).toMatchObject({ ok: false, reason: 'no-space' });
    const rusak = await setup({});
    expect(await rusak.run({ a: 'x' }, { readBlob: () => Buffer.from('y') })).toMatchObject({
      ok: false,
      reason: 'local-file',
      path: 'a',
    });
    for (const t of [penuh, rusak]) {
      expect(t.record()).toBeNull();
      expect(t.content()).toEqual({});
    }
  });

  test('berkas bundel yang bernama .qc-part tidak dianggap sisa unggahan', async () => {
    const t = await setup({
      onRouter: { 'x.qc-part': 'isi' },
      record: { 'x.qc-part': blob('isi').sha256 },
    });
    expect(await t.run({ 'x.qc-part': 'isi', b: 'b' })).toEqual({ ok: true, sent: 1, removed: 0 });
    expect(t.content()).toEqual({ '/temp/x.qc-part': 'isi', '/temp/b': 'b' });
  });

  test('nama dipakai folder, atau folder induk dipakai berkas: alasan khusus, router tidak disentuh', async () => {
    const folder = await setup({ onRouter: { 'a/orang.txt': 'milik' } });
    const files = [file('a', 'x')];
    const approved = planRouterFiles(files, {
      record: null,
      listing: [{ name: 'temp/a', size: null }],
    });
    expect(await folder.run({ a: 'x' }, { approved })).toMatchObject({
      ok: false,
      reason: 'path-taken',
      path: 'a',
    });
    const induk = await setup({ onRouter: { a: 'milik' } });
    expect(await induk.run({ 'a/b': 'x' })).toMatchObject({ ok: false, reason: 'path-taken' });
    expect(folder.record()).toBeNull();
    expect(induk.content()).toEqual({ '/temp/a': 'milik' });
  });

  test('berkas terkelola yang dihapus boleh digantikan folder bernama sama', async () => {
    const t = await setup({ onRouter: { a: 'lama' }, record: { a: blob('lama').sha256 } });
    expect(await t.run({ 'a/b': 'baru' })).toEqual({ ok: true, sent: 1, removed: 1 });
    expect(t.content()).toEqual({ '/temp/a/b': 'baru' });
  });

  test('SSH menolak sandi walau REST menerimanya: "login", catatan tak berubah', async () => {
    const t = await setup({ sshPassword: 'sandi-lain' });
    const result = await t.run({ a: 'x' });
    expect(result).toMatchObject({ ok: false, reason: 'login' });
    expect(JSON.stringify(result)).not.toContain(PASSWORD);
    expect(t.record()).toBeNull();
  });

  test('daftar berkas tak terbaca bukan berarti berkas hilang', async () => {
    const t = await setup({
      mode: (path) => (path.startsWith('/rest/file') ? 'error' : undefined),
    });
    expect(await t.run({ a: 'x' })).toMatchObject({ ok: false, reason: 'record' });
    expect(t.content()).toEqual({});
  });
});
