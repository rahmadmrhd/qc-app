import { type Env, nowOf } from '@server/core/env';
import { appError } from '@server/core/errors';
import { limiterAddress } from '@server/http/proxy';
import type { RequestBindings } from '@server/http/security';
import type {
  OcrClaimInput,
  OcrClaimOutput,
  OcrCodeInput,
  OcrCodeOutput,
  OcrCommandInput,
  OcrComputerDto,
  OcrPublishInput,
  OcrReplyInput,
} from '@shared/contract';
import { OCR_LINK_CODE_RE, OCR_LINK_LIMITS } from '@shared/ocr-link';
import {
  consumeQrCode,
  type DeliverResult,
  issueQrCode,
  listOwnedComputers,
  normEmail,
  ocrLinkIdOf,
  resolveTargetComputer,
  sendCommandToComputer,
  sendReplyToPhone,
  sendSnapshotToPhone,
} from './hub';
import { signOcrProof } from './proof';

const NOT_FOUND_MESSAGE = 'Tujuan tidak ditemukan atau sedang offline';
const CLAIM_FAIL_LIMIT = 20;
const CLAIM_FAIL_WINDOW_MS = 10 * 60 * 1000;

function claimLimiterKey(env: Env): string {
  const ip = (env as Env & RequestBindings).clientIp ?? 'unknown';
  return `ocr-code:${limiterAddress(ip)}`;
}

async function isClaimBlocked(env: Env): Promise<boolean> {
  const row = await env.DB.prepare('SELECT count, window_start FROM rate_limits WHERE `key` = ?')
    .bind(claimLimiterKey(env))
    .first<{ count: number | string; window_start: number | string }>();
  if (!row) return false;
  const fresh = Number(row.window_start) >= nowOf(env) - CLAIM_FAIL_WINDOW_MS;
  return fresh && Number(row.count) >= CLAIM_FAIL_LIMIT;
}

async function recordClaimFailure(env: Env): Promise<void> {
  const now = nowOf(env);
  const cutoff = now - CLAIM_FAIL_WINDOW_MS;
  try {
    await env.DB.prepare(
      'INSERT INTO rate_limits (`key`, count, window_start) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE count = IF(window_start < ?, 1, count + 1), window_start = IF(window_start < ?, ?, window_start)',
    )
      .bind(claimLimiterKey(env), now, cutoff, cutoff, now)
      .run();
  } catch {
    // Pembatas best-effort.
  }
}

async function rejectClaim(env: Env): Promise<never> {
  if (await isClaimBlocked(env)) {
    throw Object.assign(appError('FORBIDDEN', 'Terlalu banyak percobaan, coba lagi nanti'), {
      status: 429,
    });
  }
  await recordClaimFailure(env);
  throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
}

function handleDeliver(result: DeliverResult): null {
  if (result === 'not-found') throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  if (result === 'rate-limited') {
    throw Object.assign(appError('FORBIDDEN', 'Terlalu banyak pesan per detik'), { status: 429 });
  }
  return null;
}

export function listOcrComputers(ownerEmail: string): OcrComputerDto[] {
  return listOwnedComputers(ownerEmail);
}

export async function createOcrCode(
  env: Env,
  ownerEmail: string,
  input: OcrCodeInput,
): Promise<OcrCodeOutput> {
  const issued = await issueQrCode(ownerEmail, input.computerId, nowOf(env));
  if (!issued) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return issued;
}

export async function claimOcrCode(
  env: Env,
  phoneEmail: string,
  input: OcrClaimInput,
): Promise<OcrClaimOutput> {
  if (!OCR_LINK_CODE_RE.test(input.code)) return rejectClaim(env);
  const now = nowOf(env);
  const claimed = await consumeQrCode(input.code, now);
  if (!claimed) return rejectClaim(env);
  const proof = await signOcrProof(
    env.SESSION_SECRET,
    {
      phoneEmail,
      ownerEmail: claimed.ownerEmail,
      computerId: claimed.computerId,
      epoch: claimed.epoch,
    },
    now + OCR_LINK_LIMITS.proofMs,
  );
  const linkId = ocrLinkIdOf(claimed.computerId, claimed.epoch);
  return { computerId: claimed.computerId, name: claimed.name, linkId, proof };
}

export function publishOcrSnapshot(env: Env, ownerEmail: string, input: OcrPublishInput): null {
  return handleDeliver(
    sendSnapshotToPhone(ownerEmail, input.computerId, input.snapshot, nowOf(env), input.seq),
  );
}

export function replyOcrCommand(env: Env, ownerEmail: string, input: OcrReplyInput): null {
  return handleDeliver(
    sendReplyToPhone(ownerEmail, input.computerId, input.commandId, input.result, nowOf(env)),
  );
}

export async function sendOcrCommand(
  env: Env,
  phoneEmail: string,
  input: OcrCommandInput,
): Promise<null> {
  const target = await resolveTargetComputer(env, phoneEmail, input.computerId, input.proof);
  // Sesudah "Putuskan", perintah tertunda ponsel akun sendiri tidak boleh masuk (beda akun: epoch ada di bukti).
  const stale =
    target?.ownerEmail === normEmail(phoneEmail) &&
    input.linkId !== undefined &&
    input.linkId !== ocrLinkIdOf(target.computerId, target.epoch);
  if (!target || stale) throw appError('NOT_FOUND', NOT_FOUND_MESSAGE);
  return handleDeliver(sendCommandToComputer(target, phoneEmail, input.command, nowOf(env)));
}
