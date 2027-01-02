import { DEFAULT_LABEL_FORMAT } from '@countrylock/ocr/label-format';
import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, test, vi } from 'vitest';
import { pickSelect } from '@/test/link-field';
import { LabelFormatDialog } from './label-format-dialog';

describe('LabelFormatDialog', () => {
  test('menampilkan dua isian dan pilihan Isi password lalu menyimpan format baru', async () => {
    const onSave = vi.fn();
    const onOpenChange = vi.fn();
    const user = userEvent.setup();

    render(
      <LabelFormatDialog
        open
        onOpenChange={onOpenChange}
        brandName="Mikrotik"
        format={DEFAULT_LABEL_FORMAT}
        onSave={onSave}
      />,
    );

    const dlg = screen.getByRole('alertdialog');
    const userInput = within(dlg).getByLabelText('Username');
    const passInput = within(dlg).getByLabelText('Password');
    expect(userInput).toHaveValue('{username|user}');
    expect(passInput).toHaveValue('{password|pass|pw}');

    await user.clear(userInput);
    await user.type(userInput, 'admin');
    await user.clear(passInput);
    await user.click(passInput);
    await user.paste('{pwd|pass}');
    await pickSelect(within(dlg), 'Isi password', 'Huruf besar, kecil, dan angka');

    await user.click(within(dlg).getByRole('button', { name: 'Simpan' }));

    expect(onSave).toHaveBeenCalledWith({
      username: 'admin',
      password: '{pwd|pass}',
      charset: 'mixed',
    });
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  test('password tanpa {...} menampilkan pesan validasi dan menonaktifkan Simpan', async () => {
    const onSave = vi.fn();
    const user = userEvent.setup();

    render(
      <LabelFormatDialog
        open
        onOpenChange={vi.fn()}
        format={DEFAULT_LABEL_FORMAT}
        onSave={onSave}
      />,
    );

    const dlg = screen.getByRole('alertdialog');
    const passInput = within(dlg).getByLabelText('Password');
    await user.clear(passInput);
    await user.type(passInput, 'admin123');

    expect(within(dlg).getByRole('alert')).toHaveTextContent(/wajib memakai/i);
    expect(within(dlg).getByRole('button', { name: 'Simpan' })).toBeDisabled();
    expect(onSave).not.toHaveBeenCalled();
  });
});
