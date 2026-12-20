import {
  dedupeCandlesByTime,
  mergeCandlesByTime,
  type Candle
} from '@/src/shared/candleUtils'
import { TIMEFRAMES } from '@/src/shared/timeframes'

export type FetchKlinesParams = {
  symbol: string
  interval: string
  limit?: number
  startTime?: number // ms
  endTime?: number // ms
  signal?: AbortSignal
}

/** Fetch a single page of real historical klines from the server proxy. */
export async function fetchKlines(params: FetchKlinesParams): Promise<Candle[]> {
  const qs = new URLSearchParams({
    symbol: params.symbol.toUpperCase(),
    interval: params.interval,
    limit: String(Math.min(1000, Math.max(1, Math.floor(params.limit ?? 500))))
  })
  if (params.startTime != null && Number.isFinite(params.startTime)) {
    qs.set('startTime', String(Math.floor(params.startTime)))
  }
  if (params.endTime != null && Number.isFinite(params.endTime)) {
    qs.set('endTime', String(Math.floor(params.endTime)))
  }

  const res = await fetch(`/api/klines?${qs.toString()}`, {
    signal: params.signal
  })
  if (!res.ok) {
    const body = (await res.json().catch(() => null)) as { error?: string } | null
    throw new Error(body?.error || `Failed to load ${params.symbol} ${params.interval} (${res.status})`)
  }
  const data = (await res.json()) as { candles?: Candle[] }
  return dedupeCandlesByTime(Array.isArray(data.candles) ? data.candles : [])
}

/**
 * Fetch up to `targetBars` ending at or before `endTimeMs` (or latest if omitted).
 * Used to load rich multi-timeframe history around a replay start date.
 */
export async function fetchKlinesRange(params: {
  symbol: string
  interval: string
  startTimeMs?: number
  endTimeMs?: number
  targetBars?: number
  maxPages?: number
  signal?: AbortSignal
}): Promise<Candle[]> {
  const targetBars = Math.max(100, Math.min(3000, params.targetBars ?? 1000))
  const maxPages = Math.max(1, Math.min(4, params.maxPages ?? 3))
  const tfSec = TIMEFRAMES[params.interval]?.seconds ?? 60

  if (params.startTimeMs != null && params.endTimeMs != null && params.endTimeMs > params.startTimeMs) {
    let acc: Candle[] = []
    let cursorMs = params.startTimeMs
    for (let page = 0; page < maxPages; page += 1) {
      const batch = await fetchKlines({
        symbol: params.symbol,
        interval: params.interval,
        startTime: cursorMs,
        endTime: params.endTimeMs,
        limit: 1000,
        signal: params.signal
      })
      if (!batch.length) break
      acc = mergeCandlesByTime(acc, batch)
      if (batch.length < 1000 || acc.length >= targetBars) break
      const lastSec = batch[batch.length - 1].time
      cursorMs = (lastSec + tfSec) * 1000
      if (cursorMs >= params.endTimeMs) break
    }
    return acc
  }

  // Backward pagination from endTimeMs (or latest)
  let acc: Candle[] = []
  let endMs = params.endTimeMs
  for (let page = 0; page < maxPages; page += 1) {
    const batch = await fetchKlines({
      symbol: params.symbol,
      interval: params.interval,
      endTime: endMs,
      limit: 1000,
      signal: params.signal
    })
    if (!batch.length) break
    acc = mergeCandlesByTime(acc, batch)
    if (batch.length < 1000 || acc.length >= targetBars) break
    const firstSec = batch[0].time
    endMs = (firstSec - tfSec) * 1000
  }
  return acc
}

/**
 * Pick a random historical replay window ending between 7 days ago and 180 days ago.
 */
export function pickRandomReplayTimestampSec(interval: string): number {
  const nowSec = Math.floor(Date.now() / 1000)
  const tfSec = TIMEFRAMES[interval]?.seconds ?? 900
  const minAgo = 7 * 86400
  const maxAgo = tfSec <= 60 ? 90 * 86400 : 365 * 86400
  const offset = minAgo + Math.floor(Math.random() * (maxAgo - minAgo))
  return Math.floor((nowSec - offset) / tfSec) * tfSec
}
