import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { ImportClInput, ImportClResult } from '@shared/contract';
import { CL_TEXT_MAX_BYTES } from '@shared/countrylock-bundle';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, test, vi } from 'vitest';
import { hasUnsavedChanges } from '@/app/pwa/unsaved-changes';
import { installIntersectionObserver } from '@/test/intersection-observer';
import { renderInRouter } from '@/test/render-in-router';

const apiMock = vi.hoisted(() => vi.fn());
vi.mock('@/lib/api', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/api')>()),
  api: apiMock,
}));

import { ImportPage } from './import-page';

const FIXTURE = join(__dirname, '../../../../../countrylock/fixtures/country-lock2');

function fixtureFiles(folders: readonly string[] = ['MIKROTIK', 'UBIQUITI']): File[] {
  const files: File[] = [];
  for (const folder of folders) {
    for (const name of readdirSync(join(FIXTURE, folder))) {
      files.push(new File([readFileSync(join(FIXTURE, folder, name))], name));
    }
  }
  return files;
}
const configFile = (text = readFileSync(join(FIXTURE, 'config.QC'), 'utf-8')) =>
  new File([text], 'config.QC');

const BRAND_ROWS = [
  { id: 'b-mikrotik', name: 'Mikrotik Indonesia', status: 'active' },
  { id: 'b-ubiquiti', name: 'Ubiquiti Networks', status: 'active' },
];
function brandOptionsReply(input: Record<string, unknown>) {
  const ids = input.ids as string[] | undefined;
  const query = String(input.query ?? '').toLowerCase();
  return {
    items: BRAND_ROWS.filter((row) =>
      ids ? ids.includes(row.id) : row.name.toLowerCase().includes(query),
    ),
    next: null,
  };
}

const RESULT: ImportClResult = {
  filesCreated: 18,
  filesSkipped: 0,
  firmwaresLinked: 17,
  issues: [],
};
const onBack = vi.fn();
/** Jalur berkas yang sudah ada di draf server. */
let existing: string[];
/** Jumlah folder komputer yang sudah tersimpan di server. */
let storedFolders: number;
const folderList = () =>
  Array.from({ length: storedFolders }, (_, index) => ({ area: 'computer', path: `f${index}` }));

beforeEach(() => {
  existing = [];
  storedFolders = 0;
  installIntersectionObserver();
  onBack.mockReset();
  apiMock.mockReset();
  apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
    if (id === 'clImport.run') return RESULT;
    if (id === 'clFiles.list') return existing.map((path) => ({ id: path, path, removed: false }));
    if (id === 'clFolders.list') return folderList();
    if (id === 'clBrands.options') return brandOptionsReply(input);
    throw new Error(`api tak terduga: ${id}`);
  });
});

const page = () => renderInRouter(<ImportPage onCancel={onBack} />);
const pickers = async () =>
  (await screen.findAllByTestId('file-picker-input')) as HTMLInputElement[];
