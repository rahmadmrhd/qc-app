import { describe, expect, test } from 'bun:test';
import { OCR_LINK_CODE_RE, OCR_LINK_LIMITS } from '@shared/ocr-link';
import { generateQrCode, hashQrCode, signOcrProof, verifyOcrProof } from './proof';

const SECRET = 'rahasia-uji-ocr-link-0123456789abcdef';
const BASE_TIME = Date.parse('2027-01-02T08:00:00.000Z');

describe('kode QR OCR link', () => {
  test('32 byte acak base64url (43 karakter) dan unik', () => {
    const a = generateQrCode();
    const b = generateQrCode();
    expect(a).toMatch(OCR_LINK_CODE_RE);
    expect(b).toMatch(OCR_LINK_CODE_RE);
    expect(a).not.toBe(b);
  });

  test('hashQrCode menghasilkan sha256 heksadesimal 64 karakter', async () => {
    const code = generateQrCode();
    const digest = await hashQrCode(code);
    expect(digest).toMatch(/^[0-9a-f]{64}$/);
    expect(await hashQrCode(code)).toBe(digest);
  });
});

describe('bukti sambungan OCR link', () => {
  const claim = {
    phoneEmail: 'ponsel@gmail.com',
    ownerEmail: 'meja@gmail.com',
    computerId: 'comp-1',
    epoch: 'ep-1',
  };

  test('sah untuk pasangan akun, komputer, dan epoch yang sama sebelum kedaluwarsa', async () => {
    const proof = await signOcrProof(SECRET, claim, BASE_TIME + OCR_LINK_LIMITS.proofMs);
    expect(await verifyOcrProof(SECRET, proof, claim, BASE_TIME)).toBe(true);
    expect(await verifyOcrProof(SECRET, proof, claim, BASE_TIME + OCR_LINK_LIMITS.proofMs)).toBe(
      true,
    );
  });

  test('huruf besar email dianggap sama', async () => {
    const proof = await signOcrProof(SECRET, claim, BASE_TIME + OCR_LINK_LIMITS.proofMs);
    expect(
      await verifyOcrProof(
        SECRET,
        proof,
        { ...claim, phoneEmail: 'Ponsel@Gmail.com', ownerEmail: 'MEJA@GMAIL.COM' },
        BASE_TIME,
      ),
    ).toBe(true);
  });

  test('ditolak bila akun ponsel, pemilik, computerId, epoch, secret berbeda, atau kedaluwarsa', async () => {
    const proof = await signOcrProof(SECRET, claim, BASE_TIME + OCR_LINK_LIMITS.proofMs);
    expect(
      await verifyOcrProof(SECRET, proof, { ...claim, phoneEmail: 'lain@gmail.com' }, BASE_TIME),
    ).toBe(false);
    expect(
      await verifyOcrProof(SECRET, proof, { ...claim, ownerEmail: 'lain@gmail.com' }, BASE_TIME),
    ).toBe(false);
    expect(await verifyOcrProof(SECRET, proof, { ...claim, computerId: 'comp-2' }, BASE_TIME)).toBe(
      false,
    );
    expect(await verifyOcrProof(SECRET, proof, { ...claim, epoch: 'ep-2' }, BASE_TIME)).toBe(false);
    expect(await verifyOcrProof('secret-lain', proof, claim, BASE_TIME)).toBe(false);
    expect(
      await verifyOcrProof(SECRET, proof, claim, BASE_TIME + OCR_LINK_LIMITS.proofMs + 1000),
    ).toBe(false);
    expect(await verifyOcrProof(SECRET, '', claim, BASE_TIME)).toBe(false);
    expect(await verifyOcrProof(SECRET, 'bukan-bukti', claim, BASE_TIME)).toBe(false);
  });
});
