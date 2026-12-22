// The parser: TJAParser's `Runtime/TjaParser.cs`, statement by statement, so that the chart and
// its canonical text come out the same. One parser for both reads: for play (`parse`) an error
// stops it, as in C#; for an editor (`record`) it tells a `Recorder` every problem and where each
// part of the chart is written, and reads on past errors as each one's recovery says. Problems are worded as the C# words them (`problems.ts`).

import {
  BranchCondition,
  BranchRoute,
  NoteKind,
  ScrollMode,
  defaultChart,
  isBalloon,
  isLong,
  noteKindFromValue,
  type ChartBranch,
  type ChartGogo,
  type ChartJudgeMove,
  type ChartLaneAlpha,
  type ChartNote,
  type ChartSection,
  type ChartTempo,
  type NoteRef,
  type TaikoChart,
} from './chart.ts'
import { Fraction } from './fraction.ts'
import { LineKind, read as readLines, type LineSource, type TjaLine } from './lines.ts'
import * as moji from './moji.ts'
import { compareTo, normalize, parseDouble, parseInt, subI64, time, tjaNumber, toI32 } from './number.ts'
import { PROBLEMS, type ProblemArg, type TjaDiagnosticKind } from './problems.ts'
import type { Recorder, TjaPositionState } from './recording.ts'
import { COURSE_NAMES, difficultyOf } from './songInfo.ts'
import { WHITE_SPACE, eqIgnoreCase, isBlank, isWhiteSpace, lowerInvariant, trim, upperInvariant } from './text.ts'
import { NO_SPAN, TextSpan } from './textSpan.ts'

/**
 * Why a block or a file was not read: `format` is C#'s `FormatException` (it cannot be played
 * as written), `notSupported` its `NotSupportedException` (a note the parser does not know),
 * `argument` its `ArgumentException` (an unknown side).
 */
export class TjaError extends Error {
  kind: 'format' | 'notSupported' | 'argument'

  constructor(kind: 'format' | 'notSupported' | 'argument', message: string) {
    super(message)
    this.name = 'TjaError'
    this.kind = kind
  }
}

export const SIDES = ['single', 'p1', 'p2'] as const

/** The side of a block whose `#START` names this player. */
export function sideOfStart(player: string): string {
  return player === 'P1' ? 'p1' : player === 'P2' ? 'p2' : 'single'
}

/** A numeric COURSE (0–4) by its name; any other value as written. */
function courseName(value: string): string {
  const n = parseInt(value)
  return n !== undefined && n >= 0 && n < COURSE_NAMES.length ? COURSE_NAMES[n] : value
}

/**
 * By difficulty, as `songInfo` reads COURSE:, so `Edit`, `Ura` and `4` are one course; a value
 * that names no difficulty is compared as written.
 */
function sameCourse(course: string, requested: string): boolean {
  const difficulty = difficultyOf(course)
  const wanted = difficultyOf(requested)
  if (difficulty !== undefined || wanted !== undefined) return difficulty === wanted
  return eqIgnoreCase(courseName(course), courseName(requested))
}

/** Parses the block of the requested course on the requested side (`single`, `p1` or `p2`). */
export function parse(text: string, requestedCourse = 'Oni', requestedSide = 'single'): TaikoChart {
  return parseLines(text, readLines(text), requestedCourse, requestedSide)
}

/** The same from the file's lines already read. */
export function parseLines(text: string, lines: readonly TjaLine[], requestedCourse: string, requestedSide: string): TaikoChart {
  return played(new ChartParser(false).run(text, lines, requestedCourse, requestedSide))
}

/**
 * The block as it would be read were its OFFSET 0: every time counted from `#START`, not from
 * the audio's start (C# `TjaParser.ParseWithoutOffset`, TJAParser 0.25.0). `offset` still says
 * what the file does. Not a chart to play: `canonical.withoutOffset` hashes it, to tell a block
 * that only moved against the audio from one that plays differently.
 */
export function parseWithoutOffset(text: string, lines: readonly TjaLine[], requestedCourse: string, requestedSide: string): TaikoChart {
  return played(new ChartParser(true).run(text, lines, requestedCourse, requestedSide))
}

/** A read for play throws where a recorded one has no chart. */
function played(chart: TaikoChart | undefined): TaikoChart {
  if (chart === undefined) throw new Error('A read for play ended without a chart or an error.')
  return chart
}

/** What `record` found: the chart (undefined when there is no such block), and where the block is. */
export type Recorded = {
  chart: TaikoChart | undefined
  startSpan: TextSpan | undefined
  endSpan: TextSpan | undefined
  /** The block's #START among the lines (-1 when there is none), and the last line read. */
  startLineIndex: number
  endLineIndex: number
}

/** Reads a block for an editor: `recorder` is told every problem and where everything is written. */
export function record(text: string, lines: readonly TjaLine[], requestedCourse: string, requestedSide: string, recorder: Recorder): Recorded {
  const parser = new ChartParser(false, recorder)
  const chart = parser.run(text, lines, requestedCourse, requestedSide)
  const { startSpan, endSpan, startLineIndex, endLineIndex } = parser
  return { chart, startSpan, endSpan, startLineIndex, endLineIndex }
}

/**
 * What is in force at an offset of a block's body (C# `TjaAnalysis.StateAt`): the block is read
 * up to the first token at or after it.
 */
export function captureState(
  text: string,
  lines: readonly TjaLine[],
  positions: readonly LineSource[],
  requestedCourse: string,
  requestedSide: string,
  offset: number,
): TjaPositionState | undefined {
  const ignore = (): void => {}
  const recorder: Recorder = { positions, captureAt: offset, problem: ignore, item: ignore, note: ignore, tail: ignore, measure: ignore }
  try {
    new ChartParser(false, recorder).run(text, lines, requestedCourse, requestedSide)
  } catch (stopped) {
    if (stopped instanceof Captured) return stopped.state
    throw stopped
  }
  return undefined
}

/** Stops the read at `captureAt` with what was in force there. */
class Captured {
  readonly state: TjaPositionState

  constructor(state: TjaPositionState) {
    this.state = state
  }
}

// C# `Infinity`: `inf(?:inity)?`, ignoring case. .NET's case-insensitive match also takes `İ`
// (U+0130) for an `i`, and no other character outside ASCII for a letter of the word.
const INFINITY = /[i\u0130]nf(?:[i\u0130]n[i\u0130]ty)?/gi

/** `inf` or `infinity` in any case, spelled `Infinity`. */
function spellInfinity(value: string): string {
  return value.replace(INFINITY, 'Infinity')
}

// C# `ComplexParts`: `(?<=[^e\s])\s*(?=[+-])|(?<=[^e\s])\s+(?=[^e\s])`, ignoring case.
const COMPLEX_PARTS = new RegExp(`(?<=[^eE${WHITE_SPACE}])[${WHITE_SPACE}]*(?=[+-])|(?<=[^eE${WHITE_SPACE}])[${WHITE_SPACE}]+(?=[^eE${WHITE_SPACE}])`)

/**
 * OpenTaiko `#SCROLL`: a real number, or with an `i` a complex one whose imaginary part is the
 * vertical speed: `1+2i`, `1 + 2i`, `1 2i`, `2i`, `i`, `-i`, exponents and `inf`.
 */
export function scroll(value: string): [number, number] | undefined {
  if (!value.includes('i')) {
    const x = tjaNumber(spellInfinity(value))
    return x === undefined ? undefined : [x, 0]
  }
  const parts = value.split(COMPLEX_PARTS)
  const ri: [number, number] = [0, 0]
  const first = parts[0].endsWith('i') ? 1 : 0
  for (let k = 0, n = Math.min(2 - first, parts.length); k < n; k++) {
    let part = spellInfinity(parts[k]).replaceAll(' ', '')
    if (first + k === 1 && part.endsWith('i')) {
      part = part.replace(/i+$/, '')
      if (part.length === 0 || part.endsWith('+') || part.endsWith('-')) part += '1'
    }
    const read = parseDouble(part)
    if (read === undefined) return undefined
    ri[first + k] = read
  }
  return ri
}

function indexOfBlank(text: string): number {
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i)
    if (code === 0x20 || code === 0x09) return i
  }
  return -1
}

/** What stands between spaces and tabs. */
function words(text: string): string[] {
  return text.split(/[ \t]+/).filter((word) => word.length > 0)
}

/** A command's name, upper case: what stands before its first space or tab. */
function commandKey(command: string): string {
  const space = indexOfBlank(command)
  return upperInvariant(space < 0 ? command : command.slice(0, space))
}