const fillNetwork = async (computerIp = '192.168.88.9', prefix = '24') => {
  await userEvent.clear(screen.getByLabelText(/IP komputer/));
  await userEvent.type(screen.getByLabelText(/IP komputer/), computerIp);
  await userEvent.clear(screen.getByLabelText(/Panjang prefix/));
  await userEvent.type(screen.getByLabelText(/Panjang prefix/), prefix);
};
const pickBrands = async () => {
  await userEvent.click(screen.getByRole('combobox', { name: 'Merk untuk Mikrotik' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Mikrotik Indonesia' }));
  await userEvent.click(screen.getByRole('combobox', { name: 'Merk untuk Ubiquiti' }));
  await userEvent.click(await screen.findByRole('option', { name: 'Ubiquiti Networks' }));
};
const fillAll = async () => {
  await pickBrands();
  await fillNetwork();
};
const importButton = () => screen.getByRole('button', { name: 'Impor' }) as HTMLButtonElement;
const importCalls = () => apiMock.mock.calls.filter((call) => call[0] === 'clImport.run');

describe('ImportPage', () => {
  test('memilih config.QC dan skrip menampilkan ringkasan; Impor mengirim satu panggilan clImport.run', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles());
    expect(await screen.findByText(/17 firmware/)).toBeTruthy();
    expect(hasUnsavedChanges()).toBe(true);
    expect(screen.getByText(/17 skrip/)).toBeTruthy();
    await fillAll();
    await userEvent.click(screen.getByRole('button', { name: 'Impor' }));
    await waitFor(() => expect(importCalls()).toHaveLength(1));
    const sent = importCalls()[0]?.[1] as ImportClInput;
    expect(sent.firmwares).toHaveLength(17);
    expect(sent.scripts).toHaveLength(17);
    expect(sent.settings.router.ip).toBe('192.168.88.2');
    expect(sent.settings.network).toEqual({ computerIp: '192.168.88.9', prefixLength: 24 });
    // Skema 3: satu profil per driver berkunci id Merk yang dipilih; firmware dan skrip membawa id Merk yang sama.
    expect(sent.settings.schema).toBe(3);
    expect(sent.settings.profiles.map((profile) => [profile.brandId, profile.driver])).toEqual([
      ['b-mikrotik', 'mikrotik'],
      ['b-ubiquiti', 'ubiquiti'],
    ]);
    expect(sent.firmwares.filter((fw) => fw.brandId === 'b-mikrotik')).toHaveLength(8);
    expect(sent.firmwares.filter((fw) => fw.brandId === 'b-ubiquiti')).toHaveLength(9);
    expect(sent.scripts.every((script) => script.brandId.startsWith('b-'))).toBe(true);
    // Laporan hasil.
    expect(await screen.findByText(/18 berkas dibuat/)).toBeTruthy();
    expect(hasUnsavedChanges()).toBe(false);
    expect(screen.getByText(/17 firmware dikaitkan/)).toBeTruthy();
  });

  test('Impor nonaktif sampai kedua Merk dipilih; Merk yang sama tidak ditawarkan di field lain', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles());
    expect(await screen.findByText(/17 firmware/)).toBeTruthy();
    await fillNetwork();
    expect(importButton().disabled).toBe(true);
    await userEvent.click(screen.getByRole('combobox', { name: 'Merk untuk Mikrotik' }));
    await userEvent.click(await screen.findByRole('option', { name: 'Mikrotik Indonesia' }));
    expect(importButton().disabled).toBe(true);
    await userEvent.click(screen.getByRole('combobox', { name: 'Merk untuk Ubiquiti' }));
    const offered = (await screen.findAllByRole('option')).map((option) => option.textContent);
    expect(offered).toEqual(['Ubiquiti Networks']);
    await userEvent.click(screen.getByRole('option', { name: 'Ubiquiti Networks' }));
    expect(importButton().disabled).toBe(false);
    expect(importCalls()).toHaveLength(0);
  });

  test('Impor nonaktif sampai IP komputer dan prefix diisi sah; tak ada tebakan bawaan', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles());
    expect(await screen.findByText(/17 firmware/)).toBeTruthy();
    await pickBrands();
    expect((screen.getByLabelText(/IP komputer/) as HTMLInputElement).value).toBe('');
    expect((screen.getByLabelText(/Panjang prefix/) as HTMLInputElement).value).toBe('');
    expect(importButton().disabled).toBe(true);
    await userEvent.type(screen.getByLabelText(/IP komputer/), '300.1.1.1');
    await userEvent.type(screen.getByLabelText(/Panjang prefix/), '24');
    expect(await screen.findByText(/bukan alamat IPv4 yang sah/)).toBeTruthy();
    expect(importButton().disabled).toBe(true);
    await userEvent.clear(screen.getByLabelText(/IP komputer/));
    await userEvent.type(screen.getByLabelText(/IP komputer/), '192.168.88.9');
    await userEvent.clear(screen.getByLabelText(/Panjang prefix/));
    await userEvent.type(screen.getByLabelText(/Panjang prefix/), '40');
    expect(await screen.findByText(/bilangan bulat 1-32/)).toBeTruthy();
    expect(importButton().disabled).toBe(true);
    await userEvent.clear(screen.getByLabelText(/Panjang prefix/));
    await userEvent.type(screen.getByLabelText(/Panjang prefix/), '24');
    expect(importButton().disabled).toBe(false);
    expect(importCalls()).toHaveLength(0);
  });

  test('masalah dari parser tampil dan tombol Impor dapat dipakai bila jaringan terisi (hanya peringatan)', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    const withoutAc = fixtureFiles().filter((file) => file.name !== 'mikrotik-ac.txt');
    await userEvent.upload(scripts as HTMLInputElement, withoutAc);
    expect(await screen.findByText(/mikrotik-ac\.txt/)).toBeTruthy();
    await fillAll();
    expect(importButton().disabled).toBe(false);
  });

  test('config.QC rusak: pesan galat dan Impor nonaktif', async () => {
    await page();
    const [config] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile('{ rusak'));
    expect(await screen.findByText(/config\.QC bukan JSON yang valid/)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Impor' }) as HTMLButtonElement).disabled).toBe(
      true,
    );
  });

  test('tanpa config.QC: Impor nonaktif', async () => {
    await page();
    expect(
      ((await screen.findByRole('button', { name: 'Impor' })) as HTMLButtonElement).disabled,
    ).toBe(true);
  });

  test('impor besar dipecah: firmware hanya di panggilan terakhir dan laporan digabung', async () => {
    const firmware: Record<string, { label: string; file: string }> = {};
    const scripts: File[] = [];
    for (let index = 0; index < 120; index += 1) {
      firmware[`F${index}`] = { label: `F${index}`, file: `f${index}.txt` };
      scripts.push(new File([`# skrip ${index}`], `f${index}.txt`));
    }
    const config = JSON.stringify({
      server: { ip: '192.168.88.2', interfaceBridge: 'BridgeAll' },
      mikrotik: { folder: 'MIKROTIK', firmware },
    });
    apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
      if (id === 'clImport.run') {
        return { filesCreated: 60, filesSkipped: 0, firmwaresLinked: 0, issues: [] };
      }
      if (id === 'clBrands.options') return brandOptionsReply(input);
      if (id === 'clFiles.list' || id === 'clFolders.list') return [];
      throw new Error(`api tak terduga: ${id}`);
    });
    await page();
    const [configInput, scriptsInput] = await pickers();
    await userEvent.upload(configInput as HTMLInputElement, configFile(config));
    await userEvent.upload(scriptsInput as HTMLInputElement, scripts);
    await screen.findByRole('button', { name: 'Impor' });
    await fillAll();
    await userEvent.click(importButton());
    await waitFor(() => expect(importCalls()).toHaveLength(2));
    const [first, second] = importCalls().map((call) => call[1] as ImportClInput);
    expect(first?.scripts).toHaveLength(100);
    expect(second?.scripts).toHaveLength(20);
    expect(first?.firmwares).toHaveLength(0);
    expect(second?.firmwares).toHaveLength(120);
    expect(first?.settings).toEqual(second?.settings);
    expect(first?.settings.network.computerIp).toBe('192.168.88.9');
    expect(await screen.findByText(/120 berkas dibuat/)).toBeTruthy();
  });

  test('impor yang gagal di tengah tetap dihitung belum tersimpan', async () => {
    const firmware: Record<string, { label: string; file: string }> = {};
    const scripts: File[] = [];
    for (let index = 0; index < 120; index += 1) {
      firmware[`F${index}`] = { label: `F${index}`, file: `f${index}.txt` };
      scripts.push(new File([`# skrip ${index}`], `f${index}.txt`));
    }
    const config = JSON.stringify({
      server: { ip: '192.168.88.2', interfaceBridge: 'BridgeAll' },
      mikrotik: { folder: 'MIKROTIK', firmware },
    });
    apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
      if (id === 'clImport.run') {
        if (importCalls().length > 1) throw new Error('putus');
        return { filesCreated: 60, filesSkipped: 0, firmwaresLinked: 0, issues: [] };
      }
      if (id === 'clBrands.options') return brandOptionsReply(input);
      if (id === 'clFiles.list' || id === 'clFolders.list') return [];
      throw new Error(`api tak terduga: ${id}`);
    });
    await page();
    const [configInput, scriptsInput] = await pickers();
    await userEvent.upload(configInput as HTMLInputElement, configFile(config));
    await userEvent.upload(scriptsInput as HTMLInputElement, scripts);
    await screen.findByRole('button', { name: 'Impor' });
    await fillAll();
    await userEvent.click(importButton());
    expect(await screen.findByText(/60 berkas dibuat/)).toBeTruthy();
    expect(hasUnsavedChanges()).toBe(true);
  });

  test('temuan dari server ditampilkan di laporan', async () => {
    apiMock.mockImplementation(async (id: string, input: Record<string, unknown>) => {
      if (id === 'clImport.run') {
        return {
          ...RESULT,
          issues: [
            {
              severity: 'warning',
              code: 'IMPORT_CONTENT_DIFFERS',
              path: 'MIKROTIK/mikrotik-ac.txt',
              message: 'Berkas sudah ada dengan isi berbeda; dilewati',
            },
          ],
        };
      }
      if (id === 'clBrands.options') return brandOptionsReply(input);
      if (id === 'clFiles.list' || id === 'clFolders.list') return [];
      throw new Error(`api tak terduga: ${id}`);
    });
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles());
    await screen.findByRole('button', { name: 'Impor' });
    await fillAll();
    await userEvent.click(importButton());
    expect(await screen.findByText('Berkas sudah ada dengan isi berbeda; dilewati')).toBeTruthy();
  });
});

