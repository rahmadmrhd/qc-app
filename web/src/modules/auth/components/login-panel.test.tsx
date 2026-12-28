import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, test, vi } from 'vitest';
import { LoginPanel } from './login-panel';

test('menampilkan email yang belum terdaftar dan tautan login ke /auth/login', () => {
  render(
    <LoginPanel
      loginUrl="/auth/login"
      authError="NOT_WHITELISTED"
      authErrorEmail="asing@gmail.com"
    />,
  );
  expect(screen.getByText(/asing@gmail\.com belum terdaftar/)).toBeInTheDocument();
  const link = screen.getByRole('link', { name: 'Masuk dengan Google' });
  expect(link).toHaveAttribute('href', '/auth/login');
});

test('NOT_WHITELISTED tanpa email memakai pesan umum', () => {
  render(<LoginPanel loginUrl="/auth/login" authError="NOT_WHITELISTED" authErrorEmail={null} />);
  expect(screen.getByText(/Email Anda belum terdaftar/)).toBeInTheDocument();
});

test('menampilkan pesan login gagal', () => {
  render(<LoginPanel loginUrl="/auth/login" authError="LOGIN_FAILED" authErrorEmail={null} />);
  expect(screen.getByText('Login gagal')).toBeInTheDocument();
});

test('NOT_WHITELISTED dengan bukti login: kirim permintaan tanpa mengirim email', async () => {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    if (url !== '/auth/access-request') return Response.json({ version: '1.2.3' });
    return init?.method === 'POST'
      ? Response.json({ ok: true, status: 'sent' })
      : Response.json({ email: 'asing@gmail.com' });
  });
  vi.stubGlobal('fetch', fetchMock);
  try {
    render(<LoginPanel loginUrl="/auth/login" authError="NOT_WHITELISTED" authErrorEmail={null} />);
    await userEvent.click(await screen.findByRole('button', { name: 'Kirim permintaan akses' }));
    expect(await screen.findByText(/Permintaan akses terkirim/)).toBeInTheDocument();
    const post = fetchMock.mock.calls.find(([, init]) => init?.method === 'POST');
    expect(post?.[1]?.body).toBe('{}');
    expect(screen.getByText(/Versi 1\.2\.3/)).toBeInTheDocument();
  } finally {
    vi.unstubAllGlobals();
  }
});