function scrollModeOf(command: string): ScrollMode | undefined {
  switch (commandKey(command)) {
    case '#NMSCROLL':
      return ScrollMode.Normal
    case '#BMSCROLL':
      return ScrollMode.BMScroll
    case '#HBSCROLL':
      return ScrollMode.HBScroll
    default:
      return undefined
  }
}

/** E, which OpenTaiko lists as unused: no note, but read. */
const UNUSED = 14

/**
 * A note character's value: its NoteKind number in base 36, with A and B (OpenTaiko's notes the
 * two players hold hands on) read as 3 and 4 and `partner` set; -1 for lower case and symbols.
 */
export function noteValue(c: string): [number, boolean] {
  const code = c.charCodeAt(0)
  let value = -1
  if (code >= 0x30 && code <= 0x39) value = code - 0x30
  else if (code >= 0x41 && code <= 0x5a) value = code - 0x41 + 10
  return value === 10 || value === 11 ? [value - 10 + 3, true] : [value, false]
}

/** Whether a note line has a character that makes a note (not 0, 8 or E; not an inline balloon count). */
export function hasNote(line: string): boolean {
  for (let i = 0; i < line.length; i++) {
    if (line[i] === '[') {
      const close = line.indexOf(']', i)
      if (close < 0) break
      i = close
      continue
    }
    const [value] = noteValue(line[i])
    if (value > 0 && value !== 8 && value !== UNUSED && noteKindFromValue(value) !== undefined) return true
  }
  return false
}

/** An inline balloon count, `7[10]` or `9[10]`: a whole number above zero. */
function inlineBalloon(token: string): number | undefined {
  const count = token.slice(2, token.length - 1)
  if (!/^[0-9]+$/.test(count)) return undefined
  const hits = Number(count)
  return hits > 0 && hits <= 2147483647 ? hits : undefined
}

/**
 * OpenTaiko ParseBalloon: comma-separated whole numbers, read up to the first empty item; a
 * number that does not read (such as `5.10`) rejects the whole line.
 */
function balloons(value: string): number[] | undefined {
  const hits: number[] = []
  for (const item of value.split(',')) {
    if (item.length === 0) break
    const n = parseInt(item)
    if (n === undefined) return undefined
    hits.push(n)
  }
  return hits
}

const ZERO = Fraction.default()
const HALF = new Fraction(1, 2)
const TWELFTH = new Fraction(1, 12)
const FOUR = Fraction.from(4)
const MILLION = Fraction.from(1000000)
const MINUTE_MICROS = Fraction.from(60000000)

type Triple = [number, number, number]

/**
 * C# `TimingState`: where the cursor is. `rawMs` and `clock16` are OpenTaiko's dbNowTime and
 * dbNowBMScollTime (milliseconds from #START, sixteenth notes). OpenTaiko adds a slot's length
 * at every slot, so the rounding of each addition piles up; here a place is its run's start
 * plus the run's share of the measure, in one multiplication and one division, and the starts
 * are summed with what each sum loses carried over.
 */
class TimingState {
  rawMs = 0
  beat = 0
  bpm: number
  measure = 1
  scrollX = 1
  scrollY = 0
  clock16 = 0
  suddenShow = Infinity
  suddenMove = Infinity
  barline = true
  gogo = false
  mode: ScrollMode
  // Where the run began (rawMs, beat, clock16 there) with what each of those sums lost.
  private start: Triple = [0, 0, 0]
  private lost: Triple = [0, 0, 0]
  // The run: slots read one after another at one BPM and measure length, of a measure divided
  // in runSlots. Whole measures of it are runWhole long (ms, beats, sixteenths).
  private runWhole: Triple = [0, 0, 0]
  private runBpm = 0
  private runMeasure = 0
  private runSlots = 0
  private runCount = 0
  private loses = 0
  /** The separate scoring clock: source decimals and beat fractions never pass through a float. */
  scoreMeasure: Fraction = Fraction.from(1)
  scoreBeatMicros: Fraction = Fraction.from(500000)
  // A run is materialized only at a tempo/grid boundary or a roll head/tail, not every slot.
  private scoreBase: Fraction = ZERO
  private scoreRunCount = 0
  private scoreStepBeats: Fraction = ZERO
  private scoreStepMicros: Fraction = ZERO
  private stepMeasure: Fraction = ZERO
  private stepMicros: Fraction = ZERO
  private scoreSlots = 0

  constructor(bpm: number, mode: ScrollMode) {
    this.bpm = bpm
    this.mode = mode
  }

  copy(): TimingState {
    const copy: TimingState = Object.assign(new TimingState(this.bpm, this.mode), this)
    copy.start = [...this.start]
    copy.lost = [...this.lost]
    copy.runWhole = [...this.runWhole]
    return copy
  }

  scoreTime(): Fraction {
    return this.scoreRunCount === 0 ? this.scoreBase : this.scoreBase.add(this.scoreStepMicros.mul(Fraction.from(this.scoreRunCount)))
  }

  setScoreTime(value: Fraction): void {
    this.scoreBase = value
    this.scoreRunCount = 0
  }

  /** A slot's length in beats on the scoring clock, of a measure divided in `slots`. */
  scoreStep(slots: number): Fraction {
    if (slots !== this.scoreSlots || !this.scoreMeasure.eq(this.stepMeasure) || !this.scoreBeatMicros.eq(this.stepMicros)) {
      this.setScoreTime(this.scoreTime())
      this.scoreSlots = slots
      this.stepMeasure = this.scoreMeasure
      this.stepMicros = this.scoreBeatMicros
      this.scoreStepBeats = this.scoreMeasure.mul(FOUR).div(Fraction.from(slots)) ?? ZERO
      this.scoreStepMicros = this.scoreBeatMicros.mul(this.scoreStepBeats)
    }
    return this.scoreStepBeats
  }

  /** A beat's whole microseconds at a BPM: floor(60000000 / bpm + 1/2). False for a BPM of zero. */
  scoreBpm(bpm: Fraction): boolean {
    const beat = MINUTE_MICROS.div(bpm)
    if (!beat) return false
    this.scoreBeatMicros = Fraction.fromInt(beat.add(HALF).floor())
    return true
  }

  /** The cursor moves one slot of a measure divided in `slots`. */
  step(slots: number): void {
    this.scoreStep(slots)
    this.scoreRunCount++
    if (this.runCount === 0 || slots !== this.runSlots || this.bpm !== this.runBpm || this.measure !== this.runMeasure) {
      this.end()
      this.runSlots = slots
      this.runBpm = this.bpm
      this.runMeasure = this.measure
      this.runWhole[0] = (15000 / this.bpm) * this.measure * 16
      this.runWhole[1] = 4 * this.measure
      this.runWhole[2] = this.measure * 16
    }
    this.runCount++
    this.rawMs = this.sum(0, this.part(0))
    this.beat = this.sum(1, this.part(1))
    this.clock16 = this.sum(2, this.part(2))
  }

  /** The cursor moves by a length of its own: an empty measure, a #DELAY. */
  moveBy(ms: number, beats: number, sixteenths: number): void {
    this.end()
    this.place(0, ms)
    this.place(1, beats)
    this.place(2, sixteenths)
    this.rawMs = this.start[0]
    this.beat = this.start[1]
    this.clock16 = this.start[2]
  }

  /** A whole measure at the BPM and length in force. */
  moveMeasure(): void {
    this.setScoreTime(this.scoreTime().add(this.scoreBeatMicros.mul(this.scoreMeasure).mul(FOUR)))
    this.moveBy((15000 / this.bpm) * this.measure * 16, 4 * this.measure, this.measure * 16)
  }

  /**
   * The run ends where the cursor is: at its measure's end, or where the BPM, the measure
   * length or a delay comes between two slots.
   */
  end(): void {
    if (this.runCount === 0) return
    for (let i = 0; i < 3; i++) this.place(i, this.part(i))
    this.runCount = 0
  }

  /** The run's start moves by `x`. */
  private place(i: number, x: number): void {
    const total = this.sum(i, x)
    this.start[i] = total
    this.lost[i] = this.loses
  }

  /**
   * The run's share of the measure. A measure read in one run is exactly its length, however
   * many slots it has, so bar lines do not depend on the grid.
   */
  private part(i: number): number {
    return this.runCount === this.runSlots ? this.runWhole[i] : (this.runWhole[i] * this.runCount) / this.runSlots
  }

