// The canonical text of a parsed chart and its content hash: TJAParser's
// `Runtime/ChartCanonical.cs` and `Runtime/ChartHash.cs`. Two files that play the same give the
// same text however their BPM, MEASURE and SCROLL are written; the hash is `v2:` + SHA-256
// (hex) of it. Left out of the text: what only names the chart (TITLE, SUBTITLE, COURSE,
// LEVEL), OFFSET (the times are already relative to the audio), the written BPM and beat
// positions, the warnings and the notes' text.

import { ScrollMode, sameFromEveryRoute, type ChartClockPoint, type ChartNote, type NoteRef, type TaikoChart } from './chart.ts'
import { read as readLines, type TjaLine } from './lines.ts'
import { formatR, roundDigits } from './number.ts'
import { TjaError, parseLines, parseWithoutOffset } from './parser.ts'
import { sha256Hex } from './sha256.ts'
import { COURSE_NAMES, read as readSongInfo, type TjaBlock } from './songInfo.ts'
import { isBlank } from './text.ts'

export const VERSION = 2

/**
 * A number as the shortest decimal that reads back to the same double; negative zero as 0,
 * infinities as inf / -inf.
 */
export function number(value: number): string {
  if (Number.isNaN(value)) return 'nan'
  if (value === Infinity) return 'inf'
  if (value === -Infinity) return '-inf'
  if (value === 0) return '0'
  // Whole numbers, which most fields are, are written as JavaScript writes them up to 2^53.
  if (Number.isSafeInteger(value)) return String(value)
  return formatR(value)
}

/** BPM × SCROLL, rounded so that 120 × 1 and 240 × 0.5 (or 150 × 0.8) read the same. */
function speed(bpm: number, scroll: number): number {
  return roundDigits(bpm * scroll, 9)
}

/**
 * A beat clock, in measures, to twelve decimals: this takes the last digits off where sums of
 * other lengths meet (a measure written as two, a #DELAY).
 */
function clock(measures: number): number {
  return roundDigits(measures, 12)
}

const flag = (value: boolean): string => (value ? ' 1' : ' 0')
const n = (value: number): string => ' ' + number(value)
const word = (target: NoteRef, tail: boolean): string => (target.bar ? ' b' : tail ? ' t' : ' n') + target.index

/** A note or bar: kind, times, how it moves, and what it is on. */
function note(tag: string, x: ChartNote): string {
  let line = `${tag} ${x.kind}${n(x.time)}${n(x.endTime)}`
  // Normal: speed across and down. BM/HB: the beat clock at head and tail and the SCROLL it
  // moves by (BM forces 1, 0).
  if (x.scrollMode === ScrollMode.Normal) line += ` nm${n(speed(x.bpm, x.scrollX))}${n(speed(x.bpm, x.scrollY))}`
  else if (x.scrollMode === ScrollMode.BMScroll) line += ` bm${n(clock(x.scrollClock))}${n(clock(x.endScrollClock))} 1 0`
  else line += ` hb${n(clock(x.scrollClock))}${n(clock(x.endScrollClock))}${n(x.scrollX)}${n(x.scrollY)}`
  return `${line}${n(x.suddenShow)}${n(x.suddenMove)} ${x.balloonHits} ${x.branchId} ${x.route}${flag(x.display)}${flag(x.isBranchStart)}\n`
}

/**
 * Points at one time on one route collapse to the last; a point that keeps the BPM of the
 * previous one on its route changes nothing and goes.
 */
function timeline(points: readonly ChartClockPoint[]): ChartClockPoint[] {
  const kept: ChartClockPoint[] = []
  for (const point of points) {
    const last = kept.length - 1
    const sameRoute = last >= 0 && kept[last].branchId === point.branchId && kept[last].route === point.route
    if (sameRoute && kept[last].time === point.time) kept[last] = point
    else if (sameRoute && kept[last].bpm === point.bpm) continue
    else kept.push(point)
  }
  return kept
}

