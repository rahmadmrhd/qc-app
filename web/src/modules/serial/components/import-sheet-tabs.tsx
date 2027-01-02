import { Select } from '@/components/select';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { type BookSettings, type BookTab, MONTH_OPTIONS } from '../lib/sheet-book';

/** Tab berkas di bawah tabel: ganti tampilan, ikut diimpor atau tidak, dan hari/bulan tab. */
export function ImportSheetTabs({
  tabs,
  active,
  onActive,
  settings,
  onSettings,
  problemsIn,
}: {
  tabs: readonly BookTab[];
  active: string;
  onActive: (tab: string) => void;
  settings: BookSettings;
  onSettings: (patch: Partial<BookSettings>) => void;
  problemsIn: (tab: string) => number;
}) {
  const { pattern } = settings;
  const tab = tabs.find((entry) => entry.name === active);
  return (
    <section aria-label="Tab" className="space-y-2">
      <ul className="flex flex-wrap gap-2">
        {tabs.map((entry) => {
          const problems = problemsIn(entry.name);
          return (
            <li key={entry.name} className="flex items-center gap-2 rounded-lg border bg-card px-2">
              <Checkbox
                aria-label={`Impor tab ${entry.name}`}
                checked={entry.checked}
                disabled={!entry.ready || entry.otherPeriod}
                onCheckedChange={(value) =>
                  onSettings({
                    toggled: { ...settings.toggled, [entry.name]: value === true },
                  })
                }
              />
              <Button
                type="button"
                variant="ghost"
                color={entry.name === active ? 'primary' : 'secondary'}
                size="sm"
                aria-pressed={entry.name === active}
                onClick={() => onActive(entry.name)}
              >
                <span className="break-all">{entry.name}</span>
                <span className="text-xs text-muted-foreground">
                  {entry.sheet.rows.length} baris
                </span>
                {problems > 0 ? (
                  <span className="text-xs text-destructive-text">{problems} masalah</span>
                ) : null}
              </Button>
            </li>
          );
        })}
      </ul>

      {tab && pattern !== 'single' ? (
        <div className="flex flex-wrap items-end gap-2">
          {pattern === 'yearly' ? (
            <div className="w-36">
              <Select
                id="serial-import-tab-month"
                label={`Bulan tab ${tab.name}`}
                hideLabel
                placeholder="Bulan"
                value={tab.month}
                onValueChange={(value) =>
                  onSettings({ tabMonths: { ...settings.tabMonths, [tab.name]: value } })
                }
                options={MONTH_OPTIONS}
              />
            </div>
          ) : null}
          <Input
            aria-label={`Hari tab ${tab.name}`}
            className="w-20"
            inputMode="numeric"
            maxLength={2}
            placeholder="Hari"
            value={tab.day}
            onChange={(event) =>
              onSettings({ tabDays: { ...settings.tabDays, [tab.name]: event.target.value } })
            }
          />
        </div>
      ) : null}

      {tabs
        .filter((entry) => !entry.ready || entry.otherPeriod)
        .map((entry) => (
          <p key={entry.name} className="text-xs text-warning-text">
            {entry.otherPeriod
              ? `Tab "${entry.name}" menyebut bulan atau tahun lain, jadi tidak ikut diimpor.`
              : `Nama tab "${entry.name}" tidak terbaca sebagai ${pattern === 'monthly' ? 'tanggal' : 'bulan'}, isi dulu agar ikut diimpor.`}
          </p>
        ))}
    </section>
  );
}
