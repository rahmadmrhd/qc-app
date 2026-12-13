import type { Net } from './types';

/** Uji TCP singkat (tanpa handshake protokol): "ada yang mendengarkan di host:port?" */
export function realNet(): Net {
  return {
    async canConnect(host, port, timeoutMs) {
      try {
        const socket = await Promise.race([
          Bun.connect({ hostname: host, port, socket: { data() {}, error() {} } }),
          new Promise<never>((_, reject) =>
            setTimeout(() => reject(new Error('timeout')), timeoutMs),
          ),
        ]);
        socket.end();
        return true;
      } catch {
        return false;
      }
    },
  };
}
