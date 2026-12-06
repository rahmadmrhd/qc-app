// Menambahkan (atau membetulkan awalan) IP bundel di adapter Ethernet dengan SATU permintaan UAC. Keamanan:
//  - argumen divalidasi di sini SEBELUM menyentuh proses OS, dan dirujuk lewat InterfaceIndex + MAC (nama adapter tak
//    pernah masuk teks skrip);
//  - skrip berhak admin dikirim sebagai `-EncodedCommand`: tidak ada berkas skrip dan tidak ada berkas keluaran yang
//    dapat ditukar di antara penulisan dan eksekusi (rancangan anti-tujuan A2);
//  - hasil = kode keluar proses ber-elevasi; keadaan sebenarnya dibaca ulang lewat `readNetwork` oleh pemanggil.

import { isIpv4 } from '@countrylock/multi/lease';
import { defaultRunner, encodeCommand, MODULE_PRELUDE, type PowerShellRunner } from './powershell';

export interface ApplyArgs {
  ip: string;
  prefixLength: number;
  interfaceIndex: number;
  /** Bentuk Windows: `AA-BB-CC-DD-EE-FF` (huruf besar). */
  mac: string;
  /**
   * IP router jump bundel (keputusan 35): rute default yang NextHop-nya ini BUKAN internet. Dipakai pemeriksaan sebelum
   * mematikan DHCP di skrip admin.
   */
  routerIp: string;
  /** `dhcp-add`: matikan DHCP (atas persetujuan operator, keputusan 34) lalu tambah alamat statis; DHCP dinyalakan lagi bila gagal. */
  mode: 'add' | 'fix-prefix' | 'dhcp-add';
}

export type ApplyResult =
  | { ok: true }
  | {
      ok: false;
      reason:
        | 'cancelled'
        | 'invalid'
        | 'adapter-changed'
        | 'conflict'
        | 'failed'
        | 'dhcp-not-restored';
    };

/** Kode keluar skrip admin. 9 dikeluarkan pembungkus saat UAC ditolak; 6 = DHCP gagal dinyalakan kembali saat rollback. */
export const EXIT = {
  ok: 0,
  invalid: 2,
  adapterChanged: 3,
  failed: 4,
  conflict: 5,
  dhcpNotRestored: 6,
  cancelled: 9,
} as const;

const MAC_PATTERN = /^[0-9A-F]{2}(-[0-9A-F]{2}){5}$/;
const APPLY_TIMEOUT_MS = 180_000;

/** Pesan galat argumen, atau `null` bila sah. */
export function validateApplyArgs(a: ApplyArgs): string | null {
  if (typeof a !== 'object' || a === null) return 'Argumen tidak sah';
  if (typeof a.ip !== 'string' || !isIpv4(a.ip)) return 'IP bukan alamat IPv4 yang sah';
  if (typeof a.routerIp !== 'string' || !isIpv4(a.routerIp))
    return 'IP router bukan alamat IPv4 yang sah';
  const first = Number(a.ip.split('.')[0]);
  if (first === 0 || first === 127 || first >= 224) return 'IP tidak boleh dipakai di adapter';
  if (typeof a.prefixLength !== 'number' || !Number.isInteger(a.prefixLength))
    return 'Awalan harus bilangan bulat';
  if (a.prefixLength < 1 || a.prefixLength > 32) return 'Awalan harus 1 sampai 32';
  if (typeof a.interfaceIndex !== 'number' || !Number.isInteger(a.interfaceIndex))
    return 'Indeks adapter harus bilangan bulat';
  if (a.interfaceIndex < 1 || a.interfaceIndex > 2_147_483_647) return 'Indeks adapter tidak sah';
  if (typeof a.mac !== 'string' || !MAC_PATTERN.test(a.mac))
    return 'MAC bukan bentuk AA-BB-CC-DD-EE-FF';
  if (a.mode !== 'add' && a.mode !== 'fix-prefix' && a.mode !== 'dhcp-add')
    return 'Mode tidak dikenal';
  return null;
}

/**
 * Skrip admin: tanpa tanda kutip ganda, hanya nilai tervalidasi (dikirim `-EncodedCommand`, jadi baris baru aman). Kode keluar menurut `EXIT`. Sengaja ringkas:
 * ia dikirim lewat baris perintah `ShellExecute`, yang punya batas panjang.
 */
