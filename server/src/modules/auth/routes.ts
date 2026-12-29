import { nowOf } from '@server/core/env';
import {
  DESKTOP_TOKEN_TTL_MS,
  SESSION_TTL_MS,
  signDesktopToken,
  signSessionToken,
} from '@server/core/session';
import { readTextLimited } from '@server/http/body';
import { isLoopbackAddress } from '@server/http/proxy';
import {
  type AppBindings,
  cookieSecure,
  DESKTOP_COOKIE,
  errorEnvelope,
  isLocalHostname,
  OAUTH_COOKIE,
  SESSION_COOKIE,
} from '@server/http/security';
import { submitAccessRequest, takeSubmitSlot } from '@server/modules/access/access-request-service';
import { loadUserContext } from '@server/modules/access/context';
import {
  consumeHandoffTicket,
  HANDOFF_INVALID_MESSAGE,
  HANDOFF_TICKET_MAX_LENGTH,
} from '@server/modules/desktop/handoff';
import { DEV_PEER_HEADER } from '@shared/dev-peer';
import type { Context } from 'hono';
import { deleteCookie, getCookie, setCookie } from 'hono/cookie';
import { Hono } from 'hono/tiny';
import {
  ACCESS_COOKIE,
  ACCESS_PROOF_TTL_MS,
  readAccessProof,
  signAccessProof,
} from './access-proof';
import {
  consumeDesktopCode,
  DESKTOP_CODE_INVALID_MESSAGE,
  DESKTOP_CODE_MAX_LENGTH,
  DESKTOP_START_TTL_MS,
  isDesktopChallenge,
  isDesktopState,
  isDesktopVerifier,
  issueDesktopCode,
  parseDesktopPort,
  readDesktopStart,
  signDesktopStart,
} from './desktop';
import { createLogin, exchangeCodeForEmail, OAUTH_STATE_TTL_MS, verifyLoginState } from './oauth';

/** Kode kegagalan login yang boleh dikirim ke aplikasi desktop (daftar tetap; sisi desktop menerima persis ini). */
const DESKTOP_AUTH_ERRORS = ['LOGIN_FAILED', 'NOT_WHITELISTED'] as const;
type DesktopAuthError = (typeof DESKTOP_AUTH_ERRORS)[number];

/** Port loopback hanya dari cookie bertanda tangan (sudah divalidasi); host SELALU literal 127.0.0.1. */
function desktopTarget(desktop: { port?: number }): string {
  return desktop.port === undefined ? 'qc://auth' : `http://127.0.0.1:${desktop.port}/callback`;
}

/** Bahan penilaian dev-login (dipisah dari `Context` agar predikatnya murni dan dapat diuji tanpa DB). */
export interface DevLoginProbe {
  /** `DEV_LOGIN_EMAIL` dari konfigurasi (`server/.env`; ditolak `loadConfig` di produksi/origin non-lokal). */
  devLoginEmail: string | undefined;
  /** Alamat peer TCP (bukan header). */
  peerAddress: string | undefined;
  /** Header `CF-Connecting-IP`: ada = permintaan melewati reverse proxy. */
  cfConnectingIp: string | undefined;
  /** Header `x-qc-dev-peer` dari proxy dev Vite: alamat peminta ASLI. Tidak ada = tidak lewat proxy itu. */
  devPeer: string | undefined;
  /** URL permintaan (hanya hostname-nya yang dipakai). */
  url: string;
}

/**
 * SATU-SATUNYA definisi "dev-login diizinkan", dipakai `/dev-login` DAN `/desktop/start` agar kondisinya tak dapat
 * menyimpang: `DEV_LOGIN_EMAIL` terisi, peer TCP loopback TANPA `CF-Connecting-IP` (bukan lewat reverse proxy), Host
 * lokal, dan, bila lewat proxy dev Vite, peminta aslinya juga loopback (`vite --host` meneruskan perangkat lain
 * dengan peer TCP loopback dan Host lokal; keputusan pemilik 2026-12-03). Host saja tidak cukup: header itu dapat
 * dikirim siapa pun yang mencapai proses ini. Hasilnya email tetap dari konfigurasi (tak pernah dari parameter
 * permintaan), atau `null` bila tak diizinkan.
 */
export function devLoginEmailOf(probe: DevLoginProbe): string | null {
  const email = probe.devLoginEmail?.trim();
  if (!email) return null;
  const direct = isLoopbackAddress(probe.peerAddress ?? '') && probe.cfConnectingIp === undefined;
  const fromThisMachine = probe.devPeer === undefined || isLoopbackAddress(probe.devPeer);
  if (!direct || !fromThisMachine || !isLocalHostname(new URL(probe.url).hostname)) return null;
  return email;
}