  /**
   * start[i] + x with what the sums before it lost; what this one loses is left in `loses`
   * (Knuth's two-sum: exact whatever the sizes of the two).
   */
  private sum(i: number, x: number): number {
    const s = this.start[i]
    const y = x + this.lost[i]
    const t = s + y
    const b = t - s
    const a = t - b
    this.loses = s - a + (y - b)
    return t
  }
}

/** A note or bar while the block is read: by its index in the order created. */
type Made = { bar: boolean; index: number }
type MadeEntry = { target: Made; isTail: boolean }
type Written = { value: string; line: TjaLine; index: number }
type PerRoute = [number | undefined, number | undefined, number | undefined]

/** C# `Enumerable.Max` over `double?`: the largest that is set; a NaN only when nothing else is. */
function maxOf(values: PerRoute): number | undefined {
  let max: number | undefined
  for (const value of values) {
    if (value === undefined) continue
    if (max === undefined || Number.isNaN(max) || value > max) max = value
  }
  return max
}

// C# `(?<=^\s*[a-zA-Z]+)\s*(?=\d)`: where a #BRANCHSTART type runs into its first number.
const COMMA_AFTER_TYPE = new RegExp(`(?<=^[${WHITE_SPACE}]*[a-zA-Z]+)[${WHITE_SPACE}]*(?=\\p{Nd})`, 'u')

const CONDITIONS: Record<string, BranchCondition> = {
  p: BranchCondition.Accuracy,
  pp: BranchCondition.PercentPerfect,
  jp: BranchCondition.JudgePerfect,
  d: BranchCondition.JudgePerfect,
  jg: BranchCondition.JudgeGood,
  jb: BranchCondition.JudgeBad,
  r: BranchCondition.Drumroll,
  rb: BranchCondition.BalloonHits,
  s: BranchCondition.Score,
}

const ROUTE_NAMES = ['Normal', 'Expert', 'Master'] as const
/** The header a route's balloon counts come from, for the warning that one is missing. */
const BALLOON_HEADERS = ['BALLOON', 'BALLOONEXP', 'BALLOONMAS'] as const
/** .NET's message for a `DivideByZeroException`, which is what the C# ends such a block with. */
const DIVIDE_BY_ZERO = 'Attempted to divide by zero.'

/**
 * A warning with the file line it was met at: `… (measure n)` becomes `… (measure n, line l)`,
 * anything else gets ` (line l)`.
 */
export function atLine(warning: string, line: number): string {
  if (line <= 0) return warning
  const measure = warning.lastIndexOf('(measure ')
  if (measure >= 0 && warning.indexOf(')', measure) === warning.length - 1) return `${warning.slice(0, -1)}, line ${line})`
  return `${warning} (line ${line})`
}

function isBranchCommand(key: string): boolean {
  return key === '#BRANCHSTART' || key === '#BRANCHEND' || key === '#N' || key === '#E' || key === '#M'
}

/**
 * One block of a file, read in two passes: the lines up to the block's #END (headers in force,
 * the block's tokens), then the tokens.
 */
class ChartParser {
  private readonly chart: TaikoChart = defaultChart()
  private readonly notes: ChartNote[] = []
  private readonly bars: ChartNote[] = []
  private readonly lists: MadeEntry[][] = []
  private readonly firstEntries: [Made | undefined, Made | undefined, Made | undefined][] = []
  // The block's tokens: a command line whole, or one note character (with an inline balloon
  // count, `7[10]`); and the file line of each.
  private readonly tokens: string[] = []
  private readonly tokenLines: number[] = []
  /** What an editor's read is told; undefined when reading for play. */
  private readonly recorder: Recorder | undefined
  /** Each token's span in the file, when recorded. */
  private readonly tokenSpans: TextSpan[] = []
  /** Where the parser is: the file line, for the warnings, and when recorded the span. */
  private line = 0
  private span: TextSpan = NO_SPAN
  /** Where the block is (`Recorded`). */
  startSpan: TextSpan | undefined
  endSpan: TextSpan | undefined
  startLineIndex = -1
  endLineIndex = -1
  private offsetMs = 0
  /** `parseWithoutOffset`: times are read as if OFFSET were 0. */
  private readonly withoutOffset: boolean
  // Each route reads its own list in order. A common balloon takes the Normal list's number
  // (the one played on every route) and moves every route's place past it.
  private balloons: [number[], number[], number[]] = [[], [], []]
  private readonly balloonIndex: Triple = [0, 0, 0]
  // The measure being read: its commands and notes (as token indices) in order, and how many
  // are notes.
  private pending: number[] = []
  private pendingNotes = 0
  private state = new TimingState(120, ScrollMode.Normal)
  private branchStart = this.state
  /** Where each long note still unscored began on the scoring clock. */
  private readonly scoreStarts = new Map<number, Fraction>()
  /** The branch being read: its index in `chart.branches`. */
  private branch: number | undefined
  private routesSeen: [boolean, boolean, boolean] = [false, false, false]
  private route: BranchRoute = BranchRoute.Normal
  private hasRoute = false
  private branchBar = false
  // Per route, the latest bar line and the latest long-note end after it, for OpenTaiko's
  // branch judgement time (CTja.GetBranchJudgeChipTime).
  private readonly lastBar: PerRoute = [undefined, undefined, undefined]
  private readonly rollEndAfterBar: PerRoute = [undefined, undefined, undefined]
  // OpenTaiko keeps the open roll per route: a head outside a route opens on all three, a head
  // on a route only there. Closed heads are remembered so a second route closing a shared head
  // keeps the first end.
  private readonly openRoll: PerRoute = [undefined, undefined, undefined]
  private readonly closedRolls = new Set<number>()
  /** The first of the current branch's three lists in `lists`. */
  private routeLists = 0
  /** The measure's number as played: the routes of a branch each count on from its start. */
  private played = 0
  private branchPlayed = 0
  /** The measure's number as written, across routes. */
  private measureIndex = 0
  /** The note slot being read in the measure, and how many it has (0, 0 between measures). */
  private slot = 0
  private slotCount = 0
  /** The warnings' texts so far (`TaikoChart.warnings` keeps each once). */
  private readonly warned = new Set<string>()
  private warnedCommonInBranch = false

  constructor(withoutOffset: boolean, recorder?: Recorder) {
    this.withoutOffset = withoutOffset
    this.recorder = recorder
  }

  /**
   * The cursor's time: OpenTaiko's dbNowTime, shifted by OFFSET, in seconds on the grid of
   * chart times. OpenTaiko cuts it to a whole millisecond instead.
   */
  private now(): number {
    return time.onGrid(this.state.rawMs - this.offsetMs)
  }

  // Inside a branch but before its first #N/#E/#M the notes are common: they go to every route
  // and the routes then start over them.
  private inRoute(): boolean {
    return this.branch !== undefined && this.hasRoute
  }

  private branchId(): number {
    return this.branch !== undefined && this.hasRoute ? this.branch : -1
  }

  private entries(): MadeEntry[] {
    return this.lists[this.inRoute() ? this.routeLists + this.route : 0]
  }

  // The routes being written: the current one, or all three outside a route.
  private firstRoute(): number {
    return this.inRoute() ? this.route : 0
  }

  private lastRoute(): number {
    return this.inRoute() ? this.route : 2
  }

  /**
   * Where a warning says it is: the measure's number as played, from 1, and in a route of a
   * branch the route before it (`M-12`), as the routes count the same measures.
   */
  private where(): string | number {
    return this.inRoute() ? `${'NEM'[this.route]}-${this.played + 1}` : this.played + 1
  }

  /**
   * `TaikoChart.warnings` keeps each text once, with the line it was first met at; a recorder is
   * told every occurrence.
   */
  private warn(kind: TjaDiagnosticKind, ...args: ProblemArg[]): void {
    const message = kind.message(args)
    if (!this.warned.has(message)) {
      this.warned.add(message)
      this.chart.warnings.push(atLine(message, this.line))
    }
    this.recorder?.problem(kind, message, args, this.line, this.span)
  }

  /**
   * An error: the block cannot be played as written. Read for play it is thrown; a recorder is
   * told and the caller recovers.
   */
  private fail(kind: TjaDiagnosticKind, ...args: ProblemArg[]): void {
    const message = kind.message(args)
    if (!this.recorder) throw new TjaError(kind.notSupported ? 'notSupported' : 'format', message)
    this.recorder.problem(kind, message, args, this.line, this.span)
  }

