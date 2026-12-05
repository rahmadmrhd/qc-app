// Proksi TCP untuk tes (bukan produk): meneruskan dua arah sampai "dibekukan", lalu meniru perangkat
// yang diam tanpa menutup sambungan (daya dicabut, kabel lepas). Sambungan klien hanya dapat
// diketahui mati lewat keepalive-nya sendiri.

import { connect, createServer, type Socket } from 'node:net';

export interface FreezeProxy {
  port: number;
  /** Berhenti meneruskan data dan penutupan di kedua arah; soket tidak ditutup. */
  freeze(): void;
  /** Memutus semua sambungan dan menutup proksi; aman dipanggil lebih dari sekali. */
  close(): Promise<void>;
}

export function startFreezeProxy(targetPort: number): Promise<FreezeProxy> {
  let frozen = false;
  const sockets = new Set<Socket>();

  const relay = (from: Socket, to: Socket): void => {
    sockets.add(from);
    from.on('error', () => {});
    // Selagi beku, data dibuang (bukan `pause()`: yang tertahan tidak boleh tiba belakangan).
    from.on('data', (chunk) => {
      if (!frozen) to.write(chunk);
    });
    from.on('end', () => {
      if (!frozen) to.end();
    });
    from.on('close', () => {
      sockets.delete(from);
      if (!frozen) to.destroy();
    });
  };

  const server = createServer((client) => {
    const device = connect(targetPort, '127.0.0.1');
    relay(client, device);
    relay(device, client);
  });

  let closing: Promise<void> | undefined;
  const close = (): Promise<void> => {
    closing ??= new Promise<void>((done) => {
      for (const socket of sockets) socket.destroy();
      server.close(() => done());
    });
    return closing;
  };

  return new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      if (!address || typeof address === 'string') {
        reject(new Error('proksi tes tidak mendapat port'));
        return;
      }
      resolve({
        port: address.port,
        freeze: () => {
          frozen = true;
        },
        close,
      });
    });
  });
}
