import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from '@tanstack/react-router';
import { act, render, screen } from '@testing-library/react';
import { afterEach, expect, test, vi } from 'vitest';
import { UploadLeaveGuard } from './upload-leave-guard';

const suspended = vi.hoisted(() => ({ value: false }));
const session = vi.hoisted(() => ({ signedIn: true }));
vi.mock('@/modules/auth/session', () => ({ isAuthenticated: () => session.signedIn }));
vi.mock('@/modules/serial/lib/draft-store', () => ({
  draftWritesSuspended: () => suspended.value,
}));

afterEach(() => {
  suspended.value = false;
  session.signedIn = true;
  vi.restoreAllMocks();
});

async function renderGuard() {
  const root = createRootRoute();
  const router = createRouter({
    routeTree: root.addChildren([
      createRoute({
        getParentRoute: () => root,
        path: '/',
        component: () => (
          <>
            <p>asal</p>
            <UploadLeaveGuard />
          </>
        ),
      }),
      createRoute({ getParentRoute: () => root, path: '/lain', component: () => <p>tujuan</p> }),
    ]),
    history: createMemoryHistory({ initialEntries: ['/'] }),
  });
  render(<RouterProvider router={router} />);
  await screen.findByText('asal');
  return () => act(async () => void router.navigate({ to: '/lain' as '/' }));
}

test('pindah halaman selagi unggahan belum selesai ditanyakan, dan Batal tetap di halaman', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const leave = await renderGuard();
  await leave();
  expect(confirm).toHaveBeenCalledTimes(1);
  expect(screen.getByText('asal')).toBeInTheDocument();
});

test('keluar akun tidak ditahan', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const leave = await renderGuard();
  suspended.value = true;
  await leave();
  expect(await screen.findByText('tujuan')).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
});

test('pengalihan karena sesi berakhir tidak ditanya', async () => {
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
  const leave = await renderGuard();
  session.signedIn = false;
  await leave();
  expect(await screen.findByText('tujuan')).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
});
