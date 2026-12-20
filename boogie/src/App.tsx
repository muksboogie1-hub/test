import { useEffect, useRef, useState, type PointerEvent } from 'react'
import { TopBar } from '@/src/components/TopBar'
import { DrawingToolbar } from '@/src/components/DrawingToolbar'
import { ChartPane } from '@/src/components/ChartPane'
import { ReplayBar } from '@/src/components/ReplayBar'
import { OrderTicket } from '@/src/components/OrderTicket'
import { TradePanel } from '@/src/components/TradePanel'
import { Modals } from '@/src/components/Modals'
import { useTerminalStore } from '@/src/store/useTerminalStore'

export default function App() {
  const [splitPercent, setSplitPercent] = useState(50)
  const [panelHeight, setPanelHeight] = useState(176)
  const dragRef = useRef<'split' | 'panel' | null>(null)
  const workspaceRef = useRef<HTMLDivElement>(null)
  const mainRef = useRef<HTMLElement>(null)
  const {
    layout,
    driverPane,
    orderTicketOpen,
    init
  } = useTerminalStore()

  useEffect(() => {
    void init()
  }, [init])

  // Global keyboard shortcuts for fast replay & drawing workflow
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null
      const inInput =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable)

      const s = useTerminalStore.getState()

      if (e.key === 'Escape') {
        if (s.activeModal) {
          s.setActiveModal(null)
        } else {
          s.setDrawTool('select')
          s.selectDrawing(null)
        }
        return
      }

      if (inInput || s.activeModal) return

      if (e.code === 'Space') {
        e.preventDefault()
        s.togglePlay()
      } else if (e.key === 'ArrowRight') {
        e.preventDefault()
        s.stepForward()
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault()
        s.stepBackward()
      } else if (e.key === 'Tab') {
        e.preventDefault()
        s.setDriverPane(s.driverPane === 'left' ? 'right' : 'left')
      } else if ((e.key === 'Delete' || e.key === 'Backspace') && s.selectedDrawingId) {
        e.preventDefault()
        s.deleteDrawing(s.selectedDrawingId)
      }
    }

    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [])

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    if (dragRef.current === 'split' && workspaceRef.current) {
      const r = workspaceRef.current.getBoundingClientRect()
      const value = layout === 'split-h' ? ((e.clientY - r.top) / r.height) * 100 : ((e.clientX - r.left) / r.width) * 100
      setSplitPercent(Math.max(20, Math.min(80, value)))
    } else if (dragRef.current === 'panel' && mainRef.current) {
      const r = mainRef.current.getBoundingClientRect()
      setPanelHeight(Math.max(90, Math.min(r.height * 0.55, r.bottom - e.clientY)))
    }
  }
  const stopDrag = () => { dragRef.current = null }

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-[#060d18] text-[#e6eefb]">
      <TopBar />

      <div className="flex flex-1 min-h-0 overflow-hidden">
        <DrawingToolbar />

        <main ref={mainRef} className="flex flex-1 min-w-0 min-h-0 flex-col overflow-hidden">
          {/* Dual Synchronized Chart Workspace */}
          <div
            ref={workspaceRef}
            onPointerMove={onPointerMove}
            onPointerUp={stopDrag}
            onPointerCancel={stopDrag}
            className={`flex flex-1 min-h-0 min-w-0 overflow-hidden ${
              layout === 'split-h' ? 'flex-col' : 'flex-row'
            }`}
          >
            {layout === 'single' ? (
              <ChartPane pane={driverPane} />
            ) : (
              <>
                <div style={layout === 'split-h' ? { height: `${splitPercent}%` } : { width: `${splitPercent}%` }} className="min-w-0 min-h-0 shrink-0 overflow-hidden">
                  <ChartPane pane="left" />
                </div>
                <div
                  role="separator"
                  aria-label="Resize chart panes"
                  onPointerDown={(e) => { dragRef.current = 'split'; e.currentTarget.setPointerCapture(e.pointerId) }}
                  className={layout === 'split-h' ? 'h-1 w-full shrink-0 cursor-row-resize bg-[#1b3555] hover:bg-cyan-500' : 'w-1 h-full shrink-0 cursor-col-resize bg-[#1b3555] hover:bg-cyan-500'}
                />
                <div style={layout === 'split-h' ? { height: `${100 - splitPercent}%` } : { width: `${100 - splitPercent}%` }} className="min-w-0 min-h-0 flex-1 overflow-hidden">
                  <ChartPane pane="right" />
                </div>
              </>
            )}
          </div>

          <ReplayBar />
          <div
            role="separator"
            aria-label="Resize positions panel"
            onPointerDown={(e) => { dragRef.current = 'panel'; e.currentTarget.setPointerCapture(e.pointerId) }}
            onPointerMove={onPointerMove}
            onPointerUp={stopDrag}
            className="h-1 shrink-0 cursor-row-resize bg-[#1b3555] hover:bg-cyan-500"
          />
          <TradePanel height={panelHeight} />
        </main>

        {orderTicketOpen && <OrderTicket />}
      </div>

      <Modals />
    </div>
  )
}
