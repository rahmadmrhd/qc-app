// Menjalankan tes di `scripts/`. Batas waktu per tes sama dengan `qc guards` (bawaan Bun 5 dtk terlalu pendek).
import { TEST_TIMEOUT_MS } from './cli/lib/guards';

const args = ['test', './scripts', '--timeout', String(TEST_TIMEOUT_MS)];

const proc = Bun.spawn([process.execPath, ...args], { stdout: 'inherit', stderr: 'inherit' });
process.exit(await proc.exited);
