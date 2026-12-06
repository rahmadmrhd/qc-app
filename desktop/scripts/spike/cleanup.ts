// Daftar pembersihan: setiap objek/berkas yang dibuat spike didaftarkan SEGERA setelah router memberi
// `.id`-nya, dan dihapus terbalik (yang terakhir dibuat dihapus lebih dulu). Pembersihan tidak berhenti di
// galat satu butir dan aman dipanggil berulang (SIGINT ganda, finally, lalu sapuan akhir).

export interface CleanupFailure {
  label: string;
  error: string;
}

interface Entry {
  scope: string;
  label: string;
  run: () => Promise<void>;
  done: boolean;
}

export class Cleanup {
  private readonly entries: Entry[] = [];
  private running: Promise<CleanupFailure[]> | undefined;
  private closed = false;
  private readonly late: Promise<CleanupFailure[]>[] = [];

  /** Setelah ditutup (sinyal), objek yang baru terdaftar karena permintaan yang masih terbang dihapus seketika. */
  get isClosed(): boolean {
    return this.closed;
  }

  close(): void {
    this.closed = true;
  }

  add(scope: string, label: string, run: () => Promise<void>): void {
    const entry: Entry = { scope, label, run, done: false };
    this.entries.push(entry);
    if (this.closed) {
      this.late.push(
        run().then(
          () => {
            entry.done = true;
            return [];
          },
          (error: unknown) => [
            { label, error: error instanceof Error ? error.message : String(error) },
          ],
        ),
      );
    }
  }

  /** Menandai entri yang belum selesai sebagai selesai (dipakai setelah pemindaian membuktikan router bersih). */
  forgive(scope?: string): void {
    for (const entry of this.entries) {
      if (!entry.done && (scope === undefined || entry.scope === scope)) entry.done = true;
    }
  }

  /** Menunggu penghapusan seketika yang tercatat setelah penutupan. */
  async drainLate(): Promise<CleanupFailure[]> {
    return (await Promise.all(this.late.splice(0))).flat();
  }

  pending(scope?: string): string[] {
    return this.entries
      .filter((e) => !e.done && (scope === undefined || e.scope === scope))
      .map((e) => e.label);
  }

  /** Menjalankan entri yang belum selesai (terbalik). Panggilan serentak berbagi satu putaran yang sama. */
  run(scope?: string): Promise<CleanupFailure[]> {
    if (this.running) return this.running.then(() => this.runNow(scope));
    this.running = this.runNow(scope).finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  private async runNow(scope?: string): Promise<CleanupFailure[]> {
    const failures: CleanupFailure[] = [];
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      const entry = this.entries[i] as Entry;
      if (entry.done || (scope !== undefined && entry.scope !== scope)) continue;
      try {
        await entry.run();
        entry.done = true;
      } catch (error) {
        failures.push({
          label: entry.label,
          error: error instanceof Error ? error.message : String(error),
        });
      }
    }
    return failures;
  }
}

export interface SignalTarget {
  on(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
  off(event: 'SIGINT' | 'SIGTERM', listener: () => void): unknown;
}

export interface SignalOptions {
  /** Dipanggil lebih dulu: batalkan operasi yang sedang berjalan (mis. putus sesi SSH sehingga unggahan berhenti). */
  abort?: () => void;
  /** Setelah abort dan pembersihan terdaftar: tunggu permintaan terbang, sapu, pindai akhir, laporkan sisa. */
  finish?: () => Promise<void>;
  /** Dipanggil tepat sebelum `exit(130)` (mis. simpan laporan). */
  beforeExit?: () => void;
}

export interface SignalHandle {
  uninstall(): void;
  /** Resolve setelah penanganan sinyal tuntas (true bila ada sinyal), false bila tak pernah ada sinyal. */
  whenDone(): Promise<boolean>;
}

/**
 * Pasang penangan SIGINT/SIGTERM: batalkan operasi aktif, jalankan pembersihan dan pemindaian akhir, baru keluar
 * 130. Sinyal kedua selagi pembersihan berjalan diabaikan (proses tidak boleh mati di tengah pembersihan).
 */
export function installSignalCleanup(
  target: SignalTarget,
  cleanup: Cleanup,
  log: (message: string) => void,
  exit: (code: number) => void,
  options: SignalOptions = {},
): SignalHandle {
  let handling: Promise<void> | undefined;
  const handler = (signal: string): void => {
    if (handling) {
      log(`Sinyal ${signal} diterima lagi: pembersihan masih berjalan, mohon tunggu.`);
      return;
    }
    log(
      `Sinyal ${signal} diterima: membatalkan, membersihkan objek uji, lalu memeriksa sebelum keluar...`,
    );
    cleanup.close();
    handling = (async () => {
      try {
        options.abort?.();
        const failures = await cleanup.run();
        await options.finish?.();
        failures.push(...(await cleanup.drainLate()));
        if (failures.length > 0 && cleanup.pending().length > 0) {
          log(
            `Pembersihan belum tuntas (${cleanup.pending().length} butir). Jalankan lagi dengan --cleanup-only.`,
          );
        }
      } catch (error) {
        log(`Penanganan sinyal galat: ${error instanceof Error ? error.message : String(error)}`);
      } finally {
        try {
          options.beforeExit?.();
        } finally {
          exit(130);
        }
      }
    })();
  };
  const onInt = (): void => handler('SIGINT');
  const onTerm = (): void => handler('SIGTERM');
  target.on('SIGINT', onInt);
  target.on('SIGTERM', onTerm);
  return {
    uninstall: () => {
      target.off('SIGINT', onInt);
      target.off('SIGTERM', onTerm);
    },
    whenDone: async () => {
      if (!handling) return false;
      await handling;
      return true;
    },
  };
}
