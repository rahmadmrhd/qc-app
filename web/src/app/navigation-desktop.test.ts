import type { MeDto } from '@shared/contract';
import { expect, test } from 'vitest';
import { flattenNavItems, NAV_GROUPS, visibleNavGroups } from './navigation';

const me: MeDto = {
  email: 'a@gmail.com',
  name: 'A',
  isSuperAdmin: true,
  permissions: {
    access: 'manage',
    item: 'manage',
    qrcode: 'manage',
    handover: 'manage',
    qc: 'manage',
    stock: 'manage',
    sticker: 'manage',
    stickerstock: 'manage',
    serial: 'manage',
    serialservice: 'manage',
    serialwh: 'none',
    arrival: 'none',
    countrylock: 'none',
    dashboard: 'none',
    qcform: 'none',
  },
  businessUnits: [],
  canManageSerialSettings: true,
  sharedAccount: false,
  locations: [],
};

const noPermissions = (isSuperAdmin: boolean, countrylock: 'none' | 'view'): MeDto => ({
  ...me,
  isSuperAdmin,
  permissions: {
    ...(Object.fromEntries(
      Object.keys(me.permissions).map((key) => [key, 'none']),
    ) as MeDto['permissions']),
    countrylock,
    dashboard: 'none',
    qcform: 'none',
  },
});

const namesFor = (user: MeDto, desktop: boolean) =>
  flattenNavItems(visibleNavGroups(NAV_GROUPS, user, undefined, desktop)).map((i) => i.label);

test('menu Country Lock tampil di peramban dan desktop hanya bagi yang berizin countrylock', () => {
  const allowed = noPermissions(false, 'view');
  expect(namesFor(allowed, false)).toContain('Country Lock');
  expect(namesFor(allowed, true)).toContain('Country Lock');
  const denied = noPermissions(false, 'none');
  expect(namesFor(denied, false)).not.toContain('Country Lock');
  expect(namesFor(denied, true)).not.toContain('Country Lock');
});

test('di peramban butir Country Lock membuka aplikasi desktop; di desktop rute biasa', () => {
  const item = flattenNavItems(NAV_GROUPS).find((i) => i.label === 'Country Lock');
  expect(item?.opensDesktopApp).toBe(true);
  expect(item?.to).toBe('/country-lock');
});

test('butir Aplikasi Desktop tampil di peramban tanpa izin apa pun dan tersembunyi di aplikasi desktop', () => {
  const nobody = noPermissions(false, 'none');
  expect(namesFor(nobody, false)).toContain('Aplikasi Desktop');
  expect(namesFor(nobody, true)).not.toContain('Aplikasi Desktop');
  const item = flattenNavItems(NAV_GROUPS).find((i) => i.label === 'Aplikasi Desktop');
  expect(item?.to).toBe('/desktop');
  expect(item?.webOnly).toBe(true);
});

test('P8: Aplikasi Desktop dan Country Lock disembunyikan di ponsel (hideOnPhone); butir lain tak terpengaruh', () => {
  const allowed = noPermissions(false, 'view');
  const names = (desktop: boolean, phone: boolean) =>
    flattenNavItems(visibleNavGroups(NAV_GROUPS, allowed, undefined, desktop, phone)).map(
      (i) => i.label,
    );
  expect(names(false, true)).not.toContain('Aplikasi Desktop');
  expect(names(false, true)).not.toContain('Country Lock');
  // Aplikasi desktop (Electron) dengan jendela sempit: Country Lock tetap tampil (hideOnPhone hanya untuk ponsel).
  expect(names(true, true)).toContain('Country Lock');
  expect(names(false, false)).toContain('Aplikasi Desktop');
  expect(names(false, false)).toContain('Country Lock');
  // Butir yang tidak bertanda hideOnPhone tetap ada di ponsel.
  expect(names(false, true)).toContain('Beranda');
  const flagged = flattenNavItems(NAV_GROUPS)
    .filter((i) => i.hideOnPhone)
    .map((i) => i.label);
  expect(flagged.sort()).toEqual(['Aplikasi Desktop', 'Country Lock']);
});
