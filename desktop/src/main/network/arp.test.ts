import { expect, test } from 'vitest';
import { parseArp } from './arp';

const OUTPUT = `
Antarmuka: 192.168.88.3 --- 0x11
  Alamat Internet       Alamat Fisik          Jenis
  192.168.88.1          d4-01-c3-aa-bb-cc     dinamis
  192.168.88.10         00-00-00-00-00-00     tidak valid
`;

test('hanya baris milik alamat itu, tanpa bergantung bahasa', () => {
  expect(parseArp(OUTPUT, '192.168.88.1')).toBe('d4-01-c3-aa-bb-cc');
  expect(parseArp(OUTPUT, '192.168.88.10')).toBeNull();
  expect(parseArp(OUTPUT, '192.168.88.3')).toBeNull();
  expect(parseArp('No ARP Entries Found.', '192.168.88.1')).toBeNull();
});
