// Where notes are on the lane: TJAParser's `Runtime/NoteScroll.cs` and
// `Runtime/ScrollClockTimeline.cs`. The clock is read in whole milliseconds and distances are
// cut to whole pixels, as OpenTaiko does. Not part of the parse or the hash.

import { BranchRoute, ScrollMode, isLong, suddenHidesRoll, type ChartClockPoint, type ChartNote, type TaikoChart } from './chart.ts'
import { time } from './number.ts'

/** Nijiiro's native 1920-wide field: judge X=618 and 192-pixel notes. */
export const DEFAULT_TRAVEL_DISTANCE = 1302
export const NOTE_HALF_WIDTH = 96
/** How far a note moves in one measure (four beats) at SCROLL 1, in canvas units of the 1920 design. */
export const MEASURE_WIDTH = 0.75 * 1920

/**
 * The beat clock BM/HB-scroll notes are placed by, one per route: from the latest BPM point at
 * or before a time (both in whole milliseconds) it runs at that point's BPM from the point's
 * unrounded time; before the first point it runs back from it. A branch's end resets every
 * route to the clock of the route written last, so a route's clock may jump there.
 */
export class ScrollClockTimeline {
  private readonly routes: [ChartClockPoint[], ChartClockPoint[], ChartClockPoint[]]
  private readonly offsetMs: number

  constructor(chart: TaikoChart) {
    this.offsetMs = time.millis(chart.offset)
    // A chart built without the parser has no points: its clock starts at 0 s.
    const points: readonly ChartClockPoint[] =
      chart.scrollClocks.length > 0
        ? chart.scrollClocks
        : [{ time: 0, rawMs: this.offsetMs, clock: 0, bpm: chart.bpm, branchId: -1, route: BranchRoute.Normal }]
    const route = (r: number): ChartClockPoint[] => points.filter((p) => p.branchId < 0 || p.route === r).map((p) => ({ ...p }))
    this.routes = [route(0), route(1), route(2)]
  }

  /** OpenTaiko plays only the Normal copy of a common note, so it reads the Normal clock. */
  static routeOf(note: ChartNote): BranchRoute {
    return note.branchId < 0 ? BranchRoute.Normal : note.route
  }

  /** In measures of four beats. */
  at(route: BranchRoute, at: number): number {
    return this.at16(route, at) / 16
  }

  /** In sixteenth notes, as OpenTaiko computes it, at the time's whole millisecond. */
  at16(route: BranchRoute, at: number): number {
    const points = this.routes[route]
    const now = time.ms(at)
    let low = 0
    let high = points.length
    while (low < high) {
      const mid = low + ((high - low) >> 1)
      if (time.ms(points[mid].time) <= now) low = mid + 1
      else high = mid
    }
    const point = points[Math.max(0, low - 1)]
    return point.clock * 16 + ((now + this.offsetMs - point.rawMs) * point.bpm) / 15000
  }
}

/** OpenTaiko's (int) cast of a pixel distance. */
function cut(pixels: number): number {
  return Number.isFinite(pixels) ? Math.trunc(pixels) : pixels
}

/** The SCROLL a note moves by: BM-scroll ignores the chart's (OpenTaiko forces 1 and no Y). */
export function scrollX(note: ChartNote): number {
  return note.scrollMode === ScrollMode.BMScroll ? 1 : note.scrollX
}

export function scrollY(note: ChartNote): number {
  return note.scrollMode === ScrollMode.BMScroll ? 0 : note.scrollY
}

function standing(note: ChartNote, now: number): boolean {
  return note.suddenMove !== Infinity && time.ms(now) < time.millis(note.time) - time.ms(note.suddenMove)
}

/** `at`/`clock` are the head's or the tail's; `stands` moves it as from the head's start. */
function place(note: ChartNote, now: number, clocks: ScrollClockTimeline, travel: number, at: number, clock: number, stands: boolean): [number, number] {
  // The clock in whole milliseconds; the note where it is, to a thousandth of one.
  const nowMs = time.ms(now)
  const head = time.millis(note.time)
  const atMs = time.millis(at)
  if (note.scrollMode === ScrollMode.Normal) {
    const ms = atMs - nowMs
    const msMove = stands ? time.ms(note.suddenMove) + (atMs - head) : ms
    return [
      cut(((note.scrollX * msMove * note.bpm) / 240000) * travel),
      note.scrollY === 0 ? 0 : cut(((note.scrollY * ms * note.bpm) / 240000) * travel),
    ]
  }
  const route = ScrollClockTimeline.routeOf(note)
  const sixteenths = clock * 16 - clocks.at16(route, now)
  // The clock from the start of moving to the head's own time.
  const sixteenthsMove = stands
    ? clocks.at16(route, note.time) - clocks.at16(route, note.time - note.suddenMove) + (clock - note.scrollClock) * 16
    : sixteenths
  const y = scrollY(note)
  return [cut(((scrollX(note) * sixteenthsMove) / 16) * travel), y === 0 ? 0 : cut(((y * sixteenths) / 16) * travel)]
}

/**
 * A note's distance from the judge on both axes, as OpenTaiko places it for its scroll mode:
 * NM by its own time and BPM; BM and HB by the beat clock in sixteenths, BM with SCROLL 1 and
 * no vertical part, HB with its SCROLL. #SUDDEN: until the note starts to move its horizontal
 * place stays where it will start; the vertical part moves as usual.
 */
export function distance(note: ChartNote, now: number, clocks: ScrollClockTimeline, travel: number): [number, number] {
  return place(note, now, clocks, travel, note.time, note.scrollClock, standing(note, now))
}

/** A long note's tail, placed on its own by the head's BPM, SCROLL and mode. */
export function tailDistance(note: ChartNote, now: number, clocks: ScrollClockTimeline, travel: number): [number, number] {
  return place(note, now, clocks, travel, note.endTime, note.endScrollClock, standing(note, now))
}

/** A note is drawn (with its text) once its #SUDDEN appearance time has come. */
export function appeared(note: ChartNote, now: number): boolean {
  return !(suddenHidesRoll(note) && isLong(note)) && now >= note.time - note.suddenShow
}