describe('ImportPage: beberapa folder dan batas ukuran', () => {
  test('pilihan berikutnya MENAMBAH (folder MIKROTIK lalu UBIQUITI), bukan mengganti', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles(['MIKROTIK']));
    expect(await screen.findByText(/8 skrip/)).toBeTruthy();
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles(['UBIQUITI']));
    expect(await screen.findByText(/17 firmware, 17 skrip siap diimpor/)).toBeTruthy();
    expect(screen.getByText('Pilihan 1')).toBeTruthy();
    expect(screen.getByText('Pilihan 2')).toBeTruthy();
    await fillAll();
    await userEvent.click(screen.getByRole('button', { name: 'Impor' }));
    await waitFor(() => expect(importCalls()).toHaveLength(1));
    const sent = importCalls()[0]?.[1] as ImportClInput | undefined;
    expect(sent?.scripts).toHaveLength(17);
  });

  test('berkas dapat dihapus dari daftar terpilih, juga satu pilihan sekaligus', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles(['MIKROTIK']));
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles(['UBIQUITI']));
    await userEvent.click(
      await screen.findByRole('button', { name: 'Hapus skrip mikrotik-ac.txt' }),
    );
    expect(await screen.findByText(/16 skrip siap diimpor/)).toBeTruthy();
    await userEvent.click(screen.getByRole('button', { name: 'Hapus Pilihan 2' }));
    expect(await screen.findByText(/7 skrip siap diimpor/)).toBeTruthy();
  });

  test('nama berkas sama dengan isi berbeda di dua pilihan dilaporkan sebagai masalah', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    await userEvent.upload(scripts as HTMLInputElement, fixtureFiles(['MIKROTIK']));
    await userEvent.upload(scripts as HTMLInputElement, [new File(['# lain'], 'mikrotik-ac.txt')]);
    expect(await screen.findByText(/mikrotik-ac\.txt dipilih lebih dari satu kali/)).toBeTruthy();
  });

  test('skrip lebih besar dari batas ditolak tanpa dibaca dan alasannya tampil', async () => {
    await page();
    const [config, scripts] = await pickers();
    await userEvent.upload(config as HTMLInputElement, configFile());
    const big = new File(['x'.repeat(CL_TEXT_MAX_BYTES + 1)], 'besar.txt');
    const textSpy = vi.spyOn(big, 'text');
    await userEvent.upload(scripts as HTMLInputElement, [big]);
    expect(await screen.findByText(/besar\.txt.*melebihi batas/)).toBeTruthy();
    expect(textSpy).not.toHaveBeenCalled();
    expect(screen.queryByRole('button', { name: 'Hapus skrip besar.txt' })).toBeNull();
  });

  test('config.QC yang terlalu besar ditolak tanpa dibaca', async () => {
    await page();
    const [config] = await pickers();
    const big = new File(['x'.repeat(600 * 1024)], 'config.QC');
    const textSpy = vi.spyOn(big, 'text');
    await userEvent.upload(config as HTMLInputElement, big);
    expect(await screen.findByText(/config\.QC.*melebihi batas/)).toBeTruthy();
    expect(textSpy).not.toHaveBeenCalled();
  });
});