const devLoginEmail = (c: Context<AppBindings>): string | null =>
  devLoginEmailOf({
    devLoginEmail: c.env.DEV_LOGIN_EMAIL,
    peerAddress: c.env.peerAddress,
    cfConnectingIp: c.req.header('cf-connecting-ip'),
    devPeer: c.req.header(DEV_PEER_HEADER),
    url: c.req.url,
  });

/** Jawaban dev-login/desktop-dev untuk akun `DEV_LOGIN_EMAIL` yang belum ada (pesan sama di kedua jalur). */
const devUserMissing = (c: Context<AppBindings>) =>
  c.json(
    errorEnvelope('UNAUTHENTICATED', 'DEV_LOGIN_EMAIL belum terdaftar; jalankan bun run db:seed'),
    404,
  );

/** Kode sekali pakai ke tujuan callback desktop (loopback atau `qc://auth`); dipakai callback Google dan jalur dev. */
async function redirectWithDesktopCode(
  c: Context<AppBindings>,
  desktop: { challenge: string; state: string; port?: number },
  email: string,
): Promise<Response> {
  const desktopCode = await issueDesktopCode(c.env, email, desktop.challenge);
  return c.redirect(`${desktopTarget(desktop)}?code=${desktopCode}&state=${desktop.state}`, 302);
}

/** Rute `/auth/*` (dipasang di `app.route('/auth', authApp)`). */
export const authApp = new Hono<AppBindings>();

authApp.get('/login', async (c) => {
  // Cookie `qc_desktop` hanya hidup untuk putaran yang diawali `/auth/desktop/start` (yang mengarahkan ke
  // `/login?desktop=1`). Login web biasa membuangnya agar login desktop yang dibatalkan tak membajak login web
  // berikutnya di peramban yang sama (callback memberi kode `qc://` hanya bila cookie ini ada).
  if (c.req.query('desktop') !== '1' && getCookie(c, DESKTOP_COOKIE) !== undefined) {
    deleteCookie(c, DESKTOP_COOKIE, { path: '/auth', secure: cookieSecure(c.env) });
  }
  const { url, stateCookie } = await createLogin(c.env, c.req.raw);
  setCookie(c, OAUTH_COOKIE, stateCookie, {
    httpOnly: true,
    secure: cookieSecure(c.env),
    sameSite: 'Lax',
    path: '/auth',
    maxAge: OAUTH_STATE_TTL_MS / 1000,
  });
  return c.redirect(url, 302);
});

/**
 * Awal login aplikasi desktop (dibuka di peramban sistem): `challenge` = base64url(SHA-256(verifier)) dan `state`
 * dari aplikasi. Keduanya diikat ke peramban ini lewat cookie `qc_desktop`, lalu alur login Google biasa berjalan.
 */
authApp.get('/desktop/start', async (c) => {
  const challenge = c.req.query('challenge');
  const state = c.req.query('state');
  if (!isDesktopChallenge(challenge) || !isDesktopState(state)) {
    return c.json(errorEnvelope('VALIDATION', 'Parameter login desktop tidak valid'), 400);
  }
  // `port` opsional (loopback); bila ada harus tepat satu nilai sah, selain itu 400 (bukan diabaikan diam-diam).
  const portValues = c.req.queries('port');
  const port = portValues === undefined ? undefined : parseDesktopPort(portValues);
  if (port === null) {
    return c.json(errorEnvelope('VALIDATION', 'Parameter login desktop tidak valid'), 400);
  }
  // Kondisi dev-login yang sama persis (`devLoginEmailOf`): lewati Google, terbitkan kode untuk `DEV_LOGIN_EMAIL`.
  // Jalur ini tanpa interaksi pengguna; risikonya setara `/auth/dev-login` dan diterima pemilik (spek dev-tooling-cli
  // butir 5, 2026-12-03). Cookie `qc_desktop` TIDAK dipasang di sini: tak ada callback Google yang akan memakainya.
  const devEmail = devLoginEmail(c);
  if (devEmail && !(await loadUserContext(c.env, devEmail))) return devUserMissing(c);
  const start = {
    challenge,
    state,
    ...(port === undefined ? {} : { port }),
    ...(c.req.query('proof') === '1' ? { proof: true } : {}),
  };
  if (devEmail) return redirectWithDesktopCode(c, start, devEmail);
  setCookie(c, DESKTOP_COOKIE, await signDesktopStart(c.env, start), {
    httpOnly: true,
    secure: cookieSecure(c.env),
    sameSite: 'Lax',
    path: '/auth',
    maxAge: DESKTOP_START_TTL_MS / 1000,
  });
  return c.redirect('/auth/login?desktop=1', 302);
});