  /**
   * A number the block needs; one that does not read is an error, worded as .NET's
   * `double.Parse` words it (undefined when recorded).
   */
  private readNumber(value: string): number | undefined {
    const n = tjaNumber(value)
    if (n === undefined) this.fail(PROBLEMS.NumberUnreadable, `The input string '${normalize(value)}' was not in a correct format.`)
    return n
  }

  /**
   * The scoring clock's reading of a number already read as a finite double. Nearly every such
   * number reads (long decimals are rounded); one that does not is an error in C#, not a number
   * scored wrong: white space before a trailing comma (`4\t,`) is what a double takes and this
   * does not.
   */
  private readFraction(text: string): Fraction | undefined {
    const value = Fraction.parse(text)
    if (!value) this.fail(PROBLEMS.NumberUnreadable, 'Exact timing number is unreadable.')
    return value
  }

  /** Where a header's value is, for its problems. */
  private atHeader(header: Written): void {
    this.line = header.line.line
    if (!this.recorder) return
    const text = header.line.text
    let from = text.indexOf(':') + 1
    while (from < text.length && isWhiteSpace(text.charCodeAt(from))) from++
    this.span = this.recorder.positions[header.index].span(from, text.length)
  }

  run(text: string, lines: readonly TjaLine[], requestedCourse: string, requestedSide: string): TaikoChart | undefined {
    const positions = this.recorder?.positions
    // An editor's read of a file without the block has no chart.
    if (isBlank(text)) {
      this.fail(PROBLEMS.EmptyChart)
      return undefined
    }
    if (!(SIDES as readonly string[]).includes(requestedSide)) throw new TjaError('argument', `Unknown side '${requestedSide}'.`)
    const chart = this.chart
    let endLine = 0
    let endSpan = NO_SPAN
    // Balloon hits per route (Normal, Expert, Master); headers before any COURSE are every
    // course's defaults, and each COURSE starts again from them.
    const globalBalloons: [number[], number[], number[]] = [[], [], []]
    let seenCourse = false
    let course = 'Oni'
    // BPM, OFFSET and LEVEL as written, with their lines; only the values in force for the
    // block played are read, so an unreadable one elsewhere in the file does not fail it.
    let bpm: Written | undefined
    let offset: Written | undefined
    let level: Written | undefined
    let reading = false
    let found = false
    let ended = false
    // A scroll command after the course's COURSE: and before its #START sets how it begins.
    let startMode: ScrollMode = ScrollMode.Normal
    // The first block of the requested course on the requested side is played.
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index]
      this.line = line.line
      this.endLineIndex = index
      if (positions) this.span = positions[index].span(0, line.implicit ? 0 : line.text.length)
      if (line.kind === LineKind.Start) {
        reading = sameCourse(course, requestedCourse) && sideOfStart(line.value) === requestedSide
        if (reading) {
          found = true
          this.startSpan = this.span
          this.startLineIndex = index
          chart.course = courseName(course).split('_')[0]
          if (level) this.atHeader(level)
          // Recovery: an unreadable LEVEL is 0.
          chart.level = toI32((level && this.readNumber(level.value)) ?? 0)
        }
        continue
      }
      if (line.kind === LineKind.End) {
        if (!reading) continue
        if (line.implicit) this.warn(PROBLEMS.EndMissing)
        endLine = line.line
        endSpan = this.span
        this.endSpan = endSpan
        ended = true
        break
      }
      if (line.kind === LineKind.Body) {
        if (!reading) continue
        if (line.text[0] === '#') this.addToken(line.text, line.line, this.span)
        else this.noteTokens(line, positions?.[index])
        continue
      }
      if (line.kind === LineKind.Other) {
        const mode = seenCourse ? scrollModeOf(line.text) : undefined
        if (mode !== undefined) startMode = mode
        continue
      }
      const value = line.value
      switch (line.key) {
        case 'TITLE':
          chart.title = value
          break
        case 'SUBTITLE':
          chart.subtitle = value.replace(/^[-+]+/, '')
          break
        case 'BPM':
          bpm = { value, line, index }
          break
        case 'OFFSET':
          offset = { value, line, index }
          break
        case 'COURSE':
          course = value
          level = undefined
          seenCourse = true
          startMode = ScrollMode.Normal
          this.balloons = [[...globalBalloons[0]], [...globalBalloons[1]], [...globalBalloons[2]]]
          break
        case 'LEVEL':
          level = { value, line, index }
          break
        // OpenTaiko: BALLOON is the Normal route's list; each header replaces its route's list.
        case 'BALLOON':
        case 'BALLOONNOR':
        case 'BALLOONEXP':
        case 'BALLOONMAS': {
          const route = line.key === 'BALLOONEXP' ? 1 : line.key === 'BALLOONMAS' ? 2 : 0
          const hits = balloons(value)
          if (!hits) {
            this.warn(PROBLEMS.BalloonHeaderUnreadable, line.text)
            break
          }
          this.balloons[route] = hits
          if (!seenCourse) globalBalloons[route] = [...hits]
          break
        }
      }
    }
    if (!found || !ended) {
      this.line = 0
      this.span = NO_SPAN
      this.fail(PROBLEMS.CourseNotFound, requestedCourse, requestedSide)
      return undefined
    }
    // Recovery: an unreadable BPM or OFFSET keeps the default (120, 0); a BPM that is not
    // positive and finite is 120.
    let scoreBpm = Fraction.from(120)
    if (bpm) {
      this.atHeader(bpm)
      const tempo = this.readNumber(bpm.value)
      if (tempo !== undefined) {
        chart.bpm = tempo
        if (tempo > 0 && Number.isFinite(tempo)) scoreBpm = this.readFraction(bpm.value) ?? scoreBpm
      }
    }
    // OFFSET to the grid of chart times. OpenTaiko cuts it to a whole millisecond, which also
    // reads one in a hundred three-decimal values a millisecond off (-4.095 as -4094).
    if (offset) {
      this.atHeader(offset)
      const seconds = this.readNumber(offset.value)
      if (seconds !== undefined) chart.offset = time.onGrid(seconds * 1000)
    }
    if (!(chart.bpm > 0) || chart.bpm === Infinity) {
      if (bpm) this.atHeader(bpm)
      this.fail(PROBLEMS.BpmNotPositive)
      chart.bpm = 120
    }

    this.offsetMs = this.withoutOffset ? 0 : time.millis(chart.offset)
    this.state = new TimingState(chart.bpm, startMode)
    this.setScoreBpm(scoreBpm)
    this.lists.push([])
    this.addClockPoint()
    this.read(endLine, endSpan)
    return this.finish()
  }

  /**
   * A BPM too small for the scoring clock (it reads as zero past forty decimals) ends the block:
   * the C# divides by it, and its `DivideByZeroException` is the block's error. (It ends the C#
   * library's analysis too; here an editor's read notes it and keeps the scoring BPM in force.)
   */
  private setScoreBpm(bpm: Fraction): void {
    if (!this.state.scoreBpm(bpm)) this.fail(PROBLEMS.NumberUnreadable, DIVIDE_BY_ZERO)
  }

  private addToken(token: string, line: number, span: TextSpan): void {
    this.tokens.push(token)
    this.tokenLines.push(line)
    if (this.recorder) this.tokenSpans.push(span)
  }

  /**
   * A note line's tokens: one per character, spaces skipped. `[…]` (not in OpenTaiko) stays on
   * the note before it, as in `7[10]`, and must close on the same line.
   */
  private noteTokens(line: TjaLine, source: LineSource | undefined): void {
    const text = line.text
    for (let i = 0; i < text.length; i++) {
      if (isWhiteSpace(text.charCodeAt(i))) continue
      if (text[i] !== '[') {
        this.addToken(text[i], line.line, source ? source.span(i, i + 1) : NO_SPAN)
        continue
      }
      const close = text.indexOf(']', i)
      this.line = line.line
      // Recovery: an unclosed [ drops the rest of its line; a [ after no note drops up to its ].
      if (close < 0) {
        if (source) this.span = source.span(i, text.length)
        this.fail(PROBLEMS.UnclosedBracket, text)
        break
      }
      const last = this.tokens.length - 1
      if (i === 0 || last < 0 || this.tokens[last].length !== 1 || this.tokens[last] === ',') {
        if (source) this.span = source.span(i, close + 1)
        this.fail(PROBLEMS.BracketWithoutNote, text)
        i = close
        continue
      }
      let count = ''
      for (let k = i; k <= close; k++) if (!isWhiteSpace(text.charCodeAt(k))) count += text[k]
      this.tokens[last] += count
      if (source) this.tokenSpans[last] = TextSpan.fromBounds(this.tokenSpans[last].start, source.sourceOffset(close) + 1)
      i = close
    }
  }

  /** Where token `t` is. */
  private at(t: number): void {
    this.line = this.tokenLines[t]
    if (this.recorder) this.span = this.tokenSpans[t]
  }

  /** Stops the read here when this is the first token at or after the offset asked for. */
  private checkpoint(): void {
    if (this.recorder && this.recorder.captureAt >= 0 && this.span.start >= this.recorder.captureAt) this.capture()
  }

  private capture(): never {
    const state = this.state
    const inRoute = this.inRoute()
    const list = inRoute ? this.route : 0
    const next = this.balloonIndex[list]
    const listed = next < this.balloons[list].length
    const open = this.openRoll[list]
    throw new Captured({
      time: this.now(),
      beat: state.beat,
      bpm: state.bpm,
      measureLength: state.measure,
      scrollX: state.scrollX,
      scrollY: state.scrollY,
      scrollMode: state.mode,
      barline: state.barline,
      gogo: state.gogo,
      suddenShow: state.suddenShow,
      suddenMove: state.suddenMove,
      measure: this.measureIndex,
      playedMeasure: this.played,
      slot: this.slot,
      slots: this.slotCount,
      branchId: this.branch ?? -1,
      route: inRoute ? this.route : undefined,
      openRoll: open === undefined ? undefined : this.notes[open].kind,
      balloonList: BALLOON_HEADERS[list],
      balloonIndex: next,
      nextBalloonHits: listed ? this.balloons[list][next] : 5,
      balloonListed: listed,
    })
  }

  /**
   * A BPM point of the beat clock where the cursor is, on the current route or, outside a
   * route, on all of them.
   */
  private addClockPoint(): void {
    const state = this.state
    this.chart.scrollClocks.push({
      time: this.now(),
      rawMs: state.rawMs,
      clock: state.clock16 / 16,
      bpm: state.bpm,
      branchId: this.branchId(),
      route: this.route,
    })
  }

  private read(endLine: number, endSpan: TextSpan): void {
    const tokens = this.tokens
    for (let t = 0; t < tokens.length; t++) {
      const token = tokens[t]
      this.at(t)
      if (token === ',') {
        this.flush(true)
      } else if (token[0] === '#' && isBranchCommand(commandKey(token))) {
        this.flushCommands()
        // The commands before it moved the position; the branch command is here.
        this.at(t)
        this.checkpoint()
        this.command(token)
      } else {
        // A `#` inside a note line is a token of its own that starts like a command: it takes
        // no slot of the measure and is read as an (unknown) command, as in C#.
        this.pending.push(t)
        if (token[0] !== '#') this.pendingNotes++
      }
    }
    // OpenTaiko reads notes after the last comma as a measure of their own.
    if (this.pendingNotes > 0) {
      this.warn(PROBLEMS.LastMeasureWithoutComma)
      this.flush(false)
    } else {
      this.flushCommands()
    }
    // A position after the last token: the state the block ends in.
    if (this.recorder && this.recorder.captureAt >= 0) this.capture()
    this.line = endLine
    this.span = endSpan
    // #BRANCHEND is optional before #END.
    if (this.branch !== undefined) this.endBranch()
    // OpenTaiko (TaikoJiro compatibility): #END ends unended rolls.
    for (const head of this.openRolls()) {
      this.warn(PROBLEMS.RollEndedByEnd)
      this.closeRoll(head, ZERO)
    }
    this.chart.duration = Math.max(this.chart.duration, this.now())
  }

  /**
   * The lists in their final order: notes and bars by time as C# `List.Sort` leaves them, the
   * events by time keeping source order, and every reference moved to the new places.
   */
  private finish(): TaikoChart {
    const chart = this.chart
    const noteOrder = dotnetSort(this.notes)
    const barOrder = dotnetSort(this.bars)
    const places = (order: number[]): number[] => {
      const place = new Array<number>(order.length)
      for (let to = 0; to < order.length; to++) place[order[to]] = to
      return place
    }
    const notePlace = places(noteOrder)
    const barPlace = places(barOrder)
    const resolve = (made: Made): NoteRef => (made.bar ? { bar: true, index: barPlace[made.index] } : { bar: false, index: notePlace[made.index] })
    chart.notes = noteOrder.map((i) => this.notes[i])
    chart.bars = barOrder.map((i) => this.bars[i])
    chart.noteLists = this.lists.map((list) => list.map((entry) => ({ target: resolve(entry.target), isTail: entry.isTail })))
    for (let b = 0; b < chart.branches.length; b++) {
      const firsts = this.firstEntries[b]
      for (let r = 0; r < 3; r++) {
        const first = firsts[r]
        chart.branches[b].firstEntries[r] = first ? resolve(first) : undefined
      }
    }
    sortStable(chart.gogos, (g) => g.time)
    sortStable(chart.tempos, (t) => t.time)
    sortStable(chart.scrollClocks, (c) => c.time)
    sortStable(chart.laneAlphas, (a) => a.startTime)
    sortStable(chart.judgeMoves, (m) => m.time)
    linkJudgeMoves(chart.judgeMoves)
    moji.assign(chart)
    return chart
  }

  private flushCommands(): void {
    if (this.pendingNotes > 0) {
      // Recovery: the notes before the branch boundary are a measure of their own.
      this.fail(PROBLEMS.MissingCommaBeforeBranch)
      this.flush(false)
      return
    }
    const pending = this.pending
    this.pending = []
    for (const t of pending) {
      this.at(t)
      this.checkpoint()
      this.command(this.tokens[t])
    }
  }

  /**
   * The distinct heads still open on the routes being written (one head may sit on several),
   * in route order. Closing one of them leaves the others open, so the caller may close them
   * as it goes through the list.
   */
  private openRolls(): number[] {
    const heads: number[] = []
    for (let r = this.firstRoute(), last = this.lastRoute(); r <= last; r++) {
      const head = this.openRoll[r]
      if (head !== undefined && !heads.includes(head)) heads.push(head)
    }
    return heads
  }

  /**
   * Ends a long note here on the routes being written. One opened outside the routes is shared
   * by all three, and a note has one end, so ending it on a route is an error (it may run
   * through the branch and end after it). Recovery: the first route to end it gives its end; the
   * others still get the tail entry in their own lists.
   */
  private closeRoll(note: number, tailPadding: Fraction): void {
    const head = this.notes[note]
    if (this.inRoute() && head.branchId < 0) this.fail(PROBLEMS.RollEndsInRoute, this.where())
    const now = this.now()
    if (!this.closedRolls.has(note)) {
      this.closedRolls.add(note)
      head.endTime = now
      head.tailBpm = this.state.bpm
      head.endScrollClock = this.state.clock16 / 16
      const start = this.scoreStarts.get(note)
      if (start) {
        head.scoreDuration = this.state.scoreTime().sub(start).add(tailPadding)
        this.scoreStarts.delete(note)
      }
    }
    for (let r = this.firstRoute(), last = this.lastRoute(); r <= last; r++) {
      if (this.openRoll[r] === note) {
        this.openRoll[r] = undefined
        this.rollEndAfterBar[r] = Math.max(this.rollEndAfterBar[r] ?? now, now)
      }
    }
    this.entries().push({ target: { bar: false, index: note }, isTail: true })
    this.recorder?.tail(head, this.span)
  }

  private endBranch(): void {
    if (this.branch === undefined) return
    const id = this.branch
    // OpenTaiko: a branch without #N plays an empty normal route.
    if (!this.routesSeen[0]) this.warn(PROBLEMS.BranchWithoutNormal, id)
    const branch = this.chart.branches[id]
    // Match Fanmade's image renderer: omitted E uses N; omitted M uses E.
    if (!this.routesSeen[1]) branch.routes[1] = BranchRoute.Normal
    if (!this.routesSeen[2]) branch.routes[2] = branch.routes[1]
    branch.endTime = this.now()
    this.branch = undefined
    this.hasRoute = false
    this.branchBar = false
    // OpenTaiko GotoBranchEnd: every route's beat clock continues from here.
    this.addClockPoint()
  }

  private startBranch(arg: string): void {
    if (this.branch !== undefined) this.endBranch()
    this.addClockPoint()
    this.branchStart = this.state.copy()
    this.branchPlayed = this.played
    const branch: ChartBranch = {
      id: this.chart.branches.length,
      time: this.now(),
      endTime: 0,
      decisionTime: 0,
      condition: BranchCondition.None,
      thresholds: [
        [0, 0],
        [0, 0],
        [0, 0],
      ],
      bigOnly: false,
      less: false,
      holdRoutes: [false, false, false],
      firstEntries: [undefined, undefined, undefined],
      routes: [BranchRoute.Normal, BranchRoute.Expert, BranchRoute.Master],
    }
    this.readCondition(branch, arg)
    branch.decisionTime = this.judgeTime(branch.condition === BranchCondition.Drumroll || branch.condition === BranchCondition.BalloonHits)
    this.branch = this.chart.branches.length
    this.chart.branches.push(branch)
    this.recorder?.item(branch, this.span)
    this.firstEntries.push([undefined, undefined, undefined])
    this.routeLists = this.lists.length
    this.lists.push([], [], [])
    this.routesSeen = [false, false, false]
    this.hasRoute = false
    this.warnedCommonInBranch = false
  }

  /**
   * OpenTaiko judges a branch at the latest bar line before it (the start of the measure before
   * #BRANCHSTART), or four beats before the chart if there is none. For drumroll and balloon
   * conditions it waits for a roll ending in that last measure. Never after the branch itself.
   */
  private judgeTime(waitForRolls: boolean): number {
    let judge = maxOf(this.lastBar) ?? time.onGrid(-240000 / this.chart.bpm - this.offsetMs)
    const rollEnd = maxOf(this.rollEndAfterBar)
    if (waitForRolls && rollEnd !== undefined && rollEnd > judge) judge = Math.min(rollEnd, this.now())
    return judge
  }

  /**
   * OpenTaiko `#BRANCHSTART`: `type, expert, master[, l|m]`; a missing comma after the type is
   * tolerated. An empty or unreadable condition keeps the current route; unlike OpenTaiko,
   * which drops the whole command, an unknown type or range does the same.
   */
  private readCondition(target: ChartBranch, written: string): void {
    target.condition = BranchCondition.None
    const arg = written.replace(COMMA_AFTER_TYPE, ',')
    if (isBlank(arg)) return
    const parts = arg.split(',').map(trim)
    const expert = parts.length < 3 || parts[0].length === 0 ? undefined : tjaNumber(parts[1])
    const master = expert === undefined ? undefined : tjaNumber(parts[2])
    if (expert === undefined || master === undefined) {
      this.warn(PROBLEMS.BranchConditionUnreadable, arg)
      return
    }
    const upper = /^\p{Lu}/u.test(parts[0])
    const name = lowerInvariant(parts[0])
    const condition = Object.hasOwn(CONDITIONS, name) ? CONDITIONS[name] : undefined
    const range = parts.length > 3 ? parts[3] : ''
    if (condition === undefined || (range !== '' && range !== 'l' && range !== 'm')) {
      this.warn(PROBLEMS.BranchConditionUnreadable, arg)
      return
    }
    target.condition = condition
    // s is never big-only; d always is.
    target.bigOnly = name === 'd' || (upper && condition !== BranchCondition.Score)
    target.less = range === 'l'
    // TJA has one pair for every route the player may be on.
    target.thresholds = [
      [expert, master],
      [expert, master],
      [expert, master],
    ]
  }

  private selectRoute(selected: BranchRoute): void {
    // Recovery: a route marker out of a branch, or written twice, is ignored.
    if (this.branch === undefined) {
      this.fail(PROBLEMS.RouteWithoutBranch)
      return
    }
    if (this.routesSeen[selected]) {
      this.fail(PROBLEMS.DuplicateRoute, ROUTE_NAMES[selected])
      return
    }
    this.routesSeen[selected] = true
    this.state = this.branchStart.copy()
    this.played = this.branchPlayed
    this.route = selected
    this.hasRoute = true
    this.branchBar = true
  }

  private newNote(kind: NoteKind): ChartNote {
    const state = this.state
    const now = this.now()
    return {
      kind,
      time: now,
      endTime: now,
      beat: state.beat,
      bpm: state.bpm,
      scrollX: state.scrollX,
      scrollY: state.scrollY,
      tailBpm: 0,
      rawMs: state.rawMs,
      scrollMode: state.mode,
      scrollClock: state.clock16 / 16,
      endScrollClock: state.clock16 / 16,
      suddenShow: state.suddenShow,
      suddenMove: state.suddenMove,
      balloonHits: 0,
      scoreDuration: ZERO,
      moji: -1,
      branchId: this.branchId(),
      route: this.route,
      display: true,
      isBranchStart: false,
      partner: false,
    }
  }

  /**
   * A route without a list, or past its end, gives 5 hits (OpenTaiko's default for an empty
   * list; past the end it leaves 0, which no balloon can be popped at).
   */
  private nextBalloon(r: number): number {
    const list = this.balloons[r]
    const i = this.balloonIndex[r]++
    return i < list.length ? list[i] : 5
  }

  private setGogo(on: boolean): void {
    this.state.gogo = on
    const gogo: ChartGogo = { time: this.now(), on, branchId: this.branchId(), route: this.route }
    this.chart.gogos.push(gogo)
    this.recorder?.item(gogo, this.span)
  }

  /** Marks the current route, or every route outside a branch. */
  private track(perRoute: PerRoute, value: number | undefined): void {
    for (let r = 0; r < 3; r++) if (!this.inRoute() || r === this.route) perRoute[r] = value
  }

  private addBar(): ChartNote {
    if (this.branch !== undefined && !this.hasRoute && !this.warnedCommonInBranch) {
      // OpenTaiko: these measures are common, and each route then starts over them.
      this.warn(PROBLEMS.CommonNotesInBranch, this.where())
      this.warnedCommonInBranch = true
    }
    // A bar line is NoteKind 0, which is no note's kind.
    const bar = this.newNote(NoteKind.Bar)
    bar.display = this.state.barline
    bar.isBranchStart = this.branchBar
    bar.suddenShow = Infinity
    bar.suddenMove = Infinity
    // A bar line has no text; C# leaves its frame at 0.
    bar.moji = 0
    const made: Made = { bar: true, index: this.bars.length }
    this.bars.push(bar)
    this.entries().push({ target: made, isTail: false })
    if (this.branch !== undefined && this.hasRoute) {
      const firsts = this.firstEntries[this.branch]
      if (!firsts[this.route]) firsts[this.route] = made
    }
    this.branchBar = false
    this.track(this.lastBar, this.now())
    this.track(this.rollEndAfterBar, undefined)
    return bar
  }

  /**
   * One command. Those that set a number the chart cannot be read without (BPMCHANGE, MEASURE)
   * or that break the branch structure fail the block; the others, when they do not read, are
   * dropped with the command as the warning (as OpenTaiko drops them); an unknown command is
   * warned about by its name.
   */
  private command(command: string): void {
    const space = indexOfBlank(command)
    const key = commandKey(command)
    const arg = space < 0 ? '' : trim(command.slice(space + 1))
    let read = true
    switch (key) {
      case '#BPMCHANGE':
        this.bpmChange(arg)
        break
      case '#MEASURE':
        this.measure(command, arg)
        break
      case '#SCROLL': {
        // An unreadable SCROLL keeps the current one (OpenTaiko drops the command).
        const xy = scroll(arg)
        if (xy) [this.state.scrollX, this.state.scrollY] = xy
        else read = false
        break
      }
      case '#DELAY':
        read = this.delay(arg)
        break
      case '#GOGOSTART':
        this.setGogo(true)
        break
      case '#GOGOEND':
        this.setGogo(false)
        break
      case '#BARLINEOFF':
        this.state.barline = false
        break
      case '#BARLINEON':
        this.state.barline = true
        break
      case '#BRANCHSTART':
        this.startBranch(arg)
        break
      case '#BRANCHEND':
        if (this.branch === undefined) this.fail(PROBLEMS.BranchEndWithoutStart)
        else this.endBranch()
        break
      case '#N':
        this.selectRoute(BranchRoute.Normal)
        break
      case '#E':
        this.selectRoute(BranchRoute.Expert)
        break
      case '#M':
        this.selectRoute(BranchRoute.Master)
        break
      case '#SECTION':
        this.section()
        break
      case '#LEVELHOLD':
        // OpenTaiko: inside a route it holds that route once the branch chooses it; anywhere
        // else it holds the route being played from its time.
        if (this.branch !== undefined && this.hasRoute) this.chart.branches[this.branch].holdRoutes[this.route] = true
        else this.chart.levelHolds.push(this.now())
        break
      case '#NMSCROLL':
        this.state.mode = ScrollMode.Normal
        break
      case '#BMSCROLL':
        this.state.mode = ScrollMode.BMScroll
        break
      case '#HBSCROLL':
        this.state.mode = ScrollMode.HBScroll
        break
      case '#JPOSSCROLL':
        read = this.jposScroll(arg)
        break
      case '#SUDDEN':
        read = this.sudden(arg)
        break
      case '#LANE_ALPHA':
        read = this.laneAlpha(command, arg)
        break
      default:
        this.warn(PROBLEMS.UnknownCommand, key)
        break
    }
    if (!read) this.warn(PROBLEMS.CommandDropped, command)
  }

  private bpmChange(arg: string): void {
    const bpm = this.readNumber(arg)
    if (bpm === undefined) return
    if (!(bpm > 0) || bpm === Infinity) {
      this.fail(PROBLEMS.InvalidBpmChange)
      return
    }
    const exact = this.readFraction(arg)
    if (exact) this.setScoreBpm(exact)
    this.state.bpm = bpm
    const now = this.now()
    this.addTempo({ time: now, resumeTime: now, beat: this.state.beat, bpm, branchId: this.branchId(), route: this.route })
    this.addClockPoint()
  }

  private addTempo(tempo: ChartTempo): void {
    this.chart.tempos.push(tempo)
    this.recorder?.item(tempo, this.span)
  }

  private section(): void {
    const section: ChartSection = { time: this.now(), branchId: this.branchId(), route: this.route }
    this.chart.sections.push(section)
    this.recorder?.item(section, this.span)
  }

  /** OpenTaiko keeps the two numbers as floats and divides them as floats. */
  private measure(command: string, arg: string): void {
    const parts = arg.split('/')
    if (parts.length < 2) {
      this.fail(PROBLEMS.MeasureWithoutSlash, command)
      return
    }
    const beats = this.readNumber(parts[0])
    const unit = beats === undefined ? undefined : this.readNumber(parts[1])
    if (beats === undefined || unit === undefined) return
    const length = Math.fround(Math.fround(beats) / Math.fround(unit))
    if (!(length > 0) || length === Infinity) {
      this.fail(PROBLEMS.InvalidMeasure)
      return
    }
    const exactBeats = this.readFraction(parts[0])
    const exactUnit = exactBeats && this.readFraction(parts[1])
    if (exactBeats && exactUnit) {
      const exact = exactBeats.div(exactUnit)
      // A unit too small for the scoring clock (zero past forty decimals) ends the block, as in
      // C#; an editor's read notes it (see `setScoreBpm`).
      if (exact) this.state.scoreMeasure = exact
      else this.fail(PROBLEMS.NumberUnreadable, DIVIDE_BY_ZERO)
    }
    this.state.measure = length
  }

  private delay(arg: string): boolean {
    const delay = tjaNumber(arg)
    if (delay === undefined || !Number.isFinite(delay)) return false
    const state = this.state
    const exact = this.readFraction(arg)
    if (exact) state.setScoreTime(state.scoreTime().add(exact.mul(MILLION)))
    const start = this.now()
    // The beat clock keeps running through a delay (OpenTaiko dbNowBMScollTime).
    state.moveBy(delay * 1000, 0, (delay * 1000 * state.bpm) / 15000)
    this.addTempo({ time: start, resumeTime: this.now(), beat: state.beat, bpm: state.bpm, branchId: this.branchId(), route: this.route })
    return true
  }

  /**
   * OpenTaiko: `#JPOSSCROLL seconds move [direction]`; move is a real (across) or a complex
   * number (across and down) in 1280-wide pixels; direction 0 (the default) turns it around, as
   * notes move. Moves on every route count.
   */
  private jposScroll(arg: string): boolean {
    const jpos = words(arg)
    if (jpos.length < 2) return false
    const seconds = tjaNumber(spellInfinity(jpos[0]))
    if (seconds === undefined) return false
    const xy = scroll(jpos[1])
    if (!xy) return false
    let direction = 0
    if (jpos.length >= 3) {
      const read = parseInt(jpos[2])
      if (read === undefined) return false
      direction = read
    }
    let [x, y] = xy
    if (direction === 0) {
      x = -x
      y = -y
    }
    const judgeMove: ChartJudgeMove = { time: this.now(), duration: Math.max(0, 1000 * seconds), moveX: x, moveY: y, fromX: 0, fromY: 0 }
    this.chart.judgeMoves.push(judgeMove)
    this.recorder?.item(judgeMove, this.span)
    return true
  }

  /**
   * OpenTaiko: `#SUDDEN show move` in seconds, both required. Less than a millisecond means
   * unset; the move time is cut to whole milliseconds.
   */
  private sudden(arg: string): boolean {
    const times = words(arg)
    if (times.length < 2) return false
    const show = tjaNumber(times[0])
    if (show === undefined) return false
    const move = tjaNumber(times[1])
    if (move === undefined) return false
    this.state.suddenShow = Math.abs(Math.trunc(show * 1000)) >= 1 ? show : Infinity
    this.state.suddenMove = Math.abs(Math.trunc(move * 1000)) >= 1 ? Math.trunc(move * 1000) / 1000 : Infinity
    return true
  }

  /**
   * OurTaiko (not in OpenTaiko): `#LANE_ALPHA target[%] [ms]`. target is the lane background's
   * opacity, 0–100 percent; ms (default 0, cut to whole milliseconds) fades from here for that
   * long, or with a negative value fades from that long before up to here.
   */
  private laneAlpha(command: string, arg: string): boolean {
    const args = words(arg)
    if (args.length < 1 || args.length > 2) return false
    const percent = tjaNumber(args[0].endsWith('%') ? args[0].slice(0, -1) : args[0])
    if (percent === undefined || !(percent >= 0 && percent <= 100)) return false
    let ms = 0
    if (args.length === 2) {
      const read = tjaNumber(args[1])
      if (read === undefined || !Number.isFinite(read)) return false
      ms = read
    }
    const fade = Math.trunc(ms) / 1000
    const now = this.now()
    const alpha: ChartLaneAlpha = {
      time: now,
      startTime: Math.min(now, now + fade),
      endTime: Math.max(now, now + fade),
      alpha: percent / 100,
      branchId: this.branchId(),
      route: this.route,
    }
    // The game knows a route only once the branch is decided.
    if (this.branch !== undefined && this.hasRoute && alpha.startTime < this.chart.branches[this.branch].decisionTime) {
      this.warn(PROBLEMS.LaneAlphaBeforeDecision, this.branch, command)
    }
    this.chart.laneAlphas.push(alpha)
    this.recorder?.item(alpha, this.span)
    return true
  }

  /**
   * The measure waiting: its commands and notes, at the comma (or, without one, where it ends).
   * A bar line's source is its measure, from its first note to its comma.
   */
  private flush(atComma: boolean): void {
    const slots = this.pendingNotes
    const commaLine = this.line
    const commaSpan = this.span
    let index = 0
    let scorePosition = ZERO
    let bar: ChartNote | undefined
    let barStart = 0
    let barLength = 0
    this.slotCount = slots
    const pending = this.pending
    this.pending = []
    for (const t of pending) {
      const token = this.tokens[t]
      this.at(t)
      this.slot = index
      this.checkpoint()
      if (token[0] === '#') {
        this.command(token)
        continue
      }
      if (!bar) {
        bar = this.addBar()
        barStart = this.span.start
        barLength = this.state.measure
      }
      // A note character is its NoteKind in base 36 (G is 16), upper case only as in OpenTaiko;
      // 0 (blank), 8 (roll end) and E (unused) are read but make no note.
      this.place(token, slots, scorePosition)
      scorePosition = scorePosition.add(this.state.scoreStep(slots))
      this.state.step(slots)
      index++
    }
    // The comma: the measure's slots are all read.
    this.slot = index
    if (atComma) {
      this.span = commaSpan
      this.checkpoint()
    }
    if (!bar) {
      this.line = commaLine
      this.span = commaSpan
      bar = this.addBar()
      barStart = this.span.start
      barLength = this.state.measure
      this.state.moveMeasure()
    }
    this.state.end()
    this.chart.duration = Math.max(this.chart.duration, this.now())
    if (this.recorder) {
      const span = TextSpan.fromBounds(barStart, atComma ? commaSpan.end : this.span.end)
      this.recorder.item(bar, span)
      this.recorder.measure({
        index: this.measureIndex,
        playedIndex: this.played,
        span,
        startTime: bar.time,
        endTime: this.now(),
        bpm: bar.bpm,
        length: barLength,
        slots,
        branchId: bar.branchId,
        route: bar.route,
        bar,
      })
    }
    this.measureIndex++
    this.played++
    this.pendingNotes = 0
    this.slot = 0
    this.slotCount = 0
  }

  /**
   * What one note character of a measure of `slots` does where the cursor is; `scorePosition` is
   * its place in the measure on the scoring clock.
   */
  private place(token: string, slots: number, scorePosition: Fraction): void {
    const [type, partner] = noteValue(token)
    const kind = noteKindFromValue(type)
    // Recovery: a note the parser does not know is a blank; an inline count on a note that is not
    // a balloon, or one that does not read, is ignored.
    if (type !== 0 && type !== 8 && type !== UNUSED && kind === undefined) {
      this.fail(PROBLEMS.UnsupportedNote, token)
      return
    }
    let inlineHits: number | undefined
    if (token.length > 1) {
      if (type !== 7 && type !== 9) {
        this.fail(PROBLEMS.CountOnNonBalloon, token)
      } else {
        inlineHits = inlineBalloon(token)
        if (inlineHits === undefined) this.fail(PROBLEMS.InvalidBalloonCount, token)
      }
    }
    if (type === 0) return
    // OpenTaiko's roll rules (CTja, TaikoJiro compatibility): an 8 ends the open roll of the
    // routes being written and is a blank where none is open; a roll head while a roll is open is
    // a blank (the 9…9…8 kusudama); any other note ends the open roll where it stands and is then
    // placed itself.
    if (type === 8) {
      const open = this.openRolls()
      // A roll ended off the beat is scored a little past its end: a slot, a twelfth of a beat at most.
      let padding = ZERO
      if (open.length > 0 && !scorePosition.mul(FOUR).isInteger()) {
        const step = this.state.scoreStep(slots)
        padding = step.min(TWELFTH).mul(this.state.scoreBeatMicros)
      }
      for (const head of open) this.closeRoll(head, padding)
      if (open.length === 0) this.warn(PROBLEMS.StrayRollEnd, this.where())
      return
    }
    let blank = false
    for (const head of this.openRolls()) {
      if (type >= 5 && type <= 9) {
        this.warn(PROBLEMS.RollHeadInRoll, this.where())
        blank = true
      } else {
        this.warn(PROBLEMS.RollEndedByNote, type, this.where())
        this.closeRoll(head, ZERO)
      }
    }
    // OpenTaiko's unknown symbol: it ends an open roll as a note would, then is a blank.
    if (type === UNUSED) {
      this.warn(PROBLEMS.UnusedNoteE, this.where())
      return
    }
    if (blank || kind === undefined) return
    const note = this.newNote(kind)
    note.partner = partner
    if (isBalloon(note)) {
      // The list the count comes from: the route's, or outside a route the Normal one.
      const list = this.inRoute() ? this.route : 0
      const listed = this.balloonIndex[list] < this.balloons[list].length
      if (this.inRoute()) {
        note.balloonHits = this.nextBalloon(list)
      } else {
        note.balloonHits = this.nextBalloon(0)
        this.nextBalloon(1)
        this.nextBalloon(2)
      }
      // An inline count still takes its place in the lists.
      if (inlineHits !== undefined) note.balloonHits = inlineHits
      else if (!listed) this.warn(PROBLEMS.BalloonWithoutCount, BALLOON_HEADERS[list], this.where())
    }
    const long = isLong(note)
    const made = this.notes.length
    if (long) this.scoreStarts.set(made, this.state.scoreTime())
    this.notes.push(note)
    this.recorder?.note(note, this.span)
    this.entries().push({ target: { bar: false, index: made }, isTail: false })
    if (long) for (let r = this.firstRoute(), last = this.lastRoute(); r <= last; r++) this.openRoll[r] = made
  }
}

