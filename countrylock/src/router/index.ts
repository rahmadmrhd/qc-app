// Klien router hanya-baca (fase 5a): logika murni, tanpa I/O.
export type { ApplyObjectType, ApplyOp, ApplyStep, BuildApplyPlanResult } from './apply-plan';
export { buildApplyPlan } from './apply-plan';
export { MARKER_SCRIPT_NAME, markerState, parseMarker } from './marker';
export type { MndpPacket } from './mndp';
export { groupMndpDevices, parseMndp } from './mndp';
export type { DhcpServerDiffFields, DiffItem, DiffItemKind, RouterDiff } from './reconcile';
export { diffRouter } from './reconcile';
export type * from './types';
export type { JudgeRouterInput, RouterVerdictResult } from './verdict';
export { judgeRouter, REQUIRED_DEVICE_FEATURES } from './verdict';
export { routerMajor } from './version';
