/**
 * Mission limits read at module evaluation by modules that mission-contract.ts itself reaches. This module imports
 * nothing, so loading mission-contract.ts first can never hit an uninitialised binding (DEC-042).
 */

/** Environment recoveries allowed per work order before a human must decide (DEC-036). */
export const MAX_MISSION_ENVIRONMENT_RECOVERIES = 2;
