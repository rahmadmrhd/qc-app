// Pilihan mode inject di form panel kontrol (keputusan pemilik 2026-12-31): tampil hanya bila Tipe boleh inject paralel.

import { Cpu, Layers } from 'lucide-react';
import { Button } from '@/components/ui/button';

const OPTIONS = [
  { id: 'single', label: 'Tunggal', icon: <Cpu aria-hidden /> },
  { id: 'multi', label: 'Multi', icon: <Layers aria-hidden /> },
] as const;

export function ModeSwitch({
  mode,
  onModeChange,
  disabled,
}: {
  mode: 'single' | 'multi';
  onModeChange(mode: 'single' | 'multi'): void;
  /** Inject atau batch sedang berjalan. */
  disabled: boolean;
}) {
  return (
    <fieldset
      data-slot="workbench-mode-switch"
      disabled={disabled}
      className="m-0 min-w-0 border-0 p-0"
    >
      <legend className="mb-1.5 p-0 text-sm font-medium">Mode</legend>
      <div className="grid grid-cols-2 gap-1 rounded-lg border p-0.5">
        {OPTIONS.map((option) => {
          const pressed = mode === option.id;
          return (
            <Button
              key={option.id}
              type="button"
              size="sm"
              variant={pressed ? 'soft' : 'ghost'}
              color={pressed ? 'primary' : 'secondary'}
              aria-pressed={pressed}
              onClick={() => {
                if (!pressed) onModeChange(option.id);
              }}
            >
              {option.icon}
              {option.label}
            </Button>
          );
        })}
      </div>
    </fieldset>
  );
}
