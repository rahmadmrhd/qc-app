/**
 * Membuat `server/src/modules/serial/proof/font-atlas.json`: glyph Poppins Medium (OFL) untuk cap foto bukti QC, satu sel per
 * karakter. Dijalankan manual (`bun run scripts/make-stamp-font.ts`) hanya bila font atau ukurannya diganti; hasilnya
 * dikomit. Server sengaja tidak merender teks sendiri: `sharp` diam-diam memakai font sistem bila berkas font gagal
 * dibaca, dan image server (Alpine) tidak punya font.
 */
import { createRequire } from 'node:module';
import { join } from 'node:path';

const root = join(import.meta.dir, '..');
const webRequire = createRequire(join(root, 'web/package.json'));
const sharp = createRequire(join(root, 'server/package.json'))('sharp');
const fontkit = webRequire('@pdf-lib/fontkit');

const EM = 60;
const CELL_HEIGHT = 88;
const BASELINE = 57;
/** Ruang kiri-kanan sel agar bagian huruf yang menjorok keluar (mis. `j`) tidak terpotong. */
const MARGIN = 8;

const chars = [...Array.from({ length: 95 }, (_, i) => String.fromCharCode(32 + i)), '·', '…'];
const file = webRequire.resolve('@fontsource/poppins/files/poppins-latin-500-normal.woff2');
const font = fontkit.create(await Bun.file(file).bytes());
const k = EM / font.unitsPerEm;
const glyphs = chars.map((char) => font.glyphForCodePoint(char.codePointAt(0)));
const advances = glyphs.map((glyph) => Math.round(glyph.advanceWidth * k));
const cellWidth = Math.max(...advances) + 2 * MARGIN;
const paths = glyphs.map(
  (glyph, i) =>
    `<path transform="translate(${i * cellWidth + MARGIN},${BASELINE}) scale(${k},-${k})" d="${glyph.path.toSVG()}" fill="#fff"/>`,
);
const width = cellWidth * chars.length;
const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${CELL_HEIGHT}"><rect width="${width}" height="${CELL_HEIGHT}"/>${paths.join('')}</svg>`;
// Garis glyph (bukan <text>), jadi hasilnya tidak bergantung pada font yang terpasang di mesin.
const png = await sharp(Buffer.from(svg), { limitInputPixels: false })
  .ensureAlpha()
  .png({ compressionLevel: 9 })
  .toBuffer();
const atlas = {
  chars: chars.join(''),
  advances,
  cellWidth,
  cellHeight: CELL_HEIGHT,
  margin: MARGIN,
  png: png.toString('base64'),
};
const target = join(root, 'server/src/modules/serial/proof/font-atlas.json');
await Bun.write(target, `${JSON.stringify(atlas)}\n`);
console.log(
  `${target}: ${chars.length} glyph, sel ${cellWidth}x${CELL_HEIGHT}, ${png.length} byte`,
);