/**
 * C# `JudgeShift.Link`: in time order each move starts from the last one's end. A move still
 * running when the next starts ends then: it keeps its whole distance and goes that much faster.
 */
function linkJudgeMoves(moves: ChartJudgeMove[]): void {
  for (let i = 1; i < moves.length; i++) {
    const last = moves[i - 1]
    const current = moves[i]
    // C# Math.Max(0, long) on whole milliseconds.
    const reached = Math.max(0, subI64(time.ms(current.time), time.ms(last.time)))
    if (reached < last.duration) last.duration = reached
    current.fromX = last.fromX + last.moveX
    current.fromY = last.fromY + last.moveY
  }
}

/** C# `SortStable`: by time, keeping source order at one time. */
function sortStable<T>(list: T[], key: (item: T) => number): void {
  list.sort((a, b) => compareTo(key(a), key(b)))
}

/**
 * The order C# `List<ChartNote>.Sort((a, b) => a.Time.CompareTo(b.Time))` leaves: .NET's
 * introspective sort, which is not stable, so notes at one time (the routes of a branch) end up
 * in the places its partitioning gives them. The canonical text numbers notes by those places,
 * so the same algorithm runs here. Returns the indices in sorted order.
 */
export function dotnetSort(notes: readonly { time: number }[]): number[] {
  const keys = notes.map((_, i) => i)
  const times = notes.map((note) => note.time)
  const less = (a: number, b: number): boolean => compareTo(times[a], times[b]) < 0
  if (keys.length > 1) introSort(keys, 0, keys.length, 2 * (31 - Math.clz32(keys.length)) + 2, less)
  return keys
}

