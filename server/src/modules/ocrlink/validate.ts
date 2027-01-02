import { appError } from '@server/core/errors';
import { readObject } from '@server/core/validate';
import type {
  OcrClaimInput,
  OcrCodeInput,
  OcrCommandInput,
  OcrPublishInput,
  OcrReplyInput,
} from '@shared/contract';
import {
  OCR_LINK_ID_RE,
  OCR_LINK_LIMITS,
  OCR_LINK_REPLY_RESULTS,
  parseOcrCommand,
  parseOcrSnapshot,
  utf8ByteLength,
} from '@shared/ocr-link';

const PROOF_MAX_LENGTH = 300;
const CODE_INPUT_MAX_LENGTH = 200;

function assertMessageBytes(raw: unknown): void {
  let encoded: string;
  try {
    encoded = JSON.stringify(raw ?? null);
  } catch {
    throw appError('VALIDATION', 'Input tidak valid');
  }
  if (utf8ByteLength(encoded) > OCR_LINK_LIMITS.messageBytes) {
    throw Object.assign(appError('VALIDATION', 'Ukuran pesan melebihi 64 KB'), { status: 413 });
  }
}

export function validateOcrCodeInput(raw: unknown): OcrCodeInput {
  const reader = readObject(raw);
  const computerId = reader.str('computerId', { required: true, max: 64 });
  if (computerId !== '' && !OCR_LINK_ID_RE.test(computerId)) {
    reader.fail('computerId', 'ID komputer tidak valid');
  }
  reader.done();
  return { computerId };
}

export function validateOcrClaimInput(raw: unknown): OcrClaimInput {
  const reader = readObject(raw);
  const code = reader.str('code', { required: true, max: CODE_INPUT_MAX_LENGTH });
  reader.done();
  return { code };
}

export function validateOcrPublishInput(raw: unknown): OcrPublishInput {
  assertMessageBytes(raw);
  const reader = readObject(raw);
  const computerId = reader.str('computerId', { required: true, max: 64 });
  if (computerId !== '' && !OCR_LINK_ID_RE.test(computerId)) {
    reader.fail('computerId', 'ID komputer tidak valid');
  }
  const snapshot = parseOcrSnapshot(reader.raw('snapshot'));
  if (snapshot === null) {
    reader.fail('snapshot', 'Potret antrean tidak valid');
  }
  const seq = reader.raw('seq');
  if (seq !== undefined && !Number.isSafeInteger(seq))
    reader.fail('seq', 'Nomor potret tidak valid');
  reader.done();
  if (snapshot === null) throw new Error('unreachable');
  return { computerId, snapshot, ...(seq !== undefined && { seq: seq as number }) };
}

export function validateOcrReplyInput(raw: unknown): OcrReplyInput {
  const reader = readObject(raw);
  const computerId = reader.str('computerId', { required: true, max: 64 });
  if (computerId !== '' && !OCR_LINK_ID_RE.test(computerId)) {
    reader.fail('computerId', 'ID komputer tidak valid');
  }
  const commandId = reader.str('commandId', { required: true, max: 64 });
  if (commandId !== '' && !OCR_LINK_ID_RE.test(commandId)) {
    reader.fail('commandId', 'ID perintah tidak valid');
  }
  const result = reader.oneOf('result', OCR_LINK_REPLY_RESULTS);
  reader.done();
  return { computerId, commandId, result };
}

export function validateOcrCommandInput(raw: unknown): OcrCommandInput {
  assertMessageBytes(raw);
  const reader = readObject(raw);
  const computerId = reader.str('computerId', { required: true, max: 64 });
  if (computerId !== '' && !OCR_LINK_ID_RE.test(computerId)) {
    reader.fail('computerId', 'ID komputer tidak valid');
  }
  const rawProof = reader.raw('proof');
  let proof: string | undefined;
  if (rawProof !== undefined) {
    if (typeof rawProof !== 'string' || rawProof.length > PROOF_MAX_LENGTH) {
      reader.fail('proof', 'Bukti tidak valid');
    } else {
      proof = rawProof;
    }
  }
  const rawLinkId = reader.raw('linkId');
  let linkId: string | undefined;
  if (rawLinkId !== undefined) {
    if (typeof rawLinkId !== 'string' || !OCR_LINK_ID_RE.test(rawLinkId)) {
      reader.fail('linkId', 'ID sambungan tidak valid');
    } else {
      linkId = rawLinkId;
    }
  }
  const command = parseOcrCommand(reader.raw('command'));
  if (command === null) {
    reader.fail('command', 'Perintah tidak valid');
  }
  reader.done();
  if (command === null) throw new Error('unreachable');
  return {
    computerId,
    ...(proof !== undefined && { proof }),
    ...(linkId !== undefined && { linkId }),
    command,
  };
}
