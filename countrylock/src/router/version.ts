// Versi RouterOS: pembacaan nomor mayor dari teks versi (`"7.22.2 (stable)"`).

/** Nomor mayor dari teks versi; tak terbaca = `null`. */
export function routerMajor(version: string): number | null {
  const match = /^(\d+)(?=\.|\s|$)/.exec(version.trim());
  if (match === null) return null;
  return Number(match[1]);
}
