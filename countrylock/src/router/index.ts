// Klien router hanya-baca (fase 5a): logika murni, tanpa I/O.
export type {
  ApplyFailure,
  ApplyFailureReason,
  ApplyObjectType,
  ApplyOp,
  ApplyPlanResult,
  ApplyStep,
  BuildApplyPlanResult,
} from './apply-plan';
export { buildApplyPlan, POOL_NAME_MAX } from './apply-plan';
export type { BlankFacts, BlankObject } from './blank';
export {
  blankFactsCommand,
  blankSetupScript,
  isBlank,
  parseBlankFacts,
  terminalExecute,
} from './blank';
export type {
  BundleRouterFile,
  RouterFilePlan,
  RouterFileSyncFailure,
  RouterFileSyncProgress,
  RouterFileSyncResult,
  RouterFilesRecord,
} from './files';
export {
  FILES_RECORD_MAX,
  FILES_SCRIPT_NAME,
  parseFilesRecord,
  peakExtraBytes,
  pendingFilesRecord,
  planRouterFiles,
  ROUTER_FILES_DIR,
  ROUTER_PART_SUFFIX,
  routerSyncState,
  serializeFilesRecord,
} from './files';
export { MARKER_SCRIPT_NAME, markerState, parseMarker } from './marker';
export type { BlankCandidate, MndpPacket } from './mndp';
// `sanitizeMndpText` bukan khusus MNDP secara fungsi (hanya namanya warisan dari modul asalnya): satu-satunya
// pembersih teks-tak-tepercaya murni di `countrylock/` (buang kontrol/bidi/zero-width, potong 100 code point) --
// dipakai ulang di sini oleh dialog "Terapkan konfigurasi router" untuk `ApplyFailure.routerDetail` (teks mentah
// dari badan jawaban router), bukan ditulis ulang sebagai fungsi baru.
export { blankCandidates, groupMndpDevices, parseMndp, sanitizeMndpText } from './mndp';
export type {
  DhcpServerEntry,
  ModeGoal,
  ModeMismatch,
  ModeSnapshot,
  ModeStep,
  RouterMode,
} from './mode-plan';
export {
  devicePortsOf,
  isDirectTarget,
  modeGoalOf,
  modeMismatches,
  modeMismatchMessage,
  planMode,
} from './mode-plan';
export {
  defaultCandidates,
  type PortConfigKind,
  portConflicts,
  SAFE_INTERFACE_NAME,
} from './port-usage';
export type { DhcpServerDiffFields, DiffItem, DiffItemKind, RouterDiff } from './reconcile';
export { diffRouter } from './reconcile';
export type { RotationStep } from './rotation-plan';
export { detectDrift, planSwitch } from './rotation-plan';
export type {
  RouterSetupFailure,
  RouterSetupInspection,
  RouterSetupResult,
  SetupCollection,
  SetupDeviceMode,
  SetupGoal,
  SetupSnapshot,
  SetupStep,
} from './setup-plan';
export {
  FACTORY_IP,
  FACTORY_USERNAME,
  fullDeviceModeName,
  planSetup,
  setupDeviceModeOf,
  setupGoalOf,
} from './setup-plan';
export type * from './types';
export type { JudgeRouterInput, RouterVerdictResult } from './verdict';
export { judgeRouter, REQUIRED_DEVICE_FEATURES } from './verdict';
export { routerMajor } from './version';