export function buildAdminScript(a: ApplyArgs): string {
  const problem = validateApplyArgs(a);
  if (problem !== null) throw new Error(problem);
  const fix = a.mode === 'fix-prefix' ? '$true' : '$false';
  const dhcp = a.mode === 'dhcp-add' ? '$true' : '$false';
  // $a = argumen alamat bersama (splatting): memendekkan skrip yang dikirim lewat baris perintah.
  const get = 'Get-NetIPAddress @a -AddressFamily IPv4';
  const set = 'Set-NetIPAddress @a -PrefixLength $n|Out-Null';
  const create = 'New-NetIPAddress @a -PrefixLength $n|Out-Null';
  // Pembaca status DHCP tunggal (dipakai untuk $was dan verifikasi rollback).
  const dhcpFn =
    'function Dh{[string](Get-NetIPInterface -InterfaceIndex $i -AddressFamily IPv4 -ErrorAction $sc).Dhcp}';
  // Rollback tunggal untuk semua jalur gagal: hapus alamat yang dibuat skrip ini ($new), lalu nyalakan DHCP bila skrip ini
  // yang mematikannya ($off) dan PERIKSA hasilnya: gagal menyala = kode keluar 6, bukan diam-diam (M1). Dipanggil dari
  // blok catch tunggal dan dari jalur Duplicate (kode 5).
  const rollback = `function Rollback($c){if($new){Remove-NetIPAddress @a -Confirm:$false -ErrorAction $sc};if($fixed){Set-NetIPAddress @a -PrefixLength $old -ErrorAction $sc};if($off){Set-NetIPInterface -InterfaceIndex $i -AddressFamily IPv4 -Dhcp Enabled -ErrorAction $sc;if((Dh) -ne 'Enabled'){exit ${EXIT.dhcpNotRestored}}};exit $c}`;
  return [
    "$ErrorActionPreference='Stop'",
    // Modul jaringan dikunci ke System32 sebelum cmdlet apa pun (skrip ini berhak admin).
    MODULE_PRELUDE,
    `$i=${a.interfaceIndex};$ip='${a.ip}';$n=${a.prefixLength};$m='${a.mac}';$rip='${a.routerIp}';$f=${fix};$d=${dhcp}`,
    "if($ip -notmatch '^\\d{1,3}(\\.\\d{1,3}){3}$' -or $rip -notmatch '^\\d{1,3}(\\.\\d{1,3}){3}$' -or $n -lt 1 -or $n -gt 32 -or $m -notmatch '^([0-9A-F]{2}-){5}[0-9A-F]{2}$'){exit 2}",
    // $off = DHCP dimatikan oleh skrip ini; $new = alamat dibuat oleh skrip ini.
    "$off=$false;$new=$false;$fixed=$false;$sc='SilentlyContinue';$a=@{InterfaceIndex=$i;IPAddress=$ip}",
    dhcpFn,
    rollback,
    'try{',
    'if((Get-NetAdapter -InterfaceIndex $i).MacAddress -ne $m){exit 3}',
    `$o=${get} -ErrorAction $sc`,
    '$old=0;if($o){$old=$o.PrefixLength}',
    // Mode dhcp-add (keputusan 34): adapter pembawa rute default TIDAK BOLEH diubah (syarat diperiksa ulang di sini, bukan
    // hanya dari snapshot); DHCP harus tadinya Enabled (kalau tidak: keadaan tak cocok); alamat bundel yang bukan Manual
    // (mis. dari lease) dihapus lalu dibuat ulang sebagai alamat Manual; alamat lain di adapter tidak disentuh.
    // Rute default dibaca dengan galat TERTANGKAP: tak ada rute (galat ObjectNotFound) aman; galat CIM lain = keadaan tak
    // dapat dipastikan, jadi berhenti (exit 3) sebelum menyentuh adapter. Hanya membaca rute, tak pernah mengubahnya.
    "if($d){$r=@(Get-NetRoute -InterfaceIndex $i -DestinationPrefix '0.0.0.0/0' -ErrorAction $sc -ErrorVariable re)",
    "if(@($r|Where-Object{$_.NextHop -ne $rip}).Count -gt 0 -or @($re|Where-Object{[string]$_.CategoryInfo.Category -ne 'ObjectNotFound'}).Count -gt 0){exit 3}",
    '$was=Dh',
    // DHCP harus terbaca Enabled; kosong/lain = keadaan tak cocok dengan verdict (exit 3). Penanda $off dipasang SEBELUM
    // mematikan supaya rollback tetap menyalakan DHCP walau perintahnya gagal separuh jalan.
    "if($was -ne 'Enabled'){exit 3}",
    '$off=$true',
    'Set-NetIPInterface -InterfaceIndex $i -AddressFamily IPv4 -Dhcp Disabled',
    `$o=${get} -ErrorAction $sc`,
    "if($o -and [string]$o.PrefixOrigin -ne 'Manual'){Remove-NetIPAddress @a -Confirm:$false;$o=$null}",
    `if($o){if($o.PrefixLength -ne $n){$fixed=$true;${set}}}else{${create};$new=$true}}`,
    `elseif($f){if(-not $o){exit 3};${set}}`,
    // Mode add idempoten: alamat sudah ada dengan awalan sama = sudah beres (keluar 0); awalan lain tidak ditimpa di sini.
    `else{if($o){if($o.PrefixLength -eq $n){exit 0}else{exit 4}}else{${create};$new=$true}}`,
    'for($t=0;$t -lt 12;$t++){',
    `$s=[string](${get}).AddressState`,
    `if($s -eq 'Duplicate'){if($f){Set-NetIPAddress @a -PrefixLength $old|Out-Null};Rollback ${EXIT.conflict}}`,
    // Mode dhcp-add: siap hanya bila Preferred DAN asalnya Manual; selain itu jatuh ke rollback lewat catch.
    `if($s -eq 'Preferred'){if(-not $d){exit 0};if([string](${get}).PrefixOrigin -eq 'Manual'){exit 0};throw 'asal alamat bukan Manual'}`,
    'Start-Sleep -Milliseconds 500}',
    // Mode dhcp-add: belum Preferred sesudah 12 putaran = gagal (rollback penuh); mode lain tetap dianggap berhasil.
    "if($d){throw 'alamat belum siap'}",
    'exit 0',
    `}catch{Rollback ${EXIT.failed}}`,
  ].join('\n');
}

