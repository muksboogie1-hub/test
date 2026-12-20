import { useEffect } from 'react'
import {
  CalendarClock,
  Pause,
  Play,
  RotateCcw,
  Shuffle,
  SkipBack,
  SkipForward
} from 'lucide-react'
import { formatSessionCandleTime } from '@/src/lib/chartTimezone'
import { findIndexAtOrBefore } from '@/src/shared/candleUtils'
import { TIMEFRAMES, alignTimeToInterval } from '@/src/shared/timeframes'
import {
  REPLAY_SPEEDS,
  WORKSPACE_TIMEFRAMES,
  useTerminalStore
} from '@/src/store/useTerminalStore'

export function ReplayBar() {
  const {
    mode,
    isPlaying,
    speed,
    driverPane,
    leftTimeframe,
    rightTimeframe,
    replayHorizonSec,
    seriesByTf,
    timezone,
    loading,
    togglePlay,
    pause,
    setSpeed,
    stepForward,
    stepBackward,
    resetReplay,
    jumpToRandomDate,
    setActiveModal
  } = useTerminalStore()

  // Playback timer loop
  useEffect(() => {
    if (!isPlaying || mode !== 'replay') return
    const ms = Math.max(80, Math.round(650 / speed))
    const timer = window.setInterval(() => {
      useTerminalStore.getState().stepForward()
    }, ms)
    return () => window.clearInterval(timer)
  }, [isPlaying, mode, speed])

  const driverTf = driverPane === 'left' ? leftTimeframe : rightTimeframe
  const driverMeta = WORKSPACE_TIMEFRAMES.find((t) => t.id === driverTf)
  const driverSeries = seriesByTf[driverTf] ?? []
  const stepSec = TIMEFRAMES[driverTf]?.seconds ?? 900
  const currentIdx =
    mode === 'replay' && replayHorizonSec != null && driverSeries.length
      ? Math.max(0, findIndexAtOrBefore(driverSeries, alignTimeToInterval(replayHorizonSec, stepSec)))
      : driverSeries.length - 1
  const total = Math.max(1, driverSeries.length)
  const progressPct = Math.min(100, Math.max(0, ((currentIdx + 1) / total) * 100))

  return (
    <div className="flex h-11 shrink-0 items-center justify-between gap-3 border-t border-[#182b47] bg-[#0b1628] px-3 select-none">
      {/* Left: Driver indicator & horizon timestamp */}
      <div className="flex items-center gap-3 min-w-0">
        <div className="flex items-center gap-2 text-[11.5px] whitespace-nowrap shrink-0">
          <span className="text-[#6f8ab0]">Driver</span>
          <span className="font-mono font-semibold text-cyan-300">
            {driverMeta?.shortLabel ?? driverTf.toUpperCase()}
          </span>
        </div>
        <span className="h-4 w-px bg-[#182b47] shrink-0" />
        <div className="font-mono text-[11.5px] tabular-nums text-[#d6e4f7] whitespace-nowrap truncate">
          {mode === 'live'
            ? 'Live feed (latest candle)'
            : replayHorizonSec != null
              ? formatSessionCandleTime(replayHorizonSec, timezone, { seconds: false, offset: true })
              : 'Loading...'}
        </div>
      </div>

      {/* Center: Playback controls */}
      <div className="flex items-center gap-1.5 shrink-0">
        <button
          type="button"
          onClick={stepBackward}
          disabled={mode !== 'replay' || currentIdx <= 0 || loading}
          title="Step backward (Left Arrow)"
          className="flex h-7 w-7 items-center justify-center rounded border border-[#1d3559] bg-[#0f1f37] text-[#c9d9f0] hover:border-cyan-400/50 hover:text-cyan-200 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <SkipBack className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={togglePlay}
          disabled={loading || driverSeries.length === 0}
          title={isPlaying ? 'Pause (Space)' : 'Play replay (Space)'}
          className="flex h-7 items-center gap-1.5 rounded bg-cyan-500 px-3 text-[11.5px] font-semibold text-[#04101f] hover:bg-cyan-400 transition-colors disabled:opacity-40 cursor-pointer"
        >
          {isPlaying ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
          <span>{isPlaying ? 'Pause' : 'Play'}</span>
        </button>

        <button
          type="button"
          onClick={stepForward}
          disabled={mode !== 'replay' || currentIdx >= driverSeries.length - 1 || loading}
          title="Step forward (Right Arrow)"
          className="flex h-7 w-7 items-center justify-center rounded border border-[#1d3559] bg-[#0f1f37] text-[#c9d9f0] hover:border-cyan-400/50 hover:text-cyan-200 disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer"
        >
          <SkipForward className="h-3.5 w-3.5" />
        </button>

        <div className="mx-1 h-4 w-px bg-[#182b47]" />

        <div className="flex items-center rounded border border-[#182b47] bg-[#060d18] p-0.5">
          {REPLAY_SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              onClick={() => setSpeed(s)}
              className={`h-6 rounded px-1.5 font-mono text-[10.5px] font-medium transition-colors cursor-pointer ${
                speed === s
                  ? 'bg-cyan-500/20 text-cyan-200'
                  : 'text-[#6f8ab0] hover:text-[#d6e4f7]'
              }`}
            >
              {s}x
            </button>
          ))}
        </div>

        <div className="mx-1 hidden md:block h-4 w-px bg-[#182b47]" />

        <button
          type="button"
          onClick={() => {
            pause()
            setActiveModal('jump')
          }}
          title="Jump to specific date"
          className="hidden sm:flex h-7 items-center gap-1 rounded border border-[#1d3559] bg-[#0f1f37] px-2 text-[11px] font-medium text-[#c9d9f0] hover:border-cyan-400/50 hover:text-cyan-200 cursor-pointer"
        >
          <CalendarClock className="h-3.5 w-3.5 text-cyan-300" />
          <span>Jump</span>
        </button>

        <button
          type="button"
          onClick={() => void jumpToRandomDate()}
          disabled={loading}
          title="Jump to random historical session"
          className="hidden md:flex h-7 w-7 items-center justify-center rounded border border-[#1d3559] bg-[#0f1f37] text-[#c9d9f0] hover:border-cyan-400/50 hover:text-cyan-200 disabled:opacity-40 cursor-pointer"
        >
          <Shuffle className="h-3.5 w-3.5" />
        </button>

        <button
          type="button"
          onClick={resetReplay}
          disabled={mode !== 'replay'}
          title="Reset to start of replay"
          className="flex h-7 w-7 items-center justify-center rounded border border-[#1d3559] bg-[#0f1f37] text-[#c9d9f0] hover:border-cyan-400/50 hover:text-cyan-200 disabled:opacity-35 cursor-pointer"
        >
          <RotateCcw className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Right: Bar progress */}
      <div className="hidden lg:flex items-center gap-2.5 w-44 shrink-0">
        <div className="h-1.5 flex-1 rounded-full bg-[#152845] overflow-hidden">
          <div
            className="h-full bg-cyan-400 transition-transform duration-150 origin-left"
            style={{ transform: `scaleX(${progressPct / 100})` }}
          />
        </div>
        <span className="font-mono text-[10.5px] tabular-nums text-[#7e98bc] whitespace-nowrap">
          {currentIdx + 1}/{driverSeries.length || 0}
        </span>
      </div>
    </div>
  )
}
