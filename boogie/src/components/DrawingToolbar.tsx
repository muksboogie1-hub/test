import {
  ArrowDownRight,
  ArrowUpRight,
  Eraser,
  Minus,
  MousePointer2,
  Sliders,
  Square,
  Trash2,
  TrendingUp
} from 'lucide-react'
import type { DrawTool } from '@/src/lib/chart/drawingGeometry'
import { useTerminalStore } from '@/src/store/useTerminalStore'

const TOOLS: Array<{ id: DrawTool; label: string; icon: typeof MousePointer2 }> = [
  { id: 'select', label: 'Select / Pan', icon: MousePointer2 },
  { id: 'hline', label: 'Horizontal Line', icon: Minus },
  { id: 'trendline', label: 'Trendline', icon: TrendingUp },
  { id: 'fib', label: 'Fib Retracement', icon: Sliders },
  { id: 'rect', label: 'Zone / Rectangle', icon: Square },
  { id: 'long', label: 'Long Position (R:R)', icon: ArrowUpRight },
  { id: 'short', label: 'Short Position (R:R)', icon: ArrowDownRight }
]

export function DrawingToolbar() {
  const {
    drawTool,
    drawings,
    selectedDrawingId,
    setDrawTool,
    deleteDrawing,
    clearDrawings
  } = useTerminalStore()

  return (
    <aside className="flex w-10 shrink-0 flex-col items-center justify-between border-r border-[#182b47] bg-[#08111f] py-2 select-none">
      <div className="flex flex-col items-center gap-1">
        {TOOLS.map((tool) => {
          const Icon = tool.icon
          const active = drawTool === tool.id
          return (
            <button
              key={tool.id}
              type="button"
              title={tool.label}
              onClick={() => setDrawTool(tool.id)}
              className={`flex h-7 w-7 items-center justify-center rounded transition-colors cursor-pointer ${
                active
                  ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-400/45'
                  : 'text-[#6f8ab0] border border-transparent hover:bg-[#101f36] hover:text-[#e6eefb]'
              }`}
            >
              <Icon className="h-3.5 w-3.5" />
            </button>
          )
        })}
      </div>

      <div className="flex flex-col items-center gap-1 border-t border-[#182b47] pt-2">
        <button
          type="button"
          disabled={!selectedDrawingId}
          title="Delete selected drawing"
          onClick={() => {
            if (selectedDrawingId) deleteDrawing(selectedDrawingId)
          }}
          className="flex h-7 w-7 items-center justify-center rounded text-[#6f8ab0] hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          disabled={drawings.length === 0}
          title="Clear all drawings"
          onClick={clearDrawings}
          className="flex h-7 w-7 items-center justify-center rounded text-[#6f8ab0] hover:bg-rose-500/15 hover:text-rose-300 disabled:opacity-30 disabled:cursor-not-allowed cursor-pointer"
        >
          <Eraser className="h-3.5 w-3.5" />
        </button>
      </div>
    </aside>
  )
}
