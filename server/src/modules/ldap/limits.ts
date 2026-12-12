/**
 * Pembatas percobaan login LDAP di atas `rate_limits` (spek §7 butir 3). Hitungan ditambah SEBELUM bind dan dibaca
 * dalam transaksi yang sama, jadi kiriman serentak tidak melewati batas. Berbeda dari pembatas halaman publik
 * (`hitLimit`), galat basis data TIDAK ditelan: tanpa pencatatan tidak boleh ada percobaan password.
 */
import { createHash } from 'node:crypto';
import { normalizeEmail } from '@server/core/email';
import { type Env, nowOf } from '@server/core/env';
import { limiterAddress } from '@server/http/proxy';

const MINUTE = 60 * 1000;

interface Counter {
  key: string;
  limit: number;
  windowMs: number;
}

const loginHash = (login: string): string =>
  createHash('sha256').update(normalizeEmail(login)).digest('hex');

/**
 * Urutan penting: percobaan yang sudah diblokir pada satu penghitung tidak menambah penghitung sesudahnya, sehingga
 * satu alamat yang membombardir tidak menghabiskan jatah per email (yang akan mengunci korban dari semua alamat).
 */
function counters(env: Env, login: string, ip: string): Counter[] {
  const policy = env.LDAP?.policy;
  const hash = loginHash(login);
  const address = limiterAddress(ip);
  return [
    { key: `ldap-ei:${hash}:${address}`, limit: policy?.limitEmailIp ?? 0, windowMs: 15 * MINUTE },
    { key: `ldap-ip:${address}`, limit: policy?.limitIp ?? 0, windowMs: 10 * MINUTE },
    { key: `ldap-em:${hash}`, limit: policy?.limitEmail ?? 0, windowMs: 15 * MINUTE },
  ];
}

async function count(env: Env, counter: Counter): Promise<number> {
  const now = nowOf(env);
  const cutoff = now - counter.windowMs;
  const [, read] = await env.DB.batch([
    env.DB.prepare(
      'INSERT INTO rate_limits (`key`, count, window_start) VALUES (?, 1, ?) ON DUPLICATE KEY UPDATE count = IF(window_start < ?, 1, count + 1), window_start = IF(window_start < ?, ?, window_start)',
    ).bind(counter.key, now, cutoff, cutoff, now),
    env.DB.prepare('SELECT count FROM rate_limits WHERE `key` = ?').bind(counter.key),
  ]);
  const row = (read?.results ?? [])[0] as { count: number | string } | undefined;
  return Number(row?.count ?? 0);
}

/** Mencatat satu percobaan; `true` = sudah melewati batas dan tidak boleh diteruskan ke LDAP. */
export async function takeLoginAttempt(env: Env, login: string, ip: string): Promise<boolean> {
  for (const counter of counters(env, login, ip)) {
    if ((await count(env, counter)) > counter.limit) return true;
  }
  return false;
}

/** Mengembalikan jatah percobaan yang ternyata berhasil. Jendela yang sudah berganti tidak disentuh. */
export async function refundLoginAttempt(env: Env, login: string, ip: string): Promise<void> {
  const now = nowOf(env);
  await env.DB.batch(
    counters(env, login, ip).map((counter) =>
      env.DB.prepare(
        'UPDATE rate_limits SET count = count - 1 WHERE `key` = ? AND count > 0 AND window_start >= ?',
      ).bind(counter.key, now - counter.windowMs),
    ),
  );
}

/** Jalan darurat operator: membuka blokir satu email (dari semua alamat). Blokir per alamat IP habis sendiri. */
export async function clearLoginAttempts(env: Env, login: string): Promise<void> {
  const hash = loginHash(login);
  await env.DB.batch([
    env.DB.prepare('DELETE FROM rate_limits WHERE `key` = ?').bind(`ldap-em:${hash}`),
    env.DB.prepare('DELETE FROM rate_limits WHERE `key` LIKE ?').bind(`ldap-ei:${hash}:%`),
  ]);
}
