// The lane background's opacity at a time (`LaneAlpha.cs`): the reference reading of
// `TaikoChart.laneAlphas`.

import type { ChartLaneAlpha } from './chart.ts'

/** Before any command the lane background is fully opaque. */
export const INITIAL = 1

/**
 * The commands are in start order (source order at one time). The one that started last is in
 * charge: it fades from the opacity the earlier ones gave at its start, so a fade still running
 * when another starts stops where it is. `plays` picks the commands of the routes being played
 * (common ones have branchId -1); without it every command counts.
 */
export function at(commands: readonly ChartLaneAlpha[], time: number, plays?: (command: ChartLaneAlpha) => boolean): number {
  let current: ChartLaneAlpha | undefined
  let from = INITIAL
  for (const command of commands) {
    if (command.startTime > time) break
    if (plays && !plays(command)) continue
    from = value(current, from, command.startTime)
    current = command
  }
  return value(current, from, time)
}

function value(command: ChartLaneAlpha | undefined, from: number, time: number): number {
  if (!command) return from
  if (time >= command.endTime) return command.alpha
  return from + ((command.alpha - from) * (time - command.startTime)) / (command.endTime - command.startTime)
}
