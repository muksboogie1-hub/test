import { useEffect, useState } from 'react'
import {
  contractSizeForSymbol,
  formatAssetPrice,
  formatContractSize,
  tradeSizeKindForSymbol
} from '@/src/shared/pricePrecision'
import {
  formatPnl,
  sessionPerformance,
  takeProfitFromStopLoss,
  type PendingOrderKind,
  type PositionSide
} from '@/src/lib/paperTrade'
import { selectVisibleCandles, useTerminalStore } from '@/src/store/useTerminalStore'

export function OrderTicket() {
  const {
    symbol,
    seriesByTf,
    leftTimeframe,
    rightTimeframe,
    driverPane,
    mode,
    replayHorizonSec,
    dataSource,
    pricePrecision,
    positions,
    closedTrades,
    defaultLots,
    defaultRiskReward,
    setDefaultLots,
    placeOrder
  } = useTerminalStore()

  const driverTf = driverPane === 'left' ? leftTimeframe : rightTimeframe
  const { candles } = selectVisibleCandles({
    tf: driverTf,
    seriesByTf,
    mode,
    replayHorizonSec,
    dataSource
  })
  const markPrice = candles.length ? candles[candles.length - 1].close : null

  const sizeKind = tradeSizeKindForSymbol(symbol)
  const contractSize = contractSizeForSymbol(symbol)

  const [orderType, setOrderType] = useState<'market' | PendingOrderKind>('market')
  const [lots, setLots] = useState(String(defaultLots))
  const [limitPrice, setLimitPrice] = useState('')
  const [slPrice, setSlPrice] = useState('')
  const [tpPrice, setTpPrice] = useState('')
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; text: string } | null>(null)
  const [accountBalance, setAccountBalance] = useState('1000')
  const [riskPercent, setRiskPercent] = useState('1')

  useEffect(() => {
    setLots(String(defaultLots))
  }, [defaultLots, symbol])

  useEffect(() => {
    if (orderType !== 'market' && !limitPrice && markPrice != null) {
      setLimitPrice(formatAssetPrice(markPrice, pricePrecision))
    }
  }, [orderType, limitPrice, markPrice, pricePrecision])

  const perf = sessionPerformance(
    closedTrades,
    positions,
    markPrice,
    (pos) => ({ lots: pos.lots, contractSize })
  )

  // Simple account/risk calculator. P&L uses this symbol's existing contract-size model.
  const balance = Math.max(0, Number(accountBalance) || 0)
  const riskPct = Math.max(0, Number(riskPercent) || 0)
  const riskBudget = balance * Math.min(riskPct, 99.99) / 100
  const entryEstimate = orderType === 'market' ? markPrice : Number(limitPrice)
  const slEstimate = Number(slPrice)
  const tpEstimate = Number(tpPrice)
  const sizeEstimate = Math.max(0, Number(lots) || 0)
  const estimatedLoss = entryEstimate != null && slPrice.trim() && Number.isFinite(slEstimate)
    ? Math.abs(entryEstimate - slEstimate) * contractSize * sizeEstimate : null
  const estimatedProfit = entryEstimate != null && tpPrice.trim() && Number.isFinite(tpEstimate)
    ? Math.abs(tpEstimate - entryEstimate) * contractSize * sizeEstimate : null
  const balanceAfterTenLosses = balance * Math.pow(1 - Math.min(riskPct, 100) / 100, 10)
  const lossesToHalf = riskPct > 0 ? Math.ceil(Math.log(0.5) / Math.log(1 - Math.min(riskPct, 99.99) / 100)) : null

  const applyRrPreset = (side: PositionSide, rr: number) => {
    const entry = orderType === 'market' ? markPrice : Number(limitPrice)
    const sl = Number(slPrice)
    if (entry == null || !Number.isFinite(entry) || !Number.isFinite(sl) || sl <= 0) {
      // Auto-populate a sensible 1% SL & RR TP when SL is empty
      if (entry != null && Number.isFinite(entry)) {
        const risk = entry * 0.01
        const nextSl = side === 'long' ? entry - risk : entry + risk
        const nextTp = side === 'long' ? entry + risk * rr : entry - risk * rr
        setSlPrice(formatAssetPrice(nextSl, pricePrecision))
        setTpPrice(formatAssetPrice(nextTp, pricePrecision))
      }
      return
    }
    const nextTp = takeProfitFromStopLoss(side, entry, sl, rr)
    if (nextTp != null) {
      setTpPrice(formatAssetPrice(nextTp, pricePrecision))
    }
  }

  const submit = (side: PositionSide) => {
    const parsedLots = Number(lots)
    const parsedPrice = orderType === 'market' ? undefined : Number(limitPrice)
    const parsedTp = tpPrice.trim() ? Number(tpPrice) : null
    const parsedSl = slPrice.trim() ? Number(slPrice) : null

    const res = placeOrder({
      side,
      type: orderType,
      price: parsedPrice,
      lots: Number.isFinite(parsedLots) ? parsedLots : defaultLots,
      takeProfit: parsedTp != null && Number.isFinite(parsedTp) && parsedTp > 0 ? parsedTp : null,
      stopLoss: parsedSl != null && Number.isFinite(parsedSl) && parsedSl > 0 ? parsedSl : null
    })
    if (res.ok) {
      setDefaultLots(Number.isFinite(parsedLots) ? parsedLots : defaultLots)
      setFeedback({
        kind: 'ok',
        text: `${side === 'long' ? 'Buy' : 'Sell'} ${orderType} placed`
      })
    } else {
      setFeedback({ kind: 'err', text: res.error || 'Order rejected' })
    }
    window.setTimeout(() => setFeedback(null), 2200)
  }

  return (
    <aside className="flex w-64 shrink-0 flex-col border-l border-[#182b47] bg-[#091322] select-none overflow-y-auto">
      <div className="border-b border-[#182b47] px-3 py-2.5">
        <div className="flex items-baseline justify-between">
          <span className="text-[12px] font-semibold text-[#e6eefb]">Order Ticket</span>
          <span className="font-mono text-[10.5px] text-[#6f8ab0]">
            {formatContractSize(contractSize)} / {sizeKind}
          </span>
        </div>
        <div className="mt-1 font-mono text-[18px] font-semibold tabular-nums text-cyan-300">
          {markPrice != null ? formatAssetPrice(markPrice, pricePrecision) : '—'}
        </div>
      </div>

      <div className="flex flex-col gap-2 border-b border-[#182b47] px-3 py-3">
        <div className="text-[11px] font-semibold text-[#9ab2d4]">Account & Risk Calculator</div>
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[10.5px] text-[#8ea5c7]">Starting balance ($)</span>
            <input type="number" min="0" step="any" value={accountBalance} onChange={(e) => setAccountBalance(e.target.value)} className="h-8 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] text-[#e6eefb] focus:border-cyan-400 focus:outline-none" />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[10.5px] text-[#8ea5c7]">Risk per trade (%)</span>
            <input type="number" min="0" max="100" step="0.1" value={riskPercent} onChange={(e) => setRiskPercent(e.target.value)} className="h-8 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] text-[#e6eefb] focus:border-cyan-400 focus:outline-none" />
          </label>
        </div>
        <div className="grid grid-cols-2 gap-x-3 gap-y-1 rounded border border-[#182b47] bg-[#060d18] p-2 font-mono text-[10.5px]">
          <span className="text-[#6f8ab0]">Risk budget</span><span className="text-right text-amber-300">${riskBudget.toFixed(2)}</span>
          <span className="text-[#6f8ab0]">Estimated loss at SL</span><span className="text-right text-rose-300">{estimatedLoss == null ? 'Set SL' : `$${estimatedLoss.toFixed(2)}`}</span>
          <span className="text-[#6f8ab0]">Estimated gain at TP</span><span className="text-right text-emerald-300">{estimatedProfit == null ? 'Set TP' : `$${estimatedProfit.toFixed(2)}`}</span>
          <span className="text-[#6f8ab0]">Balance after 10 losses*</span><span className="text-right text-[#d6e4f7]">${balanceAfterTenLosses.toFixed(2)}</span>
          <span className="text-[#6f8ab0]">Losses to halve balance*</span><span className="text-right text-[#d6e4f7]">{lossesToHalf == null ? '—' : lossesToHalf}</span>
        </div>
        <button
          type="button"
          disabled={entryEstimate == null || !slPrice.trim() || !Number.isFinite(slEstimate) || Math.abs(entryEstimate - slEstimate) <= 0 || riskBudget <= 0}
          onClick={() => {
            if (entryEstimate == null) return
            const calculatedSize = riskBudget / (Math.abs(entryEstimate - slEstimate) * contractSize)
            if (Number.isFinite(calculatedSize) && calculatedSize > 0) setLots(String(Number(calculatedSize.toFixed(sizeKind === 'lot' ? 2 : 6))))
          }}
          className="h-7 rounded border border-cyan-500/40 bg-cyan-500/10 text-[10.5px] font-semibold text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-40 cursor-pointer"
        >
          Calculate trade size from risk
        </button>
        <p className="text-[9px] leading-3 text-[#597292]">*Illustration assumes each loss is exactly your selected risk percentage of the remaining balance. Adjust the trade size until estimated SL loss is near your risk budget. P&L is an estimate in the instrument's quote currency.</p>
      </div>

      <div className="flex flex-col gap-3 p-3">
        {/* Order Type */}
        <div className="grid grid-cols-3 gap-0.5 rounded-md border border-[#182b47] bg-[#060d18] p-0.5">
          {([
            ['market', 'Market'],
            ['limit', 'Limit'],
            ['stopLimit', 'Stop']
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setOrderType(id)}
              className={`h-7 rounded text-[11px] font-semibold transition-colors cursor-pointer ${
                orderType === id
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-[#6f8ab0] hover:text-[#dbe8fb]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Size */}
        <label className="flex flex-col gap-1">
          <span className="text-[11px] text-[#8ea5c7]">
            {sizeKind === 'lot' ? 'Lots' : 'Amount'}
          </span>
          <input
            type="number"
            step={sizeKind === 'lot' ? '0.01' : '0.01'}
            min="0.0001"
            value={lots}
            onChange={(e) => setLots(e.target.value)}
            className="h-8 rounded border border-[#1d3559] bg-[#060d18] px-2.5 font-mono text-[12px] tabular-nums text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
          />
        </label>

        {/* Limit / Stop Price */}
        {orderType !== 'market' && (
          <label className="flex flex-col gap-1">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[#8ea5c7]">Trigger price</span>
              {markPrice != null && (
                <button
                  type="button"
                  onClick={() => setLimitPrice(formatAssetPrice(markPrice, pricePrecision))}
                  className="text-[10px] font-mono text-cyan-300 hover:underline cursor-pointer"
                >
                  Use mark
                </button>
              )}
            </div>
            <input
              type="number"
              step="any"
              value={limitPrice}
              onChange={(e) => setLimitPrice(e.target.value)}
              className="h-8 rounded border border-[#1d3559] bg-[#060d18] px-2.5 font-mono text-[12px] tabular-nums text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
            />
          </label>
        )}

        {/* Stop Loss & Take Profit */}
        <div className="grid grid-cols-2 gap-2">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-amber-300/90">Stop loss</span>
            <input
              type="number"
              step="any"
              placeholder="Optional"
              value={slPrice}
              onChange={(e) => setSlPrice(e.target.value)}
              className="h-8 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] placeholder-[#4a6387] focus:border-amber-400 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-cyan-300/90">Take profit</span>
            <input
              type="number"
              step="any"
              placeholder="Optional"
              value={tpPrice}
              onChange={(e) => setTpPrice(e.target.value)}
              className="h-8 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] placeholder-[#4a6387] focus:border-cyan-400 focus:outline-none"
            />
          </label>
        </div>

        {/* Quick R:R helper */}
        <div className="flex items-center justify-between gap-1">
          <span className="text-[10.5px] text-[#6f8ab0]">Quick R:R (Long)</span>
          <div className="flex items-center gap-1">
            {[1, 2, 3].map((rr) => (
              <button
                key={rr}
                type="button"
                onClick={() => applyRrPreset('long', rr)}
                className={`rounded border px-1.5 py-0.5 font-mono text-[10px] cursor-pointer ${
                  rr === defaultRiskReward
                    ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                    : 'border-[#182b47] text-[#7e98bc] hover:text-[#e6eefb]'
                }`}
              >
                1:{rr}
              </button>
            ))}
          </div>
        </div>

        {/* Execution Buttons */}
        <div className="grid grid-cols-2 gap-2 pt-1">
          <button
            type="button"
            disabled={markPrice == null}
            onClick={() => submit('long')}
            className="flex h-9 items-center justify-center rounded-md bg-emerald-500 text-[12px] font-semibold text-[#03150e] hover:bg-emerald-400 transition-colors disabled:opacity-40 cursor-pointer"
          >
            Buy / Long
          </button>
          <button
            type="button"
            disabled={markPrice == null}
            onClick={() => submit('short')}
            className="flex h-9 items-center justify-center rounded-md bg-rose-500 text-[12px] font-semibold text-white hover:bg-rose-400 transition-colors disabled:opacity-40 cursor-pointer"
          >
            Sell / Short
          </button>
        </div>

        {feedback && (
          <div
            className={`text-center text-[11px] font-medium ${
              feedback.kind === 'ok' ? 'text-cyan-300' : 'text-rose-300'
            }`}
          >
            {feedback.text}
          </div>
        )}
      </div>

      {/* Session Account Summary */}
      <div className="mt-auto border-t border-[#182b47] bg-[#07101d] p-3">
        <div className="text-[11px] font-semibold text-[#9ab2d4] mb-2">
          Session Performance
        </div>
        <div className="flex flex-col gap-1.5 font-mono text-[11.5px] tabular-nums">
          <div className="flex items-center justify-between">
            <span className="text-[#6f8ab0] font-sans text-[11px]">Realized P&L</span>
            <span className={perf.realized > 0 ? 'text-emerald-400' : perf.realized < 0 ? 'text-rose-400' : 'text-[#c9d9f0]'}>
              {formatPnl(perf.realized)}
            </span>
          </div>
          <div className="flex items-center justify-between">
            <span className="text-[#6f8ab0] font-sans text-[11px]">Unrealized P&L</span>
            <span className={perf.unrealized > 0 ? 'text-emerald-400' : perf.unrealized < 0 ? 'text-rose-400' : 'text-[#c9d9f0]'}>
              {formatPnl(perf.unrealized)}
            </span>
          </div>
          <div className="my-1 border-t border-[#182b47]" />
          <div className="flex items-center justify-between font-semibold">
            <span className="text-[#a8c2e6] font-sans text-[11.5px]">Net P&L</span>
            <span className={perf.total > 0 ? 'text-emerald-400' : perf.total < 0 ? 'text-rose-400' : 'text-[#edf4ff]'}>
              {formatPnl(perf.total)}
            </span>
          </div>
        </div>
      </div>
    </aside>
  )
}
