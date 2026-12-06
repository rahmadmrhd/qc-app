// Klien router hanya-baca (fase 5a): logika murni, tanpa I/O.
export { MARKER_SCRIPT_NAME, markerState, parseMarker } from './marker';
export type { MndpPacket } from './mndp';
export { groupMndpDevices, parseMndp } from './mndp';
export type * from './types';
export { routerMajor } from './version';