authApp.get('/callback', async (c) => {
  const desktopCookie = getCookie(c, DESKTOP_COOKIE);
  const stateOk = await verifyLoginState(c.env, getCookie(c, OAUTH_COOKIE), c.req.query('state'));
  // Cookie state sekali pakai: selalu dihapus, berhasil maupun gagal.
  deleteCookie(c, OAUTH_COOKIE, { path: '/auth', secure: cookieSecure(c.env) });
  if (desktopCookie !== undefined) {
    deleteCookie(c, DESKTOP_COOKIE, { path: '/auth', secure: cookieSecure(c.env) });
  }
  if (!stateOk) {
    return c.json(
      errorEnvelope('UNAUTHENTICATED', 'Login tidak valid atau sudah kedaluwarsa'),
      400,
    );
  }
  // Login yang dimulai aplikasi desktop dibaca SEBELUM cabang gagal: kegagalan pun dikabarkan ke aplikasi (kode dari
  // daftar tetap `DESKTOP_AUTH_ERRORS`, bukan teks Google) agar ia berhenti menunggu dan menampilkan alasannya.
  const desktop = await readDesktopStart(c.env, desktopCookie);
  const failLogin = (authError: DesktopAuthError, proof?: string) => {
    if (!desktop) return c.redirect(`/?authError=${authError}`, 302);
    const query = new URLSearchParams({ error: authError, state: desktop.state });
    if (proof && desktop.proof) query.set('proof', proof);
    return c.redirect(`${desktopTarget(desktop)}?${query.toString()}`, 302);
  };
  const code = c.req.query('code');
  if (c.req.query('error') || !code) return failLogin('LOGIN_FAILED');

  const result = await exchangeCodeForEmail(c.env, c.req.raw, code);
  if (!result.ok) {
    console.error(`Login gagal: ${result.reason}`);
    return failLogin('LOGIN_FAILED');
  }
  if (!(await loadUserContext(c.env, result.email))) {
    // Email terbukti dari Google tetapi tak punya akses: bukti 15 menit untuk mengirim permintaan akses.
    const proof = await signAccessProof(c.env, result.email);
    if (!desktop) {
      setCookie(c, ACCESS_COOKIE, proof, {
        httpOnly: true,
        secure: cookieSecure(c.env),
        sameSite: 'Lax',
        path: '/auth',
        maxAge: ACCESS_PROOF_TTL_MS / 1000,
      });
    }
    return failLogin('NOT_WHITELISTED', proof);
  }
  // Kirim kode sekali pakai ke loopback `127.0.0.1:<port>` (bila start memberi port) atau `qc://auth`, JANGAN pasang
  // cookie sesi web.
  if (desktop) return redirectWithDesktopCode(c, desktop, result.email);
  deleteCookie(c, ACCESS_COOKIE, { path: '/auth', secure: cookieSecure(c.env) });
  setCookie(c, SESSION_COOKIE, await signSessionToken(c.env, result.email, nowOf(c.env)), {
    httpOnly: true,
    secure: cookieSecure(c.env),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  });
  return c.redirect('/', 302);
});

/**
 * Penukaran kode login desktop dengan token Bearer. Semua penolakan memakai pesan yang sama (400 untuk badan yang
 * salah bentuk, 401 untuk kode/verifier tidak sah, kedaluwarsa, terpakai, atau akun nonaktif); penyebabnya hanya
 * di log server. Dijaga `csrfGuard` seperti semua POST `/auth/*` (klien mengirim `X-Requested-With: qc`).
 */
authApp.post('/desktop/token', async (c) => {
  c.header('Cache-Control', 'no-store');
  const invalid = (status: 400 | 401) =>
    c.json(errorEnvelope('UNAUTHENTICATED', DESKTOP_CODE_INVALID_MESSAGE), status);
  let body: unknown;
  try {
    const text = await readTextLimited(c.req.raw, 4096);
    if (text === undefined) return invalid(400);
    body = JSON.parse(text);
  } catch {
    return invalid(400);
  }
  const record = typeof body === 'object' && body !== null ? (body as Record<string, unknown>) : {};
  const { code, verifier } = record;
  if (
    typeof code !== 'string' ||
    code === '' ||
    code.length > DESKTOP_CODE_MAX_LENGTH ||
    !isDesktopVerifier(verifier)
  ) {
    return invalid(400);
  }
  const now = nowOf(c.env);
  const result = await consumeDesktopCode(c.env, code, verifier, now);
  if (!result) return invalid(401);
  return c.json({
    token: await signDesktopToken(c.env, result.email, now),
    expiresAt: now + DESKTOP_TOKEN_TTL_MS,
    email: result.email,
  });
});

