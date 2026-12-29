import { ArrowDown, CircleAlert, CircleCheck } from 'lucide-react';
import { useEffect, useState } from 'react';
import { startAppUpdateWatch, useAppUpdateState } from '@/app/app-update-store';
import { Button } from '@/components/ui/button';
import { AboutDialog } from './about-dialog';
import { updatePercent } from './app-update-progress';

/** Indikator header selama pembaruan desktop diunduh, siap dipasang, atau gagal; ditekan = dialog "Tentang aplikasi". */
export function AppUpdateChip() {
  const state = useAppUpdateState();
  const [open, setOpen] = useState(false);
  useEffect(() => {
    startAppUpdateWatch();
  }, []);

  let chip: { label: string; text: string; icon: typeof ArrowDown } | null = null;
  if (state.status === 'downloading') {
    const percent = updatePercent(state);
    const text = percent === undefined ? '' : `${percent}%`;
    chip = { label: `Mengunduh pembaruan ${text}`.trim(), text, icon: ArrowDown };
  } else if (state.status === 'ready') {
    chip = { label: 'Pembaruan siap dipasang', text: 'Siap dipasang', icon: CircleCheck };
  } else if (state.error) {
    chip = { label: state.error, text: 'Unduhan gagal', icon: CircleAlert };
  }

  return (
    <>
      {chip ? (
        <Button
          type="button"
          variant="ghost"
          color="primary"
          size="sm"
          aria-label={`${chip.label}. Tampilkan rincian`}
          onClick={() => setOpen(true)}
        >
          <chip.icon />
          {chip.text ? <span className="tabular-nums">{chip.text}</span> : null}
        </Button>
      ) : null}
      {open ? <AboutDialog onClose={() => setOpen(false)} /> : null}
    </>
  );
}
