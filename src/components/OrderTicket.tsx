import { useEffect, useMemo, useState } from 'react'
import { Settings2 } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { formatAssetPrice } from '@/src/shared/pricePrecision'
import type { PendingOrderKind, PositionSide } from '@/src/lib/paperTrade'
import {
  JOURNAL_TAGS,
  calculateRiskMetrics,
  computeAccountStats,
  formatMoney,
  getEffectiveCommission,
  getEffectiveSpread
} from '@/src/lib/riskMath'
import { getMarkPrice, useTerminalStore } from '@/src/store/useTerminalStore'

const CURRENCIES = ['USD', 'EUR', 'GBP', 'JPY', 'CAD', 'AUD', 'CHF']

export function OrderTicket() {
  const {
    activeDataset,
    sourceCandles,
    replayHorizonSec,
    account,
    positions,
    closedTrades,
    ticketDraft,
    updateAccountConfig,
    placeOrder,
    setActiveModal
  } = useTerminalStore(
    useShallow((s) => ({
      activeDataset: s.activeDataset,
      sourceCandles: s.sourceCandles,
      replayHorizonSec: s.replayHorizonSec,
      account: s.account,
      positions: s.positions,
      closedTrades: s.closedTrades,
      ticketDraft: s.ticketDraft,
      updateAccountConfig: s.updateAccountConfig,
      placeOrder: s.placeOrder,
      setActiveModal: s.setActiveModal
    }))
  )

  const markPrice = useMemo(
    () => getMarkPrice({ activeDataset, sourceCandles, replayHorizonSec }),
    [activeDataset, sourceCandles, replayHorizonSec]
  )
  const spec = activeDataset?.contractSpec ?? {
    contractSize: 1,
    tickSize: 0.01,
    tickValue: 0.01,
    precision: 2
  }
  const spread = getEffectiveSpread(spec)
  const commPerLot = getEffectiveCommission(spec)

  const stats = useMemo(
    () =>
      computeAccountStats(
        account.startingBalance,
        closedTrades,
        positions,
        markPrice,
        spec
      ),
    [account.startingBalance, closedTrades, positions, markPrice, spec]
  )

  const [side, setSide] = useState<PositionSide>('long')
  const [orderType, setOrderType] = useState<'market' | PendingOrderKind>('market')
  const [entryInput, setEntryInput] = useState('')
  const [slInput, setSlInput] = useState('')
  const [tpInput, setTpInput] = useState('')
  const [tag, setTag] = useState('')
  const [note, setNote] = useState('')
  const [feedback, setFeedback] = useState<{ ok: boolean; text: string } | null>(null)

  useEffect(() => {
    if (!ticketDraft) return
    setSide(ticketDraft.side)
    setOrderType(ticketDraft.orderType)
    if (ticketDraft.entryPrice != null) {
      setEntryInput(formatAssetPrice(ticketDraft.entryPrice, spec.precision))
    }
    setSlInput(ticketDraft.stopLoss != null ? formatAssetPrice(ticketDraft.stopLoss, spec.precision) : '')
    setTpInput(ticketDraft.takeProfit != null ? formatAssetPrice(ticketDraft.takeProfit, spec.precision) : '')
    setFeedback({ ok: true, text: 'Loaded levels from drawing' })
    const t = window.setTimeout(() => setFeedback(null), 2000)
    return () => window.clearTimeout(t)
  }, [ticketDraft, spec.precision])

  useEffect(() => {
    if (orderType !== 'market' && !entryInput && markPrice != null) {
      setEntryInput(formatAssetPrice(markPrice, spec.precision))
    }
  }, [orderType, entryInput, markPrice, spec.precision])

  const entryPrice = orderType === 'market' ? markPrice : (entryInput.trim() ? Number(entryInput) : null)
  const slPrice = slInput.trim() ? Number(slInput) : null
  const tpPrice = tpInput.trim() ? Number(tpInput) : null

  const calc = useMemo(
    () =>
      calculateRiskMetrics({
        accountBalance: stats.currentBalance,
        account,
        spec,
        side,
        entryPrice: entryPrice != null && Number.isFinite(entryPrice) ? entryPrice : null,
        stopLoss: slPrice != null && Number.isFinite(slPrice) ? slPrice : null,
        takeProfit: tpPrice != null && Number.isFinite(tpPrice) ? tpPrice : null
      }),
    [stats.currentBalance, account, spec, side, entryPrice, slPrice, tpPrice]
  )

  const applyRr = (rr: number) => {
    if (entryPrice == null || !Number.isFinite(entryPrice)) return
    let risk = slPrice != null && Number.isFinite(slPrice) ? Math.abs(entryPrice - slPrice) : entryPrice * 0.005
    if (risk <= 0) risk = entryPrice * 0.005
    const nextSl = side === 'long' ? entryPrice - risk : entryPrice + risk
    const nextTp = side === 'long' ? entryPrice + risk * rr : entryPrice - risk * rr
    setSlInput(formatAssetPrice(nextSl, spec.precision))
    setTpInput(formatAssetPrice(nextTp, spec.precision))
  }

  const handlePlace = () => {
    const res = placeOrder({
      side,
      type: orderType,
      entryPrice: orderType === 'market' ? undefined : Number(entryInput),
      lots: calc.positionSize > 0 ? calc.positionSize : account.fixedSize,
      stopLoss: slPrice != null && Number.isFinite(slPrice) && slPrice > 0 ? slPrice : null,
      takeProfit: tpPrice != null && Number.isFinite(tpPrice) && tpPrice > 0 ? tpPrice : null,
      tag: tag.trim() || undefined,
      note: note.trim() || undefined
    })
    if (res.ok) {
      setNote('')
    }
    setFeedback({
      ok: res.ok,
      text: res.ok
        ? `${side === 'long' ? 'Buy' : 'Sell'} ${orderType} placed`
        : res.error || 'Could not place order'
    })
    window.setTimeout(() => setFeedback(null), 2400)
  }

  return (
    <aside className="flex w-72 shrink-0 flex-col border-l border-[#182b47] bg-[#091322] select-none overflow-y-auto">
      {/* Header & Current Balance */}
      <div className="border-b border-[#182b47] px-3 py-2.5">
        <div className="flex items-center justify-between">
          <span className="text-[12px] font-semibold text-[#e6eefb]">Risk & Trade Ticket</span>
          {activeDataset && (
            <button
              type="button"
              onClick={() => setActiveModal('specs')}
              className="flex items-center gap-1 text-[10.5px] font-mono text-cyan-300 hover:underline cursor-pointer"
            >
              <Settings2 className="h-3 w-3" />
              Specs
            </button>
          )}
        </div>
        <div className="mt-1 flex items-baseline justify-between font-mono tabular-nums">
          <span className="text-[16px] font-semibold text-cyan-300">
            {markPrice != null ? formatAssetPrice(markPrice, spec.precision) : '—'}
          </span>
          <span className="text-[11px] text-[#8ea5c7]">
            Bal {formatMoney(stats.currentBalance, account.currency)}
          </span>
        </div>
        {activeDataset && (
          <div className="mt-0.5 font-mono text-[10px] text-[#6f8ab0]">
            Lot {spec.contractSize} · Tick {spec.tickSize}
            {spread > 0 ? ` · Spd ${spread}` : ''}
            {commPerLot > 0 ? ` · Fee ${formatMoney(commPerLot, account.currency)}` : ''}
          </div>
        )}
      </div>

      {/* Account Settings */}
      <div className="border-b border-[#182b47] px-3 py-2.5 flex flex-col gap-2">
        <div className="grid grid-cols-3 gap-1.5">
          <label className="col-span-2 flex flex-col gap-0.5">
            <span className="text-[10.5px] text-[#7e98bc]">Starting balance</span>
            <input
              type="number"
              step="any"
              min="1"
              value={account.startingBalance}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v >= 0) updateAccountConfig({ startingBalance: v })
              }}
              className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-[#7e98bc]">Currency</span>
            <select
              value={account.currency}
              onChange={(e) => updateAccountConfig({ currency: e.target.value })}
              className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-1.5 font-mono text-[11px] text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
            >
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-[#7e98bc]">Risk mode</span>
            <div className="grid grid-cols-2 rounded border border-[#182b47] bg-[#060d18] p-0.5">
              {(['percent', 'fixed'] as const).map((rm) => (
                <button
                  key={rm}
                  type="button"
                  onClick={() => updateAccountConfig({ riskMode: rm })}
                  className={`h-5 rounded text-[10.5px] font-medium cursor-pointer ${
                    account.riskMode === rm
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-[#6f8ab0] hover:text-[#e6eefb]'
                  }`}
                >
                  {rm === 'percent' ? '%' : account.currency}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-[#7e98bc]">
              Risk ({account.riskMode === 'percent' ? '%' : account.currency})
            </span>
            <input
              type="number"
              step="any"
              min="0"
              value={account.riskValue}
              onChange={(e) => {
                const v = Number(e.target.value)
                if (Number.isFinite(v) && v >= 0) updateAccountConfig({ riskValue: v })
              }}
              className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
            />
          </label>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <div className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-[#7e98bc]">Position sizing</span>
            <div className="grid grid-cols-2 rounded border border-[#182b47] bg-[#060d18] p-0.5">
              {(['auto', 'fixed'] as const).map((sm) => (
                <button
                  key={sm}
                  type="button"
                  onClick={() => updateAccountConfig({ sizeMode: sm })}
                  className={`h-5 rounded text-[10.5px] font-medium cursor-pointer ${
                    account.sizeMode === sm
                      ? 'bg-cyan-500/20 text-cyan-200'
                      : 'text-[#6f8ab0] hover:text-[#e6eefb]'
                  }`}
                >
                  {sm === 'auto' ? 'Auto' : 'Fixed'}
                </button>
              ))}
            </div>
          </div>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-[#7e98bc]">
              {account.sizeMode === 'auto' ? 'Leverage (opt)' : 'Fixed size'}
            </span>
            {account.sizeMode === 'auto' ? (
              <input
                type="number"
                step="1"
                min="1"
                placeholder="e.g. 100"
                value={account.leverage ?? ''}
                onChange={(e) => {
                  const raw = e.target.value.trim()
                  updateAccountConfig({ leverage: raw ? Math.max(1, Number(raw) || 1) : null })
                }}
                className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] placeholder-[#4a6387] focus:border-cyan-400 focus:outline-none"
              />
            ) : (
              <input
                type="number"
                step="any"
                min="0.0001"
                value={account.fixedSize}
                onChange={(e) => {
                  const v = Number(e.target.value)
                  if (Number.isFinite(v) && v >= 0) updateAccountConfig({ fixedSize: v })
                }}
                className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
              />
            )}
          </label>
        </div>
      </div>

      {/* Trade Setup */}
      <div className="px-3 py-2.5 flex flex-col gap-2">
        <div className="grid grid-cols-2 gap-1">
          <button
            type="button"
            onClick={() => setSide('long')}
            className={`h-7 rounded text-[11.5px] font-semibold cursor-pointer transition-colors ${
              side === 'long'
                ? 'bg-emerald-500 text-[#03150e]'
                : 'border border-[#1d3559] bg-[#060d18] text-[#7e98bc] hover:text-emerald-300'
            }`}
          >
            Buy / Long
          </button>
          <button
            type="button"
            onClick={() => setSide('short')}
            className={`h-7 rounded text-[11.5px] font-semibold cursor-pointer transition-colors ${
              side === 'short'
                ? 'bg-rose-500 text-white'
                : 'border border-[#1d3559] bg-[#060d18] text-[#7e98bc] hover:text-rose-300'
            }`}
          >
            Sell / Short
          </button>
        </div>

        <div className="grid grid-cols-3 gap-0.5 rounded border border-[#182b47] bg-[#060d18] p-0.5">
          {([
            ['market', 'Market'],
            ['limit', 'Limit'],
            ['stopLimit', 'Stop']
          ] as const).map(([id, label]) => (
            <button
              key={id}
              type="button"
              onClick={() => setOrderType(id)}
              className={`h-6 rounded text-[10.5px] font-medium cursor-pointer ${
                orderType === id
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-[#6f8ab0] hover:text-[#dbe8fb]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        {orderType !== 'market' && (
          <label className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-[#7e98bc]">Entry price</span>
            <input
              type="number"
              step="any"
              value={entryInput}
              onChange={(e) => setEntryInput(e.target.value)}
              className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
            />
          </label>
        )}

        <div className="grid grid-cols-2 gap-1.5">
          <label className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-amber-300/90">Stop-loss</span>
            <input
              type="number"
              step="any"
              placeholder="Price"
              value={slInput}
              onChange={(e) => setSlInput(e.target.value)}
              className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] placeholder-[#4a6387] focus:border-amber-400 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-0.5">
            <span className="text-[10.5px] text-cyan-300/90">Take-profit</span>
            <input
              type="number"
              step="any"
              placeholder="Price"
              value={tpInput}
              onChange={(e) => setTpInput(e.target.value)}
              className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 font-mono text-[11.5px] tabular-nums text-[#e6eefb] placeholder-[#4a6387] focus:border-cyan-400 focus:outline-none"
            />
          </label>
        </div>

        <div className="flex items-center justify-between">
          <span className="text-[10.5px] text-[#6f8ab0]">Quick R:R</span>
          <div className="flex gap-1">
            {[1, 2, 3].map((rr) => (
              <button
                key={rr}
                type="button"
                onClick={() => applyRr(rr)}
                className="rounded border border-[#1d3559] px-1.5 py-0.5 font-mono text-[10px] text-[#9ab2d4] hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
              >
                1:{rr}
              </button>
            ))}
          </div>
        </div>

        {/* Lightweight Journal Tag & Note */}
        <div className="flex flex-col gap-1.5">
          <div className="flex items-center justify-between">
            <span className="text-[10.5px] text-[#7e98bc]">Setup tag & note (optional)</span>
            {tag && (
              <button
                type="button"
                onClick={() => setTag('')}
                className="text-[10px] text-[#6f8ab0] hover:text-cyan-300 cursor-pointer"
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-1">
            {JOURNAL_TAGS.map((t) => {
              const active = tag === t
              return (
                <button
                  key={t}
                  type="button"
                  onClick={() => setTag(active ? '' : t)}
                  className={`rounded border px-1.5 py-0.5 text-[10px] font-medium transition-colors cursor-pointer ${
                    active
                      ? 'border-cyan-400/60 bg-cyan-500/20 text-cyan-200'
                      : 'border-[#1d3559] bg-[#060d18] text-[#7e98bc] hover:text-[#dbe8fb]'
                  }`}
                >
                  {t}
                </button>
              )
            })}
          </div>
          <input
            type="text"
            placeholder="Quick note (why this trade?)"
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="h-7 rounded border border-[#1d3559] bg-[#060d18] px-2 text-[11px] text-[#e6eefb] placeholder-[#4a6387] focus:border-cyan-400 focus:outline-none"
          />
        </div>

        {/* Live Calculation Summary */}
        <div className="rounded border border-[#182b47] bg-[#060d18] p-2.5 flex flex-col gap-1 font-mono text-[11px] tabular-nums">
          <div className="flex justify-between">
            <span className="font-sans text-[#6f8ab0]">Position size</span>
            <span className="font-semibold text-[#edf4ff]">
              {calc.positionSize > 0 ? calc.positionSize : '—'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="font-sans text-[#6f8ab0]">Est. loss at SL</span>
            <span className="text-rose-400">
              {calc.estimatedLoss != null ? `-${formatMoney(calc.estimatedLoss, account.currency)}` : '—'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="font-sans text-[#6f8ab0]">Est. profit at TP</span>
            <span className="text-emerald-400">
              {calc.estimatedProfit != null ? `+${formatMoney(calc.estimatedProfit, account.currency)}` : '—'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="font-sans text-[#6f8ab0]">Risk : Reward</span>
            <span className="text-cyan-300">
              {calc.riskRewardRatio != null ? `1:${calc.riskRewardRatio.toFixed(2)}` : '—'}
            </span>
          </div>
          <div className="flex justify-between">
            <span className="font-sans text-[#6f8ab0]">Risk % of balance</span>
            <span className="text-[#c9d9f0]">
              {calc.riskPercentOfBalance != null ? `${calc.riskPercentOfBalance.toFixed(2)}%` : '—'}
            </span>
          </div>
          {calc.estimatedCommission > 0 && (
            <div className="flex justify-between">
              <span className="font-sans text-[#6f8ab0]">Round-turn fee</span>
              <span className="text-amber-300/90">
                -{formatMoney(calc.estimatedCommission, account.currency)}
              </span>
            </div>
          )}
          <div className="flex justify-between">
            <span className="font-sans text-[#6f8ab0]">Bal after SL / TP</span>
            <span className="text-[#a8c2e6]">
              {calc.balanceAfterSl != null ? formatMoney(calc.balanceAfterSl, account.currency) : '—'} /{' '}
              {calc.balanceAfterTp != null ? formatMoney(calc.balanceAfterTp, account.currency) : '—'}
            </span>
          </div>
          {calc.marginRequired != null && (
            <>
              <div className="my-0.5 border-t border-[#182b47]" />
              <div className="flex justify-between">
                <span className="font-sans text-[#6f8ab0]">Est. margin</span>
                <span className="text-[#c9d9f0]">{formatMoney(calc.marginRequired, account.currency)}</span>
              </div>
              <div className="flex justify-between">
                <span className="font-sans text-[#6f8ab0]">Free margin</span>
                <span className={calc.freeMargin != null && calc.freeMargin < 0 ? 'text-rose-400' : 'text-[#c9d9f0]'}>
                  {formatMoney(calc.freeMargin, account.currency)}
                </span>
              </div>
            </>
          )}
        </div>

        <button
          type="button"
          disabled={!activeDataset || markPrice == null || (account.sizeMode === 'auto' && calc.positionSize <= 0)}
          onClick={handlePlace}
          className={`flex h-9 w-full items-center justify-center rounded text-[12px] font-semibold transition-colors disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer ${
            side === 'long'
              ? 'bg-emerald-500 text-[#03150e] hover:bg-emerald-400'
              : 'bg-rose-500 text-white hover:bg-rose-400'
          }`}
        >
          Place {side === 'long' ? 'Buy' : 'Sell'} {orderType === 'market' ? 'Market' : orderType === 'limit' ? 'Limit' : 'Stop'}
        </button>

        {feedback && (
          <div className={`text-center text-[11px] font-medium ${feedback.ok ? 'text-cyan-300' : 'text-rose-300'}`}>
            {feedback.text}
          </div>
        )}
      </div>
    </aside>
  )
}
