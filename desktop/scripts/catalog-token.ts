// Membaca token katalog dari env build (`CATALOG_TOKEN`). Aturan sama dengan server (`DESKTOP_CATALOG_TOKEN`: minimal
// 32 karakter); karakter dibatasi agar aman di header HTTP. Kosong/tidak sah = `null` (katalog dan sinkron bundel
// Country Lock dinonaktifkan) pada build biasa; pada build RILIS (`required`, `--require-catalog-token`) itu galat, karena
// bundel Country Lock kini datang dari server dengan token ini (tanpa token installer tak punya pengaturan, firmware, maupun
// skrip). Nilai tidak pernah dicetak.

export const CATALOG_TOKEN_MIN_LENGTH = 32;
const TOKEN_PATTERN = /^[A-Za-z0-9._~+/=-]{32,512}$/;

export interface ResolvedCatalogToken {
  token: string | null;
  /** Alasan token tidak dipakai (tanpa nilai token), untuk log build. */
  problem: string | null;
}

export function resolveCatalogToken(
  env: Readonly<Record<string, string | undefined>>,
  required = false,
): ResolvedCatalogToken {
  const raw = env.CATALOG_TOKEN?.trim() ?? '';
  if (raw === '') {
    if (required) {
      throw new Error(
        'CATALOG_TOKEN wajib untuk build rilis (bundel Country Lock diunduh dari server dengan token ini)',
      );
    }
    return { token: null, problem: null };
  }
  if (!TOKEN_PATTERN.test(raw)) {
    if (required) {
      throw new Error(
        `CATALOG_TOKEN tidak sah: minimal ${CATALOG_TOKEN_MIN_LENGTH} karakter dan hanya huruf, angka, atau . _ ~ + / = -`,
      );
    }
    return {
      token: null,
      problem: `CATALOG_TOKEN diabaikan: minimal ${CATALOG_TOKEN_MIN_LENGTH} karakter dan hanya huruf, angka, atau . _ ~ + / = -`,
    };
  }
  return { token: raw, problem: null };
}
