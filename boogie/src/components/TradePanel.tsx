import { ChevronDown, ChevronUp, Download, X } from 'lucide-react'
import { contractSizeForSymbol, formatAssetPrice } from '@/src/shared/pricePrecision'
import { formatSessionCandleTime } from '@/src/lib/chartTimezone'
import {
  formatExitReason,
  formatOrderSideLabel,
  formatOrderStatus,
  formatPnl,
  tradesToCsv,
  unrealizedPnl
} from '@/src/lib/paperTrade'
import { selectVisibleCandles, useTerminalStore } from '@/src/store/useTerminalStore'

export function TradePanel({ height = 176 }: { height?: number }) {
  const {
    symbol,
    seriesByTf,
    leftTimeframe,
    rightTimeframe,
    driverPane,
    mode,
    replayHorizonSec,
    dataSource,
    timezone,
    pricePrecision,
    positions,
    pendingOrders,
    closedTrades,
    orderHistory,
    bottomPanelOpen,
    bottomPanelTab,
    setBottomPanelOpen,
    setBottomPanelTab,
    closePosition,
    closeAllPositions,
    cancelPendingOrder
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
  const contractSize = contractSizeForSymbol(symbol)

  const exportCsv = () => {
    const csv = tradesToCsv(closedTrades)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `boogie-replay-trades-${symbol}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <section
      className="flex shrink-0 flex-col border-t border-[#182b47] bg-[#08111f] select-none"
      style={{ height: bottomPanelOpen ? `${height}px` : '32px' }}
    >
      {/* Tab Header */}
      <div className="flex h-8 shrink-0 items-center justify-between border-b border-[#182b47] px-2.5">
        <div className="flex items-center gap-1">
          {([
            ['positions', `Positions (${positions.length})`],
            ['orders', `Pending (${pendingOrders.length})`],
            ['trades', `Closed Trades (${closedTrades.length})`],
            ['history', `Order History (${orderHistory.length})`]
          ] as const).map(([tab, label]) => (
            <button
              key={tab}
              type="button"
              onClick={() => setBottomPanelTab(tab)}
              className={`h-6 rounded px-2 text-[11px] font-medium whitespace-nowrap cursor-pointer transition-colors ${
                bottomPanelOpen && bottomPanelTab === tab
                  ? 'bg-cyan-500/15 text-cyan-200'
                  : 'text-[#6f8ab0] hover:text-[#dbe8fb]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {positions.length > 0 && bottomPanelTab === 'positions' && bottomPanelOpen && (
            <button
              type="button"
              onClick={closeAllPositions}
              className="text-[10.5px] font-medium text-rose-300 hover:underline cursor-pointer"
            >
              Close all
            </button>
          )}
          {closedTrades.length > 0 && bottomPanelOpen && (
            <button
              type="button"
              onClick={exportCsv}
              className="flex items-center gap-1 text-[10.5px] font-medium text-cyan-300 hover:underline cursor-pointer"
            >
              <Download className="h-3 w-3" />
              <span>CSV</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => setBottomPanelOpen(!bottomPanelOpen)}
            title={bottomPanelOpen ? 'Collapse panel' : 'Expand panel'}
            className="p-1 text-[#6f8ab0] hover:text-[#e6eefb] cursor-pointer"
          >
            {bottomPanelOpen ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronUp className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Table Content */}
      {bottomPanelOpen && (
        <div className="flex-1 overflow-auto">
          {bottomPanelTab === 'positions' && (
            positions.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[11.5px] text-[#5d7699]">
                No open positions. Place a Market or Pending order from the trade ticket.
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-[#0b1628] text-[#6f8ab0] font-sans text-[10.5px]">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Side</th>
                    <th className="px-3 py-1.5 font-medium text-right">Size</th>
                    <th className="px-3 py-1.5 font-medium text-right">Entry</th>
                    <th className="px-3 py-1.5 font-medium text-right">Mark</th>
                    <th className="px-3 py-1.5 font-medium text-right">SL</th>
                    <th className="px-3 py-1.5 font-medium text-right">TP</th>
                    <th className="px-3 py-1.5 font-medium text-right">Unrealized P&L</th>
                    <th className="px-3 py-1.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#13233c]">
                  {positions.map((pos) => {
                    const uPnl = unrealizedPnl(pos, markPrice, { lots: pos.lots, contractSize })
                    return (
                      <tr key={pos.id} className="hover:bg-[#0e1c31]">
                        <td className={`px-3 py-1.5 font-semibold ${pos.side === 'long' ? 'text-emerald-400' : 'text-rose-400'}`}>
                          {pos.side === 'long' ? 'LONG' : 'SHORT'}
                        </td>
                        <td className="px-3 py-1.5 text-right text-[#d6e4f7]">{pos.lots}</td>
                        <td className="px-3 py-1.5 text-right text-[#d6e4f7]">
                          {formatAssetPrice(pos.entryPrice, pricePrecision)}
                        </td>
                        <td className="px-3 py-1.5 text-right text-[#a8c2e6]">
                          {markPrice != null ? formatAssetPrice(markPrice, pricePrecision) : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right text-amber-300/90">
                          {pos.stopLoss != null ? formatAssetPrice(pos.stopLoss, pricePrecision) : '—'}
                        </td>
                        <td className="px-3 py-1.5 text-right text-cyan-300/90">
                          {pos.takeProfit != null ? formatAssetPrice(pos.takeProfit, pricePrecision) : '—'}
                        </td>
                        <td className={`px-3 py-1.5 text-right font-semibold ${(uPnl ?? 0) > 0 ? 'text-emerald-400' : (uPnl ?? 0) < 0 ? 'text-rose-400' : 'text-[#c9d9f0]'}`}>
                          {formatPnl(uPnl)}
                        </td>
                        <td className="px-3 py-1.5 text-right">
                          <button
                            type="button"
                            onClick={() => closePosition(pos.id)}
                            className="inline-flex items-center gap-1 rounded border border-rose-500/35 px-2 py-0.5 font-sans text-[10.5px] font-medium text-rose-300 hover:bg-rose-500/15 cursor-pointer"
                          >
                            Close
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            )
          )}

          {bottomPanelTab === 'orders' && (
            pendingOrders.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[11.5px] text-[#5d7699]">
                No pending limit or stop orders.
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-[#0b1628] text-[#6f8ab0] font-sans text-[10.5px]">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Type</th>
                    <th className="px-3 py-1.5 font-medium text-right">Size</th>
                    <th className="px-3 py-1.5 font-medium text-right">Trigger</th>
                    <th className="px-3 py-1.5 font-medium text-right">SL</th>
                    <th className="px-3 py-1.5 font-medium text-right">TP</th>
                    <th className="px-3 py-1.5 font-medium text-right">Placed</th>
                    <th className="px-3 py-1.5 font-medium text-right">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#13233c]">
                  {pendingOrders.map((ord) => (
                    <tr key={ord.id} className="hover:bg-[#0e1c31]">
                      <td className={`px-3 py-1.5 font-semibold ${ord.side === 'long' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {formatOrderSideLabel(ord.side, ord.kind)}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[#d6e4f7]">{ord.lots}</td>
                      <td className="px-3 py-1.5 text-right text-[#d6e4f7]">
                        {formatAssetPrice(ord.price, pricePrecision)}
                      </td>
                      <td className="px-3 py-1.5 text-right text-amber-300/90">
                        {ord.stopLoss != null ? formatAssetPrice(ord.stopLoss, pricePrecision) : '—'}
                      </td>
                      <td className="px-3 py-1.5 text-right text-cyan-300/90">
                        {ord.takeProfit != null ? formatAssetPrice(ord.takeProfit, pricePrecision) : '—'}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[#7e98bc]">
                        {formatSessionCandleTime(ord.placedTime, timezone, { seconds: false, offset: false })}
                      </td>
                      <td className="px-3 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => cancelPendingOrder(ord.id)}
                          className="inline-flex items-center gap-0.5 rounded border border-[#25406b] px-1.5 py-0.5 font-sans text-[10.5px] text-[#9ab2d4] hover:border-rose-400/50 hover:text-rose-300 cursor-pointer"
                        >
                          <X className="h-3 w-3" />
                          Cancel
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}

          {bottomPanelTab === 'trades' && (
            closedTrades.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[11.5px] text-[#5d7699]">
                Closed trades will appear here as positions hit TP, SL, or are closed manually.
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-[#0b1628] text-[#6f8ab0] font-sans text-[10.5px]">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Side</th>
                    <th className="px-3 py-1.5 font-medium text-right">Size</th>
                    <th className="px-3 py-1.5 font-medium text-right">Entry</th>
                    <th className="px-3 py-1.5 font-medium text-right">Exit</th>
                    <th className="px-3 py-1.5 font-medium">Reason</th>
                    <th className="px-3 py-1.5 font-medium text-right">Exit Time</th>
                    <th className="px-3 py-1.5 font-medium text-right">P&L</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#13233c]">
                  {closedTrades.map((tr) => (
                    <tr key={tr.id} className="hover:bg-[#0e1c31]">
                      <td className={`px-3 py-1.5 font-semibold ${tr.side === 'long' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {tr.side === 'long' ? 'LONG' : 'SHORT'}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[#d6e4f7]">{tr.lots}</td>
                      <td className="px-3 py-1.5 text-right text-[#d6e4f7]">
                        {formatAssetPrice(tr.entryPrice, pricePrecision)}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[#d6e4f7]">
                        {formatAssetPrice(tr.exitPrice, pricePrecision)}
                      </td>
                      <td className="px-3 py-1.5 text-[#a8c2e6]">{formatExitReason(tr.exitReason)}</td>
                      <td className="px-3 py-1.5 text-right text-[#7e98bc]">
                        {formatSessionCandleTime(tr.exitTime, timezone, { seconds: false, offset: false })}
                      </td>
                      <td className={`px-3 py-1.5 text-right font-semibold ${tr.pnl > 0 ? 'text-emerald-400' : tr.pnl < 0 ? 'text-rose-400' : 'text-[#c9d9f0]'}`}>
                        {formatPnl(tr.pnl)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}

          {bottomPanelTab === 'history' && (
            orderHistory.length === 0 ? (
              <div className="flex h-full items-center justify-center text-[11.5px] text-[#5d7699]">
                No filled or canceled orders yet.
              </div>
            ) : (
              <table className="w-full text-left font-mono text-[11px] tabular-nums">
                <thead className="sticky top-0 bg-[#0b1628] text-[#6f8ab0] font-sans text-[10.5px]">
                  <tr>
                    <th className="px-3 py-1.5 font-medium">Order</th>
                    <th className="px-3 py-1.5 font-medium">Status</th>
                    <th className="px-3 py-1.5 font-medium text-right">Size</th>
                    <th className="px-3 py-1.5 font-medium text-right">Price</th>
                    <th className="px-3 py-1.5 font-medium text-right">Updated</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#13233c]">
                  {orderHistory.map((ord) => (
                    <tr key={`${ord.id}-${ord.updateTime}`} className="hover:bg-[#0e1c31]">
                      <td className={`px-3 py-1.5 font-semibold ${ord.side === 'long' ? 'text-emerald-400' : 'text-rose-400'}`}>
                        {formatOrderSideLabel(ord.side, ord.type)}
                      </td>
                      <td className="px-3 py-1.5 text-[#a8c2e6]">{formatOrderStatus(ord.status)}</td>
                      <td className="px-3 py-1.5 text-right text-[#d6e4f7]">{ord.lots}</td>
                      <td className="px-3 py-1.5 text-right text-[#d6e4f7]">
                        {formatAssetPrice(ord.price, pricePrecision)}
                      </td>
                      <td className="px-3 py-1.5 text-right text-[#7e98bc]">
                        {formatSessionCandleTime(ord.updateTime, timezone, { seconds: false, offset: false })}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )
          )}
        </div>
      )}
    </section>
  )
}