/**
 * Perintah luar (tanpa hak admin) yang memunculkan satu UAC dan menjalankan skrip admin lewat `-EncodedCommand`. Memakai
 * `Process.Start` dengan `ProcessStartInfo` (Verb runas, UseShellExecute) alih-alih `Start-Process`: galat penolakan UAC
 * (Win32 1223) terbaca lewat `NativeErrorCode`, tak bergantung bahasa Windows. Karena dipanggil sebagai metode, PowerShell
 * membungkusnya di `MethodInvocationException`, jadi kode dibaca dari `InnerException` juga (cadangan terakhir: teks
 * pesan). 1223 = kode keluar 9 (dibatalkan), kegagalan lain menjalankan = 4. Folder sistem dari API Windows, bukan
 * variabel lingkungan.
 */
export function buildElevatedCommand(a: ApplyArgs): string {
  const encoded = encodeCommand(buildAdminScript(a));
  return [
    "$ErrorActionPreference='Stop'",
    '$sd=[Environment]::SystemDirectory',
    '$si=New-Object Diagnostics.ProcessStartInfo',
    "$si.FileName=$sd+'\\WindowsPowerShell\\v1.0\\powershell.exe'",
    `$si.Arguments='-NoProfile -NonInteractive -ExecutionPolicy Bypass -EncodedCommand ${encoded}'`,
    "$si.Verb='runas'",
    '$si.UseShellExecute=$true',
    "$si.WindowStyle='Hidden'",
    `try{$p=[Diagnostics.Process]::Start($si);if($null -eq $p){exit ${EXIT.failed}};$p.WaitForExit()}catch{$x=$_.Exception;if($x.NativeErrorCode -eq 1223 -or $x.InnerException.NativeErrorCode -eq 1223 -or $x.Message -match 'canceled by the user|dibatalkan'){exit ${EXIT.cancelled}};exit ${EXIT.failed}}`,
    'exit $p.ExitCode',
  ].join(';');
}

function reasonOf(code: number): Exclude<ApplyResult, { ok: true }>['reason'] {
  switch (code) {
    case EXIT.invalid:
      return 'invalid';
    case EXIT.adapterChanged:
      return 'adapter-changed';
    case EXIT.conflict:
      return 'conflict';
    case EXIT.dhcpNotRestored:
      return 'dhcp-not-restored';
    case EXIT.cancelled:
      return 'cancelled';
    default:
      return 'failed';
  }
}

export async function applyIp(
  a: ApplyArgs,
  run: PowerShellRunner = defaultRunner,
): Promise<ApplyResult> {
  if (validateApplyArgs(a) !== null) return { ok: false, reason: 'invalid' };
  try {
    await run(buildElevatedCommand(a), { timeoutMs: APPLY_TIMEOUT_MS });
    return { ok: true };
  } catch (error) {
    const code = (error as { code?: unknown } | null)?.code;
    return { ok: false, reason: typeof code === 'number' ? reasonOf(code) : 'failed' };
  }
}
