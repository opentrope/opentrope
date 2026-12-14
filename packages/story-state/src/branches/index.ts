/**
 * OpenTrope — @opentrope/story-state (AGPL-3.0-only, Clean-Room Implementation)
 * CoW snapshot DAG & branch management barrel exports.
 */

export {
  BranchManager,
  type AddSwipeInput,
  type AppendFloorInput,
  type CommitChapterInput,
  type CommitVariableCheckpointInput,
  type EditNodeOptions,
  type ForkBranchOptions,
  type RollbackOptions,
} from "./dag.ts"

export { threeWayMergeTrees, type ThreeWayMergeOutput } from "./merge.ts"
