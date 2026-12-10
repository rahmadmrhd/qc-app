import { execFile } from 'node:child_process';
import { describe, expect, test } from 'vitest';
import {
  type ApplyArgs,
  applyIp,
  buildAdminScript,
  buildElevatedCommand,
  EXIT,
  validateApplyArgs,
} from './apply';
import { type PowerShellRunner, powershellPath } from './powershell';

const OK: ApplyArgs = {
  ip: '10.3.1.50',
  prefixLength: 24,
  interfaceIndex: 12,
  mac: 'AA-BB-CC-00-00-01',
  routerIp: '10.3.1.1',
  mode: 'add',
};

const exitWith =
  (code: number): PowerShellRunner =>
  async () => {
    throw Object.assign(new Error(`exit ${code}`), { code });
  };

describe('validateApplyArgs', () => {
  test('argumen sah lolos', () => {
    expect(validateApplyArgs(OK)).toBeNull();
    expect(validateApplyArgs({ ...OK, mode: 'fix-prefix', prefixLength: 32 })).toBeNull();
  });

  test.each([
    ['IP disusupi perintah', { ip: '1.2.3.4; calc' }],
    ['IP kurang oktet', { ip: '1.2.3' }],
    ['IP dengan spasi', { ip: '1.2.3.4 ' }],
    ['IP loopback', { ip: '127.0.0.1' }],
    ['IP multicast', { ip: '224.0.0.1' }],
    ['IP nol', { ip: '0.0.0.0' }],
    ['awalan 0', { prefixLength: 0 }],
    ['awalan 33', { prefixLength: 33 }],
    ['awalan pecahan', { prefixLength: 1.5 }],
    ['awalan teks', { prefixLength: '24 ' as unknown as number }],
    ['indeks negatif', { interfaceIndex: -1 }],
    ['indeks nol', { interfaceIndex: 0 }],
    ['indeks pecahan', { interfaceIndex: 2.5 }],
    ['indeks teks', { interfaceIndex: '12; calc' as unknown as number }],
    ['MAC tak sah', { mac: 'zz' }],
    ['MAC huruf kecil', { mac: 'aa-bb-cc-00-00-01' }],
    ['MAC berisi kutip', { mac: "AA-BB-CC-00-00-0'" }],
    ['router jump disusupi perintah', { routerIp: '10.3.1.1; calc' }],
    ['router jump bukan IPv4', { routerIp: 'router.local' }],
    ['router jump kosong', { routerIp: '' }],
    ['router jump hilang', { routerIp: undefined as unknown as string }],
    ['router jump berkutip', { routerIp: "10.3.1.1'" }],
    ['mode tak dikenal', { mode: 'delete' as unknown as 'add' }],
    ['mode dhcp mirip', { mode: 'dhcp' as unknown as 'add' }],
  ])('menolak %s', (_label, over) => {
    expect(validateApplyArgs({ ...OK, ...over })).not.toBeNull();
  });
});

