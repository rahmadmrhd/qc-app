// Konstanta aset model OCR dan tipe hasil pembacaan. Murni: tanpa node:* atau DOM.

export const OCR_ASSET_VERSION = '1-ort1.31.1';
export const OCR_BASE_PATH = `/ocr/${OCR_ASSET_VERSION}/`;

export const OCR_FILES = {
  detection: 'PP-OCRv6_tiny_det.ort',
  recognition: 'PP-OCRv6_small_rec.ort',
  dictionary: 'ppocrv6_dict.txt',
} as const;

export const OCR_RUNTIME_FILES = {
  wasm: 'ort-wasm-simd-threaded.wasm',
  mjs: 'ort-wasm-simd-threaded.mjs',
} as const;

export interface OcrWord {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
  confidence: number;
}
