import { describe, expect, test } from 'bun:test';
import {
  buildAuthUrl,
  ensureFolder,
  exchangeCode,
  parseOAuthClient,
} from './google-publisher-login';

const client = { clientId: 'id', clientSecret: 'rahasia' };
const respond = (body: unknown, calls: { url: string; init?: RequestInit }[] = []) =>
  (async (url: unknown, init?: RequestInit) => {
    calls.push({ url: String(url), init });
    return Response.json(body);
  }) as unknown as typeof fetch;

describe('google-publisher-login', () => {
  test('hanya menerima OAuth client bertipe Desktop', () => {
    expect(parseOAuthClient('{"installed":{"client_id":"id","client_secret":"rahasia"}}')).toEqual(
      client,
    );
    expect(() => parseOAuthClient('{"web":{}}')).toThrow('Desktop app');
  });

  test('URL izin: drive.file saja, offline, PKCE S256, state', () => {
    const url = new URL(buildAuthUrl('id', 'http://127.0.0.1:1/callback', 's', 'c'));
    expect(url.searchParams.get('scope')).toBe('https://www.googleapis.com/auth/drive.file');
    expect(url.searchParams.get('access_type')).toBe('offline');
    expect(url.searchParams.get('prompt')).toBe('consent');
    expect(url.searchParams.get('code_challenge_method')).toBe('S256');
    expect(url.searchParams.get('state')).toBe('s');
  });

  test('penukaran kode menolak tanpa refresh token atau tanpa izin Drive', async () => {
    const scope = 'https://www.googleapis.com/auth/drive.file';
    const run = (body: unknown) => exchangeCode(client, 'k', 'v', 'r', respond(body));
    await expect(run({ access_token: 'a', scope })).rejects.toThrow('refresh token');
    await expect(run({ access_token: 'a', refresh_token: 'r', scope: '' })).rejects.toThrow('Izin');
    expect(await run({ access_token: 'a', refresh_token: 'r', scope })).toEqual({
      accessToken: 'a',
      refreshToken: 'r',
    });
  });

  test('folder yang sudah ada dipakai lagi; bila belum ada dibuat', async () => {
    const existing: { url: string; init?: RequestInit }[] = [];
    expect(await ensureFolder('QC Beta', 't', respond({ files: [{ id: 'A' }] }, existing))).toBe(
      'A',
    );
    expect(existing).toHaveLength(1);
    const calls: { url: string; init?: RequestInit }[] = [];
    let n = 0;
    const fetchImpl = (async (url: unknown, init?: RequestInit) => {
      calls.push({ url: String(url), init });
      return Response.json(n++ === 0 ? { files: [] } : { id: 'B' });
    }) as unknown as typeof fetch;
    expect(await ensureFolder('QC Beta', 't', fetchImpl)).toBe('B');
    expect(calls[1]?.init?.method).toBe('POST');
  });
});
