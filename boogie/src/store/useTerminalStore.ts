import { create } from 'zustand'
import type { Candle } from '@/src/shared/candleUtils'
import { findIndexAtOrBefore, mergeCandlesByTime } from '@/src/shared/candleUtils'
import { formingHigherTfCandle } from '@/src/shared/candleAggregate'
import { floorToInterval, importedForexSessionOffset } from '@/src/shared/forexSession'
import {
  DEFAULT_SYMBOL,
  SYMBOLS,
  type SymbolConfig
} from '@/src/shared/symbols'
import {
  TIMEFRAMES,
  alignTimeToInterval,
  playheadCoverEnd
} from '@/src/shared/timeframes'
import {
  contractSizeForSymbol,
  resolvePricePrecision,
  tradeSizeKindForSymbol
} from '@/src/shared/pricePrecision'
import type { ImportedDatasetMeta } from '@/src/shared/importTypes'
import {
  idbDeleteImportDataset,
  idbGet,
  idbGetAll
} from '@/src/lib/importIdb'
import type { ChartType } from '@/src/lib/chart/chartTypes'
import type { DrawTool, Drawing } from '@/src/lib/chart/drawingGeometry'
import {
  DEFAULT_LOTS,
  DEFAULT_RISK_REWARD,
  clampTradeSizeForSymbol,
  evaluateStopTakeProfit,
  pnlForSide,
  rewindTradesAfterStepBack,
  type ClosedTrade,
  type ExitReason,
  type HistoricOrder,
  type PendingOrder,
  type PendingOrderKind,
  type Position,
  type PositionSide
} from '@/src/lib/paperTrade'
import { DEFAULT_CHART_TIMEZONE } from '@/src/lib/chartTimezone'
import { fetchKlinesRange, pickRandomReplayTimestampSec } from '@/src/lib/marketData'
import {
  loadSavedSessions,
  persistSavedSessions,
  type SavedSession
} from '@/src/lib/sessions'

export type PaneId = 'left' | 'right'
export type LayoutMode = 'split-h' | 'split-v' | 'single'
export type ReplayMode = 'live' | 'replay'
export type ReplaySpeed = 0.5 | 1 | 2 | 4 | 8

export const REPLAY_SPEEDS: readonly ReplaySpeed[] = [0.5, 1, 2, 4, 8]

export type TradeMarker = {
  id: string
  time: number
  side: PositionSide
  kind: 'entry' | 'exit'
  price: number
  label: string
}

export type TimeframeOption = {
  id: string
  label: string
  shortLabel: string
  seconds: number
}

export const WORKSPACE_TIMEFRAMES: TimeframeOption[] = [
  { id: '1m', label: 'M1 (1m)', shortLabel: 'M1', seconds: 60 },
  { id: '5m', label: 'M5 (5m)', shortLabel: 'M5', seconds: 300 },
  { id: '15m', label: 'M15 (15m)', shortLabel: 'M15', seconds: 900 },
  { id: '1h', label: 'H1 (1h)', shortLabel: 'H1', seconds: 3600 },
  { id: '4h', label: 'H4 (4h)', shortLabel: 'H4', seconds: 14400 },
  { id: '1d', label: 'D1 (1d)', shortLabel: 'D1', seconds: 86400 }
]

export const PAIR_PRESETS: Array<{ label: string; left: string; right: string }> = [
  { label: 'H4 / M15', left: '4h', right: '15m' },
  { label: 'H1 / M5', left: '1h', right: '5m' },
  { label: 'M15 / M5', left: '15m', right: '5m' },
  { label: 'M5 / M1', left: '5m', right: '1m' }
]

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

function tfSeconds(tf: string): number {
  return TIMEFRAMES[tf]?.seconds ?? 900
}

function isPendingTriggered(order: PendingOrder, bar: Candle): boolean {
  if (order.kind === 'limit') {
    return order.side === 'long' ? bar.low <= order.price : bar.high >= order.price
  }
  // stopLimit breakout entry
  return order.side === 'long' ? bar.high >= order.price : bar.low <= order.price
}

function getSessionOffset(
  dataSource: 'binance' | 'imported',
  tf: string
): ((t: number) => number) | undefined {
  if (dataSource !== 'imported') return undefined
  return importedForexSessionOffset(tf)
}

/**
 * Pure zero-leakage slicer: returns ONLY candles observable at or before
 * `replayHorizonSec` (UTC seconds, inclusive).
 *
 * - For completed higher-timeframe bars whose bucket ends at or before `replayHorizonSec`,
 *   returns the authoritative candle from `rawSeries`.
 * - For the active (incomplete) higher-timeframe bar straddling `replayHorizonSec`,
 *   synthesizes a live forming OHLC bar from the finest available timeframe bars inside
 *   `[bucketOpen, replayHorizonSec]` — NEVER reading future bars from `rawSeries`!
 */
