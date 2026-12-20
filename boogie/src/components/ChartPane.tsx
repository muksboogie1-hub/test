import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  BarSeries,
  CandlestickSeries,
  ColorType,
  CrosshairMode,
  HistogramSeries,
  LineSeries,
  LineStyle,
  createChart,
  createSeriesMarkers,
  type IChartApi,
  type IPriceLine,
  type ISeriesApi,
  type ISeriesMarkersPluginApi,
  type SeriesMarker,
  type SeriesType,
  type TickMarkType,
  type Time
} from 'lightweight-charts'
import { Camera, Maximize2, Target } from 'lucide-react'
import type { Candle } from '@/src/shared/candleUtils'
import { findIndexAtOrBefore } from '@/src/shared/candleUtils'
import { formatAssetPrice, toChartPriceFormat } from '@/src/shared/pricePrecision'
import { TIMEFRAMES } from '@/src/shared/timeframes'
import {
  buildSeriesData,
  type ChartType
} from '@/src/lib/chart/chartTypes'
import type {
  Drawing,
  FibDrawing,
  HLineDrawing,
  PositionDrawing,
  RectDrawing,
  TrendDrawing
} from '@/src/lib/chart/drawingGeometry'
import {
  formatSessionCandleTime,
  tickMarkLabel,
  unixSecondsFromChartTime
} from '@/src/lib/chartTimezone'
import {
  buildOverlays,
  getIndicator,
  type LineOverlay,
  type SmcChartOverlay
} from '@/src/lib/indicators'
import {
  WORKSPACE_TIMEFRAMES,
  selectVisibleCandles,
  useTerminalStore,
  type PaneId
} from '@/src/store/useTerminalStore'

const DEFAULT_FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]

