import { describe, expect, test } from 'bun:test';
import { srpKeys, srpProof } from './srp';
import vectors from './vectors.json';

const bytes = (hex: string) => new Uint8Array(Buffer.from(hex, 'hex'));
const hex = (value: Uint8Array) => Buffer.from(value).toString('hex');

describe('EC-SRP5 sama dengan rujukan MarginResearch', () => {
  for (const vector of vectors.cases) {
    test(`sandi ${JSON.stringify(vector.password)}`, () => {
      const keys = srpKeys(bytes(vector.priv));
      expect(hex(keys.pub)).toBe(vector.pub);
      const proof = srpProof(
        keys,
        bytes(vector.serverKey),
        bytes(vector.salt),
        vector.user,
        vector.password,
      );
      expect(hex(proof)).toBe(vector.proof);
    });
  }

  const first = vectors.cases[0];
  if (!first) throw new Error('vectors.json kosong');
  const keys = srpKeys(bytes(first.priv));
  const proofFor = (serverKey: Uint8Array, user = first.user, salt = bytes(first.salt)) =>
    srpProof(keys, serverKey, salt, user, first.password);

  test('validator memakai nama polos, bukan nama berakhiran +cte', () => {
    expect(hex(proofFor(bytes(first.serverKey), `${first.user}+cte4098w512h`))).not.toBe(
      first.proof,
    );
  });

  test('kunci server bukan titik kurva = melempar', () => {
    expect(() => proofFor(bytes(vectors.notOnCurve))).toThrow('bukan titik kurva');
  });

  test('panjang masukan salah = melempar', () => {
    expect(() => proofFor(bytes(first.serverKey).subarray(1))).toThrow();
    expect(() => proofFor(bytes(first.serverKey), first.user, new Uint8Array(15))).toThrow();
    expect(() => srpKeys(new Uint8Array(31))).toThrow();
  });
});