describe('ImportPage: nama berkas disesuaikan', () => {
  const small = (...names: string[]) =>
    configFile(
      JSON.stringify({
        server: { ip: '10.0.0.2', interfaceBridge: 'br' },
        mikrotik: {
          folder: 'MIKROTIK',
          firmware: Object.fromEntries(names.map((file, i) => [`F${i}`, { label: file, file }])),
        },
      }),
    );
  const read = async (names: string[], scripts = names.map((name) => new File(['# x'], name))) => {
    await page();
    const [config, picker] = await pickers();
    await userEvent.upload(config as HTMLInputElement, small(...names));
    await userEvent.upload(picker as HTMLInputElement, scripts);
    expect(await screen.findByText(new RegExp(`${names.length} firmware`))).toBeTruthy();
  };

  test('daftar lama → baru tampil dan impor tetap dapat jalan', async () => {
    await read(['a b.rsc']);
    expect(await screen.findByText('MIKROTIK/a b.rsc → MIKROTIK/a-b.rsc')).toBeTruthy();
    await fillAll();
    expect(importButton().disabled).toBe(false);
  });

  test('tabrakan nama: alasannya tampil dan tombol Impor nonaktif', async () => {
    await read(['a-b.rsc', 'a b.rsc']);
    expect(await screen.findByText(/Impor ditahan/)).toBeTruthy();
    expect(screen.getByText(/"MIKROTIK\/a-b\.rsc" dan "MIKROTIK\/a b\.rsc"/)).toBeTruthy();
    await fillAll();
    expect(importButton().disabled).toBe(true);
  });

  test('folder yang akan melewati batas menahan impor', async () => {
    storedFolders = 20;
    await read(['a.rsc']);
    expect(await screen.findByText(/Paling banyak 20 folder: impor ini menambah 1/)).toBeTruthy();
    await fillAll();
    expect(importButton().disabled).toBe(true);
  });

  test('berkas bernama persis sama di draf tidak disesuaikan', async () => {
    existing = ['MIKROTIK/a b.rsc'];
    await read(['a b.rsc']);
    await fillAll();
    await waitFor(() => expect(importButton().disabled).toBe(false));
    expect(screen.queryByText(/→/)).toBeNull();
    await userEvent.click(importButton());
    await waitFor(() => expect(importCalls()).toHaveLength(1));
    const sent = importCalls()[0]?.[1] as ImportClInput;
    expect(sent.scripts.map((script) => script.path)).toEqual(['MIKROTIK/a b.rsc']);
  });

  test('berkas gambar yang diberi nama skrip dikenali dari isinya dan tidak dikirim', async () => {
    const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
    await read(['logo.rsc'], [new File([png], 'logo.rsc')]);
    expect(
      await screen.findByText('Berkas MIKROTIK/logo.rsc ditolak (isinya gambar); tidak diimpor'),
    ).toBeTruthy();
    expect(screen.getByText(/0 skrip/)).toBeTruthy();
  });

  test('daftar berkas draf gagal dimuat: impor ditahan dan bisa dicoba lagi', async () => {
    let fail = true;
    const base = apiMock.getMockImplementation() as (...args: unknown[]) => Promise<unknown>;
    apiMock.mockImplementation(async (id: string, input: unknown) => {
      if (id === 'clFiles.list' && fail) throw new Error('putus');
      return base(id, input);
    });
    await read(['a.rsc']);
    await fillAll();
    expect(await screen.findByText(/Daftar berkas draf tidak dapat dimuat/)).toBeTruthy();
    expect(importButton().disabled).toBe(true);
    fail = false;
    await userEvent.click(screen.getByRole('button', { name: 'Coba lagi' }));
    await waitFor(() => expect(importButton().disabled).toBe(false));
  });
});