describe('applyIp', () => {
  test('routerIp tak sah: runner TIDAK dipanggil', async () => {
    let calls = 0;
    const run: PowerShellRunner = async () => {
      calls += 1;
      return '';
    };
    for (const routerIp of ['10.3.1.1; calc', 'x', '', "10.3.1.1'"]) {
      expect(await applyIp({ ...OK, routerIp }, run)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(calls).toBe(0);
  });

  test('argumen tak sah: runner TIDAK dipanggil', async () => {
    let calls = 0;
    const run: PowerShellRunner = async () => {
      calls += 1;
      return '';
    };
    for (const bad of [
      { ip: '1.2.3.4; calc' },
      { prefixLength: 33 },
      { interfaceIndex: -1 },
      { mac: 'zz' },
    ]) {
      expect(await applyIp({ ...OK, ...bad }, run)).toEqual({ ok: false, reason: 'invalid' });
    }
    expect(calls).toBe(0);
  });

  test('sukses: runner dipanggil sekali dengan perintah ber-elevasi', async () => {
    const seen: string[] = [];
    const res = await applyIp(OK, async (script) => {
      seen.push(script);
      return '';
    });
    expect(res).toEqual({ ok: true });
    expect(seen).toHaveLength(1);
    expect(seen[0]).toBe(buildElevatedCommand(OK));
  });

  test.each([
    [EXIT.invalid, 'invalid'],
    [EXIT.adapterChanged, 'adapter-changed'],
    [EXIT.failed, 'failed'],
    [EXIT.conflict, 'conflict'],
    [EXIT.cancelled, 'cancelled'],
    [1, 'failed'],
    [255, 'failed'],
  ])('kode keluar %i -> %s', async (code, reason) => {
    expect(await applyIp(OK, exitWith(code))).toEqual({ ok: false, reason });
  });

  test('UAC ditolak (1223) dibedakan dari kegagalan lain di pembungkus: batal = 9, selain itu 4', () => {
    const outer = buildElevatedCommand(OK);
    const catchBlock = outer.slice(outer.indexOf('catch{'), outer.indexOf('exit $p.ExitCode'));
    expect(catchBlock).toContain('1223');
    expect(catchBlock).toContain(`exit ${EXIT.cancelled}`);
    expect(catchBlock).toContain(`exit ${EXIT.failed}`);
    // Kegagalan lain tidak lagi dibaca sebagai pembatalan: exit 4 muncul sesudah syarat 9 dan di luar kondisinya.
    expect(catchBlock.indexOf('exit 9')).toBeLessThan(catchBlock.lastIndexOf('exit 4'));
  });

  test('runner melempar tanpa kode angka (ENOENT, timeout) = failed', async () => {
    const enoent: PowerShellRunner = async () => {
      throw Object.assign(new Error('spawn ENOENT'), { code: 'ENOENT' });
    };
    expect(await applyIp(OK, enoent)).toEqual({ ok: false, reason: 'failed' });
    const timeout: PowerShellRunner = async () => {
      throw Object.assign(new Error('timeout'), { killed: true, code: null });
    };
    expect(await applyIp(OK, timeout)).toEqual({ ok: false, reason: 'failed' });
    const plain: PowerShellRunner = async () => {
      throw new Error('apa saja');
    };
    expect(await applyIp(OK, plain)).toEqual({ ok: false, reason: 'failed' });
  });
});

describe('skrip', () => {
  test('skrip admin hanya memuat nilai tervalidasi, tanpa nama adapter dan tanpa tanda kutip ganda', () => {
    const script = buildAdminScript(OK);
    expect(script).toContain("$ip='10.3.1.50'");
    expect(script).toContain('$n=24');
    expect(script).toContain('$i=12');
    expect(script).toContain("$m='AA-BB-CC-00-00-01'");
    expect(script).toContain('New-NetIPAddress');
    expect(script).not.toContain('"');
    expect(script).not.toMatch(/Ethernet|Wi-Fi/);
    // Tanpa gateway, DNS, atau rute (N1).
    expect(script).not.toMatch(/DefaultGateway|DnsServer|New-NetRoute|Remove-NetRoute/i);
  });

  test('modul jaringan diimpor dari System32 SEBELUM cmdlet jaringan apa pun, dengan PSModulePath dikunci', () => {
    for (const script of [buildAdminScript(OK), buildAdminScript({ ...OK, mode: 'fix-prefix' })]) {
      const sd = script.indexOf('$sd=[Environment]::SystemDirectory');
      const psModulePath = script.indexOf('$env:PSModulePath=');
      const firstImport = script.indexOf('Import-Module');
      const firstCmdlet = script.search(/(Get|Set|New|Remove)-Net/);
      expect(sd).toBeGreaterThanOrEqual(0);
      expect(sd).toBeLessThan(psModulePath);
      expect(psModulePath).toBeLessThan(firstImport);
      expect(firstImport).toBeLessThan(firstCmdlet);
      expect(script).toContain('\\WindowsPowerShell\\v1.0\\Modules\\NetAdapter\\NetAdapter.psd1');
      expect(script).toContain('\\WindowsPowerShell\\v1.0\\Modules\\NetTCPIP\\NetTCPIP.psd1');
      // Tidak membaca variabel lingkungan yang dapat dibelokkan: jalur sistem dari API Windows.
      expect(script).not.toMatch(/SystemRoot|windir/i);
      // PSModulePath hanya menunjuk folder modul sistem, bukan ditambah ke yang ada.
      expect(script).not.toMatch(/PSModulePath=[^\n]*\$env:PSModulePath/);
      // Gagal mengimpor = kode keluar 4 sebelum menyentuh adapter.
      const importBlock = script.slice(firstImport, script.indexOf('\n', firstImport));
      expect(importBlock).toContain('exit 4');
    }
  });

  test('mode add idempoten: alamat sudah ada dengan awalan sama = keluar 0; awalan lain = 4', () => {
    const script = buildAdminScript(OK);
    const branch = script.slice(script.indexOf('else{if($o){'));
    expect(branch).toMatch(
      /^else\{if\(\$o\)\{if\(\$o\.PrefixLength -eq \$n\)\{exit 0\}else\{exit 4\}\}/,
    );
    // Penambahan baru tetap lewat New-NetIPAddress (tanpa gateway); awalan lain tidak ditimpa diam-diam di mode add.
    expect(branch).toContain('New-NetIPAddress');
    expect(branch.slice(0, branch.indexOf('New-NetIPAddress'))).not.toContain('Set-NetIPAddress');
  });

  test('mode dhcp-add: validateApplyArgs menerima; Set-NetIPInterface Disabled sebelum New-NetIPAddress, prelude tetap di depan', () => {
    const dhcp: ApplyArgs = { ...OK, mode: 'dhcp-add' };
    expect(validateApplyArgs(dhcp)).toBeNull();
    const script = buildAdminScript(dhcp);
    expect(script).toContain('$d=$true');
    expect(script).toContain('$f=$false');
    const firstImport = script.indexOf('Import-Module');
    const off = script.indexOf(
      'Set-NetIPInterface -InterfaceIndex $i -AddressFamily IPv4 -Dhcp Disabled',
    );
    const create = script.indexOf('New-NetIPAddress');
    expect(firstImport).toBeGreaterThanOrEqual(0);
    expect(firstImport).toBeLessThan(off);
    expect(off).toBeGreaterThan(script.indexOf('.MacAddress -ne $m'));
    expect(off).toBeLessThan(create);
    // Tanpa nama adapter, gateway, DNS, atau rute; tanpa tanda kutip ganda.
    expect(script).not.toContain('"');
    expect(script).not.toMatch(
      /Ethernet|Wi-Fi|DefaultGateway|DnsServer|(New|Set|Remove)-NetRoute/i,
    );
    // Mode lain tidak menyalakan jalur DHCP.
    expect(buildAdminScript(OK)).toContain('$d=$false');
    expect(buildAdminScript({ ...OK, mode: 'fix-prefix' })).toContain('$d=$false');
  });

  const NL = String.fromCharCode(10);
  const DHCP: ApplyArgs = { ...OK, mode: 'dhcp-add' };
  const lineOf = (script: string, marker: string): string => {
    const at = script.indexOf(marker);
    return script.slice(at, script.indexOf(NL, at));
  };

  test('mode dhcp-add: rollback tunggal menyalakan DHCP kembali dan DIPERIKSA (kode 6 bila gagal), dipakai catch dan Duplicate', () => {
    const script = buildAdminScript(DHCP);
    const enable = 'Set-NetIPInterface -InterfaceIndex $i -AddressFamily IPv4 -Dhcp Enabled';
    const fn = lineOf(script, 'function Rollback');
    // M1: sesudah Enabled, status dibaca ulang; bukan Enabled = keluar 6 (bukan ditelan diam-diam).
    expect(fn).toContain(enable);
    expect(fn.indexOf(enable)).toBeLessThan(fn.indexOf("-ne 'Enabled'"));
    expect(fn).toContain(`exit ${EXIT.dhcpNotRestored}`);
    expect(fn.indexOf(`exit ${EXIT.dhcpNotRestored}`)).toBeLessThan(fn.lastIndexOf('exit $c'));
    // M2: alamat Manual yang dibuat skrip dihapus SEBELUM DHCP dinyalakan.
    expect(fn.indexOf('if($new){Remove-NetIPAddress')).toBeGreaterThanOrEqual(0);
    expect(fn.indexOf('Remove-NetIPAddress')).toBeLessThan(fn.indexOf(enable));
    // M3: hanya bila skrip ini yang mematikannya.
    expect(fn).toContain('if($off){');
    // Satu blok catch terluar; tak ada try/catch bersarang.
    expect(script.match(/\}catch\{/g)).toHaveLength(2); // satu di prelude modul, satu catch terluar
    const catchBlock = script.slice(script.lastIndexOf('}catch{'));
    expect(catchBlock).toBe(`}catch{Rollback ${EXIT.failed}}`);
    // M4: jalur Duplicate memakai rollback yang sama dan keluar 5.
    expect(lineOf(script, "if($s -eq 'Duplicate')")).toContain(`Rollback ${EXIT.conflict}`);
    // Penanda dipasang di sebelum try.
    expect(script.indexOf('$off=$false;$new=$false')).toBeLessThan(script.indexOf('try{' + NL));
  });

  test('M3 (dikencangkan): DHCP yang tak terbaca Enabled = keadaan tak cocok (exit 3) SEBELUM dimatikan; $off dipasang sebelum Set', () => {
    const script = buildAdminScript(DHCP);
    const was = script.indexOf('$was=');
    const guard = script.indexOf("if($was -ne 'Enabled'){exit 3}");
    const mark = script.indexOf('$off=$true');
    const disable = script.indexOf('-Dhcp Disabled');
    expect(was).toBeGreaterThanOrEqual(0);
    expect(was).toBeLessThan(guard);
    // Penanda dipasang tepat sebelum perintah mematikan, supaya rollback tetap menyalakan walau Set gagal separuh jalan.
    expect(guard).toBeLessThan(mark);
    expect(mark).toBeLessThan(disable);
    // Tidak ada lagi penanda bersyarat yang bisa salah (mis. $was kosong).
    expect(script).not.toContain("if($was -eq 'Enabled')");
  });

  test('I1: adapter pembawa rute default ditolak di skrip (kode 3) SEBELUM DHCP dimatikan, dan galat CIM nyata tidak dianggap "tak ada rute"', () => {
    const script = buildAdminScript(DHCP);
    const route = script.indexOf("Get-NetRoute -InterfaceIndex $i -DestinationPrefix '0.0.0.0/0'");
    const disable = script.indexOf('-Dhcp Disabled');
    expect(route).toBeGreaterThan(script.indexOf('.MacAddress -ne $m'));
    expect(route).toBeLessThan(disable);
    const routeLine = lineOf(script, '$r=@(Get-NetRoute');
    expect(routeLine).toContain('-ErrorVariable re');
    expect(routeLine).not.toContain('Out-Null');
    // Keputusan 35: hanya rute default yang NextHop-nya BUKAN router jump bundel ($rip) yang dihitung internet.
    expect(script).toContain("$rip='10.3.1.1'");
    const decision = lineOf(script, 'if(@($r|Where-Object');
    expect(decision).toContain('$_.NextHop -ne $rip');
    // Rute internet ada ATAU ada galat selain ObjectNotFound (CIM gagal dibaca) = exit 3, bukan lanjut.
    expect(decision).toContain('.CategoryInfo.Category -ne');
    expect(decision).toContain("'ObjectNotFound'");
    expect(decision).toContain('exit 3');
    expect(script.indexOf(decision)).toBeLessThan(disable);
    // N1: hanya MEMBACA rute.
    expect(script).not.toMatch(/(New|Set|Remove)-NetRoute/);
  });

  test('rollback memulihkan awalan lama bila dhcp-add membetulkan alamat Manual yang sudah ada (bukan membuat baru)', () => {
    const script = buildAdminScript(DHCP);
    const fn = lineOf(script, 'function Rollback');
    const restore = 'Set-NetIPAddress @a -PrefixLength $old';
    expect(fn).toContain(`if($fixed){${restore}`);
    // Urutan rollback: hapus alamat baru, pulihkan awalan, lalu nyalakan DHCP.
    const remove = fn.indexOf('Remove-NetIPAddress');
    const restoreAt = fn.indexOf(restore);
    const enable = fn.indexOf('-Dhcp Enabled');
    expect(remove).toBeGreaterThanOrEqual(0);
    expect(remove).toBeLessThan(restoreAt);
    expect(restoreAt).toBeLessThan(enable);
    // Penanda dipasang tepat saat Set dijalankan di cabang dhcp, dan diinisialisasi sebelum try.
    const branch = lineOf(script, 'if($o){if($o.PrefixLength -ne $n)');
    expect(branch).toContain('$fixed=$true');
    expect(script.indexOf('$fixed=$false')).toBeLessThan(script.indexOf('try{' + NL));
  });

  test('I3: alamat bundel bukan Manual (dari lease) dihapus lalu dibuat Manual; verifikasi akhir Preferred DAN Manual', () => {
    const script = buildAdminScript(DHCP);
    const removeLine = lineOf(script, "if($o -and [string]$o.PrefixOrigin -ne 'Manual')");
    expect(removeLine).toContain('Remove-NetIPAddress @a -Confirm:$false;$o=$null');
    expect(script.indexOf("-ne 'Manual'")).toBeGreaterThan(script.indexOf('-Dhcp Disabled'));
    // Sesudah dihapus ($o null) cabang berikutnya membuat alamat baru; awalan beda pada alamat Manual dibetulkan di tempat.
    const branch = lineOf(script, 'if($o){if($o.PrefixLength -ne $n)');
    expect(branch).toContain('Set-NetIPAddress');
    expect(branch).toContain('New-NetIPAddress');
    expect(branch).toContain('$new=$true');
    // Verifikasi akhir: Preferred + PrefixOrigin Manual; selain itu throw -> catch -> rollback.
    const ready = lineOf(script, "if($s -eq 'Preferred')");
    expect(ready).toContain("PrefixOrigin -eq 'Manual'");
    expect(ready).toContain('throw');
  });

  test('M5: dhcp-add yang belum Preferred setelah 12 putaran = gagal (throw -> rollback); mode lain tidak', () => {
    const script = buildAdminScript(DHCP);
    const after = script.slice(script.indexOf('Start-Sleep -Milliseconds 500}'));
    expect(after).toContain('if($d){throw ');
    expect(after.indexOf('if($d){throw ')).toBeLessThan(after.indexOf('exit 0'));
    // Mode lain memakai skrip yang sama dengan $d=$false: lolos ke exit 0 seperti sebelumnya.
    expect(buildAdminScript(OK)).toContain('$d=$false');
  });

  test('mode add idempoten tetap: alamat Manual yang ada dengan awalan sama = 0 tanpa menyentuh DHCP', () => {
    const script = buildAdminScript(OK);
    expect(script).toContain('else{if($o){if($o.PrefixLength -eq $n){exit 0}else{exit 4}}');
  });

  test('perintah luar mode dhcp-add pada nilai maksimum: panjang tetap di bawah batas', () => {
    const max: ApplyArgs = {
      ip: '223.255.255.254',
      prefixLength: 32,
      interfaceIndex: 2147483647,
      mac: 'FF-FF-FF-FF-FF-FF',
      routerIp: '223.255.255.253',
      mode: 'dhcp-add',
    };
    const outer = buildElevatedCommand(max);
    // 8191 adalah batas cmd.exe; ShellExecute/ProcessStartInfo (CreateProcess) menerima ±32K: terukur 2026-12-06 di
    // Windows 11 tanpa elevasi, argumen 30.000 karakter lolos dan 33.000 ditolak. Jalur RunAs (dengan UAC) belum terukur
    // (checklist M15), jadi ambang ini penjaga regresi ukuran, bukan bukti batas.
    expect(outer.length).toBeLessThan(7600);
    const encoded = /-EncodedCommand ([A-Za-z0-9+/=]+)'/.exec(outer)?.[1] ?? '';
    expect(encoded.length).toBeLessThan(7000);
    expect(Buffer.from(encoded, 'base64').toString('utf16le')).toBe(buildAdminScript(max));
  });

  test.each([
    [EXIT.dhcpNotRestored, 'dhcp-not-restored'],
    [EXIT.adapterChanged, 'adapter-changed'],
  ])('kode keluar %i dipetakan ke %s oleh applyIp', async (code, reason) => {
    expect(await applyIp(DHCP, exitWith(code))).toEqual({ ok: false, reason });
  });

  test('mode fix-prefix memakai Set-NetIPAddress di tempat', () => {
    expect(buildAdminScript({ ...OK, mode: 'fix-prefix' })).toContain('$f=$true');
    expect(buildAdminScript(OK)).toContain('$f=$false');
  });

  test('skrip admin menolak argumen tak sah', () => {
    expect(() => buildAdminScript({ ...OK, ip: '1.2.3.4; calc' })).toThrow();
  });

  test('pembungkus: ProcessStartInfo runas dengan WaitForExit, EncodedCommand, bukan -File; skrip dapat didekode', () => {
    const outer = buildElevatedCommand(OK);
    expect(outer).toContain('New-Object Diagnostics.ProcessStartInfo');
    expect(outer).toContain("$si.Verb='runas'");
    expect(outer).toContain('$si.UseShellExecute=$true');
    expect(outer).toContain('WaitForExit()');
    expect(outer).toContain('exit $p.ExitCode');
    expect(outer).not.toMatch(/-File(?![A-Za-z])/);
    expect(outer).not.toContain('Start-Process');
    expect(outer).not.toContain('"');
    // powershell.exe berhak admin dari jalur absolut System32 (API Windows, bukan variabel lingkungan), bukan lewat PATH.
    expect(outer).toContain('$sd=[Environment]::SystemDirectory');
    expect(outer).toContain("$si.FileName=$sd+'\\WindowsPowerShell\\v1.0\\powershell.exe'");
    expect(outer).not.toMatch(/SystemRoot|windir/i);
    const encoded = /-EncodedCommand ([A-Za-z0-9+/=]+)'/.exec(outer)?.[1] ?? '';
    expect(Buffer.from(encoded, 'base64').toString('utf16le')).toBe(buildAdminScript(OK));
    // Skrip admin tak pernah muncul polos di perintah luar.
    expect(outer).not.toContain('New-NetIPAddress');
  });

  test('UAC ditolak: peta NativeErrorCode 1223 -> 9 (juga lewat InnerException), selain itu 4', () => {
    const outer = buildElevatedCommand(OK);
    const catchBlock = outer.slice(outer.indexOf('catch{'), outer.indexOf('exit $p.ExitCode'));
    expect(catchBlock).toContain('$x.NativeErrorCode -eq 1223');
    // Process.Start dipanggil sebagai metode: PowerShell membungkus Win32Exception di MethodInvocationException.
    expect(catchBlock).toContain('$x.InnerException.NativeErrorCode -eq 1223');
    expect(catchBlock).toContain(`exit ${EXIT.cancelled}`);
    expect(catchBlock.lastIndexOf(`exit ${EXIT.failed}`)).toBeGreaterThan(
      catchBlock.indexOf('exit 9'),
    );
  });

  // Menjalankan pembungkus NYATA di PowerShell dengan pemanggilan Process.Start diganti pelempar galat: tanpa UAC dan tanpa
  // skrip admin. Penjaga di bawah memastikan penggantian benar-benar terjadi (kalau tidak, UAC sungguhan akan muncul).
  const START = '$p=[Diagnostics.Process]::Start($si)';
  const runWrapper = (replacement: string): Promise<number> => {
    const outer = buildElevatedCommand(OK);
    if (!outer.includes(START)) throw new Error('titik penggantian tak ditemukan');
    const script = outer.replace(START, replacement);
    if (script.includes('Process]::Start($si)') && !script.includes('qc-tidak-ada')) {
      throw new Error('pemanggilan nyata masih ada');
    }
    return new Promise((resolve) => {
      execFile(
        powershellPath(),
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', script],
        { windowsHide: true, timeout: 30_000 },
        (error) => resolve(error ? Number((error as { code?: unknown }).code) : 0),
      );
    });
  };
  const onWindows = process.platform === 'win32';

  test.skipIf(!onWindows)('PowerShell nyata: Win32Exception 1223 = 9 (dibatalkan)', async () => {
    expect(await runWrapper('throw (New-Object ComponentModel.Win32Exception 1223)')).toBe(
      EXIT.cancelled,
    );
  });

  test.skipIf(!onWindows)('PowerShell nyata: Win32Exception lain = 4 (gagal)', async () => {
    expect(await runWrapper('throw (New-Object ComponentModel.Win32Exception 2)')).toBe(
      EXIT.failed,
    );
  });

  test.skipIf(!onWindows)(
    'PowerShell nyata: berkas tak ada lewat Process.Start (galat terbungkus) = 4, bukan 9',
    async () => {
      const code = await runWrapper(
        "$si.FileName='C:\\qc-tidak-ada\\x.exe';$si.Arguments='';$p=[Diagnostics.Process]::Start($si)",
      );
      expect(code).toBe(EXIT.failed);
    },
  );
});
