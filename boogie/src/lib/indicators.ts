import type { Candle } from '@/src/shared/candleUtils'
import { computeSmc } from '@/src/lib/smc/compute'
import { isEmptyScene } from '@/src/lib/smc/settings'
import type { SmcScene } from '@/src/lib/smc/types'

export type OverlayPoint = {
  time: number
  value: number
}

export type LineOverlay = {
  id: string
  type: 'line'
  data: OverlayPoint[]
  color?: string
}

export type SmcChartOverlay = {
  id: string
  type: 'smc'
  scene: SmcScene
}

export type ChartOverlay = LineOverlay | SmcChartOverlay

type LineIndicatorDefinition = {
  id: string
  label: string
  shortLabel: string
  color: string
  kind?: 'line'
  period: number
  compute: (candles: Candle[], params?: { period?: number }) => OverlayPoint[]
}

type SmcIndicatorDefinition = {
  id: string
  label: string
  shortLabel: string
  color: string
  kind: 'smc'
  compute: (candles: Candle[]) => SmcScene
}

export type IndicatorDefinition = LineIndicatorDefinition | SmcIndicatorDefinition

export function computeSma(candles: Candle[], params: { period?: number } = {}): OverlayPoint[] {
  const period = Math.max(1, Math.floor(Number(params.period) || 20))
  if (!Array.isArray(candles) || candles.length < period) return []

  const out: OverlayPoint[] = []
  let sum = 0

  for (let i = 0; i < candles.length; i += 1) {
    sum += candles[i].close
    if (i >= period) {
      sum -= candles[i - period].close
    }
    if (i >= period - 1) {
      out.push({
        time: candles[i].time,
        value: sum / period
      })
    }
  }

  return out
}

export function computeEma(candles: Candle[], params: { period?: number } = {}): OverlayPoint[] {
  const period = Math.max(1, Math.floor(Number(params.period) || 20))
  if (!Array.isArray(candles) || candles.length < period) return []

  const k = 2 / (period + 1)
  let sum = 0
  for (let i = 0; i < period; i += 1) {
    sum += candles[i].close
  }

  let ema = sum / period
  const out: OverlayPoint[] = [{ time: candles[period - 1].time, value: ema }]

  for (let i = period; i < candles.length; i += 1) {
    ema = candles[i].close * k + ema * (1 - k)
    out.push({ time: candles[i].time, value: ema })
  }

  return out
}

export function computeVwap(candles: Candle[]): OverlayPoint[] {
  if (!Array.isArray(candles) || candles.length === 0) return []
  const out: OverlayPoint[] = []
  let currentDay = -1
  let cumPv = 0
  let cumVol = 0

  for (const bar of candles) {
    const day = Math.floor(bar.time / 86400)
    if (day !== currentDay) {
      currentDay = day
      cumPv = 0
      cumVol = 0
    }
    const tp = (bar.high + bar.low + bar.close) / 3
    const vol = bar.volume != null && bar.volume > 0 ? bar.volume : 1
    cumPv += tp * vol
    cumVol += vol
    out.push({ time: bar.time, value: cumPv / cumVol })
  }

  return out
}

export const INDICATORS: IndicatorDefinition[] = [
  {
    id: 'sma20',
    label: 'Simple Moving Average 20',
    shortLabel: 'SMA 20',
    color: '#38bdf8',
    period: 20,
    compute: (candles) => computeSma(candles, { period: 20 })
  },
  {
    id: 'ema20',
    label: 'Exponential Moving Average 20',
    shortLabel: 'EMA 20',
    color: '#22d3ee',
    period: 20,
    compute: (candles) => computeEma(candles, { period: 20 })
  },
  {
    id: 'ema50',
    label: 'Exponential Moving Average 50',
    shortLabel: 'EMA 50',
    color: '#f59e0b',
    period: 50,
    compute: (candles) => computeEma(candles, { period: 50 })
  },
  {
    id: 'ema200',
    label: 'Exponential Moving Average 200',
    shortLabel: 'EMA 200',
    color: '#a78bfa',
    period: 200,
    compute: (candles) => computeEma(candles, { period: 200 })
  },
  {
    id: 'vwap',
    label: 'Session VWAP (UTC Day)',
    shortLabel: 'VWAP',
    color: '#fb7185',
    period: 1,
    compute: (candles) => computeVwap(candles)
  },
  {
    id: 'smc',
    label: 'Smart Money Concepts (BOS, CHoCH, OB, FVG)',
    shortLabel: 'SMC',
    color: '#10b981',
    kind: 'smc',
    compute: computeSmc
  }
]

export function getIndicator(id: string): IndicatorDefinition | null {
  return INDICATORS.find((entry) => entry.id === id) ?? null
}

/**
 * Compute indicator overlays strictly from the visible (played) candle array
 * so indicators and SMC never leak future bars.
 */
export function buildOverlays(candles: Candle[], activeIds: string[] = []): ChartOverlay[] {
  if (!Array.isArray(candles) || !candles.length) return []
  if (!Array.isArray(activeIds) || !activeIds.length) return []

  const overlays: ChartOverlay[] = []

  for (const id of activeIds) {
    const def = getIndicator(id)
    if (!def) continue

    if (def.kind === 'smc') {
      const scene = def.compute(candles)
      if (isEmptyScene(scene)) continue
      overlays.push({ id: def.id, type: 'smc', scene })
      continue
    }

    const data = def.compute(candles)
    if (!data.length) continue
    overlays.push({
      id: def.id,
      type: 'line',
      data,
      color: def.color
    })
  }

  return overlays
}
