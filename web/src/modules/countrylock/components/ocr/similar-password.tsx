// Render teks password dengan karakter rawan tertukar (`0/O`, `1/I/l`, dst.) bergaris bawah `text-warning-text`.

import type { Charset } from '@countrylock/ocr/label-format';
import { isSimilarChar } from '@countrylock/ocr/similar';

export function SimilarPassword({ password, charset }: { password: string; charset: Charset }) {
  return (
    <>
      {Array.from(password).map((ch, idx) =>
        isSimilarChar(ch, charset) ? (
          <span
            // biome-ignore lint/suspicious/noArrayIndexKey: urutan karakter satu password tetap
            key={idx}
            className="text-warning-text underline decoration-warning-text"
          >
            {ch}
          </span>
        ) : (
          ch
        ),
      )}
    </>
  );
}
