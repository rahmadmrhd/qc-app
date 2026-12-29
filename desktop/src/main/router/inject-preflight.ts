// Pemeriksaan router tepat sebelum inject (spek mode router §2): sasarannya dari bundel aktif, keadaannya dari router.

import { isDirectTarget, modeGoalOf, type RouterMode } from '@countrylock/router';
import type { Brand } from '@countrylock/script-template';
import type { LoadedBundle } from '../bundle/bundle-session';
import type { ModeService } from './mode-service';
import type { ProbeRouterOptions } from './rest-client';

export interface InjectPreflightRequest {
  mode: RouterMode;
  /** Tak dikirim (UI lama) = profil pertama bercara inject `driver`, sama dengan `findProfile`. */
  brandId: string | undefined;
  driver?: Brand;
  /** `null` = batch Multi baru dimulai, belum ada perangkat. */
  ip: string | null;
}

export function createInjectPreflight(deps: {
  bundle(): LoadedBundle | null;
  optionsOf(bundle: LoadedBundle): ProbeRouterOptions;
  preflight: ModeService['preflight'];
}): (request: InjectPreflightRequest) => Promise<string | null> {
  return async ({ mode, brandId, driver = 'ubiquiti', ip }) => {
    const bundle = deps.bundle();
    const profile = bundle?.settings.profiles.find((entry) =>
      brandId === undefined ? entry.driver === driver : entry.brandId === brandId,
    );
    const goal = bundle && profile ? modeGoalOf(bundle.settings, profile.brandId, mode) : null;
    // Bundel, Merk, atau bridge yang tak ada dilaporkan pelaksana inject dengan pesannya sendiri.
    if (!bundle || goal === null) return null;
    const target = ip === null ? null : { ip, direct: isDirectTarget(bundle.settings, ip) };
    return deps.preflight(deps.optionsOf(bundle), goal, target);
  };
}
