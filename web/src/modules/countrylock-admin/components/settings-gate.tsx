import { SETTINGS_PATH } from '@shared/countrylock-bundle';
import { Alert, AlertDescription } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import { useStackNavigation } from '@/hooks/use-stack-navigation';

const MESSAGES = {
  missing: `${SETTINGS_PATH} belum ada. Isi dan simpan halaman Pengaturan dulu; setelah itu profil Merk dapat dikelola.`,
  legacy:
    'Pengaturan masih skema lama. Simpan halaman Pengaturan sekali untuk memakai skema baru; setelah itu profil Merk dapat dikelola.',
  broken: `${SETTINGS_PATH} di server tidak dapat dibaca. Buka halaman Pengaturan untuk rinciannya.`,
};

/** Halaman Profil tak dapat dipakai selama `settings.json` belum siap: arahkan ke Pengaturan. */
export function SettingsGate({ status }: { status: keyof typeof MESSAGES }) {
  const stack = useStackNavigation();
  return (
    <Alert color="info">
      <AlertDescription className="space-y-2">
        <p>{MESSAGES[status]}</p>
        <Button
          type="button"
          variant="outline"
          color="primary"
          onClick={() => stack.push({ to: '/countrylock/settings' })}
        >
          Buka Pengaturan
        </Button>
      </AlertDescription>
    </Alert>
  );
}
