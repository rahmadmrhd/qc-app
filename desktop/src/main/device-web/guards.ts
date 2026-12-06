// Penjaga penampil web perangkat: fungsi murni yang memutuskan apa yang boleh dimuat atau dipercaya. Halaman perangkat
// tidak dipercaya, jadi satu-satunya tempat perbandingan host ada di sini (electron-view.ts hanya memanggilnya).

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** Navigasi bingkai (termasuk pengalihan) hanya ke host yang sedang dilihat, lewat http atau https. */
export function navigationAllowed(url: string, host: string): boolean {
  const parsed = parse(url);
  if (parsed === null) return false;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return false;
  return parsed.hostname === host;
}

/**
 * Permintaan sumber daya (gambar, skrip, XHR, WebSocket, ...): host yang sama (http, https, ws, wss; UI perangkat memakai
 * WebSocket), ditambah `data:`, `blob:`, `about:blank`, dan `about:srcdoc`, yang tak menyentuh jaringan. Host lain ditolak
 * apa pun skemanya.
 */
export function requestAllowed(url: string, host: string): boolean {
  if (url === 'about:blank' || url === 'about:srcdoc') return true;
  const parsed = parse(url);
  if (parsed === null) return false;
  if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') return true;
  if (parsed.protocol === 'ws:' || parsed.protocol === 'wss:') return parsed.hostname === host;
  return navigationAllowed(url, host);
}

/**
 * Sertifikat perangkat biasanya ditandatangani sendiri: diterima hanya untuk host yang sedang dilihat (kesamaan persis),
 * selain itu verifikasi bawaan berlaku.
 */
export function certAccepted(hostname: string, host: string): boolean {
  return hostname === host;
}
