import { describe, expect, test } from 'bun:test';
import {
  type BlankFacts,
  type BlankObject,
  blankFactsCommand,
  blankSetupScript,
  isBlank,
  parseBlankFacts,
  terminalExecute,
} from './blank';

const goal = {
  ip: '10.0.0.2',
  address: '10.0.0.2/24',
  bridge: 'BridgeAll',
  password: 'x',
  factoryEligible: false,
};

const counts: Record<BlankObject, number> = {
  bridge: 0,
  vlan: 0,
  address: 0,
  route: 0,
  dhcpServer: 0,
  dhcpClient: 0,
  dhcpNetwork: 0,
  pool: 0,
  filter: 0,
  nat: 0,
  pppSecret: 0,
  script: 0,
  scheduler: 0,
  user: 1,
};

const facts = (over: Partial<BlankFacts> = {}): BlankFacts => ({
  version: '7.22.2 (stable)',
  board: 'RB850Gx2',
  serial: 'SERIALUJI01',
  deviceMode: { mode: 'advanced', 'attempt-count': '0' },
  counts,
  bridgeName: null,
  address: null,
  userName: 'admin',
  ...over,
});

describe('isBlank', () => {
  test('router kosong diterima', () => {
    expect(isBlank(facts(), goal)).toBe(true);
  });

  const objects = (Object.keys(counts) as BlankObject[]).filter((key) => key !== 'user');
  test.each(objects)('satu %s = tidak kosong', (key) => {
    expect(isBlank(facts({ counts: { ...counts, [key]: 1 } }), goal)).toBe(false);
  });

  test('user tambahan atau bukan admin, v6, tanpa seri = tidak kosong', () => {
    expect(isBlank(facts({ counts: { ...counts, user: 2 } }), goal)).toBe(false);
    expect(isBlank(facts({ userName: 'qc' }), goal)).toBe(false);
    expect(isBlank(facts({ version: '6.49.10 (long-term)' }), goal)).toBe(false);
    expect(isBlank(facts({ serial: '' }), goal)).toBe(false);
  });

  test('sisa setup sendiri diterima; nama atau alamat lain tidak', () => {
    const bridged = { ...counts, bridge: 1 };
    const addressed = { ...bridged, address: 1 };
    const own = { address: goal.address, interface: goal.bridge };
    const half = (over: Partial<BlankFacts>) => facts({ bridgeName: goal.bridge, ...over });
    expect(isBlank(half({ counts: bridged }), goal)).toBe(true);
    expect(isBlank(half({ counts: addressed, address: own }), goal)).toBe(true);
    expect(isBlank(half({ counts: bridged, bridgeName: 'bridge' }), goal)).toBe(false);
    expect(isBlank(half({ counts: addressed }), goal)).toBe(false);
    expect(
      isBlank(half({ counts: addressed, address: { ...own, address: '10.0.0.3/24' } }), goal),
    ).toBe(false);
    expect(
      isBlank(half({ counts: addressed, address: { ...own, interface: 'ether1' } }), goal),
    ).toBe(false);
    expect(isBlank(facts({ counts: { ...counts, address: 1 }, address: own }), goal)).toBe(false);
  });
});

