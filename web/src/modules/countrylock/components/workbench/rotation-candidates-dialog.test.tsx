// Dialog checklist kandidat rotasi interface (G2, fase 6 potongan): dibuka dari ikon di sebelah dropdown
// "Loncat ke interface" (Task 7 Ruling). Selalu "terbuka" saat dipasang (`Dialog open` dikunci true, lihat
// implementasi) -- induk (`SingleDeviceForm`) yang memutuskan kapan komponen ini dipasang/dilepas, pola yang sama
// dengan `CredentialDialog` (`prompt !== null`).

import type { RouterInterface } from '@countrylock/bridge-contract';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { RotationCandidatesDialog } from './rotation-candidates-dialog';

function iface(patch: Partial<RouterInterface> = {}): RouterInterface {
  return {
    name: 'ether1',
    running: true,
    mac: '00:11:22:33:44:55',
    type: 'ether',
    bridge: null,
    ...patch,
  };
}

describe('RotationCandidatesDialog', () => {
  test('router baru (savedCandidates=null): semua interface selain port komputer tercentang sebagai usulan awal; port komputer tak ditawarkan', () => {
    render(
      <RotationCandidatesDialog
        interfaces={[
          iface({ name: 'ether2' }),
          iface({ name: 'ether5' }),
          iface({ name: 'ether3' }),
        ]}
        computerPort="ether5"
        bridgeName="BridgeAll"
        savedCandidates={null}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('ether2')).toBeChecked();
    expect(screen.getByLabelText('ether3')).toBeChecked();
    expect(screen.queryByLabelText('ether5')).not.toBeInTheDocument();
  });

  test('router yang sudah pernah disimpan: hanya kandidat tersimpan yang tercentang', () => {
    render(
      <RotationCandidatesDialog
        interfaces={[
          iface({ name: 'ether2' }),
          iface({ name: 'ether5' }),
          iface({ name: 'ether3' }),
        ]}
        computerPort="ether5"
        bridgeName="BridgeAll"
        savedCandidates={['ether2']}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('ether2')).toBeChecked();
    expect(screen.getByLabelText('ether3')).not.toBeChecked();
  });

  test('menutup dialog tanpa menekan Simpan tidak memanggil onSave', () => {
    const onSave = vi.fn();
    render(
      <RotationCandidatesDialog
        interfaces={[iface({ name: 'ether2' }), iface({ name: 'ether5' })]}
        computerPort="ether5"
        bridgeName="BridgeAll"
        savedCandidates={null}
        onSave={onSave}
        onClose={vi.fn()}
      />,
    );
    fireEvent.click(screen.getByRole('button', { name: /batal/i }));
    expect(onSave).not.toHaveBeenCalled();
  });

  test('anggota bridge lain boleh dicentang dengan peringatan; port berkonfigurasi nonaktif beserta alasannya', () => {
    render(
      <RotationCandidatesDialog
        interfaces={[
          iface({ name: 'ether2', bridge: 'BridgeAll' }),
          iface({ name: 'ether1', bridge: 'UBNTSingle' }),
          iface({ name: 'ether3', blocked: 'Punya alamat IP' }),
        ]}
        computerPort="ether5"
        bridgeName="BridgeAll"
        savedCandidates={null}
        onSave={vi.fn()}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('ether1')).not.toBeDisabled();
    expect(screen.getByText(/Anggota UBNTSingle, dipindahkan ke BridgeAll/)).toBeInTheDocument();
    expect(screen.getByLabelText('ether2')).not.toBeDisabled();
    expect(screen.getByLabelText('ether3')).toBeDisabled();
    expect(screen.getByLabelText('ether3')).not.toBeChecked();
    expect(screen.getByText('Punya alamat IP')).toBeInTheDocument();
  });

  test('router baru (savedCandidates=null): interface milik bridge LAIN tidak tercentang sebagai usulan awal dan tidak ikut tersimpan', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(
      <RotationCandidatesDialog
        interfaces={[
          iface({ name: 'ether2', bridge: 'BridgeAll' }),
          iface({ name: 'ether1', bridge: 'UBNTSingle' }), // anggota bridge lain
        ]}
        computerPort="ether5"
        bridgeName="BridgeAll"
        savedCandidates={null}
        onSave={onSave}
        onClose={vi.fn()}
      />,
    );
    expect(screen.getByLabelText('ether1')).not.toBeChecked();
    expect(screen.getByLabelText('ether2')).toBeChecked();
    await user.click(screen.getByRole('button', { name: /simpan/i }));
    expect(onSave).toHaveBeenCalledWith(['ether2']);
  });

  test('Simpan memanggil onSave dengan interface yang tercentang', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();
    render(
      <RotationCandidatesDialog
        interfaces={[
          iface({ name: 'ether2' }),
          iface({ name: 'ether3' }),
          iface({ name: 'ether4' }),
        ]}
        computerPort="ether5"
        bridgeName="BridgeAll"
        savedCandidates={['ether2', 'ether3']}
        onSave={onSave}
        onClose={vi.fn()}
      />,
    );
    await user.click(screen.getByLabelText('ether4'));
    await user.click(screen.getByRole('button', { name: /simpan/i }));
    expect(onSave).toHaveBeenCalledWith(['ether2', 'ether3', 'ether4']);
  });
});
