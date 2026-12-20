import type { SerialReportTimelineItemDto } from '@shared/contract';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { ReportTimelineAside } from './report-timeline-aside';

vi.mock('@/modules/files/queries', () => ({ useFileUrl: () => ({ url: null, isLoading: false }) }));

const item = (over: Partial<SerialReportTimelineItemDto>): SerialReportTimelineItemDto => ({
  id: 'x',
  kind: 'report',
  seq: 1,
  type: 'report_failure',
  occurredOn: '2026-11-13',
  createdAt: '2026-11-13T03:00:00.000Z',
  actorName: 'Budi',
  actorTeam: 'qc',
  message: '',
  changes: [],
  units: [],
  photoIds: [],
  proofPhotos: [],
  data: {},
  ...over,
});

const items = [
  item({ id: 'old', message: 'Pertama' }),
  item({
    id: 'new',
    type: 'note',
    message: 'Terakhir',
    changes: [{ field: 'note', from: 'a', to: 'b' }] as never,
  }),
];

test('terbaru di atas dengan badge Terbaru; entri tanpa rincian tanpa tombol', () => {
  render(<ReportTimelineAside items={items} />);
  const entries = screen.getAllByRole('listitem');
  expect(entries[0]).toHaveTextContent('Terakhir');
  expect(entries[0]).toHaveTextContent('Terbaru');
  expect(entries[1]).toHaveTextContent('Pertama');
  expect(entries[1]).not.toHaveTextContent('Terbaru');
  expect(screen.getAllByRole('button', { name: 'Lihat rincian' })).toHaveLength(1);
});

test('rincian dibuka dan ditutup di tempat', async () => {
  render(<ReportTimelineAside items={items} />);
  const btn = screen.getByRole('button', { name: 'Lihat rincian' });
  expect(btn).toHaveAttribute('aria-expanded', 'false');
  await userEvent.click(btn);
  expect(btn).toHaveAttribute('aria-expanded', 'true');
  expect(btn).toHaveTextContent('Sembunyikan rincian');
  expect(screen.getByRole('list', { name: 'Perubahan' })).toBeInTheDocument();
  await userEvent.click(btn);
  expect(screen.queryByRole('list', { name: 'Perubahan' })).toBeNull();
});
