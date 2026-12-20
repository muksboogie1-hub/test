import { useRef, useState } from 'react'
import { Download, FolderOpen, Save, Trash2, Upload, X } from 'lucide-react'
import { buildImportTimeframes } from '@/src/shared/candleAggregate'
import type { ImportedDatasetMeta, ImportedTimeframeStats } from '@/src/shared/importTypes'
import { parseMtCsv } from '@/src/shared/mtCsvImport'
import { decodeMtTextBytes } from '@/src/shared/mtTextDecode'
import { idbWriteImportDataset } from '@/src/lib/importIdb'
import {
  defaultSessionParts,
  parseSessionParts,
  sessionUtcOffsetLabel
} from '@/src/lib/chartTimezone'
import {
  formatPnl,
  formatWinRate,
  summarizeSession,
  tradesToCsv
} from '@/src/lib/paperTrade'
import { useTerminalStore } from '@/src/store/useTerminalStore'

function ModalShell({
  title,
  onClose,
  children,
  width = 'max-w-lg'
}: {
  title: string
  onClose: () => void
  children: React.ReactNode
  width?: string
}) {
  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/65 backdrop-blur-[2px] p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose()
      }}
    >
      <div
        className={`w-full ${width} rounded-lg border border-[#223d66] bg-[#0b1628] shadow-2xl shadow-black/70 overflow-hidden`}
      >
        <div className="flex items-center justify-between border-b border-[#182b47] px-4 py-3">
          <h2 className="text-[14px] font-semibold text-[#edf4ff]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            className="rounded p-1 text-[#7e98bc] hover:bg-[#13253f] hover:text-[#e6eefb] cursor-pointer"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
        <div className="p-4">{children}</div>
      </div>
    </div>
  )
}

export function Modals() {
  const { activeModal, setActiveModal } = useTerminalStore()
  if (!activeModal) return null
  const close = () => setActiveModal(null)

  if (activeModal === 'import') return <ImportModal onClose={close} />
  if (activeModal === 'jump') return <JumpDateModal onClose={close} />
  if (activeModal === 'report') return <ReportModal onClose={close} />
  if (activeModal === 'sessions') return <SessionsModal onClose={close} />
  if (activeModal === 'shortcuts') return <ShortcutsModal onClose={close} />
  return null
}

