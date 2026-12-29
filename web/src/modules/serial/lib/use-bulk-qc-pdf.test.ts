import { PDFDocument } from 'pdf-lib';
import { expect, test, vi } from 'vitest';
import { api } from '@/lib/api';
import { mergeQcPdfs } from './use-bulk-qc-pdf';

vi.mock('@/lib/api', () => ({ api: vi.fn() }));

async function pdf(pages: number): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  for (let i = 0; i < pages; i++) doc.addPage();
  return doc.save();
}

test('menggabungkan semua halaman; yang gagal dilewati dan dilaporkan', async () => {
  const files: Record<string, Uint8Array> = { a: await pdf(2), b: await pdf(1) };
  vi.mocked(api).mockImplementation(async (_id, input) => {
    const bytes = files[(input as { id: string }).id];
    if (!bytes) throw new Error('hilang');
    return { bytes } as never;
  });
  const result = await mergeQcPdfs([
    { id: 'a', serial: 'SN-A' },
    { id: 'x', serial: 'SN-X' },
    { id: 'b', serial: 'SN-B' },
  ]);
  expect(result.merged).toBe(2);
  expect(result.failed).toEqual(['SN-X']);
  expect((await PDFDocument.load(result.bytes as Uint8Array)).getPageCount()).toBe(3);
});

test('semua gagal = tanpa berkas', async () => {
  vi.mocked(api).mockRejectedValue(new Error('hilang'));
  const result = await mergeQcPdfs([{ id: 'x', serial: 'SN-X' }]);
  expect(result.bytes).toBeNull();
});
