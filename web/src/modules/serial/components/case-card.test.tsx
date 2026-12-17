import type { SerialCaseDto, SerialEventDto } from '@shared/contract';
import { screen } from '@testing-library/react';
import { expect, test } from 'vitest';
import { renderInRouter } from '@/test/render-in-router';
import { CaseCard } from './case-card';

function makeEvent(over: Partial<SerialEventDto> = {}): SerialEventDto {
  return {
    id: 'e-1',
    seq: 1,
    caseId: 'case-1',
    type: 'report_failure',
    occurredOn: '2026-12-16',
    createdAt: '2026-12-16T02:00:00.000Z',
    actorName: 'Budi',
    actorTeam: 'qc',
    message: 'Rusak saat pengujian',
    changes: [],
    data: {},
    proofPhotos: [],
    ...over,
  } as SerialEventDto;
}

function makeCase(over: Partial<SerialCaseDto> = {}): SerialCaseDto {
  return {
    id: 'case-1',
    number: 'LP/BU1/2612-0001#1',
    openedOn: '2026-12-16',
    closedOn: null,
    outcome: null,
    ...over,
  };
}

test('CaseCard menautkan ke reportId laporan induk bila tersedia dan fallback ke id kasus lama', async () => {
  const withParent = await renderInRouter(
    <ul>
      <CaseCard
        caseInfo={makeCase({ id: 'case-child', reportId: 'report-parent' })}
        events={[makeEvent()]}
        serialStatus="broken"
      />
    </ul>,
  );
  const linkParent = screen.getByRole('link', { name: 'Buka laporan LP/BU1/2612-0001#1' });
  expect(linkParent).toHaveAttribute('href', '/serial/reports/report-parent');
  expect(screen.getByText(/Masih terbuka · status Serial kini:/)).toBeInTheDocument();
  withParent.unmount();

  await renderInRouter(
    <ul>
      <CaseCard
        caseInfo={makeCase({ id: 'case-legacy', number: 'LP-20261216-001' })}
        events={[makeEvent()]}
        serialStatus="broken"
      />
    </ul>,
  );
  expect(screen.getByRole('link', { name: 'Buka laporan LP-20261216-001' })).toHaveAttribute(
    'href',
    '/serial/reports/case-legacy',
  );
});

test('CaseCard menampilkan status Dikeluarkan dan alasan bila removedAt terisi', async () => {
  await renderInRouter(
    <ul>
      <CaseCard
        caseInfo={makeCase({
          reportId: 'report-parent',
          removedAt: '2026-12-17T08:00:00.000Z',
          removedReason: 'Salah pindai unit',
        })}
        events={[makeEvent()]}
        serialStatus="good"
        eventCount={2}
      />
    </ul>,
  );
  expect(screen.getByText('Dikeluarkan')).toBeInTheDocument();
  expect(
    screen.getByText(/Dikeluarkan 17 Des 2026.*Alasan: Salah pindai unit/),
  ).toBeInTheDocument();
  expect(screen.queryByText(/Masih terbuka/)).toBeNull();
  expect(screen.getByText('2 kejadian')).toBeInTheDocument();
});
