/**
 * Login sekali jalan penerbit rilis desktop atas nama pemilik Drive (service account tanpa kuota tak dapat mengunggah).
 * Menulis berkas `authorized_user` (isi secret `DESKTOP_DRIVE_PUBLISHER_KEY`) dan membuat folder rilis.
 * Scope `drive.file`: hanya berkas buatan penerbit ini yang dapat disentuh, jadi folder harus dibuat di sini.
 *
 * bun run scripts/google-publisher-login.ts --client <oauth-client.json> --out <publisher.json>
 */
import { readFileSync, rmSync, writeFileSync } from 'node:fs';

const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const AUTH_URL = 'https://accounts.google.com/o/oauth2/v2/auth';
const TOKEN_URL = 'https://oauth2.googleapis.com/token';
const FILES_URL = 'https://www.googleapis.com/drive/v3/files';
const FOLDER_MIME = 'application/vnd.google-apps.folder';
export const RELEASE_FOLDERS = ['QC Rilis', 'QC Beta'] as const;
const LOGIN_TIMEOUT_MS = 300_000;

export interface OAuthClient {
  clientId: string;
  clientSecret: string;
}

export function parseOAuthClient(text: string): OAuthClient {
  const value = (JSON.parse(text) as { installed?: Record<string, unknown> }).installed;
  const clientId = value?.client_id;
  const clientSecret = value?.client_secret;
  if (typeof clientId !== 'string' || typeof clientSecret !== 'string') {
    throw new Error('Berkas OAuth client harus bertipe "Desktop app" (kunci "installed").');
  }
  return { clientId, clientSecret };
}

export function buildAuthUrl(
  clientId: string,
  redirectUri: string,
  state: string,
  challenge: string,
): string {
  return `${AUTH_URL}?${new URLSearchParams({
    client_id: clientId,
    redirect_uri: redirectUri,
    response_type: 'code',
    scope: SCOPE,
    state,
    code_challenge: challenge,
    code_challenge_method: 'S256',
    access_type: 'offline',
    prompt: 'consent',
  })}`;
}

export async function exchangeCode(
  client: OAuthClient,
  code: string,
  verifier: string,
  redirectUri: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ accessToken: string; refreshToken: string }> {
  const response = await fetchImpl(TOKEN_URL, {
    method: 'POST',
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      client_id: client.clientId,
      client_secret: client.clientSecret,
      code,
      code_verifier: verifier,
      redirect_uri: redirectUri,
    }),
  });
  if (!response.ok) throw new Error(`Penukaran kode gagal (HTTP ${response.status}).`);
  const data = (await response.json()) as Record<string, unknown>;
  if (typeof data.scope !== 'string' || !data.scope.split(' ').includes(SCOPE)) {
    throw new Error('Izin Drive tidak dicentang. Jalankan ulang dan setujui aksesnya.');
  }
  if (typeof data.access_token !== 'string' || typeof data.refresh_token !== 'string') {
    throw new Error('Google tidak memberi refresh token. Jalankan ulang.');
  }
  return { accessToken: data.access_token, refreshToken: data.refresh_token };
}

/** Pesan Google menyebut penyebabnya (mis. Drive API belum aktif); tidak memuat rahasia. */
async function driveError(action: string, response: Response): Promise<Error> {
  const body = (await response.json().catch(() => null)) as { error?: { message?: string } } | null;
  return new Error(
    `${action} folder gagal (HTTP ${response.status}). ${body?.error?.message ?? ''}`,
  );
}

/** Folder lama buatan penerbit dipakai lagi, jadi jalan ulang tidak membuat folder ganda. */
export async function ensureFolder(
  name: string,
  accessToken: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string> {
  const headers = {
    authorization: `Bearer ${accessToken}`,
    'content-type': 'application/json',
  };
  const query = new URLSearchParams({
    q: `name = '${name}' and mimeType = '${FOLDER_MIME}' and trashed = false`,
    fields: 'files(id)',
    orderBy: 'createdTime',
  });
  const listed = await fetchImpl(`${FILES_URL}?${query}`, { headers });
  if (!listed.ok) throw await driveError('Membaca', listed);
  const found = ((await listed.json()) as { files: { id: string }[] }).files[0];
  if (found) return found.id;
  const created = await fetchImpl(`${FILES_URL}?fields=id`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ name, mimeType: FOLDER_MIME }),
  });
  if (!created.ok) throw await driveError('Membuat', created);
  return ((await created.json()) as { id: string }).id;
}

const base64url = (bytes: Uint8Array) => Buffer.from(bytes).toString('base64url');
const random = () => base64url(crypto.getRandomValues(new Uint8Array(32)));

function openBrowser(url: string): void {
  const command =
    process.platform === 'win32'
      ? ['rundll32', 'url.dll,FileProtocolHandler', url]
      : [process.platform === 'darwin' ? 'open' : 'xdg-open', url];
  try {
    Bun.spawn(command);
  } catch {
    // URL sudah dicetak; dibuka manual.
  }
}

async function main(args: string[]): Promise<number> {
  const option = (name: string) => {
    const at = args.indexOf(name);
    return at < 0 ? undefined : args[at + 1];
  };
  const clientFile = option('--client');
  const outFile = option('--out');
  if (!clientFile || !outFile) {
    console.error(
      'Pemakaian: bun run scripts/google-publisher-login.ts --client <oauth-client.json> --out <publisher.json>',
    );
    return 2;
  }
  const client = parseOAuthClient(readFileSync(clientFile, 'utf8'));
  const state = random();
  const verifier = random();
  const challenge = base64url(
    new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier))),
  );
  const { promise, resolve, reject } = Promise.withResolvers<string>();
  const server = Bun.serve({
    hostname: '127.0.0.1',
    port: 0,
    fetch(request) {
      const url = new URL(request.url);
      if (url.pathname !== '/callback' || url.searchParams.get('state') !== state) {
        return new Response('Tidak ditemukan', { status: 404 });
      }
      const code = url.searchParams.get('code');
      if (code) resolve(code);
      else reject(new Error('Login dibatalkan.'));
      return new Response('Selesai. Kembali ke terminal.');
    },
  });
  const timer = setTimeout(() => reject(new Error('Waktu login habis.')), LOGIN_TIMEOUT_MS);
  try {
    const redirectUri = `http://127.0.0.1:${server.port}/callback`;
    const url = buildAuthUrl(client.clientId, redirectUri, state, challenge);
    console.log(`Buka di peramban bila tidak terbuka sendiri:\n${url}`);
    openBrowser(url);
    const code = await promise;
    const tokens = await exchangeCode(client, code, verifier, redirectUri);
    rmSync(outFile, { force: true }); // `mode` hanya berlaku saat berkas dibuat
    writeFileSync(
      outFile,
      JSON.stringify({
        type: 'authorized_user',
        client_id: client.clientId,
        client_secret: client.clientSecret,
        refresh_token: tokens.refreshToken,
      }),
      { mode: 0o600 },
    );
    console.log(`Berkas penerbit ditulis: ${outFile}`);
    for (const name of RELEASE_FOLDERS) {
      console.log(`${name}: ${await ensureFolder(name, tokens.accessToken)}`);
    }
    return 0;
  } finally {
    clearTimeout(timer);
    await server.stop();
  }
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)));
