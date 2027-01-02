import { encodeBytes } from '@server/core/base64url';
import { createLinkSigner } from '@server/core/signed-link';

/**
 * Kode QR sekali pakai (32 byte acak base64url = 43 karakter) dan bukti sambungan bertanda tangan
 * (`createLinkSigner('qc:ocr-link:v1')` atas `sha256(emailPonsel \n emailPemilik \n computerId \n epoch)` hex).
 * Tanpa tabel di basis data: tahan server restart selama `epoch` di komputer tidak diganti.
 */
const proofSigner = createLinkSigner('qc:ocr-link:v1');
const encoder = new TextEncoder();

export interface OcrProofClaim {
  phoneEmail: string;
  ownerEmail: string;
  computerId: string;
  epoch: string;
}

export function generateQrCode(): string {
  return encodeBytes(crypto.getRandomValues(new Uint8Array(32)));
}

export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', encoder.encode(text)));
  let out = '';
  for (const b of bytes) out += b.toString(16).padStart(2, '0');
  return out;
}

export function hashQrCode(code: string): Promise<string> {
  return sha256Hex(code);
}

function proofDigest(claim: OcrProofClaim): Promise<string> {
  const phone = claim.phoneEmail.trim().toLowerCase();
  const owner = claim.ownerEmail.trim().toLowerCase();
  return sha256Hex(`${phone}\n${owner}\n${claim.computerId}\n${claim.epoch}`);
}

function constantTimeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

export async function signOcrProof(
  secret: string,
  claim: OcrProofClaim,
  expiresAtMs: number,
): Promise<string> {
  const digest = await proofDigest(claim);
  return proofSigner.sign(secret, digest, expiresAtMs);
}

export async function verifyOcrProof(
  secret: string,
  proof: string,
  claim: OcrProofClaim,
  nowMs: number,
): Promise<boolean> {
  if (proof === '' || secret === '') return false;
  const verified = await proofSigner.verify(secret, proof, nowMs);
  if (!verified) return false;
  const expected = await proofDigest(claim);
  return constantTimeEqual(verified.id, expected);
}
