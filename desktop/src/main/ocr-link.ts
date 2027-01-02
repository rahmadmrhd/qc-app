import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import type { OcrLinkIdentityDto } from '@countrylock/bridge-contract';
import { hasControlChars } from '@countrylock/bridge-contract';
import type { Settings } from './settings';

export interface OcrLinkIdentityStore {
  identity(): OcrLinkIdentityDto;
  rotate(): void;
}

export function createOcrLinkIdentity(
  settings: { get(): Settings; set(next: Partial<Settings>): void },
  deps: { hostname?: () => string; randomId?: () => string } = {},
): OcrLinkIdentityStore {
  const getHost = deps.hostname ?? hostname;
  const newId = deps.randomId ?? randomUUID;
  const session = newId();

  const ensurePersisted = (): { computerId: string; epoch: string } => {
    const current = settings.get();
    const computerId = current.ocrComputerId ?? newId();
    const epoch = current.ocrEpoch ?? newId();
    if (current.ocrComputerId !== computerId || current.ocrEpoch !== epoch) {
      settings.set({ ocrComputerId: computerId, ocrEpoch: epoch });
    }
    return { computerId, epoch };
  };

  const safeName = (): string => {
    const raw = getHost().trim();
    const clean = [...raw]
      .filter((ch) => !hasControlChars(ch))
      .join('')
      .slice(0, 100)
      .trim();
    return clean === '' ? 'Komputer' : clean;
  };

  return {
    identity() {
      const { computerId, epoch } = ensurePersisted();
      return { computerId, name: safeName(), epoch, session };
    },
    rotate() {
      const { computerId } = ensurePersisted();
      settings.set({ ocrComputerId: computerId, ocrEpoch: newId() });
    },
  };
}
