import express from 'express'
import path from 'node:path'
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import {
  BinanceUpstreamError,
  fetchBinanceKlines,
  isHistoricalRange
} from './src/shared/binanceFetch.ts'
import { clampKlineLimit } from './src/shared/candleUtils.ts'
import { isAllowedInterval } from './src/shared/timeframes.ts'
import { isAllowedSymbol } from './src/shared/symbols.ts'

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)

const app = express()
const PORT = Number(process.env.PORT || 3000)

// Bounded in-memory cache for immutable historical klines requests
const CACHE_MAX = 300
const klineCache = new Map<string, { candles: unknown[]; fetchedAt: number }>()

function setCache(key: string, candles: unknown[]) {
  if (klineCache.size >= CACHE_MAX) {
    const oldest = klineCache.keys().next().value
    if (oldest) klineCache.delete(oldest)
  }
  klineCache.set(key, { candles, fetchedAt: Date.now() })
}

app.get('/api/health', (_req, res) => {
  res.json({ ok: true, app: 'Boogie Replay' })
})

app.get('/api/klines', async (req, res) => {
  const symbol = String(req.query.symbol || '').trim().toUpperCase()
  const interval = String(req.query.interval || '').trim()
  const limit = clampKlineLimit(req.query.limit, 500)

  const rawStart = req.query.startTime
  const rawEnd = req.query.endTime
  const startTime =
    rawStart != null && String(rawStart).trim() !== '' ? Number(rawStart) : undefined
  const endTime = rawEnd != null && String(rawEnd).trim() !== '' ? Number(rawEnd) : undefined

  if (!isAllowedSymbol(symbol)) {
    res.status(400).json({ error: `Unsupported symbol: ${symbol}` })
    return
  }
  if (!isAllowedInterval(interval)) {
    res.status(400).json({ error: `Unsupported interval: ${interval}` })
    return
  }
  if (startTime != null && (!Number.isFinite(startTime) || startTime < 0)) {
    res.status(400).json({ error: 'Invalid startTime' })
    return
  }
  if (endTime != null && (!Number.isFinite(endTime) || endTime < 0)) {
    res.status(400).json({ error: 'Invalid endTime' })
    return
  }

  const historical = isHistoricalRange(endTime)
  const cacheKey = `${symbol}:${interval}:${limit}:${startTime ?? ''}:${endTime ?? ''}`

  if (historical) {
    const cached = klineCache.get(cacheKey)
    if (cached) {
      res.setHeader('Cache-Control', 'public, max-age=86400, immutable')
      res.json({ candles: cached.candles, cached: true })
      return
    }
  } else {
    res.setHeader('Cache-Control', 'public, max-age=15')
  }

  try {
    const result = await fetchBinanceKlines({
      symbol,
      interval,
      limit,
      startTime,
      endTime
    })
    if (historical && result.candles.length > 0) {
      setCache(cacheKey, result.candles)
    }
    res.json({ candles: result.candles, cached: false })
  } catch (err) {
    if (err instanceof BinanceUpstreamError) {
      res.status(err.status >= 400 && err.status < 600 ? err.status : 502).json({
        error: err.message
      })
      return
    }
    const message = err instanceof Error ? err.message : 'Failed to fetch market data'
    res.status(502).json({ error: message })
  }
})

async function start() {
  const isProd = process.env.NODE_ENV === 'production'
  const distDir = path.resolve(__dirname, 'dist')
  const useDist = isProd && fs.existsSync(path.join(distDir, 'index.html'))

  if (useDist) {
    app.use(express.static(distDir))
    app.get('*', (req, res, next) => {
      if (req.path.startsWith('/api/')) return next()
      res.sendFile(path.join(distDir, 'index.html'))
    })
  } else {
    const { createServer: createViteServer } = await import('vite')
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa'
    })
    app.use(vite.middlewares)
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Boogie Replay server listening on http://localhost:${PORT}`)
  })
}

start().catch((err) => {
  console.error('Failed to start Boogie Replay server:', err)
  process.exit(1)
})
