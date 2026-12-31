// Halaman beserta runtime yang di aplikasi dipasang di root (dipakai tes).
import type { QcBridge } from '@countrylock/bridge-contract';
import type { ComponentProps } from 'react';
import { CountryLockPage } from './country-lock-page';
import CountryLockRuntime from './country-lock-runtime';

export const pageWithRuntime = (
  bridge: QcBridge,
  props: ComponentProps<typeof CountryLockPage> = {},
) => (
  <>
    <CountryLockRuntime bridge={bridge} />
    <CountryLockPage {...props} />
  </>
);
