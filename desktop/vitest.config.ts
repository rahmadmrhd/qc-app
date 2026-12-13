import { fileURLToPath } from 'node:url';
import { configDefaults, defineConfig } from 'vitest/config';

// Tes desktop berjalan di Node (bukan bun test): runtime tes sama dengan runtime yang dikirim.
// Kit spike (`scripts/spike/`, ~25 dtk, sebagian membuka soket) dikecualikan dari proses bawaan.
// Jalankan dengan: `QC_SPIKE=1 bunx vitest run scripts/spike`.
const spikeExclude = process.env.QC_SPIKE === '1' ? [] : ['scripts/spike/**'];

export default defineConfig({
  resolve: {
    alias: {
      '@countrylock': fileURLToPath(new URL('../countrylock/src', import.meta.url)),
      '@shared': fileURLToPath(new URL('../shared', import.meta.url)),
    },
  },
  test: {
    environment: 'node',
    include: [
      'src/**/*.test.ts',
      'spike/**/*.test.ts',
      'scripts/**/*.test.ts',
      'test-support/**/*.test.ts',
    ],
    exclude: [...configDefaults.exclude, ...spikeExclude],
    testTimeout: 30_000,
  },
});
