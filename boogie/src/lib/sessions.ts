import type { Drawing } from '@/src/lib/chart/drawingGeometry'
import type {
  ClosedTrade,
  HistoricOrder,
  PendingOrder,
  Position
} from '@/src/lib/paperTrade'

export type SavedSession = {
  id: string
  name: string
  symbol: string
  leftTimeframe: string
  rightTimeframe: string
  driverPane: 'left' | 'right'
  mode: 'live' | 'replay'
  replayHorizonSec: number | null
  speed: number
  dataSource: 'binance' | 'imported'
  importId: string | null
  drawings: Drawing[]
  positions: Position[]
  pendingOrders: PendingOrder[]
  closedTrades: ClosedTrade[]
  orderHistory: HistoricOrder[]
  activeIndicators: string[]
  createdAt: number
  updatedAt: number
}

const STORAGE_KEY = 'boogie-replay:sessions:v1'

export function loadSavedSessions(): SavedSession[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(
      (s): s is SavedSession => Boolean(s && typeof s.id === 'string' && typeof s.name === 'string')
    )
  } catch {
    return []
  }
}

export function persistSavedSessions(sessions: SavedSession[]): void {
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions))
  } catch {
    // Ignore storage quota errors
  }
}
