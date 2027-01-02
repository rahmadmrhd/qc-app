import { nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { credentialOf, sessionOfCredential } from '@server/core/router';
import { SESSION_COOKIE } from '@server/core/session';
import { problemResponse, toProblem } from '@server/http/problem';
import { type AppBindings, newRequestId } from '@server/http/security';
import { loadUserContext } from '@server/modules/access/context';
import { hasControlChars, OCR_LINK_ID_RE, OCR_LINK_PROOF_HEADER } from '@shared/ocr-link';
import { hasLevel } from '@shared/permissions';
import type { Context } from 'hono';
import { Hono } from 'hono/tiny';
import { openComputerStream, openPhoneStream } from './hub';

/**
 * Rute SSE sambungan OCR (dipasang di `app.ts` SEBELUM kernel REST):
 * - `GET /api/v1/ocr-link/computer-stream?computerId&name&epoch`
 * - `GET /api/v1/ocr-link/phone-stream?computerId&linkId` (+ header `X-QC-Ocr-Proof` opsional untuk beda akun)
 */

const NAME_MAX = 100;

function fail(
  code: 'UNAUTHENTICATED' | 'FORBIDDEN' | 'VALIDATION' | 'NOT_FOUND' | 'UNAVAILABLE',
  message: string,
): Response {
  return problemResponse(toProblem(appError(code, message), newRequestId()));
}

async function authenticate(
  c: Context<AppBindings>,
): Promise<{ email: string; expiresAt: number } | Response> {
  const session = await sessionOfCredential(
    c.env,
    credentialOf(c.req.raw, SESSION_COOKIE),
    nowOf(c.env),
  );
  if (!session) return fail('UNAUTHENTICATED', 'Sesi tidak valid atau sudah berakhir');
  const user = await loadUserContext(c.env, session.email);
  if (!user) return fail('UNAUTHENTICATED', 'Akun tidak aktif atau tidak terdaftar');
  if (!hasLevel(user.permissions.countrylock, 'view')) {
    return fail('FORBIDDEN', 'Anda tidak memiliki akses untuk aksi ini');
  }
  return { email: user.email, expiresAt: session.exp };
}

/** 429 agar klien membedakannya dari server penuh (503) dan menampilkan alasannya. */
function userFull(): Response {
  const error = appError('UNAVAILABLE', 'Batas sambungan per akun tercapai');
  return problemResponse(toProblem(error, newRequestId(), { status: 429 }));
}

export const ocrComputerStreamApp = new Hono<AppBindings>();

ocrComputerStreamApp.get('/', async (c) => {
  const auth = await authenticate(c);
  if (auth instanceof Response) return auth;

  const computerId = c.req.query('computerId') ?? '';
  const epoch = c.req.query('epoch') ?? '';
  const name = (c.req.query('name') ?? '').trim();
  if (!OCR_LINK_ID_RE.test(computerId)) return fail('VALIDATION', 'ID komputer tidak valid');
  if (!OCR_LINK_ID_RE.test(epoch)) return fail('VALIDATION', 'Epoch tidak valid');
  if (name === '' || name.length > NAME_MAX || hasControlChars(name)) {
    return fail('VALIDATION', 'Nama komputer tidak valid');
  }

  const opened = openComputerStream(c.env, auth.email, {
    computerId,
    name,
    epoch,
    expiresAt: auth.expiresAt,
  });
  if (!opened.ok) {
    return opened.reason === 'user-full'
      ? userFull()
      : fail('UNAVAILABLE', 'Server sedang penuh, coba lagi sebentar');
  }
  return opened.response;
});

export const ocrPhoneStreamApp = new Hono<AppBindings>();

ocrPhoneStreamApp.get('/', async (c) => {
  const auth = await authenticate(c);
  if (auth instanceof Response) return auth;

  const computerId = c.req.query('computerId') ?? '';
  if (!OCR_LINK_ID_RE.test(computerId)) return fail('VALIDATION', 'ID komputer tidak valid');
  const proof = c.req.header(OCR_LINK_PROOF_HEADER);
  const linkId = c.req.query('linkId');
  if (linkId !== undefined && !OCR_LINK_ID_RE.test(linkId)) {
    return fail('VALIDATION', 'ID sambungan tidak valid');
  }

  const opened = await openPhoneStream(c.env, auth.email, {
    computerId,
    proof,
    linkId,
    expiresAt: auth.expiresAt,
  });
  if (!opened.ok) {
    if (opened.reason === 'user-full') return userFull();
    return opened.reason === 'full'
      ? fail('UNAVAILABLE', 'Server sedang penuh, coba lagi sebentar')
      : fail('NOT_FOUND', 'Tujuan tidak ditemukan atau sedang offline');
  }
  return opened.response;
});
