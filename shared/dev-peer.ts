/**
 * Header yang dipasang proxy dev Vite (`web/src/app/dev-proxy.ts`) berisi alamat TCP peminta ASLI. Server membacanya
 * hanya untuk dev-login (`devLoginEmailOf`): lewat proxy, koneksi ke server selalu datang dari loopback.
 */
export const DEV_PEER_HEADER = 'x-qc-dev-peer';