function uid(prefix: string): string {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 7)}`
}

function addMainSeries(
  chart: IChartApi,
  type: ChartType,
  precision: number
): ISeriesApi<SeriesType> {
  const priceFormat = toChartPriceFormat(precision)
  switch (type) {
    case 'line':
      return chart.addSeries(LineSeries, {
        color: '#22d3ee',
        lineWidth: 2,
        priceLineVisible: true,
        lastValueVisible: true,
        priceFormat
      })
    case 'bar':
      return chart.addSeries(BarSeries, {
        upColor: '#10b981',
        downColor: '#f43f5e',
        thinBars: false,
        priceFormat
      })
    case 'heikinashi':
    case 'candlestick':
    default:
      return chart.addSeries(CandlestickSeries, {
        upColor: '#10b981',
        downColor: '#f43f5e',
        borderUpColor: '#10b981',
        borderDownColor: '#f43f5e',
        wickUpColor: '#10b981',
        wickDownColor: '#f43f5e',
        priceFormat
      })
  }
}

/**
 * Resolve any UTC timestamp to an X pixel coordinate on the pane's timeScale,
 * snapping to the nearest bar at or before `unixSec` when the exact timestamp
 * lies inside a coarser bar (so cross-timeframe drawings & sync line align accurately).
 */
function resolveTimeToX(
  chart: IChartApi,
  candles: Candle[],
  unixSec: number,
  barSpacingFallback = 8
): number | null {
  if (!candles.length) return null
  const ts = chart.timeScale()
  const direct = ts.timeToCoordinate(unixSec as Time)
  if (direct != null && Number.isFinite(direct)) return direct

  const idx = findIndexAtOrBefore(candles, unixSec)
  if (idx >= 0) {
    const coord = ts.timeToCoordinate(candles[idx].time as Time)
    if (coord != null && Number.isFinite(coord)) return coord
  }

  // Extrapolate slightly right/left for future/past drawing handles
  const first = candles[0]
  const last = candles[candles.length - 1]
  if (unixSec < first.time) {
    const firstCoord = ts.timeToCoordinate(first.time as Time)
    if (firstCoord != null) {
      const approxStep = candles.length > 1 ? Math.max(1, candles[1].time - first.time) : 60
      return firstCoord - ((first.time - unixSec) / approxStep) * barSpacingFallback
    }
  }
  if (unixSec > last.time) {
    const lastCoord = ts.timeToCoordinate(last.time as Time)
    if (lastCoord != null) {
      const approxStep =
        candles.length > 1 ? Math.max(1, last.time - candles[candles.length - 2].time) : 60
      return lastCoord + ((unixSec - last.time) / approxStep) * barSpacingFallback
    }
  }
  return null
}

function resolveXToTime(chart: IChartApi, candles: Candle[], x: number): number | null {
  if (!candles.length) return null
  const ts = chart.timeScale()
  const t = ts.coordinateToTime(x)
  const sec = unixSecondsFromChartTime(t)
  if (sec != null) return sec
  // Fallback to logical coordinate interpolation
  const logical = ts.coordinateToLogical(x)
  if (logical == null) return candles[candles.length - 1].time
  const idx = Math.round(logical)
  if (idx >= 0 && idx < candles.length) return candles[idx].time
  const step =
    candles.length > 1 ? Math.max(1, candles[1].time - candles[0].time) : 900
  if (idx < 0) return candles[0].time + idx * step
  return candles[candles.length - 1].time + (idx - (candles.length - 1)) * step
}

export function ChartPane({ pane }: { pane: PaneId }) {
  const {
    symbol,
    dataSource,
    seriesByTf,
    loading,
    error,
    pricePrecision,
    leftTimeframe,
    rightTimeframe,
    driverPane,
    chartType,
    timezone,
    showVolume,
    activeIndicators,
    crosshairSyncTime,
    mode,
    replayHorizonSec,
    drawTool,
    drawings,
    selectedDrawingId,
    positions,
    pendingOrders,
    tradeMarkers,
    setPaneTimeframe,
    setDriverPane,
    setCrosshairSyncTime,
    addDrawing,
    selectDrawing,
    loadOlderHistoryForPane
  } = useTerminalStore()

  const timeframe = pane === 'left' ? leftTimeframe : rightTimeframe
  const isDriver = driverPane === pane
  const tfMeta = WORKSPACE_TIMEFRAMES.find((t) => t.id === timeframe)
  const tfStepSec = TIMEFRAMES[timeframe]?.seconds ?? 900

  // Strict zero-leakage visible candles computed purely from replayHorizonSec
  const { candles, formingTime } = useMemo(
    () =>
      selectVisibleCandles({
        tf: timeframe,
        seriesByTf,
        mode,
        replayHorizonSec,
        dataSource
      }),
    [timeframe, seriesByTf, mode, replayHorizonSec, dataSource]
  )

  const overlays = useMemo(
    () => buildOverlays(candles, activeIndicators),
    [candles, activeIndicators]
  )

  const containerRef = useRef<HTMLDivElement>(null)
  const chartRef = useRef<IChartApi | null>(null)
  const mainSeriesRef = useRef<ISeriesApi<SeriesType> | null>(null)
  const volSeriesRef = useRef<ISeriesApi<'Histogram'> | null>(null)
  const lineOverlayRefs = useRef<Map<string, ISeriesApi<'Line'>>>(new Map())
  const priceLinesRef = useRef<IPriceLine[]>([])
  const markersPluginRef = useRef<ISeriesMarkersPluginApi<Time> | null>(null)
  const candlesRef = useRef<Candle[]>(candles)
  candlesRef.current = candles
  const lastSeriesKeyRef = useRef<string>('')
  const prevCandlesLenRef = useRef<number>(0)
  const isSelfHoverRef = useRef(false)
  const loadingOlderRef = useRef(false)

  const [hoveredBar, setHoveredBar] = useState<Candle | null>(null)
  const [overlayTick, setOverlayTick] = useState(0)
  const [paneSize, setPaneSize] = useState<{ w: number; h: number }>({ w: 0, h: 0 })

  // Interactive drawing draft state
  const [draftAnchor, setDraftAnchor] = useState<{ time: number; price: number } | null>(null)
  const [draftCursor, setDraftCursor] = useState<{ time: number; price: number } | null>(null)

  const bumpOverlay = useCallback(() => {
    setOverlayTick((n) => (n + 1) % 1_000_000)
  }, [])

  // Reset draft when switching tools
  useEffect(() => {
    setDraftAnchor(null)
    setDraftCursor(null)
  }, [drawTool])

  // Initialize lightweight-charts instance
  useEffect(() => {
    const el = containerRef.current
    if (!el) return

    const chart = createChart(el, {
      width: el.clientWidth || 600,
      height: el.clientHeight || 400,
      layout: {
        background: { type: ColorType.Solid, color: '#060d18' },
        textColor: '#8ba4c7',
        fontFamily: '"JetBrains Mono", ui-monospace, monospace',
        fontSize: 11,
        attributionLogo: false
      },
      grid: {
        vertLines: { color: 'rgba(28, 49, 79, 0.45)' },
        horzLines: { color: 'rgba(28, 49, 79, 0.45)' }
      },
      crosshair: {
        mode: CrosshairMode.Normal,
        vertLine: {
          color: 'rgba(34, 211, 238, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0e2845'
        },
        horzLine: {
          color: 'rgba(34, 211, 238, 0.45)',
          width: 1,
          style: LineStyle.Dashed,
          labelBackgroundColor: '#0e2845'
        }
      },
      rightPriceScale: {
        borderColor: '#182b47',
        scaleMargins: { top: 0.1, bottom: 0.22 }
      },
      timeScale: {
        borderColor: '#182b47',
        timeVisible: true,
        secondsVisible: false,
        rightOffset: 10,
        barSpacing: 7,
        minBarSpacing: 1.5
      },
      handleScroll: {
        mouseWheel: true,
        pressedMouseMove: true,
        horzTouchDrag: true,
        vertTouchDrag: true
      },
      handleScale: {
        axisPressedMouseMove: true,
        mouseWheel: true,
        pinch: true
      }
    })

    chartRef.current = chart
    const mainSeries = addMainSeries(chart, chartType, pricePrecision)
    mainSeriesRef.current = mainSeries
    markersPluginRef.current = createSeriesMarkers(mainSeries, [])

    const volSeries = chart.addSeries(HistogramSeries, {
      priceFormat: { type: 'volume' },
      priceScaleId: 'volume',
      lastValueVisible: false,
      priceLineVisible: false
    })
    chart.priceScale('volume').applyOptions({
      scaleMargins: { top: 0.82, bottom: 0 }
    })
    volSeriesRef.current = volSeries

    // Crosshair move → OHLC legend + cross-pane sync
    chart.subscribeCrosshairMove((param) => {
      if (!param.point || !param.time) {
        setHoveredBar(null)
        if (isSelfHoverRef.current) {
          isSelfHoverRef.current = false
          useTerminalStore.getState().setCrosshairSyncTime(null)
        }
        return
      }
      const sec = unixSecondsFromChartTime(param.time)
      if (sec != null) {
        isSelfHoverRef.current = true
        useTerminalStore.getState().setCrosshairSyncTime(sec)
        const list = candlesRef.current
        const idx = findIndexAtOrBefore(list, sec)
        setHoveredBar(idx >= 0 ? list[idx] : null)
      }
    })

    // Visible range changes → trigger SVG overlay repaint + lazy-load older history
    chart.timeScale().subscribeVisibleLogicalRangeChange((range) => {
      bumpOverlay()
      if (range && range.from < 12 && !loadingOlderRef.current) {
        const s = useTerminalStore.getState()
        if (s.dataSource === 'binance' && !s.loadingMore && candlesRef.current.length > 0) {
          loadingOlderRef.current = true
          void loadOlderHistoryForPane(pane).finally(() => {
            loadingOlderRef.current = false
          })
        }
      }
    })

    const ro = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const { width, height } = entry.contentRect
        if (width > 10 && height > 10) {
          chart.applyOptions({ width: Math.floor(width), height: Math.floor(height) })
          setPaneSize({ w: Math.floor(width), h: Math.floor(height) })
          bumpOverlay()
        }
      }
    })
    ro.observe(el)

    return () => {
      ro.disconnect()
      lineOverlayRefs.current.clear()
      priceLinesRef.current = []
      markersPluginRef.current = null
      chartRef.current = null
      mainSeriesRef.current = null
      volSeriesRef.current = null
      chart.remove()
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pane])

  // Recreate main series if chartType or precision changes
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    const prev = mainSeriesRef.current
    if (prev) {
      markersPluginRef.current?.detach()
      chart.removeSeries(prev)
    }
    const next = addMainSeries(chart, chartType, pricePrecision)
    mainSeriesRef.current = next
    markersPluginRef.current = createSeriesMarkers(next, [])
    priceLinesRef.current = []
    lastSeriesKeyRef.current = '' // force full re-feed
  }, [chartType, pricePrecision])

  // Update localization when timezone changes
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return
    chart.applyOptions({
      localization: {
        timeFormatter: (time: Time) =>
          formatSessionCandleTime(unixSecondsFromChartTime(time), timezone, {
            seconds: false,
            offset: false
          })
      },
      timeScale: {
        tickMarkFormatter: (time: Time, tickMarkType: TickMarkType) => {
          const sec = unixSecondsFromChartTime(time)
          if (sec == null) return ''
          return tickMarkLabel(sec, tickMarkType, timezone)
        }
      }
    })
  }, [timezone])

  // Feed visible candle data (strictly zero-leakage) into chart series
  useEffect(() => {
    const chart = chartRef.current
    const mainSeries = mainSeriesRef.current
    const volSeries = volSeriesRef.current
    if (!chart || !mainSeries || !volSeries) return

    const seriesKey = `${symbol}|${dataSource}|${timeframe}|${chartType}|${pricePrecision}`
    const isFreshContext = lastSeriesKeyRef.current !== seriesKey

    if (!candles.length) {
      mainSeries.setData([])
      volSeries.setData([])
      lastSeriesKeyRef.current = seriesKey
      prevCandlesLenRef.current = 0
      bumpOverlay()
      return
    }

    const data = buildSeriesData(chartType, candles)
    mainSeries.setData(data)

    if (showVolume) {
      volSeries.setData(
        candles.map((c) => ({
          time: c.time as Time,
          value: c.volume ?? 0,
          color:
            c.close >= c.open
              ? 'rgba(16, 185, 129, 0.28)'
              : 'rgba(244, 63, 94, 0.28)'
        }))
      )
    } else {
      volSeries.setData([])
    }

    if (isFreshContext || prevCandlesLenRef.current === 0) {
      lastSeriesKeyRef.current = seriesKey
      const lastIdx = candles.length - 1
      const span = Math.min(85, Math.max(20, lastIdx))
      chart.timeScale().setVisibleLogicalRange({
        from: Math.max(0, lastIdx - span),
        to: lastIdx + 10
      })
    } else {
      // Keep the latest bar comfortably visible when advancing if user is near right edge
      const lr = chart.timeScale().getVisibleLogicalRange()
      const delta = candles.length - prevCandlesLenRef.current
      if (lr && delta === 1 && lr.to >= prevCandlesLenRef.current - 6) {
        chart.timeScale().setVisibleLogicalRange({
          from: lr.from + 1,
          to: lr.to + 1
        })
      }
    }

    prevCandlesLenRef.current = candles.length
    bumpOverlay()
  }, [candles, symbol, dataSource, timeframe, chartType, pricePrecision, showVolume, bumpOverlay])

  // Render line indicators (strictly from visible candles)
  useEffect(() => {
    const chart = chartRef.current
    if (!chart) return

    const activeLines = overlays.filter((o): o is LineOverlay => o.type === 'line')
    const activeIds = new Set(activeLines.map((o) => o.id))

    // Remove disabled line series
    for (const [id, series] of lineOverlayRefs.current.entries()) {
      if (!activeIds.has(id)) {
        chart.removeSeries(series)
        lineOverlayRefs.current.delete(id)
      }
    }

    // Add/update active line series
    for (const line of activeLines) {
      let s = lineOverlayRefs.current.get(line.id)
      if (!s) {
        s = chart.addSeries(LineSeries, {
          color: line.color ?? '#22d3ee',
          lineWidth: 2,
          priceLineVisible: false,
          lastValueVisible: false,
          crosshairMarkerVisible: false
        })
        lineOverlayRefs.current.set(line.id, s)
      }
      s.setData(line.data.map((pt) => ({ time: pt.time as Time, value: pt.value })))
    }
  }, [overlays])

  // Render open position & pending order price lines
  useEffect(() => {
    const series = mainSeriesRef.current
    if (!series) return

    for (const pl of priceLinesRef.current) {
      try {
        series.removePriceLine(pl)
      } catch {
        // Ignore stale line
      }
    }
    priceLinesRef.current = []

    for (const pos of positions) {
      const isLong = pos.side === 'long'
      priceLinesRef.current.push(
        series.createPriceLine({
          price: pos.entryPrice,
          color: isLong ? '#10b981' : '#f43f5e',
          lineWidth: 2,
          lineStyle: LineStyle.Solid,
          axisLabelVisible: true,
          title: `${isLong ? 'LONG' : 'SHORT'} ${pos.lots}`
        })
      )
      if (pos.takeProfit != null && Number.isFinite(pos.takeProfit)) {
        priceLinesRef.current.push(
          series.createPriceLine({
            price: pos.takeProfit,
            color: '#22d3ee',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'TP'
          })
        )
      }
      if (pos.stopLoss != null && Number.isFinite(pos.stopLoss)) {
        priceLinesRef.current.push(
          series.createPriceLine({
            price: pos.stopLoss,
            color: '#f59e0b',
            lineWidth: 1,
            lineStyle: LineStyle.Dashed,
            axisLabelVisible: true,
            title: 'SL'
          })
        )
      }
    }

    for (const order of pendingOrders) {
      const isLong = order.side === 'long'
      priceLinesRef.current.push(
        series.createPriceLine({
          price: order.price,
          color: isLong ? '#34d399' : '#fb7185',
          lineWidth: 1,
          lineStyle: LineStyle.Dotted,
          axisLabelVisible: true,
          title: `${isLong ? 'BUY' : 'SELL'} ${order.kind === 'limit' ? 'LMT' : 'STP'}`
        })
      )
    }
  }, [positions, pendingOrders, chartType, pricePrecision])

  // Render trade markers strictly at or before latest visible candle
  useEffect(() => {
    const plugin = markersPluginRef.current
    if (!plugin) return
    if (!candles.length || !tradeMarkers.length) {
      plugin.setMarkers([])
      return
    }
    const maxTime = replayHorizonSec ?? candles[candles.length - 1].time
    const mapped: SeriesMarker<Time>[] = []
    for (const mk of tradeMarkers) {
      if (mk.time > maxTime) continue
      const idx = findIndexAtOrBefore(candles, mk.time)
      if (idx < 0) continue
      const barTime = candles[idx].time as Time
      const isBuy = mk.kind === 'entry' ? mk.side === 'long' : mk.side === 'short'
      mapped.push({
        time: barTime,
        position: isBuy ? 'belowBar' : 'aboveBar',
        color: mk.kind === 'exit' ? (mk.label === 'TP' ? '#22d3ee' : mk.label === 'SL' ? '#f59e0b' : '#94a3b8') : mk.side === 'long' ? '#10b981' : '#f43f5e',
        shape: isBuy ? 'arrowUp' : 'arrowDown',
        text: mk.label
      })
    }
    mapped.sort((a, b) => Number(a.time) - Number(b.time))
    plugin.setMarkers(mapped)
  }, [tradeMarkers, candles, replayHorizonSec, chartType])

  // Interactive SVG Drawing placement handlers
  const handleOverlayPointerDown = (e: React.PointerEvent<SVGSVGElement>) => {
    setDriverPane(pane)
    if (drawTool === 'select') return
    const chart = chartRef.current
    const series = mainSeriesRef.current
    if (!chart || !series || !candles.length) return

    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const price = series.coordinateToPrice(y)
    const time = resolveXToTime(chart, candles, x)
    if (price == null || !Number.isFinite(price) || time == null) return

    if (drawTool === 'hline') {
      const hline: HLineDrawing = {
        id: uid('hl'),
        type: 'hline',
        price,
        style: { color: '#22d3ee', lineWidth: 1.5, lineStyle: 0 }
      }
      addDrawing(hline)
      return
    }

    if (drawTool === 'long' || drawTool === 'short') {
      const range = candles.slice(-50)
      const hi = Math.max(...range.map((c) => c.high))
      const lo = Math.min(...range.map((c) => c.low))
      const risk = Math.max((hi - lo) * 0.14, price * 0.004)
      const isLong = drawTool === 'long'
      const pos: PositionDrawing = {
        id: uid('pd'),
        type: drawTool,
        t: time,
        entry: price,
        stop: isLong ? price - risk : price + risk,
        target: isLong ? price + risk * 2.5 : price - risk * 2.5,
        span: 14,
        style: {
          color: isLong ? '#10b981' : '#f43f5e',
          lineWidth: 1.5,
          lineStyle: 0
        }
      }
      addDrawing(pos)
      return
    }

    // Two-point tools: trendline, fib, rect
    if (!draftAnchor) {
      setDraftAnchor({ time, price })
      setDraftCursor({ time, price })
    } else {
      if (drawTool === 'trendline') {
        const tl: TrendDrawing = {
          id: uid('tl'),
          type: 'trendline',
          t1: draftAnchor.time,
          p1: draftAnchor.price,
          t2: time,
          p2: price,
          style: { color: '#22d3ee', lineWidth: 1.5, lineStyle: 0 }
        }
        addDrawing(tl)
      } else if (drawTool === 'fib') {
        const fb: FibDrawing = {
          id: uid('fb'),
          type: 'fib',
          t1: draftAnchor.time,
          p1: draftAnchor.price,
          t2: time,
          p2: price,
          style: { color: '#38bdf8', lineWidth: 1, lineStyle: 2 }
        }
        addDrawing(fb)
      } else if (drawTool === 'rect') {
        const rc: RectDrawing = {
          id: uid('rc'),
          type: 'rect',
          t1: draftAnchor.time,
          p1: draftAnchor.price,
          t2: time,
          p2: price,
          style: {
            color: '#22d3ee',
            lineWidth: 1,
            lineStyle: 0,
            fillColor: 'rgba(6, 182, 212, 0.12)'
          }
        }
        addDrawing(rc)
      }
      setDraftAnchor(null)
      setDraftCursor(null)
    }
  }

  const handleOverlayPointerMove = (e: React.PointerEvent<SVGSVGElement>) => {
    if (!draftAnchor) return
    const chart = chartRef.current
    const series = mainSeriesRef.current
    if (!chart || !series) return
    const rect = e.currentTarget.getBoundingClientRect()
    const x = e.clientX - rect.left
    const y = e.clientY - rect.top
    const price = series.coordinateToPrice(y)
    const time = resolveXToTime(chart, candles, x)
    if (price != null && Number.isFinite(price) && time != null) {
      setDraftCursor({ time, price })
    }
  }

  const handleFitView = () => {
    const chart = chartRef.current
    if (!chart || !candles.length) return
    const lastIdx = candles.length - 1
    const span = Math.min(85, Math.max(20, lastIdx))
    chart.timeScale().setVisibleLogicalRange({
      from: Math.max(0, lastIdx - span),
      to: lastIdx + 10
    })
  }

  const handleSnapshot = () => {
    const chart = chartRef.current
    if (!chart) return
    try {
      const canvas = chart.takeScreenshot()
      const url = canvas.toDataURL('image/png')
      const a = document.createElement('a')
      a.href = url
      a.download = `boogie-replay-${symbol}-${timeframe}.png`
      a.click()
    } catch {
      // Ignore screenshot restriction
    }
  }

  // Latest bar / hovered bar OHLC readout
  const displayBar = hoveredBar ?? candles[candles.length - 1] ?? null
  const isUp = displayBar ? displayBar.close >= displayBar.open : true
  const changePct =
    displayBar && displayBar.open > 0
      ? ((displayBar.close - displayBar.open) / displayBar.open) * 100
      : 0

  // SMC overlay strictly computed from visible candles
  const smcOverlay = overlays.find((o): o is SmcChartOverlay => o.type === 'smc')

  // Helper coordinate mappers for SVG render pass
  const chart = chartRef.current
  const series = mainSeriesRef.current
  const plotW = Math.max(0, paneSize.w - 64)
  const toX = (t: number) => (chart ? resolveTimeToX(chart, candles, t, 7) : null)
  const toY = (p: number) => (series ? series.priceToCoordinate(p) : null)

  // Crosshair sync guide X when hovering the *other* pane
  const syncX =
    !isSelfHoverRef.current && crosshairSyncTime != null && chart && candles.length
      ? toX(crosshairSyncTime)
      : null

  return (
    <div
      onMouseDown={() => setDriverPane(pane)}
      className={`relative flex flex-1 min-h-0 min-w-0 flex-col bg-[#060d18] overflow-hidden transition-colors ${
        isDriver ? 'ring-1 ring-inset ring-cyan-500/55' : 'ring-1 ring-inset ring-[#182b47]'
      }`}
    >
      {/* Pane Header Bar */}
      <div className="flex h-9 shrink-0 items-center justify-between gap-2 border-b border-[#182b47] bg-[#091322] px-2.5 select-none overflow-hidden">
        <div className="flex items-center gap-2 min-w-0">
          {/* Independent Timeframe Selector */}
          <div className="flex items-center gap-0.5 rounded bg-[#060d18] p-0.5 border border-[#182b47] shrink-0">
            {WORKSPACE_TIMEFRAMES.map((opt) => {
              const active = timeframe === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    void setPaneTimeframe(pane, opt.id)
                  }}
                  className={`h-6 rounded px-1.5 font-mono text-[10.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    active
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-[#6f8ab0] hover:text-[#dbe8fb]'
                  }`}
                >
                  {opt.shortLabel}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              setDriverPane(pane)
            }}
            title="Click to step replay using this timeframe"
            className={`hidden sm:flex items-center gap-1 rounded px-1.5 py-0.5 text-[10.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              isDriver
                ? 'text-cyan-300'
                : 'text-[#5d7699] hover:text-[#a8c2e6]'
            }`}
          >
            <Target className="h-3 w-3" />
            <span>{isDriver ? 'Driving' : 'Set driver'}</span>
          </button>

          {formingTime != null && mode === 'replay' && (
            <span className="hidden md:inline text-[10.5px] font-mono text-amber-300/90 whitespace-nowrap shrink-0">
              · Forming {tfMeta?.shortLabel}
            </span>
          )}
        </div>

        {/* Pane Utilities */}
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handleFitView()
            }}
            title="Reset zoom & focus latest bar"
            className="flex h-6 w-6 items-center justify-center rounded text-[#6f8ab0] hover:bg-[#13253f] hover:text-cyan-200 cursor-pointer"
          >
            <Maximize2 className="h-3 w-3" />
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation()
              handleSnapshot()
            }}
            title="Download chart PNG"
            className="flex h-6 w-6 items-center justify-center rounded text-[#6f8ab0] hover:bg-[#13253f] hover:text-cyan-200 cursor-pointer"
          >
            <Camera className="h-3 w-3" />
          </button>
        </div>
      </div>

      {/* Chart Canvas Area */}
      <div className="relative flex-1 min-h-0 w-full overflow-hidden">
        <div ref={containerRef} className="absolute inset-0" />

        {/* Subtle OHLC & Active Indicator Legend */}
        <div className="pointer-events-none absolute left-2.5 top-2 z-20 flex flex-col gap-0.5 select-none">
          {displayBar && (
            <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 font-mono text-[11px] tabular-nums">
              <span className="font-semibold text-[#e6eefb]">
                {symbol} · {tfMeta?.shortLabel}
              </span>
              <span className="text-[#7e98bc]">
                O <span className={isUp ? 'text-emerald-400' : 'text-rose-400'}>{formatAssetPrice(displayBar.open, pricePrecision)}</span>
              </span>
              <span className="text-[#7e98bc]">
                H <span className={isUp ? 'text-emerald-400' : 'text-rose-400'}>{formatAssetPrice(displayBar.high, pricePrecision)}</span>
              </span>
              <span className="text-[#7e98bc]">
                L <span className={isUp ? 'text-emerald-400' : 'text-rose-400'}>{formatAssetPrice(displayBar.low, pricePrecision)}</span>
              </span>
              <span className="text-[#7e98bc]">
                C <span className={isUp ? 'text-emerald-400' : 'text-rose-400'}>{formatAssetPrice(displayBar.close, pricePrecision)}</span>
              </span>
              <span className={isUp ? 'text-emerald-400' : 'text-rose-400'}>
                {changePct >= 0 ? '+' : ''}
                {changePct.toFixed(2)}%
              </span>
            </div>
          )}

          {activeIndicators.length > 0 && (
            <div className="flex flex-wrap items-center gap-2 text-[10px] font-mono">
              {activeIndicators.map((id) => {
                const ind = getIndicator(id)
                if (!ind) return null
                return (
                  <span key={id} style={{ color: ind.color }} className="opacity-90">
                    {ind.shortLabel}
                  </span>
                )
              })}
            </div>
          )}
        </div>

        {/* SVG Overlay: Crosshair Sync + SMC + Drawings */}
        <svg
          key={overlayTick}
          onPointerDown={handleOverlayPointerDown}
          onPointerMove={handleOverlayPointerMove}
          className={`absolute inset-0 z-10 h-full w-full ${
            drawTool !== 'select' ? 'pointer-events-auto cursor-crosshair' : 'pointer-events-none'
          }`}
        >
          {/* Synced Crosshair Time Line from sibling pane */}
          {syncX != null && syncX >= 0 && syncX <= plotW && (
            <line
              x1={syncX}
              x2={syncX}
              y1={0}
              y2={paneSize.h}
              stroke="#22d3ee"
              strokeWidth={1}
              strokeDasharray="3 3"
              opacity={0.55}
            />
          )}

          {/* Smart Money Concepts Overlay (computed strictly from visible candles) */}
          {smcOverlay && (
            <g className="pointer-events-none">
              {smcOverlay.scene.boxes.map((box, i) => {
                const x1 = toX(box.t1)
                const x2 = box.extendRight ? plotW : toX(box.t2)
                const y1 = toY(box.p1)
                const y2 = toY(box.p2)
                if (x1 == null || x2 == null || y1 == null || y2 == null) return null
                const left = Math.min(x1, x2)
                const width = Math.max(2, Math.abs(x2 - x1))
                const top = Math.min(y1, y2)
                const height = Math.max(2, Math.abs(y2 - y1))
                return (
                  <g key={`smc-box-${i}`}>
                    <rect
                      x={left}
                      y={top}
                      width={width}
                      height={height}
                      fill={box.fill}
                      stroke={box.border ?? 'none'}
                      strokeWidth={box.border ? 0.8 : 0}
                    />
                    {box.midline && (
                      <line
                        x1={left}
                        x2={left + width}
                        y1={top + height / 2}
                        y2={top + height / 2}
                        stroke={box.border ?? 'rgba(226,232,240,0.4)'}
                        strokeWidth={0.75}
                        strokeDasharray="3 3"
                      />
                    )}
                  </g>
                )
              })}

              {smcOverlay.scene.segments.map((seg, i) => {
                const x1 = toX(seg.t1)
                const x2 = seg.extendRight ? plotW : toX(seg.t2)
                const y1 = toY(seg.p1)
                const y2 = toY(seg.p2)
                if (x1 == null || x2 == null || y1 == null || y2 == null) return null
                return (
                  <line
                    key={`smc-seg-${i}`}
                    x1={x1}
                    x2={x2}
                    y1={y1}
                    y2={y2}
                    stroke={seg.color}
                    strokeWidth={seg.layer === 'swing' ? 1.4 : 1}
                    strokeDasharray={seg.style === 'dashed' ? '4 3' : undefined}
                    opacity={0.9}
                  />
                )
              })}

              {smcOverlay.scene.labels.map((lbl, i) => {
                const x = lbl.atRight ? Math.max(40, plotW - 18) : toX(lbl.t)
                const y = toY(lbl.price)
                if (x == null || y == null) return null
                return (
                  <text
                    key={`smc-lbl-${i}`}
                    x={x}
                    y={lbl.align === 'up' ? y - 5 : y + 11}
                    textAnchor={lbl.atRight ? 'end' : 'middle'}
                    fill={lbl.color}
                    fontSize={9.5}
                    fontFamily="JetBrains Mono, monospace"
                    fontWeight={600}
                  >
                    {lbl.text}
                  </text>
                )
              })}
            </g>
          )}

          {/* Shared User Drawings across both timeframes */}
          {drawings.map((d) => (
            <DrawingSvgItem
              key={d.id}
              drawing={d}
              selected={d.id === selectedDrawingId}
              plotW={plotW}
              tfStepSec={tfStepSec}
              pricePrecision={pricePrecision}
              toX={toX}
              toY={toY}
              onSelect={() => selectDrawing(d.id)}
            />
          ))}

          {/* Live drawing placement preview */}
          {draftAnchor && draftCursor && (() => {
            const x1 = toX(draftAnchor.time)
            const y1 = toY(draftAnchor.price)
            const x2 = toX(draftCursor.time)
            const y2 = toY(draftCursor.price)
            if (x1 == null || y1 == null || x2 == null || y2 == null) return null
            if (drawTool === 'rect') {
              return (
                <rect
                  x={Math.min(x1, x2)}
                  y={Math.min(y1, y2)}
                  width={Math.max(2, Math.abs(x2 - x1))}
                  height={Math.max(2, Math.abs(y2 - y1))}
                  fill="rgba(6, 182, 212, 0.14)"
                  stroke="#22d3ee"
                  strokeWidth={1}
                  strokeDasharray="4 3"
                />
              )
            }
            return (
              <line
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke="#22d3ee"
                strokeWidth={1.5}
                strokeDasharray="4 3"
              />
            )
          })()}
        </svg>

        {/* Loading / Error Overlays */}
        {loading && !candles.length && (
          <div className="absolute inset-0 z-30 flex items-center justify-center bg-[#060d18]/80 backdrop-blur-[1px]">
            <div className="flex items-center gap-2.5 text-[12.5px] font-medium text-cyan-200">
              <div className="h-4 w-4 rounded-full border-2 border-cyan-400/30 border-t-cyan-400 animate-spin" />
              <span>Loading {symbol} {tfMeta?.shortLabel} market data...</span>
            </div>
          </div>
        )}

        {error && !candles.length && (
          <div className="absolute inset-0 z-30 flex flex-col items-center justify-center gap-2 bg-[#060d18]/95 p-6 text-center">
            <div className="text-[13px] font-semibold text-rose-300">
              Unable to load market data
            </div>
            <div className="max-w-md text-[12px] text-[#8ea5c7]">{error}</div>
          </div>
        )}
      </div>
    </div>
  )
}

function DrawingSvgItem({
  drawing,
  selected,
  plotW,
  tfStepSec,
  pricePrecision,
  toX,
  toY,
  onSelect
}: {
  drawing: Drawing
  selected: boolean
  plotW: number
  tfStepSec: number
  pricePrecision: number
  toX: (t: number) => number | null
  toY: (p: number) => number | null
  onSelect: () => void
}) {
  const stroke = selected ? '#67e8f9' : drawing.style?.color ?? '#22d3ee'
  const strokeWidth = selected ? 2.2 : drawing.style?.lineWidth ?? 1.5

  if (drawing.type === 'hline') {
    const y = toY(drawing.price)
    if (y == null) return null
    return (
      <g className="pointer-events-auto cursor-pointer" onPointerDown={(e) => { e.stopPropagation(); onSelect() }}>
        <line x1={0} x2={plotW} y1={y} y2={y} stroke="transparent" strokeWidth={8} />
        <line x1={0} x2={plotW} y1={y} y2={y} stroke={stroke} strokeWidth={strokeWidth} strokeDasharray="5 3" />
        <text
          x={plotW - 6}
          y={y - 4}
          textAnchor="end"
          fill={stroke}
          fontSize={10}
          fontFamily="JetBrains Mono, monospace"
        >
          {formatAssetPrice(drawing.price, pricePrecision)}
        </text>
      </g>
    )
  }

  if (drawing.type === 'trendline') {
    const x1 = toX(drawing.t1)
    const y1 = toY(drawing.p1)
    const x2 = toX(drawing.t2)
    const y2 = toY(drawing.p2)
    if (x1 == null || y1 == null || x2 == null || y2 == null) return null
    return (
      <g className="pointer-events-auto cursor-pointer" onPointerDown={(e) => { e.stopPropagation(); onSelect() }}>
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke="transparent" strokeWidth={10} />
        <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={stroke} strokeWidth={strokeWidth} />
        <circle cx={x1} cy={y1} r={selected ? 4 : 2.5} fill={stroke} />
        <circle cx={x2} cy={y2} r={selected ? 4 : 2.5} fill={stroke} />
      </g>
    )
  }

  if (drawing.type === 'rect') {
    const x1 = toX(drawing.t1)
    const y1 = toY(drawing.p1)
    const x2 = toX(drawing.t2)
    const y2 = toY(drawing.p2)
    if (x1 == null || y1 == null || x2 == null || y2 == null) return null
    return (
      <rect
        className="pointer-events-auto cursor-pointer"
        onPointerDown={(e) => { e.stopPropagation(); onSelect() }}
        x={Math.min(x1, x2)}
        y={Math.min(y1, y2)}
        width={Math.max(4, Math.abs(x2 - x1))}
        height={Math.max(4, Math.abs(y2 - y1))}
        fill={drawing.style?.fillColor ?? 'rgba(6, 182, 212, 0.12)'}
        stroke={stroke}
        strokeWidth={strokeWidth}
      />
    )
  }

  if (drawing.type === 'fib') {
    const x1 = toX(drawing.t1)
    const x2 = toX(drawing.t2)
    if (x1 == null || x2 == null) return null
    const left = Math.min(x1, x2)
    const right = Math.max(x1, x2, left + 40)
    const diff = drawing.p2 - drawing.p1
    return (
      <g className="pointer-events-auto cursor-pointer" onPointerDown={(e) => { e.stopPropagation(); onSelect() }}>
        {DEFAULT_FIB_LEVELS.map((lvl) => {
          const price = drawing.p2 - diff * lvl
          const y = toY(price)
          if (y == null) return null
          const isGolden = lvl === 0.618 || lvl === 0.5
          return (
            <g key={lvl}>
              <line
                x1={left}
                x2={right}
                y1={y}
                y2={y}
                stroke={isGolden ? '#22d3ee' : '#4d6f9e'}
                strokeWidth={isGolden ? 1.2 : 0.9}
                strokeDasharray={lvl === 0 || lvl === 1 ? undefined : '4 3'}
              />
              <text
                x={left + 3}
                y={y - 3}
                fill={isGolden ? '#67e8f9' : '#8ea5c7'}
                fontSize={9.5}
                fontFamily="JetBrains Mono, monospace"
              >
                {lvl.toFixed(3)} ({formatAssetPrice(price, pricePrecision)})
              </text>
            </g>
          )
        })}
      </g>
    )
  }

  if (drawing.type === 'long' || drawing.type === 'short') {
    const x1 = toX(drawing.t)
    const x2 = toX(drawing.t + drawing.span * tfStepSec)
    const yEntry = toY(drawing.entry)
    const yTarget = drawing.target != null ? toY(drawing.target) : null
    const yStop = drawing.stop != null ? toY(drawing.stop) : null
    if (x1 == null || yEntry == null) return null
    const right = x2 != null ? Math.max(x2, x1 + 60) : x1 + 110
    const width = right - x1

    const risk = drawing.stop != null ? Math.abs(drawing.entry - drawing.stop) : 0
    const reward = drawing.target != null ? Math.abs(drawing.target - drawing.entry) : 0
    const rr = risk > 0 ? reward / risk : null

    return (
      <g className="pointer-events-auto cursor-pointer" onPointerDown={(e) => { e.stopPropagation(); onSelect() }}>
        {yTarget != null && (
          <rect
            x={x1}
            y={Math.min(yEntry, yTarget)}
            width={width}
            height={Math.max(2, Math.abs(yTarget - yEntry))}
            fill="rgba(16, 185, 129, 0.16)"
            stroke="rgba(16, 185, 129, 0.65)"
            strokeWidth={selected ? 1.5 : 0.9}
          />
        )}
        {yStop != null && (
          <rect
            x={x1}
            y={Math.min(yEntry, yStop)}
            width={width}
            height={Math.max(2, Math.abs(yStop - yEntry))}
            fill="rgba(244, 63, 94, 0.16)"
            stroke="rgba(244, 63, 94, 0.65)"
            strokeWidth={selected ? 1.5 : 0.9}
          />
        )}
        <line x1={x1} x2={right} y1={yEntry} y2={yEntry} stroke="#e2e8f0" strokeWidth={1.2} />
        {rr != null && (
          <text
            x={x1 + width / 2}
            y={yEntry - 4}
            textAnchor="middle"
            fill="#e6eefb"
            fontSize={10}
            fontFamily="JetBrains Mono, monospace"
            fontWeight={600}
          >
            {drawing.type === 'long' ? 'LONG' : 'SHORT'} 1:{rr.toFixed(2)}
          </text>
        )}
      </g>
    )
  }

  return null
}