export function selectVisibleCandles(params: {
  tf: string
  seriesByTf: Record<string, Candle[]>
  mode: ReplayMode
  replayHorizonSec: number | null
  dataSource: 'binance' | 'imported'
}): { candles: Candle[]; formingTime: number | null } {
  const { tf, seriesByTf, mode, replayHorizonSec, dataSource } = params
  const raw = seriesByTf[tf] ?? []
  if (!raw.length) return { candles: [], formingTime: null }
  if (mode === 'live' || replayHorizonSec == null) {
    return { candles: raw, formingTime: null }
  }

  const step = tfSeconds(tf)
  const sessionOffsetFn = getSessionOffset(dataSource, tf)
  const activeOffset = sessionOffsetFn ? sessionOffsetFn(replayHorizonSec) : 0
  const activeBucketOpen = floorToInterval(replayHorizonSec, step, activeOffset)
  const activeBucketEnd = activeBucketOpen + step - 1

  // If horizon reaches the close of this bucket, the bar is fully complete.
  if (replayHorizonSec >= activeBucketEnd) {
    const idx = findIndexAtOrBefore(raw, activeBucketOpen)
    return {
      candles: idx >= 0 ? raw.slice(0, idx + 1) : [],
      formingTime: null
    }
  }

  // Otherwise activeBucketOpen is incomplete — include ONLY completed bars strictly before it.
  const completedEndIdx = findIndexAtOrBefore(raw, activeBucketOpen - 1)
  const completed = completedEndIdx >= 0 ? raw.slice(0, completedEndIdx + 1) : []

  // Pick the finest available series strictly finer than `tf` to form the live candle.
  const candidateTfs = ['1m', '5m', '15m', '1h', '4h'].filter(
    (id) => tfSeconds(id) < step && (seriesByTf[id]?.length ?? 0) > 0
  )

  for (const fineTf of candidateTfs) {
    const fineSeries = seriesByTf[fineTf]
    const lastFineIdx = findIndexAtOrBefore(fineSeries, replayHorizonSec)
    if (lastFineIdx < 0) continue

    // Gather only fine bars inside [activeBucketOpen, replayHorizonSec]
    const slice: Candle[] = []
    for (let i = lastFineIdx; i >= 0; i -= 1) {
      const c = fineSeries[i]
      if (c.time < activeBucketOpen) break
      slice.push(c)
    }
    if (slice.length === 0) continue
    slice.reverse()

    const forming = formingHigherTfCandle(slice, step, sessionOffsetFn)
    if (forming) {
      return {
        candles: [...completed, forming],
        formingTime: forming.time
      }
    }
  }

  // Strict zero-leakage fallback: never reveal the uncompleted raw bar
  return { candles: completed, formingTime: null }
}

function getFinestSeriesCovering(
  seriesByTf: Record<string, Candle[]>,
  fromExclusive: number,
  toInclusive: number
): Candle[] {
  const ordered = ['1m', '5m', '15m', '1h', '4h', '1d']
  for (const tf of ordered) {
    const arr = seriesByTf[tf]
    if (!arr || arr.length === 0) continue
    const first = arr[0].time
    const last = arr[arr.length - 1].time
    if (first <= toInclusive && last >= fromExclusive) {
      const bars = arr.filter((c) => c.time > fromExclusive && c.time <= toInclusive)
      if (bars.length > 0) return bars
    }
  }
  return []
}

function evalRangeOnPaperTrades(params: {
  bars: Candle[]
  symbol: string
  positions: Position[]
  pendingOrders: PendingOrder[]
  closedTrades: ClosedTrade[]
  orderHistory: HistoricOrder[]
  tradeMarkers: TradeMarker[]
}): {
  positions: Position[]
  pendingOrders: PendingOrder[]
  closedTrades: ClosedTrade[]
  orderHistory: HistoricOrder[]
  tradeMarkers: TradeMarker[]
  changed: boolean
} {
  let positions = [...params.positions]
  let pendingOrders = [...params.pendingOrders]
  let closedTrades = [...params.closedTrades]
  let orderHistory = [...params.orderHistory]
  let tradeMarkers = [...params.tradeMarkers]
  let changed = false
  const contractSize = contractSizeForSymbol(params.symbol)

  for (const bar of params.bars) {
    // 1. Trigger pending orders
    if (pendingOrders.length > 0) {
      const remaining: PendingOrder[] = []
      for (const order of pendingOrders) {
        if (bar.time >= order.placedTime && isPendingTriggered(order, bar)) {
          changed = true
          const filledPos: Position = {
            id: uid('pos'),
            side: order.side,
            entryPrice: order.price,
            entryTime: bar.time,
            lots: order.lots,
            takeProfit: order.takeProfit,
            stopLoss: order.stopLoss,
            pendingPlacedTime: order.placedTime,
            pendingKind: order.kind
          }
          positions.push(filledPos)
          orderHistory.unshift({
            id: order.id,
            side: order.side,
            type: order.kind,
            status: 'filled',
            price: order.price,
            lots: order.lots,
            placedTime: order.placedTime,
            updateTime: bar.time,
            takeProfit: order.takeProfit,
            stopLoss: order.stopLoss
          })
          tradeMarkers.push({
            id: uid('mk'),
            time: bar.time,
            side: order.side,
            kind: 'entry',
            price: order.price,
            label: `${order.side === 'long' ? 'BUY' : 'SELL'} ${order.kind === 'limit' ? 'LMT' : 'STP'}`
          })
        } else {
          remaining.push(order)
        }
      }
      pendingOrders = remaining
    }

    // 2. Evaluate open positions for SL/TP (conservative SL-first)
    if (positions.length > 0) {
      const kept: Position[] = []
      for (const pos of positions) {
        const hit = evaluateStopTakeProfit(pos, bar)
        if (hit) {
          changed = true
          const pnl = pnlForSide(pos.side, pos.entryPrice, hit.price, {
            lots: pos.lots,
            contractSize
          })
          closedTrades.unshift({
            id: uid('tr'),
            side: pos.side,
            entryPrice: pos.entryPrice,
            entryTime: pos.entryTime,
            exitPrice: hit.price,
            exitTime: bar.time,
            lots: pos.lots,
            pnl,
            exitReason: hit.hit,
            takeProfit: pos.takeProfit,
            stopLoss: pos.stopLoss,
            pendingPlacedTime: pos.pendingPlacedTime,
            pendingKind: pos.pendingKind
          })
          tradeMarkers.push({
            id: uid('mk'),
            time: bar.time,
            side: pos.side,
            kind: 'exit',
            price: hit.price,
            label: hit.hit === 'tp' ? 'TP' : 'SL'
          })
        } else {
          kept.push(pos)
        }
      }
      positions = kept
    }
  }

  return { positions, pendingOrders, closedTrades, orderHistory, tradeMarkers, changed }
}

