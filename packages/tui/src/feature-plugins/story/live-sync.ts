// Live HTTP + SSE synchronization bridge between @opencode/tui story panels
// and the OpenTrope server API (`/api/experimental/opentrope/*`).

import { batch, createSignal } from "solid-js"
import {
  createOpenTropeClient,
  OpenTropeApiError,
  type BranchesStateResponse,
  type OpenTropeClient,
  type OpenTropeEventSubscription,
  type OpenTropeSseEvent,
  type StoryOutlineResponse,
  type StoryStateSnapshotResponse,
  type SwitchesStateResponse,
} from "@opencode/core/opentrope/contract"
import {
  tr,
  type ChapterSnapshotSummary,
  type FloorBranchController,
  type FloorConversionRequest,
  type GreetingOption,
  type ModeController,
  type OutlineTreeController,
  type OverlayProfile,
  type PresetDefinition,
  type PresetOverlayBundle,
  type PrimaryMode,
  type StoryBranchSummary,
  type StoryLocale,
  type StorySyncStatus,
  type SwitchOverlayChangeDetail,
  type SwitchPanelController,
  type VariablePanelController,
  type WorldbookChangeDetail,
  type WorldbookSwitchGroup,
} from "@opentrope/tui-story"
import { loadStoryWorkspaceSnapshot } from "./state"

export interface StoryServerConnection {
  readonly baseUrl?: string
  readonly headers?: Readonly<Record<string, string>>
  readonly auth?: {
    readonly username?: string
    readonly password: string
  }
  readonly fetch?: typeof globalThis.fetch
}

export interface StoryToastMessage {
  readonly variant: "info" | "success" | "warning" | "error"
  readonly message: string
  readonly duration?: number
}

export interface StoryLiveBridgeOptions {
  readonly getConnection: () => StoryServerConnection | undefined
  readonly getDirectory: () => string | undefined
  readonly getLocale?: () => StoryLocale
  readonly mode: ModeController
  readonly variables: VariablePanelController
  readonly outline: OutlineTreeController
  readonly branches: FloorBranchController
  readonly getSwitches: () => SwitchPanelController | undefined
  readonly syncSwitches: (response: SwitchesStateResponse) => void
  readonly hydrateSwitchesFromDisk: (input: {
    readonly preset?: PresetDefinition
    readonly worldbookGroups: readonly WorldbookSwitchGroup[]
    readonly greetings: readonly GreetingOption[]
  }) => void
  readonly showToast: (toast: StoryToastMessage) => void
  readonly reconnect?: {
    readonly initialDelayMs?: number
    readonly maxDelayMs?: number
  }
}

export interface StoryLiveBridge {
  readonly syncStatus: () => StorySyncStatus
  readonly syncError: () => string | null
  readonly lastEventSeq: () => number
  readonly hydrateAll: (overrideDir?: string) => Promise<boolean>
  readonly connect: (dir: string) => () => void
  readonly disconnect: () => void
  readonly setModeOnServer: (mode: PrimaryMode) => Promise<boolean>
  readonly forkBranchOnServer: (input: {
    readonly snapshot: ChapterSnapshotSummary
    readonly newBranch: StoryBranchSummary
  }) => Promise<boolean>
  readonly switchBranchOnServer: (branch: StoryBranchSummary) => Promise<boolean>
  readonly swipeFloorOnServer: (input: {
    readonly branchId: string
    readonly nodeId: string
    readonly swipeIndex: number
  }) => Promise<boolean>
  readonly rollbackBranchOnServer: (input: {
    readonly branchId: string
    readonly targetFloorIndex: number
  }) => Promise<boolean>
  readonly convertFloorsOnServer: (request: FloorConversionRequest) => Promise<boolean>
  readonly persistPresetOverlayOnServer: (
    bundle: PresetOverlayBundle,
    detail?: SwitchOverlayChangeDetail,
  ) => Promise<boolean>
  readonly saveOverlayAsGlobalOnServer: (
    bundle: PresetOverlayBundle,
    mode: OverlayProfile,
  ) => Promise<boolean>
  readonly resetOverlayDefaultsOnServer: (
    presetId: string,
    mode: OverlayProfile,
  ) => Promise<boolean>
  readonly selectPresetOnServer: (presetId: string) => Promise<boolean>
  readonly persistWorldbookOnServer: (
    groups: readonly WorldbookSwitchGroup[],
    detail?: WorldbookChangeDetail,
  ) => Promise<boolean>
  readonly persistGreetingOnServer: (greeting: GreetingOption) => Promise<boolean>
}

