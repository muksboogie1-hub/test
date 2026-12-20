import test from 'node:test'
import assert from 'node:assert/strict'
import {
  applyEntrySpread,
  applyExitSpread,
  calculateRiskMetrics,
  computeAccountStats,
  computePartialCloseLots,
  pnlWithCosts,
  type AccountConfig,
  type JournalTrade
} from './riskMath'
import type { ContractSpec } from './csvImporter'
import { tradesToCsv } from './paperTrade'

const SPEC: ContractSpec = {
  contractSize: 1,
  tickSize: 0.01,
  tickValue: 0.01,
  precision: 2,
  spreadPrice: 0.4,
  commissionPerLot: 2
}

const ACCOUNT: AccountConfig = {
  startingBalance: 1000,
  currency: 'USD',
  riskMode: 'percent',
  riskValue: 2,
  sizeMode: 'auto',
  fixedSize: 1,
  leverage: null
}

test('spread applies adversely on both entry and exit', () => {
  assert.equal(applyEntrySpread('long', 100, SPEC), 100.2)
  assert.equal(applyExitSpread('long', 100, SPEC), 99.8)
  assert.equal(applyEntrySpread('short', 100, SPEC), 99.8)
  assert.equal(applyExitSpread('short', 100, SPEC), 100.2)
})

test('pnlWithCosts deducts round-turn commission accurately', () => {
  const res = pnlWithCosts('long', 100, 110, 2, SPEC)
  assert.equal(res.grossPnl, 20)
  assert.equal(res.commission, 4)
  assert.equal(res.netPnl, 16)
})

test('computePartialCloseLots rounds down without over-closing', () => {
  assert.equal(computePartialCloseLots(2, 0.5), 1)
  assert.equal(computePartialCloseLots(2, 0.25), 0.5)
  assert.equal(computePartialCloseLots(1, 0.75), 0.75)
  assert.equal(computePartialCloseLots(1, 1), 1)
})

test('calculateRiskMetrics includes commission in est loss and profit', () => {
  const calc = calculateRiskMetrics({
    accountBalance: 1000,
    account: ACCOUNT,
    spec: SPEC,
    side: 'long',
    entryPrice: 100,
    stopLoss: 90,
    takeProfit: 120
  })
  // Risk budget = $20, stop distance = 10, $1 per 1.0 price move => 2 lots
  assert.equal(calc.positionSize, 2)
  assert.equal(calc.estimatedCommission, 4)
  assert.equal(calc.estimatedLoss, 24) // 20 + 4 fee
  assert.equal(calc.estimatedProfit, 36) // 40 - 4 fee
})

test('computeAccountStats calculates profit factor, expectancy, R, sides, and time buckets', () => {
  const trades: JournalTrade[] = [
    {
      id: 't1',
      side: 'long',
      entryPrice: 100,
      entryTime: Date.UTC(2025, 0, 6, 10, 0) / 1000, // Mon 10:00
      exitPrice: 120,
      exitTime: Date.UTC(2025, 0, 6, 12, 0) / 1000,
      lots: 1,
      pnl: 20,
      commission: 2,
      initialRiskCash: 10,
      exitReason: 'tp',
      takeProfit: 120,
      stopLoss: 90,
      tag: 'BOS',
      note: 'Clean break'
    },
    {
      id: 't2',
      side: 'short',
      entryPrice: 110,
      entryTime: Date.UTC(2025, 0, 7, 14, 0) / 1000, // Tue 14:00
      exitPrice: 120,
      exitTime: Date.UTC(2025, 0, 7, 15, 0) / 1000,
      lots: 1,
      pnl: -10,
      commission: 2,
      initialRiskCash: 10,
      exitReason: 'sl',
      takeProfit: 90,
      stopLoss: 120,
      tag: 'FVG'
    }
  ]

  const stats = computeAccountStats(1000, trades, [], 110, SPEC)
  assert.equal(stats.totalTrades, 2)
  assert.equal(stats.totalPnl, 10)
  assert.equal(stats.totalCommission, 4)
  assert.equal(stats.profitFactor, 2)
  assert.equal(stats.expectancyCash, 5)
  assert.equal(stats.expectancyR, 0.5)
  assert.equal(stats.avgWin, 20)
  assert.equal(stats.avgLoss, 10)
  assert.equal(stats.avgPayoffRatio, 2)
  assert.equal(stats.longStats.trades, 1)
  assert.equal(stats.shortStats.trades, 1)
  assert.equal(stats.dayBreakdown.length, 2)
  assert.equal(stats.hourBreakdown.length, 2)
  assert.equal(stats.drawdownCurve.length, 3)

  const csv = tradesToCsv(trades)
  assert.ok(csv.includes('commission'))
  assert.ok(csv.includes('tag'))
  assert.ok(csv.includes('BOS'))
  assert.ok(csv.includes('Clean break'))
})