type Less = (a: number, b: number) => boolean

// Every function below works on `size` keys from `lo`, with indices counted from `lo` as .NET
// counts them in its spans.

function swapIfGreater(keys: number[], less: Less, i: number, j: number): void {
  if (less(keys[j], keys[i])) {
    const key = keys[i]
    keys[i] = keys[j]
    keys[j] = key
  }
}

function swap(keys: number[], i: number, j: number): void {
  const key = keys[i]
  keys[i] = keys[j]
  keys[j] = key
}

function introSort(keys: number[], lo: number, size: number, depth: number, less: Less): void {
  while (size > 1) {
    if (size <= 16) {
      if (size === 2) {
        swapIfGreater(keys, less, lo, lo + 1)
      } else if (size === 3) {
        swapIfGreater(keys, less, lo, lo + 1)
        swapIfGreater(keys, less, lo, lo + 2)
        swapIfGreater(keys, less, lo + 1, lo + 2)
      } else {
        insertionSort(keys, lo, size, less)
      }
      return
    }
    if (depth === 0) {
      heapSort(keys, lo, size, less)
      return
    }
    depth--
    const p = pickPivotAndPartition(keys, lo, size, less)
    introSort(keys, lo + p + 1, size - (p + 1), depth, less)
    size = p
  }
}

