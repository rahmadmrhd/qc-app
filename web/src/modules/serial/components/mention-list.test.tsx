import { filterMentionCandidates, splitTextWithMentions } from '@shared/serial-mentions';
import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createRef } from 'react';
import { expect, test, vi } from 'vitest';
import { MarkdownView } from '@/modules/markdown/markdown-view';
import { MentionList, type MentionListHandle } from './mention-list';

test('filterMentionCandidates mencocokkan SN1, SN2, dan Item dengan atau tanpa spasi', () => {
  const candidates = [
    { serial: 'SN-100', serial2: 'MAC-200', itemLabel: 'MikroTik RB750Gr3' },
    { serial: 'SN-300', itemLabel: 'Ubiquiti LiteBeam' },
  ];
  expect(filterMentionCandidates(candidates, 'mac2')).toHaveLength(1);
  expect(filterMentionCandidates(candidates, 'rb 750')).toHaveLength(1);
  expect(filterMentionCandidates(candidates, 'litebeam')).toHaveLength(1);
});

test('MentionList mendukung klik dan navigasi papan ketik ArrowDown + Enter', async () => {
  const ref = createRef<MentionListHandle>();
  const command = vi.fn();
  const items = [
    { serial: 'SN-1', itemLabel: 'Cisco' },
    { serial: 'SN-2', serial2: 'PAIR-2', itemLabel: 'Aruba' },
  ];
  render(<MentionList ref={ref} items={items} command={command} />);

  act(() => {
    ref.current?.onKeyDown({
      event: new KeyboardEvent('keydown', { key: 'ArrowDown' }),
    } as never);
  });
  let handled: boolean | undefined;
  act(() => {
    handled = ref.current?.onKeyDown({
      event: new KeyboardEvent('keydown', { key: 'Enter' }),
    } as never);
  });
  expect(handled).toBe(true);
  expect(command).toHaveBeenCalledWith(items[1]);

  await userEvent.click(screen.getByRole('option', { name: /SN-1/ }));
  expect(command).toHaveBeenCalledWith(items[0]);
});

test('splitTextWithMentions & MarkdownView merender @mention valid sebagai tombol klik tanpa memecah inline code', async () => {
  const valid = new Set(['SN-1']);
  expect(splitTextWithMentions('Cek @SN-1 dan @UNKNOWN', valid)).toEqual([
    { kind: 'text', value: 'Cek ' },
    { kind: 'mention', value: '@SN-1', serial: 'SN-1' },
    { kind: 'text', value: ' dan @UNKNOWN' },
  ]);

  const onClick = vi.fn();
  render(
    <MarkdownView
      source={'Periksa @SN-1 namun abaikan `@SN-1`'}
      mentions={{ serials: valid, onMentionClick: onClick }}
    />,
  );
  const btns = screen.getAllByRole('button', { name: '@SN-1' });
  expect(btns).toHaveLength(1);
  const firstBtn = btns[0];
  expect(firstBtn).toBeDefined();
  if (firstBtn) await userEvent.click(firstBtn);
  expect(onClick).toHaveBeenCalledWith('SN-1');
});