type SliceName = "state" | "outline" | "branches" | "switches"

function formatErrorMessage(error: unknown): string {
  if (error instanceof OpenTropeApiError) {
    return error.message
  }
  if (error instanceof Error) {
    return error.message
  }
  return String(error)
}

export function createStoryLiveBridge(options: StoryLiveBridgeOptions): StoryLiveBridge {
  const [syncStatus, setSyncStatus] = createSignal<StorySyncStatus>("idle")
  const [syncError, setSyncError] = createSignal<string | null>(null)
  const [lastEventSeq, setLastEventSeq] = createSignal<number>(0)

  const initialReconnectMs = Math.max(10, options.reconnect?.initialDelayMs ?? 600)
  const maxReconnectMs = Math.max(initialReconnectMs, options.reconnect?.maxDelayMs ?? 10_000)
  const getLocale = (): StoryLocale => options.getLocale?.() ?? "en"

  let activeDir: string | undefined
  let hasHydratedVariables = false
  let needsResyncOnConnect = false
  let lastBranchesState: BranchesStateResponse | undefined
  let lastSwitchesState: SwitchesStateResponse | undefined
  let stopCurrentStream: (() => void) | undefined

  const sliceInFlight = new Map<SliceName, Promise<boolean>>()
  const sliceDirty = new Set<SliceName>()

  const getClient = (overrideDir?: string): { readonly client: OpenTropeClient; readonly dir: string } | undefined => {
    const dir = overrideDir ?? activeDir ?? options.getDirectory()
    const conn = options.getConnection()
    if (!dir || !conn?.baseUrl) return undefined
    const client = createOpenTropeClient({
      baseUrl: conn.baseUrl,
      headers: conn.headers,
      auth: conn.auth,
      fetch: conn.fetch,
      defaultDir: dir,
    })
    return { client, dir }
  }

  const applyStateResponse = (state: StoryStateSnapshotResponse) => {
    batch(() => {
      if (state.previousVariables !== undefined) {
        options.variables.setSnapshot(state.variables, {
          previousTree: state.previousVariables,
          patches: state.patchFromParent,
        })
      } else if (state.patchFromParent.length > 0) {
        if (hasHydratedVariables) {
          options.variables.setSnapshot(state.variables, {
            patches: state.patchFromParent,
          })
        } else {
          options.variables.setSnapshot(state.variables, {
            previousTree: undefined,
            patches: state.patchFromParent,
          })
        }
      } else if (hasHydratedVariables) {
        options.variables.setSnapshot(state.variables)
      } else {
        options.variables.setSnapshot(state.variables, { previousTree: undefined })
      }
      hasHydratedVariables = true

      options.mode.syncMode(state.mode)
      if (state.activeBranchName) {
        options.mode.setActiveBranchName(state.activeBranchName)
      }
      const sw = options.getSwitches()
      if (sw) {
        sw.syncState({ activeOverlayMode: state.mode })
      }
    })
  }

  const applyOutlineResponse = (outlineRes: StoryOutlineResponse) => {
    options.outline.setTree(outlineRes.roots, outlineRes.summary)
  }

  const applyBranchesResponse = (branchesRes: BranchesStateResponse) => {
    lastBranchesState = branchesRes
    const activeBranch = branchesRes.branches.find((b) => b.id === branchesRes.activeBranchId)
    batch(() => {
      options.branches.hydrate({
        branches: branchesRes.branches,
        snapshots: branchesRes.chapterSnapshots,
        floorsByBranch: { [branchesRes.activeBranchId]: branchesRes.floors },
        activeBranchId: branchesRes.activeBranchId,
      })
      if (activeBranch) {
        options.mode.setActiveBranchName(activeBranch.name)
      } else if (branchesRes.activeBranchId) {
        options.mode.setActiveBranchName(branchesRes.activeBranchId)
      }
    })
  }

  const applySwitchesResponse = (switchesRes: SwitchesStateResponse) => {
    lastSwitchesState = switchesRes
    options.syncSwitches(switchesRes)
  }

  const hydrateFromDiskFallback = (dir: string) => {
    const snapshot = loadStoryWorkspaceSnapshot(dir, getLocale())
    batch(() => {
      options.outline.setTree(snapshot.roots, snapshot.summary)
      if (Object.keys(snapshot.variables).length > 0) {
        options.variables.setSnapshot(snapshot.variables, { previousTree: undefined })
        hasHydratedVariables = true
      }
      if (snapshot.branches.length > 0) {
        options.branches.setBranches(snapshot.branches)
      }
      if (snapshot.preset || snapshot.greetings.length > 0 || snapshot.worldbookGroups.length > 0) {
        options.hydrateSwitchesFromDisk({
          preset: snapshot.preset,
          worldbookGroups: snapshot.worldbookGroups,
          greetings: snapshot.greetings,
        })
      }
    })
  }

  const fetchSliceOnce = async (slice: SliceName, overrideDir?: string): Promise<boolean> => {
    const resolved = getClient(overrideDir)
    if (!resolved) return false
    const { client, dir } = resolved

    if (slice === "state") {
      const res = await client.getState({ dir })
      applyStateResponse(res)
      return true
    }
    if (slice === "outline") {
      const res = await client.getOutline({ dir })
      applyOutlineResponse(res)
      return true
    }
    if (slice === "branches") {
      const res = await client.getBranches({ dir })
      applyBranchesResponse(res)
      return true
    }
    const res = await client.getSwitches({ dir })
    applySwitchesResponse(res)
    return true
  }

  const refreshSlice = (slice: SliceName, overrideDir?: string): Promise<boolean> => {
    const existing = sliceInFlight.get(slice)
    if (existing) {
      sliceDirty.add(slice)
      return existing
    }

    const run = (async (): Promise<boolean> => {
      let ok = false
      try {
        ok = await fetchSliceOnce(slice, overrideDir)
      } catch (error) {
        setSyncError(formatErrorMessage(error))
        ok = false
      } finally {
        sliceInFlight.delete(slice)
      }

      if (sliceDirty.delete(slice)) {
        return refreshSlice(slice, overrideDir)
      }
      return ok
    })()

    sliceInFlight.set(slice, run)
    return run
  }

  const hydrateAll = async (overrideDir?: string): Promise<boolean> => {
    const dir = overrideDir ?? activeDir ?? options.getDirectory()
    if (!dir) return false

    if (activeDir !== dir) {
      activeDir = dir
      hasHydratedVariables = false
      lastBranchesState = undefined
      lastSwitchesState = undefined
    }

    const resolved = getClient(dir)
    if (!resolved) {
      hydrateFromDiskFallback(dir)
      setSyncStatus("offline")
      setSyncError(
        tr(
          getLocale(),
          "OpenTrope server offline; using local disk snapshot",
          "未连接 OpenTrope 服务，已回退本地磁盘快照",
        ),
      )
      return false
    }

    const results = await Promise.all([
      refreshSlice("state", dir),
      refreshSlice("outline", dir),
      refreshSlice("branches", dir),
      refreshSlice("switches", dir),
    ])

    const anySucceeded = results.some(Boolean)
    const allSucceeded = results.every(Boolean)
    if (!anySucceeded) {
      needsResyncOnConnect = true
      hydrateFromDiskFallback(dir)
      if (syncStatus() !== "reconnecting") {
        setSyncStatus("offline")
      }
      return false
    }

    needsResyncOnConnect = !allSucceeded
    if (allSucceeded) {
      setSyncError(null)
    }
    return allSucceeded
  }

  const handleSseEvent = (event: OpenTropeSseEvent, dir: string) => {
    if (typeof event.seq === "number" && event.seq > lastEventSeq()) {
      setLastEventSeq(event.seq)
    }

    const wasDisconnected = syncStatus() === "reconnecting" || syncStatus() === "offline"
    if (syncStatus() !== "connected") {
      setSyncStatus("connected")
      setSyncError(null)
    }

    switch (event.type) {
      case "opentrope.connected": {
        if (wasDisconnected || needsResyncOnConnect) {
          needsResyncOnConnect = false
          void hydrateAll(dir)
        }
        break
      }
      case "opentrope.state.updated": {
        void refreshSlice("state", dir)
        break
      }
      case "opentrope.branch.updated": {
        void refreshSlice("branches", dir)
        void refreshSlice("state", dir)
        break
      }
      case "opentrope.outline.updated": {
        void refreshSlice("outline", dir)
        break
      }
      case "opentrope.switches.updated": {
        void refreshSlice("switches", dir)
        break
      }
      case "opentrope.config.updated": {
        void refreshSlice("switches", dir)
        void refreshSlice("state", dir)
        break
      }
    }
  }

  const disconnect = () => {
    if (stopCurrentStream) {
      const stop = stopCurrentStream
      stopCurrentStream = undefined
      stop()
    }
  }

  const connect = (dir: string): (() => void) => {
    disconnect()
    if (!dir) return () => {}

    if (activeDir !== dir) {
      activeDir = dir
      hasHydratedVariables = false
      lastBranchesState = undefined
      lastSwitchesState = undefined
    }

    const resolved = getClient(dir)
    if (!resolved) {
      hydrateFromDiskFallback(dir)
      setSyncStatus("offline")
      setSyncError(
        tr(
          getLocale(),
          "Server URL not ready; using local disk snapshot",
          "服务地址未就绪，已回退本地磁盘快照",
        ),
      )
      return () => {}
    }

    let disposed = false
    let attempt = 0
    let activeAbort: AbortController | undefined
    let activeSub: OpenTropeEventSubscription | undefined
    let reconnectTimer: ReturnType<typeof setTimeout> | undefined
    let resolveSleep: (() => void) | undefined

    const stop = () => {
      if (disposed) return
      disposed = true
      if (reconnectTimer !== undefined) {
        clearTimeout(reconnectTimer)
        reconnectTimer = undefined
      }
      if (resolveSleep) {
        const wake = resolveSleep
        resolveSleep = undefined
        wake()
      }
      activeSub?.close()
      activeSub = undefined
      activeAbort?.abort()
      activeAbort = undefined
    }

    stopCurrentStream = stop

    const waitReconnectDelay = (ms: number): Promise<void> =>
      new Promise((resolve) => {
        if (disposed) {
          resolve()
          return
        }
        resolveSleep = resolve
        reconnectTimer = setTimeout(() => {
          reconnectTimer = undefined
          resolveSleep = undefined
          resolve()
        }, ms)
      })

    setSyncStatus("connecting")
    setSyncError(null)
    void hydrateAll(dir)

    void (async () => {
      while (!disposed) {
        const current = getClient(dir)
        if (!current) {
          setSyncStatus("offline")
          setSyncError(tr(getLocale(), "Server connection unavailable", "服务连接信息不可用"))
          break
        }

        const ac = new AbortController()
        activeAbort = ac
        let streamError: string | null = null

        const sub = current.client.subscribeEvents({
          dir,
          signal: ac.signal,
          onEvent: (event) => {
            if (disposed) return
            if (event.type === "opentrope.connected") {
              attempt = 0
            }
            handleSseEvent(event, dir)
          },
          onError: (err) => {
            if (disposed) return
            streamError = formatErrorMessage(err)
          },
        })
        activeSub = sub

        await sub.closed

        if (activeSub === sub) activeSub = undefined
        if (activeAbort === ac) activeAbort = undefined
        if (disposed) break

        setSyncStatus("reconnecting")
        setSyncError(
          streamError ?? tr(getLocale(), "SSE live stream disconnected; reconnecting…", "SSE 实时通道已断开，正在重连…"),
        )
        const delayMs = Math.min(maxReconnectMs, initialReconnectMs * 2 ** attempt)
        attempt += 1
        await waitReconnectDelay(delayMs)
      }
    })()

    return () => {
      if (stopCurrentStream === stop) {
        stopCurrentStream = undefined
      }
      stop()
    }
  }

  const restoreBranchesFallback = () => {
    if (lastBranchesState) {
      applyBranchesResponse(lastBranchesState)
    }
  }

  const restoreSwitchesFallback = () => {
    if (lastSwitchesState) {
      applySwitchesResponse(lastSwitchesState)
    }
  }

  const requireClientForAction = (
    actionLabel: string,
    setControllerError?: (msg: string) => void,
  ): { readonly client: OpenTropeClient; readonly dir: string } | undefined => {
    const resolved = getClient()
    if (!resolved) {
      const msg = tr(
        getLocale(),
        `Server offline; cannot perform "${actionLabel}"`,
        `服务离线，无法执行「${actionLabel}」`,
      )
      setControllerError?.(msg)
      options.showToast({ variant: "error", message: msg, duration: 3200 })
      return undefined
    }
    return resolved
  }

  const setModeOnServer = async (mode: PrimaryMode): Promise<boolean> => {
    const resolved = getClient()
    const locale = getLocale()
    if (!resolved) {
      options.showToast({
        variant: "warning",
        message: tr(
          locale,
          `Switched to ${mode} offline (not synced to server)`,
          `离线切换至 ${mode} 模式（未同步到服务端）`,
        ),
        duration: 2400,
      })
      return false
    }

    try {
      await resolved.client.setMode({ dir: resolved.dir, mode })
      options.showToast({
        variant: "info",
        message:
          mode === "plan"
            ? tr(
                locale,
                "Switched to Plan mode (manuscript body read-only)",
                "已切换至 plan 策划模式（正文/ 物理只读保护）",
              )
            : mode === "write"
              ? tr(locale, "Switched to Write mode (manuscript prose)", "已切换至 write 正文落盘模式")
              : tr(locale, "Switched to Tavern mode (branch roleplay)", "已切换至 tavern 剧场推演模式"),
        duration: 2400,
      })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Failed to sync mode switch", "切换模式同步失败")}: ${msg}`,
        duration: 3200,
      })
      return false
    }
  }

  const forkBranchOnServer = async (input: {
    readonly snapshot: ChapterSnapshotSummary
    readonly newBranch: StoryBranchSummary
  }): Promise<boolean> => {
    const locale = getLocale()
    const resolved = requireClientForAction(tr(locale, "Fork Branch", "Fork 试戏分支"), (msg) =>
      options.branches.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) {
      restoreBranchesFallback()
      return false
    }

    options.branches.setActionState({
      busy: tr(locale, `Forking branch ${input.newBranch.name}…`, `正在 Fork 分支 ${input.newBranch.name}…`),
      error: null,
    })
    try {
      const res = await resolved.client.forkBranch({
        dir: resolved.dir,
        fromSnapshotId: input.snapshot.snapshotId,
        branchName: input.newBranch.name,
        mode: "tavern",
      })
      options.mode.setActiveBranchName(res.branch.name)
      await Promise.all([refreshSlice("branches", resolved.dir), refreshSlice("state", resolved.dir)])
      options.branches.setActionState({ busy: null, error: null })
      options.showToast({
        variant: "success",
        message: tr(
          locale,
          `Forked branch from chapter snapshot: ${res.branch.name}`,
          `已从章节快照 Fork 试戏分支: ${res.branch.name}`,
        ),
        duration: 2800,
      })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      restoreBranchesFallback()
      options.branches.setActionState({ busy: null, error: `${tr(locale, "Fork failed", "Fork 失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Branch fork failed", "Fork 分支失败")}: ${msg}`,
        duration: 3400,
      })
      return false
    }
  }

  const switchBranchOnServer = async (branch: StoryBranchSummary): Promise<boolean> => {
    const locale = getLocale()
    const resolved = requireClientForAction(tr(locale, "Switch Branch", "切换分支"), (msg) =>
      options.branches.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) {
      restoreBranchesFallback()
      return false
    }

    options.branches.setActionState({
      busy: tr(locale, `Switching to branch ${branch.name}…`, `正在切换至分支 ${branch.name}…`),
      error: null,
    })
    try {
      const res = await resolved.client.switchBranch({
        dir: resolved.dir,
        branchId: branch.id,
      })
      batch(() => {
        options.branches.hydrate({
          activeBranchId: res.activeBranchId,
          floorsByBranch: { [res.activeBranchId]: res.floors },
        })
        options.mode.setActiveBranchName(res.branch.name)
      })
      await Promise.all([refreshSlice("branches", resolved.dir), refreshSlice("state", resolved.dir)])
      options.branches.setActionState({ busy: null, error: null })
      options.showToast({
        variant: "info",
        message: tr(locale, `Switched branch: ${res.branch.name}`, `已切换分支: ${res.branch.name}`),
        duration: 2200,
      })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      restoreBranchesFallback()
      options.branches.setActionState({ busy: null, error: `${tr(locale, "Switch failed", "切换分支失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Branch switch failed", "切换分支失败")}: ${msg}`,
        duration: 3400,
      })
      return false
    }
  }

  const swipeFloorOnServer = async (input: {
    readonly branchId: string
    readonly nodeId: string
    readonly swipeIndex: number
  }): Promise<boolean> => {
    const locale = getLocale()
    const resolved = requireClientForAction(tr(locale, "Switch Swipe", "切换 Swipe"), (msg) =>
      options.branches.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) {
      restoreBranchesFallback()
      return false
    }

    options.branches.setActionState({
      busy: tr(locale, "Syncing swipe variant…", "正在同步 Swipe 变体…"),
      error: null,
    })
    try {
      const res = await resolved.client.swipeFloor({
        dir: resolved.dir,
        branchId: input.branchId,
        nodeId: input.nodeId,
        swipeIndex: input.swipeIndex,
      })
      const [, stateOk] = await Promise.all([
        refreshSlice("branches", resolved.dir),
        refreshSlice("state", resolved.dir),
      ])
      if (!stateOk) {
        options.variables.setSnapshot(res.variables)
        hasHydratedVariables = true
      }
      options.branches.setActionState({ busy: null, error: null })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      restoreBranchesFallback()
      options.branches.setActionState({ busy: null, error: `${tr(locale, "Swipe sync failed", "Swipe 同步失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Swipe switch failed", "Swipe 切换失败")}: ${msg}`,
        duration: 3200,
      })
      return false
    }
  }

  const rollbackBranchOnServer = async (input: {
    readonly branchId: string
    readonly targetFloorIndex: number
  }): Promise<boolean> => {
    const locale = getLocale()
    const resolved = requireClientForAction(tr(locale, "Rollback Floor", "回滚楼层"), (msg) =>
      options.branches.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) {
      restoreBranchesFallback()
      return false
    }

    options.branches.setActionState({
      busy: tr(locale, `Rolling back to floor #${input.targetFloorIndex}…`, `正在回滚至第 #${input.targetFloorIndex} 楼…`),
      error: null,
    })
    try {
      const res = await resolved.client.rollbackBranch({
        dir: resolved.dir,
        branchId: input.branchId,
        targetFloorIndex: input.targetFloorIndex,
      })
      const [branchesOk, stateOk] = await Promise.all([
        refreshSlice("branches", resolved.dir),
        refreshSlice("state", resolved.dir),
      ])
      batch(() => {
        if (!branchesOk) {
          options.branches.setBranchFloors(res.branchId, res.floors)
        }
        if (!stateOk) {
          options.variables.setSnapshot(res.variables)
          hasHydratedVariables = true
        }
      })
      options.branches.setActionState({ busy: null, error: null })
      options.showToast({
        variant: "success",
        message: tr(
          locale,
          `Rolled back to floor #${input.targetFloorIndex} (${res.floors.length} remaining)`,
          `已回滚至第 #${input.targetFloorIndex} 楼（剩余 ${res.floors.length} 楼）`,
        ),
        duration: 2800,
      })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      restoreBranchesFallback()
      options.branches.setActionState({ busy: null, error: `${tr(locale, "Rollback failed", "回滚失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Floor rollback failed", "楼层回滚失败")}: ${msg}`,
        duration: 3400,
      })
      return false
    }
  }

  const convertFloorsOnServer = async (request: FloorConversionRequest): Promise<boolean> => {
    const locale = getLocale()
    const actionLabel =
      request.kind === "extract_outline"
        ? tr(locale, "Distill Outline", "提炼为细纲")
        : request.kind === "polish_chapter"
          ? tr(locale, "Polish Chapter", "润色收编为正文")
          : tr(locale, "Merge Variables", "合并变量回主线")

    const resolved = requireClientForAction(actionLabel, (msg) =>
      options.branches.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) return false

    options.branches.setActionState({
      busy: tr(locale, `Running ${actionLabel}…`, `正在执行「${actionLabel}」…`),
      error: null,
    })
    try {
      if (request.kind === "extract_outline") {
        const res = await resolved.client.distillFloors({
          dir: resolved.dir,
          branchId: request.branchId,
          fromFloor: request.fromFloor,
          toFloor: request.toFloor,
        })
        await refreshSlice("outline", resolved.dir)
        options.branches.setActionState({ busy: null, error: null })
        options.showToast({
          variant: "success",
          message: tr(
            locale,
            `Distilled outline (Ch.${res.chapterNumber} · ${res.floorCount} fl) -> ${res.outlinePath}`,
            `已提炼细纲（第${res.chapterNumber}章 · ${res.floorCount}楼）-> ${res.outlinePath}`,
          ),
          duration: 3400,
        })
        return true
      }

      if (request.kind === "polish_chapter") {
        const providerId = options.mode.providerId().trim() || undefined
        const modelId = options.mode.modelId().trim() || undefined
        const res = await resolved.client.polishFloors({
          dir: resolved.dir,
          branchId: request.branchId,
          fromFloor: request.fromFloor,
          toFloor: request.toFloor,
          ...(providerId ? { providerId } : {}),
          ...(modelId ? { modelId } : {}),
        })
        await Promise.all([
          refreshSlice("outline", resolved.dir),
          refreshSlice("branches", resolved.dir),
          refreshSlice("state", resolved.dir),
        ])
        options.branches.setActionState({ busy: null, error: null })
        options.showToast({
          variant: "success",
          message: tr(
            locale,
            `Polished chapter (Ch.${res.chapterNumber}) -> ${res.chapterPath}`,
            `已润色收编为正文（第${res.chapterNumber}章）-> ${res.chapterPath}`,
          ),
          duration: 3400,
        })
        return true
      }

      const res = await resolved.client.mergeBranch({
        dir: resolved.dir,
        branchId: request.branchId,
        strategy: request.mergeStrategy,
      })
      await Promise.all([refreshSlice("state", resolved.dir), refreshSlice("branches", resolved.dir)])
      options.branches.setActionState({ busy: null, error: null })
      if (res.conflicts.length > 0) {
        options.showToast({
          variant: "warning",
          message: tr(
            locale,
            `Merged ${res.mergedPaths.length} variable path(s) with ${res.conflicts.length} conflict(s)`,
            `已合并 ${res.mergedPaths.length} 项变量回主线，存在 ${res.conflicts.length} 处冲突`,
          ),
          duration: 3800,
        })
      } else {
        options.showToast({
          variant: "success",
          message: tr(
            locale,
            `Merged ${res.mergedPaths.length} variable change(s) into main`,
            `已合并 ${res.mergedPaths.length} 项变量变更回 main 主线`,
          ),
          duration: 3200,
        })
      }
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      options.branches.setActionState({ busy: null, error: `${actionLabel}${tr(locale, " failed", "失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: tr(locale, `${actionLabel} failed: ${msg}`, `「${actionLabel}」失败: ${msg}`),
        duration: 3600,
      })
      return false
    }
  }

  const persistPresetOverlayOnServer = async (
    bundle: PresetOverlayBundle,
    detail?: SwitchOverlayChangeDetail,
  ): Promise<boolean> => {
    const locale = getLocale()
    const sw = options.getSwitches()
    const resolved = requireClientForAction(tr(locale, "Save Preset Overlay", "保存预设 Overlay"), (msg) =>
      sw?.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) {
      restoreSwitchesFallback()
      return false
    }

    const mode: OverlayProfile = detail?.mode ?? sw?.activeOverlayMode() ?? "tavern"
    const modeOverlay = bundle[mode]
    if (!modeOverlay) return false
    sw?.setActionState({
      busy: tr(locale, `Saving ${mode} overlay…`, `正在保存 ${mode} 档无损 Overlay…`),
      error: null,
    })

    try {
      const res = await resolved.client.updateSwitchOverlay({
        dir: resolved.dir,
        presetId: bundle.presetId,
        mode,
        promptOverrides: modeOverlay.promptOverrides,
        regexOverrides: modeOverlay.regexOverrides,
        ...(modeOverlay.styleSectionOverrides
          ? { styleSectionOverrides: modeOverlay.styleSectionOverrides }
          : {}),
        replace: true,
      })
      applySwitchesResponse(res)
      sw?.setActionState({ busy: null, error: null })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      restoreSwitchesFallback()
      sw?.setActionState({ busy: null, error: `${tr(locale, "Save overlay failed", "保存 Overlay 失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Failed to save preset overlay", "保存预设 Overlay 失败")}: ${msg}`,
        duration: 3400,
      })
      return false
    }
  }

  const saveOverlayAsGlobalOnServer = async (
    bundle: PresetOverlayBundle,
    mode: OverlayProfile,
  ): Promise<boolean> => {
    const locale = getLocale()
    const sw = options.getSwitches()
    const resolved = requireClientForAction(tr(locale, "Save Global Default", "保存全局默认 Overlay"), (msg) =>
      sw?.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) return false
    const modeOverlay = bundle[mode]
    if (!modeOverlay) return false
    sw?.setActionState({
      busy: tr(locale, `Saving ${mode} global default…`, `正在保存 ${mode} 全局默认 Overlay…`),
      error: null,
    })
    try {
      const res = await resolved.client.updateSwitchOverlay({
        dir: resolved.dir,
        presetId: bundle.presetId,
        mode,
        scope: "global",
        promptOverrides: modeOverlay.promptOverrides,
        regexOverrides: modeOverlay.regexOverrides,
        ...(modeOverlay.styleSectionOverrides
          ? { styleSectionOverrides: modeOverlay.styleSectionOverrides }
          : {}),
        replace: true,
      })
      applySwitchesResponse(res)
      sw?.setActionState({ busy: null, error: null })
      options.showToast({
        variant: "success",
        message: tr(
          locale,
          `Saved ${bundle.presetName} (${mode}) as global default`,
          `已将 ${bundle.presetName} (${mode}) 设为全局默认`,
        ),
        duration: 2800,
      })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      sw?.setActionState({ busy: null, error: msg })
      options.showToast({ variant: "error", message: msg, duration: 3400 })
      return false
    }
  }

  const resetOverlayDefaultsOnServer = async (
    presetId: string,
    mode: OverlayProfile,
  ): Promise<boolean> => {
    const locale = getLocale()
    const sw = options.getSwitches()
    const resolved = requireClientForAction(tr(locale, "Reset Overlay", "重置本档 Overlay"), (msg) =>
      sw?.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) return false
    sw?.setActionState({
      busy: tr(locale, `Resetting ${mode} overlay…`, `正在重置 ${mode} 档 Overlay…`),
      error: null,
    })
    try {
      const res = await resolved.client.updateSwitchOverlay({
        dir: resolved.dir,
        presetId,
        mode,
        resetToDefaults: true,
      })
      applySwitchesResponse(res)
      sw?.setActionState({ busy: null, error: null })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      restoreSwitchesFallback()
      sw?.setActionState({ busy: null, error: msg })
      options.showToast({ variant: "error", message: msg, duration: 3400 })
      return false
    }
  }

  const selectPresetOnServer = async (presetId: string): Promise<boolean> => {
    const resolved = getClient()
    if (!resolved) return false
    try {
      const res = await resolved.client.getSwitches({ dir: resolved.dir, presetId })
      applySwitchesResponse(res)
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      options.showToast({ variant: "error", message: msg, duration: 3000 })
      return false
    }
  }

  const persistWorldbookOnServer = async (
    groups: readonly WorldbookSwitchGroup[],
    detail?: WorldbookChangeDetail,
  ): Promise<boolean> => {
    const locale = getLocale()
    const sw = options.getSwitches()
    const resolved = requireClientForAction(tr(locale, "Save Worldbook Switches", "保存世界书开关"), (msg) =>
      sw?.setActionState({ busy: null, error: msg }),
    )
    if (!resolved) {
      restoreSwitchesFallback()
      return false
    }

    const worldbookOverrides: Record<string, boolean> = {}
    const targetGroups = detail ? groups.filter((g) => g.id === detail.groupId) : groups
    for (const group of targetGroups) {
      for (const opt of group.options) {
        worldbookOverrides[String(opt.uid)] = opt.enabled
      }
    }

    sw?.setActionState({
      busy: tr(locale, "Saving worldbook switches…", "正在保存世界书开关 Overlay…"),
      error: null,
    })
    try {
      const res = await resolved.client.updateSwitchOverlay({
        dir: resolved.dir,
        worldbookOverrides,
        replace: false,
      })
      applySwitchesResponse(res)
      sw?.setActionState({ busy: null, error: null })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      restoreSwitchesFallback()
      sw?.setActionState({ busy: null, error: `${tr(locale, "Save worldbook failed", "保存世界书开关失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Failed to save worldbook switches", "保存世界书开关失败")}: ${msg}`,
        duration: 3400,
      })
      return false
    }
  }

  const persistGreetingOnServer = async (greeting: GreetingOption): Promise<boolean> => {
    const locale = getLocale()
    const sw = options.getSwitches()
    const resolved = getClient()
    if (!resolved) return false

    try {
      const res = await resolved.client.updateSwitchOverlay({
        dir: resolved.dir,
        selectedGreetingIndex: greeting.index,
      })
      applySwitchesResponse(res)
      sw?.setActionState({ busy: null, error: null })
      return true
    } catch (error) {
      const msg = formatErrorMessage(error)
      sw?.setActionState({ busy: null, error: `${tr(locale, "Save greeting failed", "保存开场白选择失败")}: ${msg}` })
      options.showToast({
        variant: "error",
        message: `${tr(locale, "Failed to save greeting selection", "保存开场白选择失败")}: ${msg}`,
        duration: 3000,
      })
      return false
    }
  }

  return {
    syncStatus,
    syncError,
    lastEventSeq,
    hydrateAll,
    connect,
    disconnect,
    setModeOnServer,
    forkBranchOnServer,
    switchBranchOnServer,
    swipeFloorOnServer,
    rollbackBranchOnServer,
    convertFloorsOnServer,
    persistPresetOverlayOnServer,
    saveOverlayAsGlobalOnServer,
    resetOverlayDefaultsOnServer,
    selectPresetOnServer,
    persistWorldbookOnServer,
    persistGreetingOnServer,
  }
}