function ImportModal({ onClose }: { onClose: () => void }) {
  const { refreshImportedDatasets, loadImportedDataset } = useTerminalStore()
  const fileRef = useRef<HTMLInputElement>(null)
  const [symbolOverride, setSymbolOverride] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [status, setStatus] = useState<string | null>(null)

  const handleFile = async (file: File) => {
    setBusy(true)
    setError(null)
    setStatus('Reading file...')
    try {
      const buf = new Uint8Array(await file.arrayBuffer())
      const text = decodeMtTextBytes(buf)
      setStatus('Parsing 1-minute candles...')
      const result = parseMtCsv(text, file.name)
      if (!result.ok) {
        setError(result.error)
        setBusy(false)
        setStatus(null)
        return
      }

      const finalSymbol = (symbolOverride.trim() || result.symbol || 'CUSTOM').toUpperCase()
      setStatus('Building M5, M15, H1, H4, and D1 timeframes...')
      const byTf = buildImportTimeframes(result.candles)
      const timeframes: Record<string, ImportedTimeframeStats> = {}
      for (const [tf, series] of Object.entries(byTf)) {
        if (series.length > 0) {
          timeframes[tf] = {
            candleCount: series.length,
            firstTime: series[0].time,
            lastTime: series[series.length - 1].time
          }
        }
      }

      const nowIso = new Date().toISOString()
      const meta: ImportedDatasetMeta = {
        id: `csv_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
        symbol: finalSymbol,
        sourceTimeframe: '1m',
        timeframe: '15m',
        originalFileName: file.name,
        candleCount: result.candleCount,
        firstTime: result.firstTime,
        lastTime: result.lastTime,
        timeframes,
        createdAt: nowIso,
        updatedAt: nowIso,
        origin: 'csv'
      }

      const ok = await idbWriteImportDataset({
        meta,
        content: text,
        candlesByTimeframe: byTf
      })
      if (!ok) {
        setError('Could not save dataset into browser IndexedDB storage.')
        setBusy(false)
        setStatus(null)
        return
      }

      await refreshImportedDatasets()
      await loadImportedDataset(meta.id)
      onClose()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Import failed.')
      setBusy(false)
      setStatus(null)
    }
  }

  return (
    <ModalShell title="Import Historical CSV (MT4 / MT5 / Binance)" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <p className="text-[12.5px] leading-relaxed text-[#9ab2d4]">
          Upload any 1-minute historical OHLC CSV file (MetaTrader 4/5 export, Binance, or standard
          timestamped CSV). Higher timeframes (M5, M15, H1, H4, D1) are aggregated automatically and
          stored locally in your browser for zero-leakage dual-chart replay.
        </p>

        <label className="flex flex-col gap-1">
          <span className="text-[11.5px] text-[#8ea5c7]">Symbol name (optional override)</span>
          <input
            type="text"
            placeholder="e.g. EURUSD, XAUUSD, GBPJPY"
            value={symbolOverride}
            onChange={(e) => setSymbolOverride(e.target.value)}
            className="h-9 rounded border border-[#1d3559] bg-[#060d18] px-3 font-mono text-[12.5px] text-[#e6eefb] placeholder-[#4a6387] focus:border-cyan-400 focus:outline-none"
          />
        </label>

        <input
          ref={fileRef}
          type="file"
          accept=".csv,.txt"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            if (file) void handleFile(file)
          }}
        />

        <button
          type="button"
          disabled={busy}
          onClick={() => fileRef.current?.click()}
          onDragOver={(e) => e.preventDefault()}
          onDrop={(e) => {
            e.preventDefault()
            const file = e.dataTransfer.files?.[0]
            if (file) void handleFile(file)
          }}
          className="flex flex-col items-center justify-center gap-2 rounded-lg border border-dashed border-[#2b4c7d] bg-[#060d18] py-8 px-4 text-center hover:border-cyan-400/70 transition-colors cursor-pointer disabled:opacity-50"
        >
          <Upload className="h-6 w-6 text-cyan-300" />
          <div className="text-[13px] font-medium text-[#e6eefb]">
            {busy ? status || 'Processing...' : 'Choose CSV file or drop it here'}
          </div>
          <div className="text-[11px] text-[#6f8ab0]">Supports UTF-8 and UTF-16 MT4/MT5 exports</div>
        </button>

        {error && (
          <div className="rounded border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-[12px] text-rose-200">
            {error}
          </div>
        )}
      </div>
    </ModalShell>
  )
}

function JumpDateModal({ onClose }: { onClose: () => void }) {
  const { timezone, jumpToTimestamp, jumpToRandomDate } = useTerminalStore()
  const defaults = defaultSessionParts(14, timezone)
  const [date, setDate] = useState(defaults.date)
  const [time, setTime] = useState(defaults.time)
  const [err, setErr] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    const ts = parseSessionParts(date, time, timezone)
    if (ts == null) {
      setErr('Enter a valid date and time.')
      return
    }
    onClose()
    await jumpToTimestamp(ts)
  }

  return (
    <ModalShell title="Jump Replay to Date & Time" onClose={onClose} width="max-w-md">
      <form onSubmit={(e) => void submit(e)} className="flex flex-col gap-4">
        <div className="text-[12px] text-[#8ea5c7]">
          Timezone: <span className="font-mono text-cyan-300">{sessionUtcOffsetLabel(timezone)}</span>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[#8ea5c7]">Date</span>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="h-9 rounded border border-[#1d3559] bg-[#060d18] px-2.5 font-mono text-[12px] text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="text-[11px] text-[#8ea5c7]">Time</span>
            <input
              type="time"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              className="h-9 rounded border border-[#1d3559] bg-[#060d18] px-2.5 font-mono text-[12px] text-[#e6eefb] focus:border-cyan-400 focus:outline-none"
            />
          </label>
        </div>

        {err && <div className="text-[11.5px] text-rose-300">{err}</div>}

        <div className="flex items-center justify-between pt-1">
          <button
            type="button"
            onClick={() => {
              onClose()
              void jumpToRandomDate()
            }}
            className="text-[12px] font-medium text-cyan-300 hover:underline cursor-pointer"
          >
            Pick random date
          </button>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={onClose}
              className="h-8 rounded border border-[#1d3559] px-3 text-[12px] text-[#a8c2e6] hover:text-white cursor-pointer"
            >
              Cancel
            </button>
            <button
              type="submit"
              className="h-8 rounded bg-cyan-500 px-3.5 text-[12px] font-semibold text-[#04101f] hover:bg-cyan-400 cursor-pointer"
            >
              Jump
            </button>
          </div>
        </div>
      </form>
    </ModalShell>
  )
}

function ReportModal({ onClose }: { onClose: () => void }) {
  const { symbol, closedTrades } = useTerminalStore()
  const summary = summarizeSession(closedTrades)

  // Compute cumulative equity curve chronologically
  const chronological = [...closedTrades].sort((a, b) => a.exitTime - b.exitTime)
  let eq = 0
  const curve = [0, ...chronological.map((t) => (eq += t.pnl))]
  const minEq = Math.min(...curve, 0)
  const maxEq = Math.max(...curve, 1)
  const span = Math.max(1e-6, maxEq - minEq)
  const W = 520
  const H = 120
  const pts = curve
    .map((v, i) => {
      const x = curve.length <= 1 ? 0 : (i / (curve.length - 1)) * W
      const y = H - ((v - minEq) / span) * (H - 16) - 8
      return `${x.toFixed(1)},${y.toFixed(1)}`
    })
    .join(' ')

  const exportCsv = () => {
    const csv = tradesToCsv(closedTrades)
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `boogie-replay-report-${symbol}.csv`
    a.click()
    URL.revokeObjectURL(url)
  }

  return (
    <ModalShell title="Session Performance Report" onClose={onClose} width="max-w-2xl">
      <div className="flex flex-col gap-4">
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          {[
            ['Total Trades', String(summary.overall.count), 'text-[#edf4ff]'],
            ['Win Rate', formatWinRate(summary.overall.winRate), 'text-cyan-300'],
            [
              'Total P&L',
              formatPnl(summary.overall.totalPnl),
              summary.overall.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'
            ],
            [
              'Best Trade',
              summary.overall.maxProfit != null ? formatPnl(summary.overall.maxProfit) : '—',
              'text-emerald-400'
            ]
          ].map(([label, value, color]) => (
            <div key={label} className="rounded-md border border-[#182b47] bg-[#060d18] p-3">
              <div className="text-[11px] text-[#6f8ab0]">{label}</div>
              <div className={`mt-1 font-mono text-[16px] font-semibold tabular-nums ${color}`}>
                {value}
              </div>
            </div>
          ))}
        </div>

        {/* Equity Curve */}
        <div className="rounded-md border border-[#182b47] bg-[#060d18] p-3">
          <div className="mb-2 text-[11px] text-[#6f8ab0]">Cumulative P&L Curve</div>
          {curve.length <= 1 ? (
            <div className="flex h-28 items-center justify-center text-[12px] text-[#5d7699]">
              Close at least one trade to plot your equity curve.
            </div>
          ) : (
            <svg viewBox={`0 0 ${W} ${H}`} className="h-28 w-full overflow-visible">
              <polyline
                fill="none"
                stroke="#22d3ee"
                strokeWidth={2}
                points={pts}
              />
            </svg>
          )}
        </div>

        {/* Long vs Short Breakdown */}
        <table className="w-full text-left font-mono text-[11.5px] tabular-nums">
          <thead className="border-b border-[#182b47] font-sans text-[11px] text-[#6f8ab0]">
            <tr>
              <th className="py-1.5 font-medium">Segment</th>
              <th className="py-1.5 font-medium text-right">Trades</th>
              <th className="py-1.5 font-medium text-right">W / L</th>
              <th className="py-1.5 font-medium text-right">Win Rate</th>
              <th className="py-1.5 font-medium text-right">Net P&L</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#13233c]">
            {[
              ['All Trades', summary.overall],
              ['Longs', summary.long],
              ['Shorts', summary.short]
            ].map(([name, rep]) => {
              const r = rep as typeof summary.overall
              return (
                <tr key={name as string}>
                  <td className="py-2 font-sans text-[#d6e4f7]">{name as string}</td>
                  <td className="py-2 text-right text-[#d6e4f7]">{r.count}</td>
                  <td className="py-2 text-right text-[#8ea5c7]">
                    {r.wins} / {r.losses}
                  </td>
                  <td className="py-2 text-right text-cyan-300">{formatWinRate(r.winRate)}</td>
                  <td className={`py-2 text-right font-semibold ${r.totalPnl >= 0 ? 'text-emerald-400' : 'text-rose-400'}`}>
                    {formatPnl(r.totalPnl)}
                  </td>
                </tr>
              )
            })}
          </tbody>
        </table>

        <div className="flex justify-end gap-2 pt-1">
          <button
            type="button"
            disabled={closedTrades.length === 0}
            onClick={exportCsv}
            className="flex h-8 items-center gap-1.5 rounded border border-cyan-500/40 bg-cyan-500/10 px-3 text-[12px] font-medium text-cyan-200 hover:bg-cyan-500/20 disabled:opacity-35 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5" />
            Export CSV
          </button>
        </div>
      </div>
    </ModalShell>
  )
}

function SessionsModal({ onClose }: { onClose: () => void }) {
  const {
    sessions,
    activeSessionId,
    symbol,
    leftTimeframe,
    rightTimeframe,
    saveNewSession,
    overwriteSession,
    loadSessionById,
    deleteSessionById
  } = useTerminalStore()
  const [name, setName] = useState(`${symbol} ${leftTimeframe.toUpperCase()}/${rightTimeframe.toUpperCase()}`)

  return (
    <ModalShell title="Saved Replay Sessions" onClose={onClose}>
      <div className="flex flex-col gap-4">
        <form
          onSubmit={(e) => {
            e.preventDefault()
            if (!name.trim()) return
            saveNewSession(name)
            setName('')
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Session name..."
            className="h-9 flex-1 rounded border border-[#1d3559] bg-[#060d18] px-3 text-[12.5px] text-[#e6eefb] placeholder-[#4a6387] focus:border-cyan-400 focus:outline-none"
          />
          <button
            type="submit"
            className="flex h-9 items-center gap-1.5 rounded bg-cyan-500 px-3 text-[12px] font-semibold text-[#04101f] hover:bg-cyan-400 cursor-pointer whitespace-nowrap"
          >
            <Save className="h-3.5 w-3.5" />
            Save Current
          </button>
        </form>

        <div className="max-h-64 overflow-y-auto divide-y divide-[#13233c] rounded-md border border-[#182b47] bg-[#060d18]">
          {sessions.length === 0 ? (
            <div className="py-8 text-center text-[12px] text-[#5d7699]">
              No saved sessions yet. Save your dual-chart setup, drawings, trades, and replay position.
            </div>
          ) : (
            sessions.map((s) => (
              <div key={s.id} className="flex items-center justify-between gap-2 px-3 py-2.5 hover:bg-[#0d1c31]">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-[12.5px] font-semibold text-[#e6eefb] truncate">
                      {s.name}
                    </span>
                    {activeSessionId === s.id && (
                      <span className="text-[10.5px] font-mono text-cyan-300">Active</span>
                    )}
                  </div>
                  <div className="text-[11px] font-mono text-[#6f8ab0]">
                    {s.symbol} · {s.leftTimeframe.toUpperCase()}/{s.rightTimeframe.toUpperCase()} · {s.closedTrades.length} trades · {s.drawings.length} drawings
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    onClick={() => overwriteSession(s.id)}
                    title="Overwrite with current state"
                    className="rounded border border-[#1d3559] p-1.5 text-[#8ea5c7] hover:text-cyan-200 cursor-pointer"
                  >
                    <Save className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => void loadSessionById(s.id)}
                    title="Load session"
                    className="flex items-center gap-1 rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-1 text-[11px] font-medium text-cyan-200 hover:bg-cyan-500/20 cursor-pointer"
                  >
                    <FolderOpen className="h-3 w-3" />
                    Load
                  </button>
                  <button
                    type="button"
                    onClick={() => deleteSessionById(s.id)}
                    title="Delete session"
                    className="rounded p-1.5 text-[#6f8ab0] hover:text-rose-400 cursor-pointer"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            ))
          )}
        </div>
      </div>
    </ModalShell>
  )
}

function ShortcutsModal({ onClose }: { onClose: () => void }) {
  const rows = [
    ['Space', 'Play / Pause replay'],
    ['Right Arrow', 'Step forward 1 candle on active driver pane'],
    ['Left Arrow', 'Step backward 1 candle (rewinds trades)'],
    ['Tab', 'Switch active driver pane (Left / Right)'],
    ['Escape', 'Return to Select tool / close modal'],
    ['Delete / Backspace', 'Delete selected drawing']
  ]
  return (
    <ModalShell title="Keyboard Shortcuts" onClose={onClose} width="max-w-md">
      <div className="divide-y divide-[#13233c]">
        {rows.map(([key, desc]) => (
          <div key={key} className="flex items-center justify-between py-2.5 text-[12px]">
            <span className="text-[#a8c2e6]">{desc}</span>
            <kbd className="rounded border border-[#24406b] bg-[#060d18] px-2 py-0.5 font-mono text-[11px] text-cyan-200">
              {key}
            </kbd>
          </div>
        ))}
      </div>
    </ModalShell>
  )
}
