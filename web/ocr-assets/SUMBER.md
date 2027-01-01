# Sumber Aset Model OCR

Model PP-OCRv6 (format ONNX Runtime `.ort`) dan kamus karakter yang dipakai fitur **OCR Scan** di Country Lock.
Model disalin dari hasil uji lokal (`ocr-uji/m/`) dan sesuai katalog resmi `ppu-paddle-ocr@6.12.0` (`model-catalogue.js`).

Lisensi model: Apache-2.0 (lihat [`LICENSE`](./LICENSE)).

## Daftar Berkas

| Berkas | Ukuran (byte) | SHA-256 | URL asal (`ppu-paddle-ocr@6.12.0`) |
| --- | ---: | --- | --- |
| `PP-OCRv6_tiny_det.ort` | 1882568 | `2816e82d26a09d6af722492f80f3059d458377c084eca88f34d84ddf9b385580` | `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/detection/ort/PP-OCRv6_tiny_det.ort` |
| `PP-OCRv6_small_rec.ort` | 21290816 | `40bccd9fa3ae2d14d724bf9d020c8f0edfc801489477b92f7449162a538366df` | `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/recognition/ort/PP-OCRv6_small_rec.ort` |
| `ppocrv6_dict.txt` | 74948 | `41557512862dfe31970cf22407742b629725461dd84c0d8771bde9c87c2202c8` | `https://huggingface.co/snowfluke/ppu-paddle-ocr-models/resolve/main/recognition/ppocrv6_dict.txt` |

Total ukuran model dan kamus: 23248332 byte.

Aset disajikan dari asal sendiri (`/ocr/<OCR_ASSET_VERSION>/`) bersama berkas WASM dari paket `onnxruntime-web` saat build. Tidak ada unduhan dari Hugging Face atau CDN saat aplikasi berjalan.