function pickPivotAndPartition(keys: number[], lo: number, size: number, less: Less): number {
  const hi = lo + size - 1
  const middle = lo + ((size - 1) >> 1)
  swapIfGreater(keys, less, lo, middle)
  swapIfGreater(keys, less, lo, hi)
  swapIfGreater(keys, less, middle, hi)
  const pivot = keys[middle]
  swap(keys, middle, hi - 1)
  let left = lo
  let right = hi - 1
  while (left < right) {
    while (less(keys[++left], pivot));
    while (less(pivot, keys[--right]));
    if (left >= right) break
    swap(keys, left, right)
  }
  if (left !== hi - 1) swap(keys, left, hi - 1)
  return left - lo
}

function insertionSort(keys: number[], lo: number, size: number, less: Less): void {
  for (let i = lo; i < lo + size - 1; i++) {
    const t = keys[i + 1]
    let j = i
    while (j >= lo && less(t, keys[j])) {
      keys[j + 1] = keys[j]
      j--
    }
    keys[j + 1] = t
  }
}

function heapSort(keys: number[], lo: number, size: number, less: Less): void {
  for (let i = size >> 1; i >= 1; i--) downHeap(keys, lo, i, size, less)
  for (let i = size; i > 1; i--) {
    swap(keys, lo, lo + i - 1)
    downHeap(keys, lo, 1, i - 1, less)
  }
}

function downHeap(keys: number[], lo: number, i: number, n: number, less: Less): void {
  const d = keys[lo + i - 1]
  while (i <= n >> 1) {
    let child = 2 * i
    if (child < n && less(keys[lo + child - 1], keys[lo + child])) child++
    if (!less(d, keys[lo + child - 1])) break
    keys[lo + i - 1] = keys[lo + child - 1]
    i = child
  }
  keys[lo + i - 1] = d
}
