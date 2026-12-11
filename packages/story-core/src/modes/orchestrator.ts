/**
 * @opentrope/story-core — Unified 3-Mode Primary Orchestrator
 * SPDX-License-Identifier: AGPL-3.0-only
 *
 * Coordinates active primary mode (`plan` | `write` | `tavern`), enforces
 * mode-specific filesystem write guards on host tool invocations, clamps
 * tool-calling turns automatically, and exposes `plan`, `write`, and `tavern`
 * controllers under a single ergonomic orchestrator instance.
 */

import type {
  ChatMessage,
  HostToolSpec,
  PresetSamplingParams,
  StoryMode,
  StoryStateBridge,
} from "../types.ts"
import { StreamToDiskPipeline } from "../pipeline/stream-to-disk.ts"
import { ToolTurnClamper, type ToolTurnClampResult } from "../pipeline/tool-turn-clamper.ts"
import { PlanModeController } from "./plan-mode.ts"
import { TavernModeController } from "./tavern-mode.ts"
import { PlanWriteGuard, type WriteGuardDecision } from "./write-guard.ts"
import { WriteModeController } from "./write-mode.ts"

export interface ModeTransitionEvent {
  from: StoryMode
  to: StoryMode
  timestamp: string
  activeBranchId: string
}

export class PrimaryModeOrchestrator {
  private currentMode: StoryMode
  private activeBranchId: string
  readonly bookRoot: string
  readonly writeGuard: PlanWriteGuard
  readonly toolClamper: ToolTurnClamper
  readonly plan: PlanModeController
  readonly write: WriteModeController
  readonly tavern?: TavernModeController
  private readonly listeners: Array<(ev: ModeTransitionEvent) => void> = []

  constructor(options: {
    bookRoot: string
    initialMode?: StoryMode
    activeBranchId?: string
    pipeline: StreamToDiskPipeline
    storyState?: StoryStateBridge
    toolClamper?: ToolTurnClamper
  }) {
    this.bookRoot = options.bookRoot
    this.currentMode = options.initialMode ?? "plan"
    this.activeBranchId = options.activeBranchId ?? "main"
    this.writeGuard = new PlanWriteGuard(options.bookRoot)
    this.toolClamper = options.toolClamper ?? new ToolTurnClamper()
    this.plan = new PlanModeController(options.bookRoot, this.writeGuard)
    this.write = new WriteModeController({
      bookRoot: options.bookRoot,
      pipeline: options.pipeline,
      storyState: options.storyState,
    })
    if (options.storyState) {
      this.tavern = new TavernModeController({
        bookRoot: options.bookRoot,
        pipeline: options.pipeline,
        storyState: options.storyState,
        guard: this.writeGuard,
      })
    }
  }

  getMode(): StoryMode {
    return this.currentMode
  }

  getActiveBranchId(): string {
    return this.activeBranchId
  }

  setActiveBranchId(branchId: string): void {
    this.activeBranchId = branchId
  }

  switchMode(nextMode: StoryMode): ModeTransitionEvent {
    const event: ModeTransitionEvent = {
      from: this.currentMode,
      to: nextMode,
      timestamp: new Date().toISOString(),
      activeBranchId: this.activeBranchId,
    }
    this.currentMode = nextMode
    for (const listener of this.listeners) {
      listener(event)
    }
    return event
  }

  onModeChange(listener: (ev: ModeTransitionEvent) => void): () => void {
    this.listeners.push(listener)
    return () => {
      const idx = this.listeners.indexOf(listener)
      if (idx >= 0) this.listeners.splice(idx, 1)
    }
  }

  /**
   * Intercepts any host file-mutating tool invocation and enforces active mode rules.
   */
  guardToolExecution(toolName: string, input: Record<string, unknown>): WriteGuardDecision[] {
    return this.writeGuard.guardToolInvocation(this.currentMode, toolName, input)
  }

  /**
   * Prepares messages & sampling for tool-calling turns (coordinator, story-explorer, etc.),
   * automatically clamping high creative temperature and stripping trailing assistant prefills.
   */
  prepareToolCallingTurn(
    messages: ChatMessage[],
    sampling: PresetSamplingParams,
    hostTools: HostToolSpec[],
  ): ToolTurnClampResult {
    if (!this.toolClamper.requiresClamping(hostTools)) {
      return {
        messages: messages.map((m) => ({ ...m })),
        sampling: { ...sampling },
        audit: {
          temperatureClamped: false,
          topPClamped: false,
          strippedPrefillCount: 0,
          strippedPrefills: [],
        },
      }
    }
    return this.toolClamper.clamp(messages, sampling)
  }
}
