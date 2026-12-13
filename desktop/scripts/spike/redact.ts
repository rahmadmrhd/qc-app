// Penyamaran keluaran spike router jump (spek bundel §5.5-5.8, fase 4). Semua yang masuk laporan atau berkas
// mentah melewati fungsi di sini. Kata sandi router tak pernah ditulis: selain aturan nama field, nilai
// rahasia yang diketahui program (sandi masukan) dibuang dari teks apa pun lewat `secrets`.

export const MASKED = '<disamarkan>';

/** Nama field yang nilainya selalu disamarkan (tak peka huruf). */
const SECRET_KEY = /pass|secret|key|token|private/i;

/** Token base64 panjang (>= 40 karakter berurutan): kunci, sertifikat, hash, dan semacamnya. */
const LONG_BASE64 = /[A-Za-z0-9+/]{40,}={0,2}/g;

/** `password=abc`, `pass="x y"`, `secret: abc`, `private-key=...` di dalam teks bebas (skrip, perintah). */
const SECRET_ASSIGNMENT =
  /\b([\w-]*(?:pass|secret|token|key|psk)[\w-]*\s*[=:]\s*)("[^"]*"|'[^']*'|\S+)/gi;

export interface RedactOptions {
  /** Nilai rahasia persis (mis. sandi masukan) yang dibuang dari teks mana pun. Kosong diabaikan. */
  secrets?: readonly string[];
  /** String yang lebih panjang dari ini dipotong (bawaan 2000). */
  maxString?: number;
}

/** Jalur berkas (>= 3 garis miring dan tiap segmen pendek) bukan base64: segmen base64 rata-rata ~64 karakter. */
function looksLikePath(token: string): boolean {
  const segments = token.split('/');
  return segments.length >= 4 && segments.every((segment) => segment.length <= 30);
}

export function redactText(text: string, options: RedactOptions = {}): string {
  let out = text;
  for (const secret of options.secrets ?? []) {
    if (secret.length > 0) out = out.split(secret).join(MASKED);
  }
  out = out.replace(SECRET_ASSIGNMENT, (_all, head: string) => `${head}${MASKED}`);
  out = out.replace(LONG_BASE64, (token) => (looksLikePath(token) ? token : MASKED));
  const max = options.maxString ?? 2000;
  if (out.length > max) out = `${out.slice(0, max)}… (dipotong, ${out.length} karakter)`;
  return out;
}

export function redactValue(value: unknown, options: RedactOptions = {}): unknown {
  if (typeof value === 'string') return redactText(value, options);
  if (Array.isArray(value)) return value.map((item) => redactValue(item, options));
  if (value !== null && typeof value === 'object') {
    const result: Record<string, unknown> = {};
    for (const [key, inner] of Object.entries(value as Record<string, unknown>)) {
      // Data mentah paket MNDP (`hex`) bukan rahasia dan akan tersamar sebagai "base64" bila tak dikecualikan.
      if (key === 'hex' && typeof inner === 'string' && /^[0-9a-f]*$/.test(inner)) {
        result[key] = inner;
      } else {
        result[key] = SECRET_KEY.test(key) ? MASKED : redactValue(inner, options);
      }
    }
    return result;
  }
  return value;
}

/** Memperkecil contoh respons agar laporan tak membengkak: larik panjang dipotong, JSON panjang diringkas. */
export function shrinkSample(value: unknown, maxItems = 8, maxChars = 6000): unknown {
  const cut = (input: unknown): unknown => {
    if (Array.isArray(input)) {
      const head = input.slice(0, maxItems).map(cut);
      return input.length > maxItems ? [...head, `… ${input.length - maxItems} butir lagi`] : head;
    }
    if (input !== null && typeof input === 'object') {
      return Object.fromEntries(
        Object.entries(input as Record<string, unknown>).map(([k, v]) => [k, cut(v)]),
      );
    }
    return input;
  };
  const small = cut(value);
  const json = JSON.stringify(small);
  if (json !== undefined && json.length > maxChars) {
    return `${json.slice(0, maxChars)}… (dipotong, ${json.length} karakter)`;
  }
  return small;
}
