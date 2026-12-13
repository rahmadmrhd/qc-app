import { type ClSettings, parseSettingsFile, readRouterNetwork } from '@shared/countrylock-bundle';

/** `settings.json` di server: skema 2 (siap pakai), skema 1 yang belum terupgrade, atau tak terbaca. */
export type ServerSettings =
  | { kind: 'ok'; settings: ClSettings }
  | { kind: 'legacy'; settings: ClSettings }
  | { kind: 'bad'; reason: string };

function isSchema1(text: string): boolean {
  try {
    return (JSON.parse(text) as { schema?: unknown }).schema === 1;
  } catch {
    return false;
  }
}

export function readServerSettings(text: string): ServerSettings {
  const parsed = parseSettingsFile(text);
  if (parsed.ok) return { kind: 'ok', settings: parsed.settings };
  if (isSchema1(text)) {
    // Skema lama: router dan jaringan dipakai ulang, profil Merk dimulai kosong; tak ditulis sampai admin menekan Simpan.
    const network = readRouterNetwork(text);
    if (network !== null) {
      return {
        kind: 'legacy',
        settings: {
          schema: 3,
          ...network,
          routerDesired: { bridges: [], addresses: [], dhcpServers: [], dhcpNetworks: [] },
          profiles: [],
        },
      };
    }
  }
  return { kind: 'bad', reason: parsed.error };
}