describe('blankSetupScript', () => {
  test('satu baris; tambah bila belum ada; port komputer paling akhir', () => {
    const script = blankSetupScript(goal, 'ether5') ?? '';
    expect(script).not.toMatch(/[\r\n]/);
    expect(script).toContain(
      ':if ([:len [/interface bridge find where name="BridgeAll"]] = 0) do={/interface bridge add name="BridgeAll"}',
    );
    expect(script).toContain(
      ':if ([:len [/ip address find where address="10.0.0.2/24"]] = 0) do={/ip address add address="10.0.0.2/24" interface="BridgeAll"}',
    );
    expect(script).toContain('find where name!="ether5"');
    expect(script).toContain(
      ':if ([:len [/interface bridge port find where interface=$qcPort]] = 0) do={:do {/interface bridge port add bridge="BridgeAll" interface=$qcPort} on-error={}}',
    );
    expect(
      script.endsWith(
        '; :if ([:len [/interface bridge port find where interface="ether5"]] = 0) do={/interface bridge port add bridge="BridgeAll" interface="ether5"}',
      ),
    ).toBe(true);
  });

  test('nama berspasi tetap di dalam kutip', () => {
    const script = blankSetupScript({ ...goal, bridge: 'bridge komputer' }, 'ether 5') ?? '';
    expect(script).toContain('add bridge="bridge komputer" interface="ether 5"');
    expect(script).toContain('name!="ether 5"');
  });

  test('nama atau alamat tak aman = null', () => {
    for (const port of ['', 'a"b', 'BridgeAll/ether5', 'x'.repeat(65)]) {
      expect(blankSetupScript(goal, port)).toBeNull();
    }
    expect(blankSetupScript({ ...goal, bridge: 'a;b' }, 'ether5')).toBeNull();
    for (const address of ['10.0.0.2', '10.0.0.256/24', '10.0.0.2/33', 'fe80::1/64']) {
      expect(blankSetupScript({ ...goal, address }, 'ether5')).toBeNull();
    }
  });
});

test('terminalExecute meng-escape isi string RouterOS menjadi satu baris', () => {
  expect(terminalExecute(':put "a\\b$c"\n:put 1')).toBe(
    '/execute script=":put \\"a\\\\b\\$c\\"\\n:put 1"',
  );
});

describe('blankFactsCommand dan parseBlankFacts', () => {
  const line =
    'QC|7.22.2 (stable)|RB850Gx2|SERIALUJI01|advanced|0|1|0|1|0|0|0|0|0|0|0|0|0|0|1|BridgeAll|10.0.0.2/24|BridgeAll|admin|END';

  test('perintah satu baris tanpa awalan hasil', () => {
    const command = blankFactsCommand();
    expect(command).not.toContain('QC|');
    expect(command).not.toMatch(/[\r\n?]/);
    expect(command).toContain('/ip route find where static');
    for (const menu of ['/ip address', '/ip firewall filter', '/ip firewall nat']) {
      expect(command).toContain(`[:len [${menu} find where !dynamic]]`);
    }
  });

  test('baris sah di antara gema terminal terurai utuh', () => {
    expect(parseBlankFacts(`[admin@MikroTik] > ${blankFactsCommand()}\r\n${line}\r\n> `)).toEqual(
      facts({
        counts: { ...counts, bridge: 1, address: 1 },
        bridgeName: 'BridgeAll',
        address: { address: '10.0.0.2/24', interface: 'BridgeAll' },
      }),
    );
  });

  test('bidang kosong = null; device-mode tak terbaca = null', () => {
    const empty = 'QC|7.22.2|RB|S1|||0|0|0|0|0|0|0|0|0|0|0|0|0|1||||admin|END';
    expect(parseBlankFacts(empty)).toMatchObject({
      deviceMode: null,
      bridgeName: null,
      address: null,
      userName: 'admin',
    });
  });

  test('karakter tersembunyi tidak dibersihkan diam-diam, jadi router ditolak', () => {
    const dirty =
      'QC|7.22.2|RB|S\u200b1|advanced|0|1|0|0|0|0|0|0|0|0|0|0|0|0|1|Bridge\u200bAll|||ad\u202emin|END';
    const parsed = parseBlankFacts(dirty);
    expect(parsed).toMatchObject({
      serial: 'S\u200b1',
      bridgeName: 'Bridge\u200bAll',
      userName: 'ad\u202emin',
    });
    expect(parsed && isBlank(parsed, goal)).toBe(false);
  });

  test('gema, terpotong, bukan angka, atau bidang kurang/lebih = null', () => {
    for (const bad of [
      `> ${line}`,
      line.slice(0, -4),
      line.replace('|1|0|1|', '|x|0|1|'),
      line.replace('|1|0|1|', '||0|1|'),
      line.replace('|admin', ''),
      line.replace('|admin', '|ad|min'),
      blankFactsCommand(),
    ]) {
      expect(parseBlankFacts(bad)).toBeNull();
    }
  });
});
