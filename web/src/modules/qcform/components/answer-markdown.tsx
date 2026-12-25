import { cn } from '@/lib/utils';
import { MarkdownView } from '@/modules/markdown/markdown-view';

/**
 * Baris baru tunggal pada teks polos menjadi ganti baris Markdown (dua spasi di ujung), supaya jawaban yang ditulis
 * sebelum isian ini memakai editor tidak menyatu jadi satu baris. Baris daftar, kutipan, dan judul dibiarkan.
 */
export function plainBreaksToMarkdown(text: string): string {
  return text.replace(/([^\s\\])\r?\n(?=[^\s\-*+>#|\d`])/g, '$1  \n');
}

/** Jawaban Markdown isian Form QC untuk dibaca; baris baru tunggal pada jawaban lama tetap tampil. */
export function AnswerMarkdown({ source, className }: { source: string; className?: string }) {
  return (
    <MarkdownView
      source={plainBreaksToMarkdown(source)}
      className={cn('space-y-1.5 [&_p]:my-0', className)}
    />
  );
}