export type TerminalState = {
  // Market & data
  symbol: string
  dataSource: 'binance' | 'imported'
  activeImportMeta: ImportedDatasetMeta | null
  importedDatasets: ImportedDatasetMeta[]
  seriesByTf: Record<string, Candle[]>
  loading: boolean
  loadingMore: boolean
  error: string | null
  pricePrecision: number

  // Dual-chart workspace
  layout: LayoutMode
  leftTimeframe: string
  rightTimeframe: string
  driverPane: PaneId
  chartType: ChartType
  timezone: string
  showVolume: boolean
  showSmc: boolean
  activeIndicators: string[]
  crosshairSyncTime: number | null

  // Replay engine
  mode: ReplayMode
  replayHorizonSec: number | null
  replayStartHorizonSec: number | null
  isPlaying: boolean
  speed: ReplaySpeed

  // Drawing tools (shared across both panes!)
  drawTool: DrawTool
  drawings: Drawing[]
  selectedDrawingId: string | null

  // Paper trading
  positions: Position[]
  pendingOrders: PendingOrder[]
  closedTrades: ClosedTrade[]
  orderHistory: HistoricOrder[]
  tradeMarkers: TradeMarker[]
  defaultLots: number
  defaultRiskReward: number

  // Saved sessions
  sessions: SavedSession[]
  activeSessionId: string | null

  // UI panels & dialogs
  bottomPanelOpen: boolean
  bottomPanelTab: 'positions' | 'orders' | 'history' | 'trades'
  orderTicketOpen: boolean
  activeModal: null | 'import' | 'jump' | 'report' | 'sessions' | 'shortcuts'

  // Actions
  init: () => Promise<void>
  setSymbol: (symbol: string) => Promise<void>
  setLayout: (layout: LayoutMode) => void
  setPaneTimeframe: (pane: PaneId, tf: string) => Promise<void>
  applyTimeframePreset: (left: string, right: string) => Promise<void>
  setDriverPane: (pane: PaneId) => void
  setChartType: (type: ChartType) => void
  setTimezone: (tz: string) => void
  toggleVolume: () => void
  toggleIndicator: (id: string) => void
  setCrosshairSyncTime: (time: number | null) => void

  // Replay actions
  setMode: (mode: ReplayMode) => void
  play: () => void
  pause: () => void
  togglePlay: () => void
  setSpeed: (speed: ReplaySpeed) => void
  stepForward: () => void
  stepBackward: () => void
  resetReplay: () => void
  jumpToTimestamp: (unixSeconds: number) => Promise<void>
  jumpToRandomDate: () => Promise<void>
  loadOlderHistoryForPane: (pane: PaneId) => Promise<void>

  // Drawing actions
  setDrawTool: (tool: DrawTool) => void
  addDrawing: (drawing: Drawing) => void
  updateDrawing: (id: string, patch: Partial<Drawing>) => void
  deleteDrawing: (id: string) => void
  selectDrawing: (id: string | null) => void
  clearDrawings: () => void

  // Paper trading actions
  setDefaultLots: (lots: number) => void
  setDefaultRiskReward: (rr: number) => void
  placeOrder: (params: {
    side: PositionSide
    type: 'market' | PendingOrderKind
    price?: number
    lots: number
    takeProfit: number | null
    stopLoss: number | null
  }) => { ok: boolean; error?: string }
  closePosition: (id: string, reason?: ExitReason) => void
  closeAllPositions: () => void
  cancelPendingOrder: (id: string) => void
  updatePositionLevels: (id: string, tp: number | null, sl: number | null) => void
  clearTradeHistory: () => void

  // Imported datasets
  refreshImportedDatasets: () => Promise<void>
  loadImportedDataset: (id: string) => Promise<boolean>
  deleteImportedDataset: (id: string) => Promise<void>

  // Sessions
  saveNewSession: (name: string) => void
  overwriteSession: (id: string) => void
  loadSessionById: (id: string) => Promise<void>
  deleteSessionById: (id: string) => void

  // UI controls
  setBottomPanelOpen: (open: boolean) => void
  setBottomPanelTab: (tab: TerminalState['bottomPanelTab']) => void
  setOrderTicketOpen: (open: boolean) => void
  setActiveModal: (modal: TerminalState['activeModal']) => void
}

let abortCtrl: AbortController | null = null
let prefetchedEndLoading = false

function computeInitialHorizon(
  seriesByTf: Record<string, Candle[]>,
  driverTf: string
): number | null {
  const driverSeries = seriesByTf[driverTf] ?? []
  if (!driverSeries.length) return null
  // Position replay ~28% from the end (at least 60 future bars if possible)
  const desiredFutureBars = Math.min(Math.floor(driverSeries.length * 0.3), 180)
  const startIdx = Math.max(
    Math.min(driverSeries.length - 1, Math.floor(driverSeries.length * 0.25)),
    driverSeries.length - 1 - Math.max(desiredFutureBars, Math.min(30, driverSeries.length - 1))
  )
  const openSec = driverSeries[startIdx].time
  return playheadCoverEnd(openSec, tfSeconds(driverTf))
}

function getLatestMarkPrice(state: {
  seriesByTf: Record<string, Candle[]>
  leftTimeframe: string
  rightTimeframe: string
  driverPane: PaneId
  mode: ReplayMode
  replayHorizonSec: number | null
  dataSource: 'binance' | 'imported'
}): number | null {
  const driverTf = state.driverPane === 'left' ? state.leftTimeframe : state.rightTimeframe
  const fineFirst = [driverTf, '1m', '5m', '15m', '1h', '4h', '1d']
  for (const tf of fineFirst) {
    const arr = state.seriesByTf[tf]
    if (!arr || !arr.length) continue
    if (state.mode === 'live' || state.replayHorizonSec == null) {
      return arr[arr.length - 1].close
    }
    const { candles } = selectVisibleCandles({
      tf,
      seriesByTf: state.seriesByTf,
      mode: state.mode,
      replayHorizonSec: state.replayHorizonSec,
      dataSource: state.dataSource
    })
    if (candles.length > 0) return candles[candles.length - 1].close
  }
  return null
}

