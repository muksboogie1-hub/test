import { useEffect, useRef, useState } from 'react'
import {
  BarChart3,
  ChevronDown,
  Columns2,
  FolderOpen,
  Keyboard,
  Rows2,
  Search,
  Square,
  Trash2,
  Upload,
  SlidersHorizontal
} from 'lucide-react'
import { SYMBOLS } from '@/src/shared/symbols'
import { CHART_TYPES, type ChartType } from '@/src/lib/chart/chartTypes'
import { CHART_TIMEZONES, sessionUtcOffsetLabel } from '@/src/lib/chartTimezone'
import { INDICATORS } from '@/src/lib/indicators'
import {
  PAIR_PRESETS,
  getSymbolConfig,
  useTerminalStore
} from '@/src/store/useTerminalStore'

export function TopBar() {
  const {
    symbol,
    dataSource,
    activeImportMeta,
    importedDatasets,
    layout,
    leftTimeframe,
    rightTimeframe,
    chartType,
    timezone,
    showVolume,
    activeIndicators,
    mode,
    orderTicketOpen,
    setSymbol,
    setLayout,
    applyTimeframePreset,
    setChartType,
    setTimezone,
    toggleVolume,
    toggleIndicator,
    setMode,
    setOrderTicketOpen,
    setActiveModal,
    loadImportedDataset,
    deleteImportedDataset
  } = useTerminalStore()

  const [symbolOpen, setSymbolOpen] = useState(false)
  const [symbolSearch, setSymbolSearch] = useState('')
  const [chartMenuOpen, setChartMenuOpen] = useState(false)
  const [indOpen, setIndOpen] = useState(false)
  const [tzOpen, setTzOpen] = useState(false)

  const symbolRef = useRef<HTMLDivElement>(null)
  const chartMenuRef = useRef<HTMLDivElement>(null)
  const indRef = useRef<HTMLDivElement>(null)
  const tzRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (symbolRef.current && !symbolRef.current.contains(target)) setSymbolOpen(false)
      if (chartMenuRef.current && !chartMenuRef.current.contains(target)) setChartMenuOpen(false)
      if (indRef.current && !indRef.current.contains(target)) setIndOpen(false)
      if (tzRef.current && !tzRef.current.contains(target)) setTzOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    return () => window.removeEventListener('mousedown', onDown)
  }, [])

  const symCfg = getSymbolConfig(symbol)
  const displaySymbol =
    dataSource === 'imported' && activeImportMeta ? activeImportMeta.symbol : symCfg.label

  const filteredSymbols = SYMBOLS.filter(
    (s) =>
      s.label.toLowerCase().includes(symbolSearch.toLowerCase()) ||
      s.binanceSymbol.toLowerCase().includes(symbolSearch.toLowerCase())
  )

  const filteredImports = importedDatasets.filter(
    (d) =>
      d.symbol.toLowerCase().includes(symbolSearch.toLowerCase()) ||
      (d.originalFileName ?? '').toLowerCase().includes(symbolSearch.toLowerCase())
  )

  const activePreset = PAIR_PRESETS.find(
    (p) => p.left === leftTimeframe && p.right === rightTimeframe && layout !== 'single'
  )

  return (
    <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-[#182b47] bg-[#091322] px-3 select-none">
      {/* Left Zone: Brand + Symbol Picker */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex h-7 w-7 items-center justify-center rounded-md bg-cyan-500/15 border border-cyan-400/35 text-cyan-300">
            <svg viewBox="0 0 24 24" className="h-4 w-4" fill="none" stroke="currentColor" strokeWidth="2.1">
              <path d="M5 7v10M5 5v2M5 17v2" strokeLinecap="round" />
              <rect x="3.5" y="7" width="3" height="10" rx="0.6" fill="currentColor" fillOpacity="0.25" />
              <path d="M12 5v14" strokeLinecap="round" />
              <rect x="10.5" y="8" width="3" height="7" rx="0.6" fill="currentColor" />
              <path d="M17.5 8l4 4-4 4V8z" fill="currentColor" stroke="none" />
            </svg>
          </div>
          <div className="flex items-baseline gap-2 whitespace-nowrap shrink-0">
            <span className="text-[14px] font-semibold tracking-tight text-[#edf4ff]">
              Boogie Replay
            </span>
            <span className="hidden xl:inline text-[11px] font-normal text-[#6f8ab0]">
              Built by Boogie
            </span>
          </div>
        </div>

        <div className="h-5 w-px bg-[#182b47] shrink-0" />

        {/* Symbol Selector */}
        <div className="relative" ref={symbolRef}>
          <button
            type="button"
            onClick={() => setSymbolOpen((o) => !o)}
            className="flex h-8 items-center gap-2 rounded-md border border-[#1d3559] bg-[#0d1c31] px-2.5 text-[12.5px] font-semibold text-[#e6eefb] hover:border-cyan-400/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span className="font-mono tracking-wide">{displaySymbol}</span>
            <span className="text-[10.5px] font-normal text-cyan-300/80">
              {dataSource === 'imported' ? 'CSV' : 'Spot'}
            </span>
            <ChevronDown className="h-3.5 w-3.5 text-[#7592b8]" />
          </button>

          {symbolOpen && (
            <div className="absolute left-0 top-9 z-50 w-72 rounded-md border border-[#213b61] bg-[#0b1628] shadow-2xl shadow-black/60 overflow-hidden">
              <div className="flex items-center gap-2 border-b border-[#182b47] px-2.5 py-2">
                <Search className="h-3.5 w-3.5 text-[#6f8ab0]" />
                <input
                  type="text"
                  autoFocus
                  value={symbolSearch}
                  onChange={(e) => setSymbolSearch(e.target.value)}
                  placeholder="Search pairs or CSV datasets..."
                  className="w-full bg-transparent text-[12px] text-[#e6eefb] placeholder-[#526d91] focus:outline-none"
                />
              </div>

              <div className="max-h-72 overflow-y-auto py-1">
                {filteredImports.length > 0 && (
                  <div className="mb-1 border-b border-[#182b47] pb-1">
                    <div className="px-3 py-1 text-[10.5px] font-medium text-cyan-300/80">
                      Imported datasets
                    </div>
                    {filteredImports.map((ds) => (
                      <div
                        key={ds.id}
                        className="flex items-center justify-between px-3 py-1.5 hover:bg-[#13253f] transition-colors"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            void loadImportedDataset(ds.id)
                            setSymbolOpen(false)
                            setSymbolSearch('')
                          }}
                          className="flex flex-1 flex-col text-left cursor-pointer min-w-0"
                        >
                          <span className="font-mono text-[12px] font-semibold text-[#e6eefb] truncate">
                            {ds.symbol}
                          </span>
                          <span className="text-[10.5px] text-[#6f8ab0] truncate">
                            {ds.originalFileName || 'CSV dataset'} · {ds.candleCount?.toLocaleString() ?? '—'} 1m bars
                          </span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void deleteImportedDataset(ds.id)}
                          title="Delete dataset"
                          className="ml-2 p-1 text-[#6f8ab0] hover:text-rose-400 cursor-pointer"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                )}

                <div className="px-3 py-1 text-[10.5px] font-medium text-[#6f8ab0]">
                  Crypto markets (Binance historical)
                </div>
                {filteredSymbols.map((s) => {
                  const isActive = dataSource === 'binance' && symbol === s.binanceSymbol
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => {
                        void setSymbol(s.binanceSymbol)
                        setSymbolOpen(false)
                        setSymbolSearch('')
                      }}
                      className={`flex w-full items-center justify-between px-3 py-1.5 text-left text-[12px] transition-colors cursor-pointer ${
                        isActive
                          ? 'bg-cyan-500/15 text-cyan-200 font-semibold'
                          : 'text-[#c9d9f0] hover:bg-[#13253f]'
                      }`}
                    >
                      <span className="font-mono">{s.label}</span>
                      <span className="text-[10.5px] text-[#6f8ab0]">{s.binanceSymbol}</span>
                    </button>
                  )
                })}
                {filteredSymbols.length === 0 && filteredImports.length === 0 && (
                  <div className="px-3 py-4 text-center text-[12px] text-[#6f8ab0]">
                    No matching symbols
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Dual-Timeframe Quick Presets */}
        <div className="hidden lg:flex items-center gap-0.5 rounded-md border border-[#182b47] bg-[#060d18] p-0.5 shrink-0">
          {PAIR_PRESETS.map((preset) => {
            const active = activePreset?.label === preset.label
            return (
              <button
                key={preset.label}
                type="button"
                onClick={() => void applyTimeframePreset(preset.left, preset.right)}
                className={`h-7 rounded px-2 text-[11px] font-mono font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  active
                    ? 'bg-cyan-500/20 text-cyan-200'
                    : 'text-[#7e98bc] hover:text-[#dbe8fb] hover:bg-[#101f36]'
                }`}
              >
                {preset.label}
              </button>
            )
          })}
        </div>
      </div>

      {/* Center Zone: Layout, Chart Type, Indicators, Timezone */}
      <div className="flex items-center gap-1.5 shrink-0">
        {/* Layout Switcher */}
        <div className="flex items-center gap-0.5 rounded-md border border-[#182b47] bg-[#060d18] p-0.5">
          <button
            type="button"
            title="Side-by-side dual charts"
            onClick={() => setLayout('split-v')}
            className={`flex h-7 w-7 items-center justify-center rounded transition-colors cursor-pointer ${
              layout === 'split-v'
                ? 'bg-cyan-500/20 text-cyan-300'
                : 'text-[#7e98bc] hover:text-[#dbe8fb]'
            }`}
          >
            <Columns2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Stacked dual charts"
            onClick={() => setLayout('split-h')}
            className={`flex h-7 w-7 items-center justify-center rounded transition-colors cursor-pointer ${
              layout === 'split-h'
                ? 'bg-cyan-500/20 text-cyan-300'
                : 'text-[#7e98bc] hover:text-[#dbe8fb]'
            }`}
          >
            <Rows2 className="h-3.5 w-3.5" />
          </button>
          <button
            type="button"
            title="Single chart view"
            onClick={() => setLayout('single')}
            className={`flex h-7 w-7 items-center justify-center rounded transition-colors cursor-pointer ${
              layout === 'single'
                ? 'bg-cyan-500/20 text-cyan-300'
                : 'text-[#7e98bc] hover:text-[#dbe8fb]'
            }`}
          >
            <Square className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Chart Type */}
        <div className="relative" ref={chartMenuRef}>
          <button
            type="button"
            onClick={() => setChartMenuOpen((o) => !o)}
            className="flex h-8 items-center gap-1.5 rounded-md border border-[#182b47] bg-[#0d1c31] px-2.5 text-[11.5px] font-medium text-[#c9d9f0] hover:border-cyan-400/40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{CHART_TYPES.find((c) => c.id === chartType)?.label ?? 'Candlestick'}</span>
            <ChevronDown className="h-3 w-3 text-[#6f8ab0]" />
          </button>
          {chartMenuOpen && (
            <div className="absolute right-0 top-9 z-50 w-40 rounded-md border border-[#213b61] bg-[#0b1628] py-1 shadow-2xl shadow-black/60">
              {CHART_TYPES.map((ct) => (
                <button
                  key={ct.id}
                  type="button"
                  onClick={() => {
                    setChartType(ct.id as ChartType)
                    setChartMenuOpen(false)
                  }}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-[12px] cursor-pointer ${
                    chartType === ct.id
                      ? 'bg-cyan-500/15 text-cyan-200 font-medium'
                      : 'text-[#c9d9f0] hover:bg-[#13253f]'
                  }`}
                >
                  <span>{ct.label}</span>
                </button>
              ))}
              <div className="my-1 border-t border-[#182b47]" />
              <button
                type="button"
                onClick={() => {
                  toggleVolume()
                  setChartMenuOpen(false)
                }}
                className="flex w-full items-center justify-between px-3 py-1.5 text-[12px] text-[#c9d9f0] hover:bg-[#13253f] cursor-pointer"
              >
                <span>Volume</span>
                <span className={showVolume ? 'text-cyan-300 font-mono text-[11px]' : 'text-[#5d7699] font-mono text-[11px]'}>
                  {showVolume ? 'ON' : 'OFF'}
                </span>
              </button>
            </div>
          )}
        </div>

        {/* Indicators */}
        <div className="relative" ref={indRef}>
          <button
            type="button"
            onClick={() => setIndOpen((o) => !o)}
            className={`flex h-8 items-center gap-1.5 rounded-md border px-2.5 text-[11.5px] font-medium whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
              activeIndicators.length > 0
                ? 'border-cyan-500/40 bg-cyan-500/10 text-cyan-200'
                : 'border-[#182b47] bg-[#0d1c31] text-[#c9d9f0] hover:border-cyan-400/40'
            }`}
          >
            <SlidersHorizontal className="h-3.5 w-3.5" />
            <span>Indicators</span>
            {activeIndicators.length > 0 && (
              <span className="font-mono text-[10.5px] text-cyan-300">
                {activeIndicators.length}
              </span>
            )}
          </button>
          {indOpen && (
            <div className="absolute right-0 top-9 z-50 w-72 rounded-md border border-[#213b61] bg-[#0b1628] py-1 shadow-2xl shadow-black/60">
              <div className="px-3 py-1.5 text-[11px] font-medium text-[#6f8ab0] border-b border-[#182b47]">
                Calculated from visible candles only
              </div>
              {INDICATORS.map((ind) => {
                const active = activeIndicators.includes(ind.id)
                return (
                  <button
                    key={ind.id}
                    type="button"
                    onClick={() => toggleIndicator(ind.id)}
                    className={`flex w-full items-center justify-between px-3 py-2 text-left text-[12px] transition-colors cursor-pointer ${
                      active
                        ? 'bg-cyan-500/15 text-[#edf4ff]'
                        : 'text-[#c9d9f0] hover:bg-[#13253f]'
                    }`}
                  >
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="h-2.5 w-2.5 rounded-sm shrink-0"
                        style={{ backgroundColor: ind.color }}
                      />
                      <span className="truncate">{ind.shortLabel}</span>
                    </div>
                    <span className="font-mono text-[10.5px] text-cyan-300 shrink-0 ml-2">
                      {active ? 'ON' : 'OFF'}
                    </span>
                  </button>
                )
              })}
            </div>
          )}
        </div>

        {/* Timezone */}
        <div className="relative hidden md:block" ref={tzRef}>
          <button
            type="button"
            onClick={() => setTzOpen((o) => !o)}
            className="flex h-8 items-center gap-1 rounded-md border border-[#182b47] bg-[#0d1c31] px-2 text-[11px] font-mono text-[#9ab2d4] hover:border-cyan-400/40 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <span>{sessionUtcOffsetLabel(timezone)}</span>
          </button>
          {tzOpen && (
            <div className="absolute right-0 top-9 z-50 w-56 max-h-64 overflow-y-auto rounded-md border border-[#213b61] bg-[#0b1628] py-1 shadow-2xl shadow-black/60">
              {CHART_TIMEZONES.slice(0, 40).map((tz) => (
                <button
                  key={tz.id}
                  type="button"
                  onClick={() => {
                    setTimezone(tz.id)
                    setTzOpen(false)
                  }}
                  className={`flex w-full items-center justify-between px-3 py-1.5 text-[11.5px] cursor-pointer ${
                    timezone === tz.id
                      ? 'bg-cyan-500/15 text-cyan-200 font-medium'
                      : 'text-[#c9d9f0] hover:bg-[#13253f]'
                  }`}
                >
                  <span className="truncate">{tz.city}</span>
                  <span className="font-mono text-[10px] text-[#6f8ab0] ml-2">
                    {sessionUtcOffsetLabel(tz.id)}
                  </span>
                </button>
              ))}
            </div>
          )}
        </div>
      </div>

      {/* Right Zone: Mode + Tools + Ticket Toggle */}
      <div className="flex items-center gap-1.5 shrink-0">
        <div className="flex items-center rounded-md border border-[#182b47] bg-[#060d18] p-0.5">
          <button
            type="button"
            onClick={() => setMode('replay')}
            className={`h-7 rounded px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'replay'
                ? 'bg-cyan-500 text-[#04101f]'
                : 'text-[#7e98bc] hover:text-[#e6eefb]'
            }`}
          >
            Replay
          </button>
          <button
            type="button"
            onClick={() => setMode('live')}
            className={`h-7 rounded px-2.5 text-[11px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              mode === 'live'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'text-[#7e98bc] hover:text-[#e6eefb]'
            }`}
          >
            Live
          </button>
        </div>

        <button
          type="button"
          onClick={() => setActiveModal('import')}
          title="Import CSV historical data"
          className="flex h-8 items-center gap-1.5 rounded-md border border-[#182b47] bg-[#0d1c31] px-2 text-[11.5px] font-medium text-[#c9d9f0] hover:border-cyan-400/40 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Upload className="h-3.5 w-3.5 text-cyan-300" />
          <span className="hidden sm:inline">Import</span>
        </button>

        <button
          type="button"
          onClick={() => setActiveModal('sessions')}
          title="Saved replay sessions"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#182b47] bg-[#0d1c31] text-[#a5bddf] hover:border-cyan-400/40 hover:text-cyan-200 cursor-pointer"
        >
          <FolderOpen className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setActiveModal('report')}
          title="Performance report"
          className="flex h-8 w-8 items-center justify-center rounded-md border border-[#182b47] bg-[#0d1c31] text-[#a5bddf] hover:border-cyan-400/40 hover:text-cyan-200 cursor-pointer"
        >
          <BarChart3 className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setActiveModal('shortcuts')}
          title="Keyboard shortcuts"
          className="hidden sm:flex h-8 w-8 items-center justify-center rounded-md border border-[#182b47] bg-[#0d1c31] text-[#a5bddf] hover:border-cyan-400/40 hover:text-cyan-200 cursor-pointer"
        >
          <Keyboard className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={() => setOrderTicketOpen(!orderTicketOpen)}
          className={`flex h-8 items-center rounded-md border px-2.5 text-[11.5px] font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
            orderTicketOpen
              ? 'border-cyan-400/50 bg-cyan-500/15 text-cyan-200'
              : 'border-[#182b47] bg-[#0d1c31] text-[#c9d9f0] hover:border-cyan-400/40'
          }`}
        >
          Trade
        </button>
      </div>
    </header>
  )
}
