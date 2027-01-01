import { act, renderHook, waitFor } from '@testing-library/react';
import { describe, expect, test } from 'vitest';
import { createFakeBridge } from './fake-bridge';
import {
  CREDENTIAL_HELD_MESSAGE,
  supportsCredentialQueue,
  useCredentials,
} from './use-credentials';

/** Jembatan yang belum punya kanal Task 15 (`list/update/remove`): `add/status/onChange` saja, seperti Task 12. */
function legacyBridge() {
  const bridge = createFakeBridge();
  // @ts-expect-error mensimulasikan jembatan lebih lama dari Task 15, sebelum kanal list/update/remove ditambah.
  bridge.credentials.list = undefined;
  return bridge;
}

describe('supportsCredentialQueue', () => {
  test('true untuk jembatan bawaan (sudah punya kanal Task 15); false tanpa list atau bridge null', () => {
    expect(supportsCredentialQueue(null)).toBe(false);
    expect(supportsCredentialQueue(createFakeBridge())).toBe(true);
    expect(supportsCredentialQueue(legacyBridge())).toBe(false);
  });
});

describe('useCredentials', () => {
  test('jembatan tanpa kanal list (lebih lama dari Task 15): supported false, rows kosong, add/update/remove tak memanggil apa pun', async () => {
    const bridge = legacyBridge();
    const { result } = renderHook(() => useCredentials(bridge));
    expect(result.current.supported).toBe(false);
    expect(result.current.rows).toEqual([]);
    await act(async () => {
      await result.current.add({ username: 'a', password: 'b' });
      await result.current.update(1, { username: 'a', password: 'b' });
      await result.current.remove(1);
    });
    expect(bridge.credentialAdds).toEqual([]);
    expect(bridge.credentialEntries).toEqual([]);
  });

  test('rows memuat credentialList() awal lengkap dengan sandi apa adanya', async () => {
    const bridge = createFakeBridge();
    bridge.setCredentialEntries([{ id: 1, username: 'op', password: 'Sandi1' }]);
    const { result } = renderHook(() => useCredentials(bridge));
    expect(result.current.supported).toBe(true);
    await waitFor(() =>
      expect(result.current.rows).toEqual([{ id: 1, username: 'op', password: 'Sandi1' }]),
    );
  });

  test('onChange (tanpa muatan) memuat ulang daftar', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useCredentials(bridge));
    await waitFor(() => expect(result.current.rows).toEqual([]));
    act(() => bridge.setCredentialEntries([{ id: 5, username: 'op', password: 'Sandi5' }]));
    await waitFor(() =>
      expect(result.current.rows).toEqual([{ id: 5, username: 'op', password: 'Sandi5' }]),
    );
  });

  test('add memanggil credentials.add dengan argumen yang benar lalu rows memuat entri baru', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useCredentials(bridge));
    await act(async () => {
      await result.current.add({ username: 'op3', password: 'Sandi3' });
    });
    expect(bridge.credentialAdds).toEqual([{ username: 'op3', password: 'Sandi3' }]);
    await waitFor(() =>
      expect(result.current.rows).toEqual([{ id: 1, username: 'op3', password: 'Sandi3' }]),
    );
  });

  test('update sukses memanggil credentials.update(id, c); rows mengikuti nilai baru', async () => {
    const bridge = createFakeBridge();
    bridge.setCredentialEntries([{ id: 1, username: 'lama', password: 'x' }]);
    const { result } = renderHook(() => useCredentials(bridge));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    await act(async () => {
      await result.current.update(1, { username: 'baru', password: 'y' });
    });
    await waitFor(() =>
      expect(result.current.rows).toEqual([{ id: 1, username: 'baru', password: 'y' }]),
    );
  });

  test('remove sukses memanggil credentials.remove(id); baris hilang dari rows', async () => {
    const bridge = createFakeBridge();
    bridge.setCredentialEntries([{ id: 1, username: 'a', password: 'x' }]);
    const { result } = renderHook(() => useCredentials(bridge));
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    await act(async () => {
      await result.current.remove(1);
    });
    await waitFor(() => expect(result.current.rows).toEqual([]));
  });

  test('update/remove ditolak proses utama (id tak ada atau dipegang) melempar galat, bukan senyap', async () => {
    const bridge = createFakeBridge();
    const { result } = renderHook(() => useCredentials(bridge));
    await expect(result.current.update(99, { username: 'x', password: 'y' })).rejects.toThrow(
      CREDENTIAL_HELD_MESSAGE,
    );
    await expect(result.current.remove(99)).rejects.toThrow(CREDENTIAL_HELD_MESSAGE);
  });

  test('dilepas (unmount) berhenti berlangganan onChange tanpa melempar', async () => {
    const bridge = createFakeBridge();
    const { result, unmount } = renderHook(() => useCredentials(bridge));
    await waitFor(() => expect(result.current.rows).toEqual([]));
    unmount();
    expect(() =>
      bridge.setCredentialEntries([{ id: 9, username: 'z', password: 'z' }]),
    ).not.toThrow();
  });

  test('jembatan v32: ocrSupported true dan rows mempertahankan field OCR (source, state, serial, altIndex, altTotal, original)', async () => {
    const bridge = createFakeBridge({ version: 32 });
    bridge.setCredentialEntries([
      {
        id: 7,
        username: 'admin',
        password: 'AOB1',
        source: 'ocr-computer',
        state: 'trying',
        altIndex: 1,
        altTotal: 3,
        original: 'A0B1',
        serial: 'SN-77',
      },
    ]);
    const { result } = renderHook(() => useCredentials(bridge));
    expect(result.current.ocrSupported).toBe(true);
    await waitFor(() => expect(result.current.rows).toHaveLength(1));
    expect(result.current.rows[0]).toMatchObject({
      id: 7,
      source: 'ocr-computer',
      state: 'trying',
      altIndex: 1,
      altTotal: 3,
      original: 'A0B1',
      serial: 'SN-77',
    });
  });

  test('jembatan v31: ocrSupported false walau addScan ada di objek palsu', () => {
    const bridge = createFakeBridge({ version: 31 });
    const { result } = renderHook(() => useCredentials(bridge));
    expect(result.current.ocrSupported).toBe(false);
  });
});
