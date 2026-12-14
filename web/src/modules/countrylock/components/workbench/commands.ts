// Daftar perintah ruang kerja Country Lock untuk palet perintah (Ctrl+Shift+P). Murni: tidak membaca jembatan,
// layout, atau hook apa pun — halaman (Task 9) menyuplai aksi nyata sebagai parameter fungsi biasa, sehingga
// berkas ini dapat diuji tanpa render apa pun.

export interface WorkbenchCommand {
  id: string;
  label: string;
  hint?: string;
  run(): void;
}

export interface WorkbenchCommandActions {
  inject(): void;
  injectAll(): void;
  setMode(m: 'single' | 'multi'): void;
  togglePanel(): void;
  toggleBottom(): void;
  toggleWeb(): void;
  applyPreset(p: 'Standar' | 'Fokus penampil' | 'Ringkas'): void;
  syncBundle(): void;
  syncCatalog(): void;
  recheckNetwork(): void;
  /** Mode Multi tidak tersedia (mis. jembatan lama): butir khusus Multi tidak ditawarkan. */
  multiAvailable: boolean;
  /** Rotasi interface Mode Tunggal (G2, jembatan v19, fase 6 potongan): geser port aktif. */
  interfacePrev(): void;
  interfaceNext(): void;
  /** Jembatan < v19 ATAU bukan Mode Tunggal: butir rotasi tidak ditawarkan. */
  rotationAvailable: boolean;
}

/**
 * Membangun daftar perintah untuk palet. Urutan: Inject lebih dulu, lalu ganti mode, lipat/tampilkan panel
 * (termasuk "Panel web" TANPA hint — toggle itu hanya lewat menu Layout dan palet ini, tidak ada pintasan keyboard
 * khusus), susunan (preset), sinkron dan pemeriksaan jaringan, lalu rotasi interface (hanya bila
 * `rotationAvailable`, fase 6 potongan).
 */
export function buildCommands(a: WorkbenchCommandActions): WorkbenchCommand[] {
  const commands: WorkbenchCommand[] = [
    { id: 'inject', label: 'Inject', hint: 'Ctrl+Enter', run: a.inject },
  ];
  if (a.multiAvailable) {
    commands.push({ id: 'inject-all', label: 'Inject All', run: a.injectAll });
  }
  commands.push({ id: 'mode-single', label: 'Mode: Tunggal', run: () => a.setMode('single') });
  if (a.multiAvailable) {
    commands.push({ id: 'mode-multi', label: 'Mode: Multi', run: () => a.setMode('multi') });
  }
  commands.push(
    {
      id: 'toggle-panel',
      label: 'Tampilkan atau sembunyikan panel kontrol',
      hint: 'Ctrl+Alt+B',
      run: a.togglePanel,
    },
    {
      id: 'toggle-bottom',
      label: 'Tampilkan atau sembunyikan panel bawah',
      hint: 'Ctrl+J',
      run: a.toggleBottom,
    },
    { id: 'toggle-web', label: 'Tampilkan atau sembunyikan panel web', run: a.toggleWeb },
    { id: 'preset-standar', label: 'Susunan: Standar', run: () => a.applyPreset('Standar') },
    {
      id: 'preset-fokus-penampil',
      label: 'Susunan: Fokus penampil',
      hint: 'Ctrl+Alt+V',
      run: () => a.applyPreset('Fokus penampil'),
    },
    { id: 'preset-ringkas', label: 'Susunan: Ringkas', run: () => a.applyPreset('Ringkas') },
    { id: 'sync-bundle', label: 'Sinkron bundel', run: a.syncBundle },
    { id: 'sync-catalog', label: 'Sinkron Data Item', run: a.syncCatalog },
    { id: 'recheck-network', label: 'Cek ulang jaringan', run: a.recheckNetwork },
  );
  if (a.rotationAvailable) {
    commands.push(
      {
        id: 'interface-prev',
        label: 'Interface: sebelumnya',
        hint: 'Ctrl+Alt+[',
        run: a.interfacePrev,
      },
      {
        id: 'interface-next',
        label: 'Interface: berikutnya',
        hint: 'Ctrl+Alt+]',
        run: a.interfaceNext,
      },
    );
  }
  return commands;
}

/** Penyaring sederhana, tidak peka besar/kecil huruf, lewat substring pada label. */
export function filterCommands(
  cmds: readonly WorkbenchCommand[],
  query: string,
): WorkbenchCommand[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...cmds];
  return cmds.filter((cmd) => cmd.label.toLowerCase().includes(q));
}