/**
 * Penukaran tiket serah-terima peramban -> desktop (`modules/desktop/handoff.ts`; keputusan pemilik 2026-11-16):
 * badan `{ ticket }`, jawaban sama dengan `/desktop/token`. Tanpa sesi dan tanpa PKCE (tiket dibawa tautan `qc://`);
 * aturan sama dengan `/desktop/token`: `csrfGuard`, batas badan, `no-store`, satu pesan seragam untuk semua penolakan.
 */
authApp.post('/desktop/handoff', async (c) => {
  c.header('Cache-Control', 'no-store');
  const invalid = (status: 400 | 401) =>
    c.json(errorEnvelope('UNAUTHENTICATED', HANDOFF_INVALID_MESSAGE), status);
  let body: unknown;
  try {
    const text = await readTextLimited(c.req.raw, 4096);
    if (text === undefined) return invalid(400);
    body = JSON.parse(text);
  } catch {
    return invalid(400);
  }
  const ticket =
    typeof body === 'object' && body !== null
      ? (body as Record<string, unknown>).ticket
      : undefined;
  if (typeof ticket !== 'string' || ticket === '' || ticket.length > HANDOFF_TICKET_MAX_LENGTH) {
    return invalid(400);
  }
  const now = nowOf(c.env);
  const result = await consumeHandoffTicket(c.env, ticket, now);
  if (!result) return invalid(401);
  return c.json({
    token: await signDesktopToken(c.env, result.email, now),
    expiresAt: now + DESKTOP_TOKEN_TTL_MS,
    email: result.email,
  });
});

/** Web: email dari cookie bukti milik peramban ini (untuk menawarkan permintaan akses); `null` bila tak ada. */
authApp.get('/access-request', async (c) => {
  c.header('Cache-Control', 'no-store');
  return c.json({ email: await readAccessProof(c.env, getCookie(c, ACCESS_COOKIE)) });
});

/**
 * Mengirim permintaan akses (spek 2026-12-26 §4). Email HANYA dari bukti bertanda tangan: cookie (web) atau badan
 * `{ proof }` (desktop); klien tidak pernah mengirim email. Dijaga `csrfGuard`.
 */
authApp.post('/access-request', async (c) => {
  c.header('Cache-Control', 'no-store');
  if (!(await takeSubmitSlot(c.env, c.env.clientIp ?? 'unknown'))) {
    return c.json(errorEnvelope('FORBIDDEN', 'Terlalu banyak percobaan, coba lagi nanti'), 429);
  }
  let body: unknown = {};
  try {
    body = JSON.parse((await readTextLimited(c.req.raw, 4096)) || '{}');
  } catch {
    // badan cacat = tanpa bukti di badan
  }
  const sent =
    typeof body === 'object' && body !== null ? (body as Record<string, unknown>).proof : undefined;
  const email = await readAccessProof(c.env, sent ?? getCookie(c, ACCESS_COOKIE));
  if (!email) {
    return c.json(
      errorEnvelope('UNAUTHENTICATED', 'Bukti login kedaluwarsa; masuk lagi dengan Google'),
      401,
    );
  }
  const status = await submitAccessRequest(c.env, email);
  deleteCookie(c, ACCESS_COOKIE, { path: '/auth', secure: cookieSecure(c.env) });
  return c.json({ ok: true, status });
});

authApp.post('/logout', (c) => {
  deleteCookie(c, SESSION_COOKIE, { path: '/', secure: cookieSecure(c.env) });
  return c.json({ ok: true });
});

/**
 * Login pengembangan: aktif HANYA bila `DEV_LOGIN_EMAIL` ada (diisi lewat `server/.env`, tidak pernah di
 * produksi) DAN host permintaan localhost/127.0.0.1. Selain itu 404 seolah rute tak ada.
 * Menerbitkan cookie sesi untuk email itu bila terdaftar/aktif (atau super admin).
 */
authApp.get('/dev-login', async (c) => {
  const email = devLoginEmail(c);
  if (!email) return c.notFound();
  if (!(await loadUserContext(c.env, email))) return devUserMissing(c);
  setCookie(c, SESSION_COOKIE, await signSessionToken(c.env, email, nowOf(c.env)), {
    httpOnly: true,
    secure: cookieSecure(c.env),
    sameSite: 'Lax',
    path: '/',
    maxAge: SESSION_TTL_MS / 1000,
  });
  return c.redirect('/', 302);
});
