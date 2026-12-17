import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, expect, test, vi } from 'vitest';
import { ReportPhotoGallery } from './report-photo-gallery';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', () => ({ api: apiMock }));
vi.mock('@/modules/files/queries', () => ({
  useFileUrl: (id: string) => ({ url: `/auth/${id}`, isLoading: false, isError: false }),
}));

beforeEach(() => {
  apiMock.mockReset();
});

test('galeri foto menampilkan foto global dan foto per unit berlabel Tipe · Serial serta menyinkronkan hapus', async () => {
  const onGlobalChange = vi.fn();
  const onRemoveUnit = vi.fn();
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });

  render(
    <QueryClientProvider client={client}>
      <ReportPhotoGallery
        reportPhotoIds={['g-1']}
        unitPhotos={[
          {
            key: 'u-1',
            serial: 'SN-1',
            itemLabel: 'Cisco C9200',
            photoIds: ['p-1'],
            editable: true,
          },
        ]}
        canEditGlobal
        onReportPhotoIdsChange={onGlobalChange}
        onRemoveUnitPhoto={onRemoveUnit}
      />
    </QueryClientProvider>,
  );

  expect(screen.getByText('Laporan')).toBeInTheDocument();
  expect(screen.getByText('Cisco C9200 · SN-1')).toBeInTheDocument();

  await userEvent.click(screen.getByRole('button', { name: 'Hapus foto Laporan' }));
  expect(onGlobalChange).toHaveBeenCalledWith([]);

  await userEvent.click(screen.getByRole('button', { name: 'Hapus foto Cisco C9200 · SN-1' }));
  expect(onRemoveUnit).toHaveBeenCalledWith('u-1', 'p-1');
});
