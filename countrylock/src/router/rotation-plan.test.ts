import { describe, expect, test } from 'bun:test';
import { detectDrift, planSwitch } from './rotation-plan';

describe('planSwitch', () => {
  test('tambah tujuan sebelum hapus yang lama, hanya di bridge yang sama', () => {
    const current = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
      { id: '*3', bridge: 'UBNTSingle', interface: 'ether1' }, // bridge LAIN -- tak boleh disentuh
    ];
    const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
    expect(steps[0]).toEqual({ op: 'add', interface: 'ether3', bridge: 'BridgeAll' });
    expect(steps.slice(1, -1)).toEqual([
      { op: 'remove', interface: 'ether2', id: '*1', bridge: 'BridgeAll' },
    ]);
    expect(steps.at(-1)).toEqual({ op: 'clear-arp' });
    // ether1/UBNTSingle tidak pernah muncul di rencana sama sekali:
    expect(steps.some((s) => s.op !== 'clear-arp' && s.interface === 'ether1')).toBe(false);
  });

  test('target anggota bridge lain: keanggotaan lama dilepas sebelum ditambahkan', () => {
    const current = [
      { id: '*1', bridge: 'lan2', interface: 'ether3' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
    ];
    expect(planSwitch('ether3', current, 'ether5', 'BridgeAll')).toEqual([
      { op: 'remove', interface: 'ether3', id: '*1', bridge: 'lan2' },
      { op: 'add', interface: 'ether3', bridge: 'BridgeAll' },
      { op: 'clear-arp' },
    ]);
  });

  test('tak ada entri lain untuk dihapus', () => {
    const current = [{ id: '*1', bridge: 'BridgeAll', interface: 'ether5' }]; // hanya port komputer
    const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
    expect(steps).toEqual([
      { op: 'add', interface: 'ether3', bridge: 'BridgeAll' },
      { op: 'clear-arp' },
    ]);
  });

  test('port komputer tidak pernah masuk remove', () => {
    const current = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
    ];
    const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
    expect(steps.some((s) => s.op === 'remove' && s.interface === 'ether5')).toBe(false);
  });

  test('target SUDAH aktif, tanpa entri lain -> rencana KOSONG TOTAL (temuan review plan, putaran advisor() kelima: tanpa ini, add akan ditolak RouterOS sebagai duplikat)', () => {
    const current = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // target SUDAH aktif
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
    ];
    const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
    expect(steps).toEqual([]);
  });

  test('target SAMA DENGAN port komputer -> rencana KOSONG TOTAL, bukan menghapus semua port perangkat (C-1, review akhir: port komputer ada di filtered sehingga alreadyActive=true, lalu loop remove menghapus SEMUA entri non-komputer-non-target; karena target===computerPort, itu berarti SEMUA perangkat terhapus dan router tinggal port komputer saja -- pelanggaran A1)', () => {
    const current = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether3' },
      { id: '*3', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
    ];
    const steps = planSwitch('ether5', current, 'ether5', 'BridgeAll');
    expect(steps).toEqual([]);
  });

  test('target sudah aktif TAPI ada entri duplikat lain di bridge yang sama (drift) -> tetap remove duplikatnya, tanpa add', () => {
    const current = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether3' }, // target SUDAH aktif
      { id: '*2', bridge: 'BridgeAll', interface: 'ether2' }, // entri duplikat tersisa dari transaksi gagal sebelumnya
      { id: '*3', bridge: 'BridgeAll', interface: 'ether5' }, // port komputer
    ];
    const steps = planSwitch('ether3', current, 'ether5', 'BridgeAll');
    expect(steps).toEqual([
      { op: 'remove', interface: 'ether2', id: '*2', bridge: 'BridgeAll' },
      { op: 'clear-arp' },
    ]);
  });
});

describe('detectDrift', () => {
  test('none — tepat satu port non-komputer aktif dan cocok niat', () => {
    const entries = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether3' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
    ];
    expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('none');
  });

  test('half — lebih dari satu port non-komputer aktif', () => {
    const entries = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether3' },
      { id: '*3', bridge: 'BridgeAll', interface: 'ether5' },
    ];
    expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('half');
  });

  test('diverged — tepat satu tetapi bukan yang diniatkan', () => {
    const entries = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
    ];
    expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('diverged');
  });

  test('none bila intendedPort null dan tepat satu port non-komputer aktif', () => {
    const entries = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether2' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
    ];
    expect(detectDrift(entries, null, 'ether5', 'BridgeAll')).toBe('none');
  });

  test('entri di bridge lain tidak dihitung sama sekali', () => {
    const entries = [
      { id: '*1', bridge: 'BridgeAll', interface: 'ether3' },
      { id: '*2', bridge: 'BridgeAll', interface: 'ether5' },
      { id: '*3', bridge: 'UBNTSingle', interface: 'ether1' },
      { id: '*4', bridge: 'BridgeMikrotik', interface: 'ether7' },
    ];
    // Dua entri bridge lain tidak membuat hasil 'half' -- keduanya diabaikan sepenuhnya.
    expect(detectDrift(entries, 'ether3', 'ether5', 'BridgeAll')).toBe('none');
  });
});
