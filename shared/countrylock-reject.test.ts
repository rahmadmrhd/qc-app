import { describe, expect, test } from 'bun:test';
import { isReservedFolderPath } from './countrylock-bundle';
import { CL_REJECT_PREFIX, clRejectContent, clRejectName } from './countrylock-reject';

const GROUPS: [string, string][] = [
  ['gambar', 'jpg jpeg png gif bmp webp svg ico tif tiff heic heif avif psd'],
  ['video', 'mp4 m4v mkv mov avi webm wmv flv 3gp mpg mpeg'],
  ['audio', 'mp3 wav ogg oga flac aac m4a wma opus mid midi amr'],
  ['dokumen', 'pdf doc docx xls xlsx ppt pptx odt ods odp rtf'],
  ['program komputer', 'exe msi dll apk dmg iso'],
  ['font', 'ttf otf woff woff2'],
];

describe('clRejectName', () => {
  test.each(GROUPS)(
    'menolak berkas %s menurut ekstensi, huruf besar/kecil sama saja',
    (group, list) => {
      for (const ext of list.split(' ')) {
        expect(clRejectName(`isi.${ext}`)).toBe(`berkas ${group} .${ext}`);
        expect(clRejectName(`ISI.${ext.toUpperCase()}`)).toBe(`berkas ${group} .${ext}`);
      }
    },
  );

  test.each(['Thumbs.db', 'desktop.ini', '.DS_Store', '._boot.cfg', '._'])(
    'menolak berkas sistem komputer %s',
    (name) => {
      expect(clRejectName(name)).toBe('berkas sistem komputer');
    },
  );

  test.each([
    'system.cfg.lap120',
    'XM.bin',
    'x.npk',
    'a.zip',
    'a.rar',
    'a.7z',
    'a.tar',
    'a.gz',
    'README',
    'png',
    'boot.rsc',
    'thumbs.db.cfg',
    '.profile',
  ])('menerima %s', (name) => {
    expect(clRejectName(name)).toBe('');
  });
});

const ascii = (text: string): number[] => Array.from(text, (char) => char.charCodeAt(0));

/** Kepala berkas 64 byte: `parts` = [posisi, byte]; sisanya nol kecuali `fill`. */
function head(parts: [number, number[]][], fill = 0x20): Uint8Array {
  const bytes = new Uint8Array(64).fill(fill);
  for (const [at, values] of parts) bytes.set(values, at);
  return bytes;
}

const ZIP = [0x50, 0x4b, 0x03, 0x04];

describe('clRejectContent', () => {
  test.each<[string, Uint8Array, string]>([
    ['PDF', head([[0, ascii('%PDF-1.7')]]), 'isinya PDF'],
    ['PNG', head([[0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]]]), 'isinya gambar'],
    ['JPEG', head([[0, [0xff, 0xd8, 0xff, 0xe0]]]), 'isinya gambar'],
    ['GIF87a', head([[0, ascii('GIF87a')]]), 'isinya gambar'],
    ['GIF89a', head([[0, ascii('GIF89a')]]), 'isinya gambar'],
    [
      'WEBP',
      head([
        [0, ascii('RIFF')],
        [8, ascii('WEBP')],
      ]),
      'isinya gambar',
    ],
    [
      'MP4',
      head([
        [0, [0x00, 0x00, 0x00, 0x20]],
        [4, ascii('ftypisom')],
      ]),
      'isinya video atau audio',
    ],
    ['Matroska', head([[0, [0x1a, 0x45, 0xdf, 0xa3]]]), 'isinya video atau audio'],
    [
      'AVI',
      head([
        [0, ascii('RIFF')],
        [8, ascii('AVI ')],
      ]),
      'isinya video atau audio',
    ],
    ['Ogg', head([[0, ascii('OggS')]]), 'isinya audio'],
    ['FLAC', head([[0, ascii('fLaC')]]), 'isinya audio'],
    [
      'WAVE',
      head([
        [0, ascii('RIFF')],
        [8, ascii('WAVE')],
      ]),
      'isinya audio',
    ],
    ['MP3 ID3v2.2', head([[0, [...ascii('ID3'), 2]]]), 'isinya audio'],
    ['MP3 ID3v2.4', head([[0, [...ascii('ID3'), 4]]]), 'isinya audio'],
    ['dokumen OLE2', head([[0, [0xd0, 0xcf, 0x11, 0xe0]]]), 'isinya dokumen kantor'],
    [
      'dokumen OOXML',
      head([
        [0, ZIP],
        [30, ascii('[Content_Types].xml')],
      ]),
      'isinya dokumen kantor',
    ],
    [
      'dokumen OpenDocument',
      head([
        [0, ZIP],
        [30, ascii('mimetype')],
      ]),
      'isinya dokumen kantor',
    ],
  ])('menolak isi %s', (_name, bytes, reason) => {
    expect(clRejectContent(bytes)).toBe(reason);
  });

  test.each<[string, Uint8Array]>([
    // "ftyp" di offset 4 pada teks biasa: bukan MP4 karena dua byte pertama bukan nol.
    ['teks "set ftype=1"', new TextEncoder().encode('set ftype=1\n')],
    [
      'ZIP biasa',
      head([
        [0, ZIP],
        [30, ascii('boot.cfg')],
      ]),
    ],
    ['teks berawalan ID3 tanpa nomor versi', new TextEncoder().encode('ID3 = 1\n')],
    ['teks berawalan BM', new TextEncoder().encode('BM=1\n')],
    ['berawalan MZ', head([[0, ascii('MZ')]])],
    ['teks berawalan RIFF', new TextEncoder().encode('RIFF = tidak\n')],
    ['teks berisi mimetype di offset 30 tanpa tanda ZIP', head([[30, ascii('mimetype')]])],
    ['kosong', new Uint8Array(0)],
    ['satu byte', new Uint8Array([0])],
  ])('menerima %s', (_name, bytes) => {
    expect(clRejectContent(bytes)).toBe('');
  });

  test('awalan pesan tetap', () => {
    expect(CL_REJECT_PREFIX).toBe('Berkas ditolak: ');
  });
});

describe('isReservedFolderPath', () => {
  test.each(['settings.json', 'Settings.JSON', 'settings.json/isi'])(
    '%s dilarang jadi folder',
    (path) => {
      expect(isReservedFolderPath(path)).toBe(true);
    },
  );

  test.each(['settings', 'a/settings.json', 'settings.json2', 'os'])('%s boleh', (path) => {
    expect(isReservedFolderPath(path)).toBe(false);
  });
});
