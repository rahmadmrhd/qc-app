/**
 * Berkas yang tidak relevan bagi Country Lock (spek `2026-12-04-country-lock-profil-folder-design.md` §7.8), dikenali dari
 * nama dasar atau dari awal isinya. Daftar TOLAK, bukan daftar izin: berkas router sering berekstensi tak lazim
 * (`system.cfg.lap120`). Dipakai server (penjaga) dan web (daftar berkas ditolak).
 */

export const CL_REJECT_PREFIX = 'Berkas ditolak: ';

const REJECTED_EXTENSIONS: readonly (readonly [string, string])[] = [
  ['gambar', 'jpg jpeg png gif bmp webp svg ico tif tiff heic heif avif psd'],
  ['video', 'mp4 m4v mkv mov avi webm wmv flv 3gp mpg mpeg'],
  ['audio', 'mp3 wav ogg oga flac aac m4a wma opus mid midi amr'],
  ['dokumen', 'pdf doc docx xls xlsx ppt pptx odt ods odp rtf'],
  ['program komputer', 'exe msi dll apk dmg iso'],
  ['font', 'ttf otf woff woff2'],
];

const GROUP_OF_EXTENSION = new Map(
  REJECTED_EXTENSIONS.flatMap(([group, list]) => list.split(' ').map((ext) => [ext, group])),
);

const SYSTEM_FILE = /^(thumbs\.db|desktop\.ini|\.ds_store|\._.*)$/i;

/** Alasan nama dasar `name` ditolak, atau `''` bila diterima. */
export function clRejectName(name: string): string {
  if (SYSTEM_FILE.test(name)) return 'berkas sistem komputer';
  const dot = name.lastIndexOf('.');
  const ext = dot < 0 ? '' : name.slice(dot + 1).toLowerCase();
  const group = GROUP_OF_EXTENSION.get(ext);
  return group === undefined ? '' : `berkas ${group} .${ext}`;
}

/**
 * Alasan isi ditolak menurut tandanya, atau `''`. Cukup 64 byte pertama. Tanda dua byte (`BM`, `MZ`) sengaja tidak
 * dipakai: terlalu pendek sehingga teks biasa ikut tertolak.
 */
export function clRejectContent(head: Uint8Array): string {
  const has = (signature: readonly number[], at = 0): boolean =>
    signature.every((byte, index) => head[at + index] === byte);
  const text = (value: string, at = 0): boolean =>
    has(
      Array.from(value, (char) => char.charCodeAt(0)),
      at,
    );
  const riff = (kind: string): boolean => text('RIFF') && text(kind, 8);

  if (text('%PDF-')) return 'isinya PDF';
  if (
    has([0x89, 0x50, 0x4e, 0x47]) ||
    has([0xff, 0xd8, 0xff]) ||
    text('GIF87a') ||
    text('GIF89a') ||
    riff('WEBP')
  ) {
    return 'isinya gambar';
  }
  // MP4 diawali ukuran kotak (dua byte pertamanya nol); tanpa syarat itu teks seperti `set ftype=1` ikut tertolak.
  if ((has([0, 0]) && text('ftyp', 4)) || has([0x1a, 0x45, 0xdf, 0xa3]) || riff('AVI ')) {
    return 'isinya video atau audio';
  }
  if (
    text('OggS') ||
    text('fLaC') ||
    riff('WAVE') ||
    (text('ID3') && [2, 3, 4].includes(head[3] ?? 0))
  ) {
    return 'isinya audio';
  }
  const zip = has([0x50, 0x4b, 0x03, 0x04]);
  if (
    has([0xd0, 0xcf, 0x11, 0xe0]) ||
    (zip && (text('[Content_Types].xml', 30) || text('mimetype', 30)))
  ) {
    return 'isinya dokumen kantor';
  }
  return '';
}