export function getSymbolConfig(idOrBinance: string): SymbolConfig {
  const lower = idOrBinance.toLowerCase()
  const upper = idOrBinance.toUpperCase()
  return (
    SYMBOLS.find((s) => s.id === lower || s.binanceSymbol === upper || s.label.toUpperCase() === upper) ??
    DEFAULT_SYMBOL
  )
}

async function fetchInitialPairSeries(params: {
  symbol: string
  leftTf: string
  rightTf: string
  endTimeMs?: number
  signal: AbortSignal
}): Promise<Record<string, Candle[]>> {
  const unique = Array.from(new Set([params.leftTf, params.rightTf]))
  const out: Record<string, Candle[]> = {}

  await Promise.all(
    unique.map(async (tf) => {
      const targetBars = tfSeconds(tf) <= 900 ? 1500 : 750
      const maxPages = tfSeconds(tf) <= 900 ? 2 : 1
      const bars = await fetchKlinesRange({
        symbol: params.symbol,
        interval: tf,
        endTimeMs: params.endTimeMs,
        targetBars,
        maxPages,
        signal: params.signal
      })
      out[tf] = bars
    })
  )

  return out
}

export const useTerminalStore = create<TerminalState>((set, get) => ({
  symbol: DEFAULT_SYMBOL.binanceSymbol,
  dataSource: 'binance',
  activeImportMeta: null,
  importedDatasets: [],
  seriesByTf: {},
  loading: false,
  loadingMore: false,
  error: null,
  pricePrecision: 2,

  layout: 'split-v',
  leftTimeframe: '4h',
  rightTimeframe: '15m',
  driverPane: 'right',
  chartType: 'candlestick',
  timezone: DEFAULT_CHART_TIMEZONE,
  showVolume: true,
  showSmc: false,
  activeIndicators: [],
  crosshairSyncTime: null,

  mode: 'replay',
  replayHorizonSec: null,
  replayStartHorizonSec: null,
  isPlaying: false,
  speed: 1,

  drawTool: 'select',
  drawings: [],
  selectedDrawingId: null,

  positions: [],
  pendingOrders: [],
  closedTrades: [],
  orderHistory: [],
  tradeMarkers: [],
  defaultLots: DEFAULT_LOTS,
  defaultRiskReward: DEFAULT_RISK_REWARD,

  sessions: loadSavedSessions(),
  activeSessionId: null,

  bottomPanelOpen: true,
  bottomPanelTab: 'positions',
  orderTicketOpen: true,
  activeModal: null,

  init: async () => {
    await get().refreshImportedDatasets()
    await get().setSymbol(get().symbol)
  },

  setSymbol: async (nextSymbolRaw) => {
    const symbol = nextSymbolRaw.trim().toUpperCase()
    abortCtrl?.abort()
    abortCtrl = new AbortController()
    const signal = abortCtrl.signal

    const { leftTimeframe, rightTimeframe, driverPane } = get()
    set({
      symbol,
      dataSource: 'binance',
      activeImportMeta: null,
      loading: true,
      error: null,
      isPlaying: false,
      positions: [],
      pendingOrders: [],
      closedTrades: [],
      orderHistory: [],
      tradeMarkers: [],
      drawings: [],
      selectedDrawingId: null,
      activeSessionId: null
    })

    try {
      const seriesByTf = await fetchInitialPairSeries({
        symbol,
        leftTf: leftTimeframe,
        rightTf: rightTimeframe,
        signal
      })
      if (signal.aborted) return

      const driverTf = driverPane === 'left' ? leftTimeframe : rightTimeframe
      const initialHorizon = computeInitialHorizon(seriesByTf, driverTf)
      const precision = resolvePricePrecision(
        symbol,
        seriesByTf[rightTimeframe] ?? seriesByTf[leftTimeframe] ?? []
      )
      const kind = tradeSizeKindForSymbol(symbol)

      set({
        seriesByTf,
        loading: false,
        error: null,
        pricePrecision: precision,
        defaultLots: kind === 'amount' ? 0.1 : DEFAULT_LOTS,
        mode: 'replay',
        replayHorizonSec: initialHorizon,
        replayStartHorizonSec: initialHorizon
      })
    } catch (err) {
      if (signal.aborted) return
      const msg = err instanceof Error ? err.message : 'Unable to load market data'
      set({ loading: false, error: msg })
    }
  },

  setLayout: (layout) => set({ layout }),

  setPaneTimeframe: async (pane, tf) => {
    if (!TIMEFRAMES[tf]) return
    const state = get()
    const currentTf = pane === 'left' ? state.leftTimeframe : state.rightTimeframe
    if (currentTf === tf) return

    const patch: Partial<TerminalState> =
      pane === 'left' ? { leftTimeframe: tf } : { rightTimeframe: tf }
    set(patch)

    // Keep replay horizon valid and fetch timeframe data if not already cached
    const updated = get()
    if (updated.dataSource === 'imported') {
      // Check if already in seriesByTf
      if (!updated.seriesByTf[tf] && updated.activeImportMeta) {
        const stored = await idbGet<{ candles: Candle[] }>(
          'candles',
          `${updated.activeImportMeta.id}:${tf}`
        )
        if (stored?.candles?.length) {
          set((s) => ({ seriesByTf: { ...s.seriesByTf, [tf]: stored.candles } }))
        }
      }
      return
    }

    if (!updated.seriesByTf[tf]?.length) {
      set({ loading: true, error: null })
      try {
        // Anchor fetch slightly past replayHorizonSec so we have both history and future bars
        const step = tfSeconds(tf)
        const endTimeMs =
          updated.mode === 'replay' && updated.replayHorizonSec != null
            ? Math.min(Date.now(), (updated.replayHorizonSec + step * 180) * 1000)
            : undefined
        const targetBars = step <= 900 ? 1500 : 750
        const maxPages = step <= 900 ? 2 : 1
        const bars = await fetchKlinesRange({
          symbol: updated.symbol,
          interval: tf,
          endTimeMs,
          targetBars,
          maxPages
        })
        set((s) => ({
          seriesByTf: { ...s.seriesByTf, [tf]: bars },
          loading: false
        }))
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Failed to load ${tf}`
        set({ loading: false, error: msg })
      }
    }
  },

  applyTimeframePreset: async (left, right) => {
    set({ layout: 'split-v' })
    await get().setPaneTimeframe('left', left)
    await get().setPaneTimeframe('right', right)
    // Set finer timeframe as default driver
    const nextDriver: PaneId = tfSeconds(left) <= tfSeconds(right) ? 'left' : 'right'
    set({ driverPane: nextDriver })
  },

  setDriverPane: (pane) => set({ driverPane: pane }),
  setChartType: (chartType) => set({ chartType }),
  setTimezone: (timezone) => set({ timezone }),
  toggleVolume: () => set((s) => ({ showVolume: !s.showVolume })),

  toggleIndicator: (id) =>
    set((s) => {
      const exists = s.activeIndicators.includes(id)
      const next = exists
        ? s.activeIndicators.filter((x) => x !== id)
        : [...s.activeIndicators, id]
      return {
        activeIndicators: next,
        showSmc: next.includes('smc')
      }
    }),

  setCrosshairSyncTime: (time) => set({ crosshairSyncTime: time }),

  setMode: (mode) => {
    const s = get()
    if (mode === 'live') {
      set({ mode: 'live', isPlaying: false })
      return
    }
    if (s.replayHorizonSec != null) {
      set({ mode: 'replay', isPlaying: false })
      return
    }
    const driverTf = s.driverPane === 'left' ? s.leftTimeframe : s.rightTimeframe
    const initial = computeInitialHorizon(s.seriesByTf, driverTf)
    set({
      mode: 'replay',
      isPlaying: false,
      replayHorizonSec: initial,
      replayStartHorizonSec: initial
    })
  },

  play: () => {
    if (get().mode !== 'replay') set({ mode: 'replay' })
    set({ isPlaying: true })
  },

  pause: () => set({ isPlaying: false }),
  togglePlay: () => {
    const s = get()
    if (s.mode !== 'replay') {
      set({ mode: 'replay', isPlaying: true })
      return
    }
    set({ isPlaying: !s.isPlaying })
  },

  setSpeed: (speed) => set({ speed }),

  stepForward: () => {
    const s = get()
    if (s.mode !== 'replay') return
    const driverTf = s.driverPane === 'left' ? s.leftTimeframe : s.rightTimeframe
    const driverSeries = s.seriesByTf[driverTf] ?? []
    if (!driverSeries.length) return

    const step = tfSeconds(driverTf)
    const prevHorizon = s.replayHorizonSec ?? playheadCoverEnd(driverSeries[0].time, step)
    const driverOpen = alignTimeToInterval(prevHorizon, step)
    const currentIdx = findIndexAtOrBefore(driverSeries, driverOpen)
    const nextIdx = currentIdx + 1

    if (nextIdx >= driverSeries.length) {
      set({ isPlaying: false })
      return
    }

    const nextBar = driverSeries[nextIdx]
    const nextHorizon = playheadCoverEnd(nextBar.time, step)

    // Evaluate paper trades across finest available bars in (prevHorizon, nextHorizon]
    const evalBars = getFinestSeriesCovering(s.seriesByTf, prevHorizon, nextHorizon)
    const fallbackBars = evalBars.length ? evalBars : [nextBar]
    const evalResult = evalRangeOnPaperTrades({
      bars: fallbackBars,
      symbol: s.symbol,
      positions: s.positions,
      pendingOrders: s.pendingOrders,
      closedTrades: s.closedTrades,
      orderHistory: s.orderHistory,
      tradeMarkers: s.tradeMarkers
    })

    set({
      replayHorizonSec: nextHorizon,
      ...(evalResult.changed
        ? {
            positions: evalResult.positions,
            pendingOrders: evalResult.pendingOrders,
            closedTrades: evalResult.closedTrades,
            orderHistory: evalResult.orderHistory,
            tradeMarkers: evalResult.tradeMarkers
          }
        : {})
    })

    // Background-extend future candles when approaching the end of Binance history
    if (
      s.dataSource === 'binance' &&
      !prefetchedEndLoading &&
      driverSeries.length - nextIdx <= 40
    ) {
      const lastSec = driverSeries[driverSeries.length - 1].time
      if (lastSec < Math.floor(Date.now() / 1000) - step * 2) {
        prefetchedEndLoading = true
        const startMs = (lastSec + step) * 1000
        const tfsToFetch = Array.from(new Set([s.leftTimeframe, s.rightTimeframe]))
        Promise.all(
          tfsToFetch.map(async (tf) => {
            const arr = get().seriesByTf[tf] ?? []
            const tfLast = arr[arr.length - 1]?.time ?? lastSec
            const more = await fetchKlinesRange({
              symbol: get().symbol,
              interval: tf,
              startTimeMs: (tfLast + tfSeconds(tf)) * 1000,
              endTimeMs: Date.now(),
              targetBars: 500,
              maxPages: 1
            })
            return { tf, more }
          })
        )
          .then((batches) => {
            set((curr) => {
              const nextMap = { ...curr.seriesByTf }
              for (const { tf, more } of batches) {
                if (more.length) {
                  nextMap[tf] = mergeCandlesByTime(nextMap[tf] ?? [], more)
                }
              }
              return { seriesByTf: nextMap }
            })
          })
          .catch(() => {})
          .finally(() => {
            prefetchedEndLoading = false
          })
      }
    }
  },

  stepBackward: () => {
    const s = get()
    if (s.mode !== 'replay') return
    const driverTf = s.driverPane === 'left' ? s.leftTimeframe : s.rightTimeframe
    const driverSeries = s.seriesByTf[driverTf] ?? []
    if (!driverSeries.length) return

    const step = tfSeconds(driverTf)
    const prevHorizon = s.replayHorizonSec ?? playheadCoverEnd(driverSeries[0].time, step)
    const driverOpen = alignTimeToInterval(prevHorizon, step)
    const currentIdx = findIndexAtOrBefore(driverSeries, driverOpen)

    if (currentIdx <= 0) {
      set({ isPlaying: false })
      return
    }

    const leftBar = driverSeries[currentIdx]
    const prevBar = driverSeries[currentIdx - 1]
    const prevBarHorizon = playheadCoverEnd(prevBar.time, step)

    // Rewind trades/orders executed on the stepped-back interval
    const rewound = rewindTradesAfterStepBack({
      positions: s.positions,
      pendingOrders: s.pendingOrders,
      closedTrades: s.closedTrades,
      orderHistory: s.orderHistory,
      leftCandleTime: leftBar.time,
      leftCoverEnd: prevHorizon,
      currentCandleTime: prevBarHorizon
    })

    const nextMarkers = s.tradeMarkers.filter((m) => m.time <= prevBarHorizon)

    set({
      isPlaying: false,
      replayHorizonSec: prevBarHorizon,
      positions: rewound.positions,
      pendingOrders: rewound.pendingOrders,
      closedTrades: rewound.closedTrades,
      orderHistory: rewound.orderHistory,
      tradeMarkers: nextMarkers
    })
  },

  resetReplay: () => {
    const s = get()
    const start = s.replayStartHorizonSec
    if (start == null) return
    set({
      mode: 'replay',
      isPlaying: false,
      replayHorizonSec: start,
      positions: [],
      pendingOrders: [],
      closedTrades: [],
      orderHistory: [],
      tradeMarkers: []
    })
  },

  jumpToTimestamp: async (unixSeconds) => {
    const s = get()
    set({ isPlaying: false, error: null })

    if (s.dataSource === 'imported') {
      const driverTf = s.driverPane === 'left' ? s.leftTimeframe : s.rightTimeframe
      const driverSeries = s.seriesByTf[driverTf] ?? []
      if (!driverSeries.length) return
      const idx = Math.max(0, findIndexAtOrBefore(driverSeries, unixSeconds))
      const horizon = playheadCoverEnd(driverSeries[idx].time, tfSeconds(driverTf))
      set({
        mode: 'replay',
        replayHorizonSec: horizon,
        replayStartHorizonSec: horizon,
        positions: [],
        pendingOrders: [],
        closedTrades: [],
        orderHistory: [],
        tradeMarkers: []
      })
      return
    }

    abortCtrl?.abort()
    abortCtrl = new AbortController()
    const signal = abortCtrl.signal
    set({ loading: true })

    try {
      const unique = Array.from(new Set([s.leftTimeframe, s.rightTimeframe]))
      const nextSeries: Record<string, Candle[]> = {}
      const nowSec = Math.floor(Date.now() / 1000)

      await Promise.all(
        unique.map(async (tf) => {
          const step = tfSeconds(tf)
          const futurePad = Math.min(nowSec, unixSeconds + step * 250)
          const bars = await fetchKlinesRange({
            symbol: s.symbol,
            interval: tf,
            endTimeMs: futurePad * 1000,
            targetBars: step <= 900 ? 1500 : 800,
            maxPages: step <= 900 ? 2 : 1,
            signal
          })
          nextSeries[tf] = bars
        })
      )
      if (signal.aborted) return

      const driverTf = s.driverPane === 'left' ? s.leftTimeframe : s.rightTimeframe
      const driverSeries = nextSeries[driverTf] ?? []
      const idx = Math.max(0, findIndexAtOrBefore(driverSeries, unixSeconds))
      const targetBar = driverSeries[idx]
      const horizon = targetBar ? playheadCoverEnd(targetBar.time, tfSeconds(driverTf)) : null

      set({
        seriesByTf: nextSeries,
        loading: false,
        mode: 'replay',
        replayHorizonSec: horizon,
        replayStartHorizonSec: horizon,
        positions: [],
        pendingOrders: [],
        closedTrades: [],
        orderHistory: [],
        tradeMarkers: []
      })
    } catch (err) {
      if (signal.aborted) return
      set({
        loading: false,
        error: err instanceof Error ? err.message : 'Failed to jump to selected date'
      })
    }
  },

  jumpToRandomDate: async () => {
    const s = get()
    if (s.dataSource === 'imported') {
      const driverTf = s.driverPane === 'left' ? s.leftTimeframe : s.rightTimeframe
      const arr = s.seriesByTf[driverTf] ?? []
      if (arr.length < 20) return
      const minIdx = Math.floor(arr.length * 0.15)
      const maxIdx = Math.floor(arr.length * 0.8)
      const pick = minIdx + Math.floor(Math.random() * Math.max(1, maxIdx - minIdx))
      await get().jumpToTimestamp(arr[pick].time)
      return
    }
    const driverTf = s.driverPane === 'left' ? s.leftTimeframe : s.rightTimeframe
    const ts = pickRandomReplayTimestampSec(driverTf)
    await get().jumpToTimestamp(ts)
  },

  loadOlderHistoryForPane: async (pane) => {
    const s = get()
    if (s.dataSource !== 'binance' || s.loadingMore) return
    const tf = pane === 'left' ? s.leftTimeframe : s.rightTimeframe
    const arr = s.seriesByTf[tf] ?? []
    if (!arr.length) return

    set({ loadingMore: true })
    try {
      const firstSec = arr[0].time
      const older = await fetchKlinesRange({
        symbol: s.symbol,
        interval: tf,
        endTimeMs: (firstSec - tfSeconds(tf)) * 1000,
        targetBars: 600,
        maxPages: 1
      })
      if (older.length) {
        set((curr) => ({
          seriesByTf: {
            ...curr.seriesByTf,
            [tf]: mergeCandlesByTime(older, curr.seriesByTf[tf] ?? [])
          },
          loadingMore: false
        }))
      } else {
        set({ loadingMore: false })
      }
    } catch {
      set({ loadingMore: false })
    }
  },

  // Drawings
  setDrawTool: (drawTool) => set({ drawTool }),
  addDrawing: (drawing) =>
    set((s) => ({
      drawings: [...s.drawings, drawing],
      selectedDrawingId: drawing.id,
      drawTool: 'select'
    })),
  updateDrawing: (id, patch) =>
    set((s) => ({
      drawings: s.drawings.map((d) => (d.id === id ? ({ ...d, ...patch } as Drawing) : d))
    })),
  deleteDrawing: (id) =>
    set((s) => ({
      drawings: s.drawings.filter((d) => d.id !== id),
      selectedDrawingId: s.selectedDrawingId === id ? null : s.selectedDrawingId
    })),
  selectDrawing: (id) => set({ selectedDrawingId: id }),
  clearDrawings: () => set({ drawings: [], selectedDrawingId: null }),

  // Paper trading
  setDefaultLots: (lots) => set({ defaultLots: clampTradeSizeForSymbol(lots, get().symbol) }),
  setDefaultRiskReward: (rr) => set({ defaultRiskReward: Math.max(0.5, Math.min(20, rr)) }),

  placeOrder: ({ side, type, price, lots, takeProfit, stopLoss }) => {
    const s = get()
    const mark = getLatestMarkPrice(s)
    if (mark == null || !Number.isFinite(mark)) {
      return { ok: false, error: 'No visible price data yet.' }
    }
    const cleanLots = clampTradeSizeForSymbol(lots, s.symbol)
    const time = s.replayHorizonSec ?? Math.floor(Date.now() / 1000)
    const execPrice = type === 'market' ? mark : Number(price)
    if (!Number.isFinite(execPrice) || execPrice <= 0) {
      return { ok: false, error: 'Enter a valid order price.' }
    }

    if (type === 'market') {
      const pos: Position = {
        id: uid('pos'),
        side,
        entryPrice: execPrice,
        entryTime: time,
        lots: cleanLots,
        takeProfit,
        stopLoss
      }
      const orderRec: HistoricOrder = {
        id: uid('ord'),
        side,
        type: 'market',
        status: 'filled',
        price: execPrice,
        lots: cleanLots,
        placedTime: time,
        updateTime: time,
        takeProfit,
        stopLoss
      }
      set((curr) => ({
        positions: [...curr.positions, pos],
        orderHistory: [orderRec, ...curr.orderHistory],
        tradeMarkers: [
          ...curr.tradeMarkers,
          {
            id: uid('mk'),
            time,
            side,
            kind: 'entry',
            price: execPrice,
            label: side === 'long' ? 'BUY' : 'SELL'
          }
        ],
        bottomPanelOpen: true,
        bottomPanelTab: 'positions'
      }))
      return { ok: true }
    }

    const pending: PendingOrder = {
      id: uid('pnd'),
      side,
      kind: type,
      price: execPrice,
      placedTime: time,
      lots: cleanLots,
      takeProfit,
      stopLoss
    }
    set((curr) => ({
      pendingOrders: [...curr.pendingOrders, pending],
      bottomPanelOpen: true,
      bottomPanelTab: 'orders'
    }))
    return { ok: true }
  },

  closePosition: (id, reason = 'manual') => {
    const s = get()
    const pos = s.positions.find((p) => p.id === id)
    if (!pos) return
    const mark = getLatestMarkPrice(s) ?? pos.entryPrice
    const time = s.replayHorizonSec ?? Math.floor(Date.now() / 1000)
    const pnl = pnlForSide(pos.side, pos.entryPrice, mark, {
      lots: pos.lots,
      contractSize: contractSizeForSymbol(s.symbol)
    })
    const closed: ClosedTrade = {
      id: uid('tr'),
      side: pos.side,
      entryPrice: pos.entryPrice,
      entryTime: pos.entryTime,
      exitPrice: mark,
      exitTime: time,
      lots: pos.lots,
      pnl,
      exitReason: reason,
      takeProfit: pos.takeProfit,
      stopLoss: pos.stopLoss,
      pendingPlacedTime: pos.pendingPlacedTime,
      pendingKind: pos.pendingKind
    }
    set((curr) => ({
      positions: curr.positions.filter((p) => p.id !== id),
      closedTrades: [closed, ...curr.closedTrades],
      tradeMarkers: [
        ...curr.tradeMarkers,
        {
          id: uid('mk'),
          time,
          side: pos.side,
          kind: 'exit',
          price: mark,
          label: reason === 'manual' ? 'CLOSE' : reason.toUpperCase()
        }
      ]
    }))
  },

  closeAllPositions: () => {
    const ids = get().positions.map((p) => p.id)
    for (const id of ids) get().closePosition(id, 'manual')
  },

  cancelPendingOrder: (id) => {
    const s = get()
    const order = s.pendingOrders.find((p) => p.id === id)
    if (!order) return
    const time = s.replayHorizonSec ?? Math.floor(Date.now() / 1000)
    set((curr) => ({
      pendingOrders: curr.pendingOrders.filter((p) => p.id !== id),
      orderHistory: [
        {
          id: order.id,
          side: order.side,
          type: order.kind,
          status: 'canceled',
          price: order.price,
          lots: order.lots,
          placedTime: order.placedTime,
          updateTime: time,
          takeProfit: order.takeProfit,
          stopLoss: order.stopLoss
        },
        ...curr.orderHistory
      ]
    }))
  },

  updatePositionLevels: (id, takeProfit, stopLoss) =>
    set((s) => ({
      positions: s.positions.map((p) =>
        p.id === id ? { ...p, takeProfit, stopLoss } : p
      )
    })),

  clearTradeHistory: () => set({ closedTrades: [], orderHistory: [], tradeMarkers: [] }),

  // Imported datasets
  refreshImportedDatasets: async () => {
    const metas = await idbGetAll<ImportedDatasetMeta>('metas')
    metas.sort((a, b) => Date.parse(b.createdAt || '') - Date.parse(a.createdAt || ''))
    set({ importedDatasets: metas })
  },

  loadImportedDataset: async (id) => {
    const s = get()
    const meta = s.importedDatasets.find((m) => m.id === id)
    if (!meta) return false

    set({ loading: true, error: null, isPlaying: false })
    const tfs = ['1m', '5m', '15m', '1h', '4h', '1d']
    const loaded: Record<string, Candle[]> = {}
    for (const tf of tfs) {
      const rec = await idbGet<{ candles: Candle[] }>('candles', `${id}:${tf}`)
      if (rec?.candles?.length) loaded[tf] = rec.candles
    }
    if (!Object.keys(loaded).length) {
      set({ loading: false, error: 'Imported dataset has no stored candles.' })
      return false
    }

    const driverTf = loaded[s.rightTimeframe] ? s.rightTimeframe : Object.keys(loaded)[0]
    const initial = computeInitialHorizon(loaded, driverTf)
    const precision = resolvePricePrecision(meta.symbol, loaded[driverTf])
    const kind = tradeSizeKindForSymbol(meta.symbol)

    set({
      symbol: meta.symbol,
      dataSource: 'imported',
      activeImportMeta: meta,
      seriesByTf: loaded,
      pricePrecision: precision,
      defaultLots: kind === 'amount' ? 0.1 : 1,
      leftTimeframe: loaded['4h'] ? '4h' : driverTf,
      rightTimeframe: loaded['15m'] ? '15m' : driverTf,
      driverPane: 'right',
      mode: 'replay',
      replayHorizonSec: initial,
      replayStartHorizonSec: initial,
      positions: [],
      pendingOrders: [],
      closedTrades: [],
      orderHistory: [],
      tradeMarkers: [],
      drawings: [],
      loading: false,
      error: null
    })
    return true
  },

  deleteImportedDataset: async (id) => {
    await idbDeleteImportDataset(id)
    await get().refreshImportedDatasets()
    if (get().activeImportMeta?.id === id) {
      await get().setSymbol(DEFAULT_SYMBOL.binanceSymbol)
    }
  },

  // Sessions
  saveNewSession: (rawName) => {
    const name = rawName.trim().slice(0, 48)
    if (!name) return
    const s = get()
    const now = Date.now()
    const session: SavedSession = {
      id: uid('sess'),
      name,
      symbol: s.symbol,
      leftTimeframe: s.leftTimeframe,
      rightTimeframe: s.rightTimeframe,
      driverPane: s.driverPane,
      mode: s.mode,
      replayHorizonSec: s.replayHorizonSec,
      speed: s.speed,
      dataSource: s.dataSource,
      importId: s.activeImportMeta?.id ?? null,
      drawings: structuredClone(s.drawings),
      positions: structuredClone(s.positions),
      pendingOrders: structuredClone(s.pendingOrders),
      closedTrades: structuredClone(s.closedTrades),
      orderHistory: structuredClone(s.orderHistory),
      activeIndicators: [...s.activeIndicators],
      createdAt: now,
      updatedAt: now
    }
    const next = [session, ...s.sessions]
    persistSavedSessions(next)
    set({ sessions: next, activeSessionId: session.id })
  },

  overwriteSession: (id) => {
    const s = get()
    const next = s.sessions.map((sess) =>
      sess.id === id
        ? {
            ...sess,
            symbol: s.symbol,
            leftTimeframe: s.leftTimeframe,
            rightTimeframe: s.rightTimeframe,
            driverPane: s.driverPane,
            mode: s.mode,
            replayHorizonSec: s.replayHorizonSec,
            speed: s.speed,
            dataSource: s.dataSource,
            importId: s.activeImportMeta?.id ?? null,
            drawings: structuredClone(s.drawings),
            positions: structuredClone(s.positions),
            pendingOrders: structuredClone(s.pendingOrders),
            closedTrades: structuredClone(s.closedTrades),
            orderHistory: structuredClone(s.orderHistory),
            activeIndicators: [...s.activeIndicators],
            updatedAt: Date.now()
          }
        : sess
    )
    persistSavedSessions(next)
    set({ sessions: next, activeSessionId: id })
  },

  loadSessionById: async (id) => {
    const sess = get().sessions.find((x) => x.id === id)
    if (!sess) return
    set({
      leftTimeframe: sess.leftTimeframe,
      rightTimeframe: sess.rightTimeframe,
      driverPane: sess.driverPane,
      speed: (REPLAY_SPEEDS.includes(sess.speed as ReplaySpeed) ? sess.speed : 1) as ReplaySpeed,
      activeIndicators: sess.activeIndicators ?? [],
      showSmc: (sess.activeIndicators ?? []).includes('smc')
    })

    if (sess.dataSource === 'imported' && sess.importId) {
      await get().loadImportedDataset(sess.importId)
    } else {
      await get().setSymbol(sess.symbol)
    }

    if (sess.mode === 'replay' && sess.replayHorizonSec != null) {
      await get().jumpToTimestamp(sess.replayHorizonSec)
    } else {
      set({ mode: 'live' })
    }

    set({
      drawings: structuredClone(sess.drawings ?? []),
      positions: structuredClone(sess.positions ?? []),
      pendingOrders: structuredClone(sess.pendingOrders ?? []),
      closedTrades: structuredClone(sess.closedTrades ?? []),
      orderHistory: structuredClone(sess.orderHistory ?? []),
      activeSessionId: sess.id,
      activeModal: null
    })
  },

  deleteSessionById: (id) => {
    const next = get().sessions.filter((s) => s.id !== id)
    persistSavedSessions(next)
    set((s) => ({
      sessions: next,
      activeSessionId: s.activeSessionId === id ? null : s.activeSessionId
    }))
  },

  // UI
  setBottomPanelOpen: (bottomPanelOpen) => set({ bottomPanelOpen }),
  setBottomPanelTab: (bottomPanelTab) => set({ bottomPanelTab, bottomPanelOpen: true }),
  setOrderTicketOpen: (orderTicketOpen) => set({ orderTicketOpen }),
  setActiveModal: (activeModal) => set({ activeModal })
}))
