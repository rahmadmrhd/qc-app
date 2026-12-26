/**
 * EC-SRP5 MikroTik (sisi klien), terjemahan TypeScript dari MarginResearch/mikrotik_authentication
 * (Apache-2.0): `src/elliptic_curves.py` dan `gen_confirmation_code` di `src/mactelnet.py`. Lihat NOTICE.
 */
import { createHash } from 'node:crypto';

export interface SrpKeys {
  priv: bigint;
  /** x Montgomery 32 byte BE + paritas y. */
  pub: Uint8Array;
}

/** `null` = titik tak hingga. Koordinat affine Weierstrass. */
type Point = { x: bigint; y: bigint } | null;

// Curve25519 dalam bentuk Weierstrass.
const P = (1n << 255n) - 19n;
const ORDER = (1n << 252n) + 0x14def9dea2f79cd65812631a5cf5d3edn;
const A = 0x2aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa984914a144n;
const MONT_A = 486662n;

const mod = (value: bigint, m = P) => ((value % m) + m) % m;

function power(base: bigint, exponent: bigint): bigint {
  let result = 1n;
  for (let b = mod(base), e = exponent; e > 0n; e >>= 1n, b = mod(b * b)) {
    if (e & 1n) result = mod(result * b);
  }
  return result;
}

const invert = (value: bigint) => power(value, P - 2n);

/** Geser x Montgomery ke x Weierstrass. */
const SHIFT = mod(MONT_A * invert(3n));

// Akar kuadrat untuk p = 5 (mod 8).
function squareRoot(value: bigint): bigint | null {
  let root = power(value, (P + 3n) / 8n);
  if (mod(root * root) !== value) root = mod(root * power(2n, (P - 1n) / 4n));
  return mod(root * root) === value ? root : null;
}

/** Titik dengan x Montgomery `x` dan paritas y `odd`, atau `null` bila x di luar kurva. */
function liftX(x: bigint, odd: boolean): Point {
  const m = mod(x);
  const y = squareRoot(mod(m * m * m + MONT_A * m * m + m));
  if (y === null || y === 0n) return null;
  return { x: mod(m + SHIFT), y: (y & 1n) === 1n ? (odd ? y : P - y) : odd ? P - y : y };
}

function add(p: Point, q: Point): Point {
  if (!p) return q;
  if (!q) return p;
  if (p.x === q.x && mod(p.y + q.y) === 0n) return null;
  const slope =
    p.x === q.x
      ? mod((3n * p.x * p.x + A) * invert(2n * p.y))
      : mod((q.y - p.y) * invert(q.x - p.x));
  const x = mod(slope * slope - p.x - q.x);
  return { x, y: mod(slope * (p.x - x) - p.y) };
}

// shortcut: tidak constant-time (rujukan juga tidak), cukup untuk login di kabel lokal; ganti bila
// kode ini pernah dipakai di sisi yang dapat diukur waktunya dari jauh.
function multiply(scalar: bigint, point: Point): Point {
  let result: Point = null;
  for (let k = scalar, base = point; k > 0n; k >>= 1n, base = add(base, base)) {
    if (k & 1n) result = add(result, base);
  }
  return result;
}

const sha256 = (...parts: Uint8Array[]) => {
  const hash = createHash('sha256');
  for (const part of parts) hash.update(part);
  return new Uint8Array(hash.digest());
};

const toBigInt = (bytes: Uint8Array) => BigInt(`0x${Buffer.from(bytes).toString('hex')}`);
const toBytes = (value: bigint) =>
  new Uint8Array(Buffer.from(value.toString(16).padStart(64, '0'), 'hex'));

/** x Montgomery 32 byte dari titik. */
function montgomeryX(point: Point): Uint8Array {
  if (!point) throw new Error('EC-SRP5: titik tak hingga');
  return toBytes(mod(point.x - SHIFT));
}

/** Titik validator: hash sampai jatuh di kurva. */
function redp1(input: Uint8Array, odd: boolean): Point {
  let seed = sha256(input);
  for (;;) {
    const point = liftX(toBigInt(sha256(seed)), odd);
    if (point) return point;
    seed = toBytes(toBigInt(seed) + 1n);
  }
}

function requireLength(bytes: Uint8Array, length: number, name: string): void {
  if (bytes.length !== length) throw new Error(`EC-SRP5: ${name} harus ${length} byte`);
}

const G = liftX(9n, false);

export function srpKeys(random: Uint8Array): SrpKeys {
  requireLength(random, 32, 'kunci privat');
  const priv = toBigInt(random);
  const point = multiply(priv, G);
  const x = montgomeryX(point);
  return { priv, pub: new Uint8Array([...x, Number((point?.y ?? 0n) & 1n)]) };
}

/** Bukti 32 byte untuk `user` polos (tanpa akhiran `+cte…`). */
export function srpProof(
  keys: SrpKeys,
  serverKey: Uint8Array,
  salt: Uint8Array,
  user: string,
  password: string,
): Uint8Array {
  requireLength(serverKey, 33, 'kunci server');
  requireLength(salt, 16, 'salt');
  const serverX = serverKey.subarray(0, 32);
  const server = liftX(toBigInt(serverX), serverKey[32] !== 0);
  if (!server) throw new Error('EC-SRP5: kunci server bukan titik kurva');

  const validator = sha256(salt, sha256(Buffer.from(`${user}:${password}`, 'utf8')));
  const gamma = redp1(montgomeryX(multiply(toBigInt(validator), G)), true);
  const hashed = sha256(keys.pub.subarray(0, 32), serverX);
  const scalar = mod(toBigInt(validator) * toBigInt(hashed) + keys.priv, ORDER);
  return sha256(hashed, montgomeryX(multiply(scalar, add(server, gamma))));
}

/** Operasi kurva untuk sisi server; hanya dipakai server MAC-Telnet palsu di tes. */
export const curve = { G, add, multiply, liftX, redp1, montgomeryX, sha256, toBigInt };