export function write(chart: TaikoChart): string {
  // Lines are gathered and joined once: a chart has tens of thousands of them.
  const out: string[] = [`tjaparser-canonical ${VERSION}\n`, `chart${n(chart.duration)}\n`]

  out.push(`notes ${chart.notes.length}\n`)
  for (const x of chart.notes) out.push(note('n', x))
  out.push(`bars ${chart.bars.length}\n`)
  for (const bar of chart.bars) out.push(note('b', bar))

  out.push(`branches ${chart.branches.length}\n`)
  for (const br of chart.branches) {
    // The Normal row's pair, which is every row's in a chart from TJA. Rows that differ follow
    // at the end of the line.
    let line =
      `br ${br.id}${n(br.time)}${n(br.endTime)}${n(br.decisionTime)} ${br.condition}${n(br.thresholds[0][0])}${n(br.thresholds[0][1])}` +
      `${flag(br.bigOnly)}${flag(br.less)}${flag(br.holdRoutes[0])}${flag(br.holdRoutes[1])}${flag(br.holdRoutes[2])}` +
      ` ${br.routes[0]} ${br.routes[1]} ${br.routes[2]}`
    for (const first of br.firstEntries) line += first ? word(first, false) : ' -'
    if (!sameFromEveryRoute(br)) line += ` from${n(br.thresholds[1][0])}${n(br.thresholds[1][1])}${n(br.thresholds[2][0])}${n(br.thresholds[2][1])}`
    out.push(line + '\n')
  }

  out.push(`sections ${chart.sections.length}\n`)
  for (const s of chart.sections) out.push(`s${n(s.time)} ${s.branchId} ${s.route}\n`)
  out.push(`judgemoves ${chart.judgeMoves.length}\n`)
  for (const j of chart.judgeMoves) out.push(`j${n(j.time)}${n(j.duration)}${n(j.moveX)}${n(j.moveY)}${n(j.fromX)}${n(j.fromY)}\n`)
  out.push(`levelholds ${chart.levelHolds.length}\n`)
  for (const t of chart.levelHolds) out.push(`l${n(t)}\n`)
  out.push(`gogos ${chart.gogos.length}\n`)
  for (const g of chart.gogos) out.push(`g${n(g.time)}${flag(g.on)} ${g.branchId} ${g.route}\n`)

  // The beat clock's BPM timeline matters only where something scrolls by the beat clock.
  const byClock = chart.notes.some((x) => x.scrollMode !== ScrollMode.Normal) || chart.bars.some((x) => x.scrollMode !== ScrollMode.Normal)
  const clocks = byClock ? timeline(chart.scrollClocks) : []
  out.push(`clocks ${clocks.length}\n`)
  for (const c of clocks) out.push(`c${n(c.time)}${n(clock(c.clock))}${n(c.bpm)} ${c.branchId} ${c.route}\n`)

  // The played lists: the common part, then each route of each branch, as entries referring to
  // the notes and bars above (n = head, t = tail, b = bar).
  out.push(`notelists ${chart.noteLists.length}\n`)
  for (const list of chart.noteLists) {
    const words: string[] = [`list ${list.length}`]
    for (const entry of list) words.push(word(entry.target, entry.isTail))
    words.push('\n')
    out.push(words.join(''))
  }
  return out.join('')
}

/** `v2:` and the SHA-256 of the text's UTF-8 bytes. */
export function hashOfCanonical(canonical: string): string {
  return `v${VERSION}:${sha256Hex(new TextEncoder().encode(canonical))}`
}

export function hash(chart: TaikoChart): string {
  return hashOfCanonical(write(chart))
}

/**
 * One block of a file with its content hash. A block the parser cannot read has no `hash` and
 * carries the parser's message in `error`: exactly one of the two is set (C# `ChartBlockHash`'s
 * `Hash` and `Error`).
 */
export type BlockHash = {
  course: string
  side: string
  level: number
  isBranching: boolean
  hash: string | undefined
  error: string | undefined
  /**
   * The hash the block would have were its OFFSET 0 (`hashFile` with `withoutOffset`; undefined
   * when not asked for, or when the block could not be read). `chart.offset` is the OFFSET.
   */
  hashWithoutOffset: string | undefined
  /** The block as the parser read it (undefined when it could not), for callers that read more from it than the hash. */
  chart: TaikoChart | undefined
}

/**
 * Every block the game can list (every `#START`, in file order), each parsed as the game plays
 * it (C# `ChartHash.OfFile`). A file refused whole throws a `TjaError`.
 *
 * With `withoutOffset` each block also gets the hash it would have were its OFFSET 0 (TJAParser
 * 0.25.0). OFFSET moves every time of a block by the same amount and changes nothing else, so
 * two files whose block has the same one play that block alike, `chart.offset` apart against
 * the audio. Each block is read twice for it, since a time is rounded to the grid after OFFSET
 * is taken off it: moving the rounded times back would not always give what the other file reads.
 */
export function hashFile(text: string, withoutOffset = false): BlockHash[] {
  if (isBlank(text)) throw new TjaError('format', 'The TJA chart is empty.')
  const lines = readLines(text)
  const info = readSongInfo(lines)
  return info.blocks.map((block) => {
    const entry: BlockHash = {
      course: COURSE_NAMES[block.difficulty],
      side: block.side,
      level: block.level,
      isBranching: block.isBranching,
      hash: undefined,
      error: undefined,
      hashWithoutOffset: undefined,
      chart: undefined,
    }
    try {
      const chart = parseLines(text, lines, block.course, block.side)
      entry.hash = hash(chart)
      entry.chart = chart
    } catch (error) {
      if (!(error instanceof TjaError)) throw error
      entry.error = error.message
    }
    if (withoutOffset && entry.hash !== undefined) entry.hashWithoutOffset = withoutOffsetOf(text, lines, block)
    return entry
  })
}

/** The hash one listed block would have were its OFFSET 0; the block must be one `parse` reads. */
export function withoutOffset(text: string, block: TjaBlock): string {
  return withoutOffsetOf(text, readLines(text), block)
}

function withoutOffsetOf(text: string, lines: readonly TjaLine[], block: TjaBlock): string {
  return hash(parseWithoutOffset(text, lines, block.course, block.side))
}
