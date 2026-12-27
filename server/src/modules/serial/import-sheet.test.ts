import { beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test';
import { seedBusinessUnit, seedRole, seedUser } from '@server-test/access-fixtures';
import { restClient } from '@server-test/rest-client';
import { createTestEnv, type TestEnv } from '@server-test/test-env';
import { API_ROUTES } from '@shared/api';
import { bunServeOptions, type QcServer } from '../../server';
import {
  NOT_SHARED_MESSAGE,
  SHEET_ATTEMPT_LIMIT,
  SHEET_IDLE_SECONDS,
  SHEET_MAX_BYTES,
  SHEET_REQUEST_PATH,
  spreadsheetIdOf,
} from './import-sheet';

setDefaultTimeout(60_000);

const WRITER = 'pencatat@gmail.com';
const VIEWER = 'pelihat@gmail.com';
const ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789-_abcd';
const LINK = `https://docs.google.com/spreadsheets/d/${ID}/edit#gid=0`;
const ZIP = new Uint8Array([0x50, 0x4b, 3, 4, 9, 9]);

describe('spreadsheetIdOf', () => {
  test('hanya tautan spreadsheet docs.google.com', () => {
    expect(spreadsheetIdOf(LINK)).toBe(ID);
    expect(spreadsheetIdOf(`https://docs.google.com/spreadsheets/u/1/d/${ID}`)).toBe(ID);
    for (const link of [
      `http://docs.google.com/spreadsheets/d/${ID}`,
      `https://evil.example/spreadsheets/d/${ID}`,
      `https://docs.google.com.evil.example/spreadsheets/d/${ID}`,
      `https://docs.google.com@169.254.169.254/spreadsheets/d/${ID}`,
      `https://docs.google.com/document/d/${ID}`,
      'https://docs.google.com/spreadsheets/d/../../x',
      'https://docs.google.com/spreadsheets/d/e/2PACX-1vAbCdEfGhIjKlMnOpQrStUv/pubhtml',
      'bukan tautan',
    ]) {
      expect(spreadsheetIdOf(link)).toBeNull();
    }
  });
});

let env: TestEnv;
let fetched: { url: string; redirect: unknown; headers: unknown }[] = [];
let replies: (() => Response)[] = [];

const ok =
  (body: Uint8Array = ZIP) =>
  () =>
    new Response(body, {
      headers: {
        'content-type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      },
    });
const redirect = (location: string) => () =>
  new Response(null, { status: 307, headers: { location } });

beforeEach(async () => {
  env = await createTestEnv();
  fetched = [];
  replies = [];
  env.FETCH = (async (url: string, init?: RequestInit) => {
    fetched.push({ url, redirect: init?.redirect, headers: init?.headers });
    const reply = replies.shift();
    if (!reply) throw new Error(`jaringan mati untuk ${url}`);
    return reply();
  }) as typeof fetch;
  await seedBusinessUnit(env, { id: 'bu-a', code: 'A', name: 'A' });
  await seedRole(env, { id: 'r-edit', name: 'Serial edit', permissions: { serial: 'edit' } });
  await seedRole(env, { id: 'r-view', name: 'Serial view', permissions: { serial: 'view' } });
  await seedUser(env, {
    id: 'u-w',
    email: WRITER,
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-edit'] }],
  });
  await seedUser(env, {
    id: 'u-v',
    email: VIEWER,
    buAssignments: [{ buId: 'bu-a', roleIds: ['r-view'] }],
  });
});

const post = (url: string, email: string = WRITER) =>
  restClient(env).send('POST', '/serials/import-sheet', { email, body: { url } });

async function messageOf(response: Response): Promise<string> {
  return JSON.stringify(await response.json());
}

test('mengambil ekspor xlsx dari alamat yang disusun server, tanpa header kredensial, mengikuti redirect Google', async () => {
  replies = [redirect('https://doc-0.googleusercontent.com/export/x'), ok()];
  const response = await post(`${LINK}&url=https://evil.example`);
  expect(response.status).toBe(200);
  expect(new Uint8Array(await response.arrayBuffer())).toEqual(ZIP);
  expect(fetched).toEqual([
    {
      url: `https://docs.google.com/spreadsheets/d/${ID}/export?format=xlsx`,
      redirect: 'manual',
      headers: undefined,
    },
    { url: 'https://doc-0.googleusercontent.com/export/x', redirect: 'manual', headers: undefined },
  ]);
});

test('redirect ke host lain, IP, http, atau port lain tidak diikuti', async () => {
  for (const target of [
    'https://evil.example/x',
    'https://127.0.0.1/x',
    'https://169.254.169.254/latest',
    'http://docs.google.com/x',
    'https://docs.google.com:8443/x',
    'https://googleusercontent.com.evil.example/x',
  ]) {
    fetched = [];
    replies = [redirect(target), ok()];
    expect((await post(LINK)).status).toBe(422);
    expect(fetched).toHaveLength(1);
  }
});

test('spreadsheet tertutup: redirect login, halaman HTML, 404, atau isi bukan ZIP', async () => {
  for (const reply of [
    redirect('https://accounts.google.com/ServiceLogin'),
    () => new Response('<html></html>', { headers: { 'content-type': 'text/html' } }),
    () => new Response('tidak ada', { status: 404 }),
    ok(new TextEncoder().encode('a,b\n1,2')),
  ]) {
    replies = [reply];
    const response = await post(LINK);
    expect(response.status).toBe(422);
    expect(await messageOf(response)).toContain(NOT_SHARED_MESSAGE);
  }
});

test('kebesaran, redirect berputar, dan galat jaringan ditolak tanpa membocorkan alamat', async () => {
  replies = [ok(new Uint8Array(SHEET_MAX_BYTES + 1))];
  expect(await messageOf(await post(LINK))).toContain('10 MB');

  replies = Array.from({ length: 10 }, () => redirect('https://docs.google.com/loop'));
  fetched = [];
  expect((await post(LINK)).status).toBe(422);
  expect(fetched).toHaveLength(6);

  replies = [];
  const response = await post(LINK);
  expect(response.status).toBe(422);
  expect(await messageOf(response)).not.toContain(ID);
});

test('tautan asing, hak lihat saja, dan batas laju: tak ada permintaan keluar', async () => {
  expect((await post('https://evil.example/x')).status).toBe(422);
  expect((await post(LINK, VIEWER)).status).toBe(403);
  expect(fetched).toHaveLength(0);

  replies = Array.from({ length: SHEET_ATTEMPT_LIMIT }, () => ok());
  for (let index = 0; index < SHEET_ATTEMPT_LIMIT; index++) {
    expect((await post(LINK)).status).toBe(200);
  }
  replies = [ok()];
  expect((await post(LINK)).status).toBe(429);
  expect(fetched).toHaveLength(SHEET_ATTEMPT_LIMIT);
});

test('rute unduhan diberi batas diam yang lebih panjang daripada batas waktu unduhannya', () => {
  const timeouts: number[] = [];
  const serve = bunServeOptions({ fetch: async () => new Response() } as unknown as QcServer, {
    host: '127.0.0.1',
    port: 0,
  });
  const srv = {
    requestIP: () => null,
    timeout: (_: Request, seconds: number) => void timeouts.push(seconds),
  };
  serve.fetch(new Request(`http://localhost${SHEET_REQUEST_PATH}`), srv);
  serve.fetch(new Request('http://localhost/api/v1/me'), srv);
  expect(timeouts).toEqual([SHEET_IDLE_SECONDS]);
  expect(API_ROUTES['serials.fetchSheet'].path).toBe(SHEET_REQUEST_PATH.replace('/api/v1', ''));
});

test('pengimpor Barang Masuk tanpa izin serial boleh mengambil; arrival view saja ditolak', async () => {
  await seedRole(env, { id: 'r-arr', name: 'Arr edit', permissions: { arrival: 'edit' } });
  await seedRole(env, { id: 'r-arrv', name: 'Arr view', permissions: { arrival: 'view' } });
  for (const [id, email, role] of [
    ['u-arr', 'masuk@gmail.com', 'r-arr'],
    ['u-arrv', 'lihatmasuk@gmail.com', 'r-arrv'],
  ] as const) {
    await seedUser(env, { id, email, buAssignments: [{ buId: 'bu-a', roleIds: [role] }] });
  }
  expect((await post(LINK, 'lihatmasuk@gmail.com')).status).toBe(403);
  replies = [ok()];
  expect((await post(LINK, 'masuk@gmail.com')).status).toBe(200);
});
