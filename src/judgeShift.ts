// Where #JPOSSCROLL has moved the judge (`JudgeShift.cs`): the reference reading of
// `TaikoChart.judgeMoves`, which the parser leaves in time order and linked.

import type { ChartJudgeMove } from './chart.ts'
import { lessThanSumI64, subI64, time, toI64 } from './number.ts'

/** A chart writes distances for a 1280-wide screen; the lane is laid out 1920 wide. */
export const SCALE = 1920 / 1280

/** The judge's shift at a time, in design pixels (x across, y down), whole. */
export function at(moves: readonly ChartJudgeMove[], seconds: number): [number, number] {
  const now = time.ms(seconds)
  let current: ChartJudgeMove | undefined
  for (let i = moves.length - 1; i >= 0; i--) {
    if (time.ms(moves[i].time) <= now) {
      current = moves[i]
      break
    }
  }
  if (!current) return [0, 0]
  const start = time.ms(current.time)
  const duration = toI64(current.duration)
  let x = current.fromX + current.moveX
  let y = current.fromY + current.moveY
  // 64-bit whole milliseconds, as C# counts them: a move without end wraps around and is over.
  if (lessThanSumI64(now, start, duration)) {
    const progress = subI64(now, start) / duration
    x = current.fromX + progress * current.moveX
    y = current.fromY + progress * current.moveY
  }
  return [Math.trunc(x * SCALE), Math.trunc(y * SCALE)]
}

/** The farthest the judge goes across, for lane culling. */
export function maxAcross(moves: readonly ChartJudgeMove[]): number {
  let max = 0
  for (const move of moves) max = Math.max(max, Math.max(Math.abs(move.fromX), Math.abs(move.fromX + move.moveX)) * SCALE)
  return Math.ceil(max)
}
