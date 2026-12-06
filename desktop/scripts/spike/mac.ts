// Normalisasi MAC dan pencarian port komputer di tabel host bridge router.

/** `AA-BB-CC-DD-EE-FF`, `aa:bb:cc:dd:ee:ff`, `aabb.ccdd.eeff`, atau `aabbccddeeff` -> `AABBCCDDEEFF`; selain itu undefined. */
export function normalizeMac(mac: unknown): string | undefined {
  if (typeof mac !== 'string') return undefined;
  const bare = mac.trim().replace(/[-:.]/g, '').toUpperCase();
  return /^[0-9A-F]{12}$/.test(bare) ? bare : undefined;
}

export interface BridgeHostRow {
  mac?: string;
  onInterface?: string;
  bridge?: string;
  local?: string;
}

export function toHostRows(rows: unknown): BridgeHostRow[] {
  if (!Array.isArray(rows)) return [];
  return rows.map((row) => {
    const r = (row ?? {}) as Record<string, unknown>;
    const str = (key: string): string | undefined =>
      typeof r[key] === 'string' ? (r[key] as string) : undefined;
    return {
      mac: str('mac-address'),
      onInterface: str('on-interface'),
      bridge: str('bridge'),
      local: str('local'),
    };
  });
}

export interface PortDetection {
  found: boolean;
  onInterface?: string;
  bridge?: string;
  /** Bila tak ditemukan: daftar host yang terlihat (untuk dicocokkan manual). */
  hosts?: BridgeHostRow[];
}

export function detectComputerPort(rows: unknown, computerMac: string): PortDetection {
  const wanted = normalizeMac(computerMac);
  const hosts = toHostRows(rows);
  const hit = wanted ? hosts.find((h) => normalizeMac(h.mac) === wanted) : undefined;
  if (hit) return { found: true, onInterface: hit.onInterface, bridge: hit.bridge };
  return { found: false, hosts };
}

export function arpMatches(rows: unknown, computerMac: string): Record<string, unknown>[] {
  const wanted = normalizeMac(computerMac);
  if (!wanted || !Array.isArray(rows)) return [];
  return rows.filter(
    (r): r is Record<string, unknown> =>
      r !== null &&
      typeof r === 'object' &&
      normalizeMac((r as Record<string, unknown>)['mac-address']) === wanted,
  );
}
