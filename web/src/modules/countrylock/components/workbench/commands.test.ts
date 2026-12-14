import { describe, expect, test, vi } from 'vitest';
import { buildCommands, filterCommands, type WorkbenchCommand } from './commands';

function actionsOf(multiAvailable: boolean, rotationAvailable = false) {
  return {
    inject: vi.fn(),
    injectAll: vi.fn(),
    setMode: vi.fn(),
    togglePanel: vi.fn(),
    toggleBottom: vi.fn(),
    toggleWeb: vi.fn(),
    applyPreset: vi.fn(),
    syncBundle: vi.fn(),
    syncCatalog: vi.fn(),
    recheckNetwork: vi.fn(),
    multiAvailable,
    interfacePrev: vi.fn(),
    interfaceNext: vi.fn(),
    rotationAvailable,
  };
}

function byLabel(commands: readonly WorkbenchCommand[], label: string): WorkbenchCommand {
  const found = commands.find((c) => c.label === label);
  if (!found) throw new Error(`Perintah "${label}" tidak ditemukan`);
  return found;
}

describe('buildCommands', () => {
  test('memuat butir "Tampilkan atau sembunyikan panel web" tanpa hint, memanggil toggleWeb', () => {
    const actions = actionsOf(true);
    const commands = buildCommands(actions);
    const toggleWeb = byLabel(commands, 'Tampilkan atau sembunyikan panel web');
    expect(toggleWeb.hint).toBeUndefined();
    toggleWeb.run();
    expect(actions.toggleWeb).toHaveBeenCalledTimes(1);
  });

  test('tanpa multiAvailable: tidak memuat butir Multi (Mode: Multi, Inject All)', () => {
    const commands = buildCommands(actionsOf(false));
    expect(commands.some((c) => c.label === 'Mode: Multi')).toBe(false);
    expect(commands.some((c) => c.label === 'Inject All')).toBe(false);
    // Butir mode Tunggal dan aksi lain tetap ada walau Multi tidak tersedia.
    expect(commands.some((c) => c.label === 'Mode: Tunggal')).toBe(true);
    expect(commands.some((c) => c.label === 'Inject')).toBe(true);
  });

  test('multiAvailable: memuat Mode: Multi dan Inject All, keduanya memanggil aksinya', () => {
    const actions = actionsOf(true);
    const commands = buildCommands(actions);
    byLabel(commands, 'Mode: Multi').run();
    expect(actions.setMode).toHaveBeenCalledWith('multi');
    byLabel(commands, 'Inject All').run();
    expect(actions.injectAll).toHaveBeenCalledTimes(1);
  });

  test('setiap perintah memanggil aksi yang sesuai', () => {
    const actions = actionsOf(true);
    const commands = buildCommands(actions);

    byLabel(commands, 'Inject').run();
    expect(actions.inject).toHaveBeenCalledTimes(1);

    byLabel(commands, 'Mode: Tunggal').run();
    expect(actions.setMode).toHaveBeenCalledWith('single');

    byLabel(commands, 'Tampilkan atau sembunyikan panel kontrol').run();
    expect(actions.togglePanel).toHaveBeenCalledTimes(1);

    byLabel(commands, 'Tampilkan atau sembunyikan panel bawah').run();
    expect(actions.toggleBottom).toHaveBeenCalledTimes(1);

    byLabel(commands, 'Susunan: Standar').run();
    expect(actions.applyPreset).toHaveBeenCalledWith('Standar');

    byLabel(commands, 'Susunan: Fokus penampil').run();
    expect(actions.applyPreset).toHaveBeenCalledWith('Fokus penampil');

    byLabel(commands, 'Susunan: Ringkas').run();
    expect(actions.applyPreset).toHaveBeenCalledWith('Ringkas');

    byLabel(commands, 'Sinkron bundel').run();
    expect(actions.syncBundle).toHaveBeenCalledTimes(1);

    byLabel(commands, 'Sinkron Data Item').run();
    expect(actions.syncCatalog).toHaveBeenCalledTimes(1);

    byLabel(commands, 'Cek ulang jaringan').run();
    expect(actions.recheckNetwork).toHaveBeenCalledTimes(1);
  });

  test('tidak ada butir berlabel "Katalog" (butir 61: Data Item)', () => {
    const commands = buildCommands(actionsOf(true));
    expect(commands.some((c) => /katalog/i.test(c.label))).toBe(false);
  });
});

describe('buildCommands (rotasi interface, jembatan v19, fase 6 potongan)', () => {
  test('tanpa rotationAvailable: tidak memuat butir "Interface: sebelumnya"/"berikutnya"', () => {
    const commands = buildCommands(actionsOf(true, false));
    expect(commands.some((c) => c.label === 'Interface: sebelumnya')).toBe(false);
    expect(commands.some((c) => c.label === 'Interface: berikutnya')).toBe(false);
  });

  test('rotationAvailable: memuat kedua butir dengan hint Ctrl+Alt+[ / Ctrl+Alt+], memanggil aksinya', () => {
    const actions = actionsOf(true, true);
    const commands = buildCommands(actions);
    const prev = byLabel(commands, 'Interface: sebelumnya');
    const next = byLabel(commands, 'Interface: berikutnya');
    expect(prev.hint).toBe('Ctrl+Alt+[');
    expect(next.hint).toBe('Ctrl+Alt+]');
    prev.run();
    expect(actions.interfacePrev).toHaveBeenCalledTimes(1);
    next.run();
    expect(actions.interfaceNext).toHaveBeenCalledTimes(1);
  });
});

describe('filterCommands', () => {
  test(`'inj' mengembalikan Inject dan Inject All`, () => {
    const commands = buildCommands(actionsOf(true));
    const filtered = filterCommands(commands, 'inj');
    expect(filtered.map((c) => c.label).sort()).toEqual(['Inject', 'Inject All']);
  });

  test('query kosong atau hanya spasi mengembalikan seluruh daftar', () => {
    const commands = buildCommands(actionsOf(true));
    expect(filterCommands(commands, '')).toEqual(commands);
    expect(filterCommands(commands, '   ')).toEqual(commands);
  });

  test('tidak peka besar/kecil huruf', () => {
    const commands = buildCommands(actionsOf(true));
    expect(
      filterCommands(commands, 'MODE')
        .map((c) => c.label)
        .sort(),
    ).toEqual(['Mode: Multi', 'Mode: Tunggal'].sort());
  });

  test('tidak ada yang cocok mengembalikan larik kosong', () => {
    const commands = buildCommands(actionsOf(true));
    expect(filterCommands(commands, 'zzz-tidak-ada-perintah-begini')).toEqual([]);
  });
});
