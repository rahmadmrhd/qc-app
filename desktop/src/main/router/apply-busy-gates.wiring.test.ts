// Penjaga pemasangan `IpcHandle.isRouterApplying()` di index.ts (berkas itu sendiri tak dites), pola
// `router/wiring.test.ts`/`device-web/wiring.test.ts` -- perbaikan final putaran whole-branch, item #3 (K13).
// `isRouterApplying()` SENDIRI (predikat di `ipc.ts`) sudah dites fungsional di `ipc.test.ts`; yang TAK dapat
// dites fungsional adalah AUDIT titik-sibuk lain di index.ts (reload-gate, ui.reload, promosi bundel, restart
// auto-updater) -- modul-modul itu (`ui/reload-gate.ts`, `bundle/bundle-session.ts`, `update/app-updater.ts`)
// hanya menerima `isInjecting`/`isBusy` sebagai FUNGSI yang DISUNTIK, jadi tes unitnya sendiri tak dapat
// membuktikan index.ts BENAR-BENAR menyambungkan `isRouterApplying()` ke situ -- hanya pemindaian sumber yang bisa.
import { readFileSync } from 'node:fs';
import { describe, expect, test } from 'vitest';

/** Sumber dengan spasi dan akhir baris dilipat jadi satu spasi: asersi tak bergantung pemformatan atau EOL
 *  (pola `device-web/wiring.test.ts`) -- tanpa ini, reflow biome atau checkout CRLF menggagalkan tes ini walau
 *  tak ada regresi nyata. */
const flat = (text: string): string => text.replace(/\s+/g, ' ');
const source = flat(readFileSync(new URL('../index.ts', import.meta.url), 'utf8'));

describe('index.ts: isRouterApplying() menggerbangi titik sibuk lain (K13)', () => {
  test('reload-gate (createReloadGate): isInjecting diperluas || isRouterApplying()', () => {
    expect(source).toContain(
      flat(
        'isInjecting: () => (ipcHandle?.isInjecting() ?? false) || (ipcHandle?.isRouterApplying() ?? false),',
      ),
    );
  });

  test('ui.reload: diam saat inject ATAU apply router berjalan', () => {
    expect(source).toContain(
      flat('if (ipcHandle?.isInjecting() || ipcHandle?.isRouterApplying()) return false;'),
    );
  });

  test('promosi bundel Country Lock (createBundleSession): isBusy diperluas || isRouterApplying()', () => {
    expect(source).toContain(
      flat(
        '(ipcHandle?.isInjecting() ?? false) || multiHost.isRunning() || (ipcHandle?.isRouterApplying() ?? false),',
      ),
    );
  });

  test('restart auto-updater (startAppUpdate): isBusy mencakup Multi, dan busyMessage membedakan sebabnya', () => {
    expect(source).toContain(
      flat(
        `isBusy: () =>
          (ipcHandle?.isInjecting() ?? false) ||
          multiHost.isRunning() ||
          (ipcHandle?.isRouterApplying() ?? false),
        busyMessage:`,
      ),
    );
    expect(source).toContain(
      flat("'Perangkat sedang menyinkronkan konfigurasi router, tunggu selesai dulu'"),
    );
    expect(source).toContain(flat("'Mode Multi sedang berjalan, hentikan dulu'"));
  });

  test('onRouterApplyIdle melepas yang DIGERBANGI isRouterApplying() di atas: gate.notifyIdle() dan promoteIdleBundle()', () => {
    const at = source.indexOf('onRouterApplyIdle: () => {');
    expect(at).toBeGreaterThan(0);
    const block = source.slice(at, source.indexOf('},', at));
    expect(block).toContain('promoteIdleBundle();');
    expect(block).toContain('gate.notifyIdle();');
  });

  test('titik yang DIAUDIT dan SENGAJA DILEWATI (tanpa konsekuensi nyata bila diinterupsi): UI bundle manager dan handoff -- beralasan tertulis', () => {
    expect(source).toContain(flat('SENGAJA TANPA `isRouterApplying()` di sini -- `isBusy`'));
    expect(source).toContain(flat('SENGAJA TANPA `isRouterApplying()` di sini -- menukar'));
  });
});
