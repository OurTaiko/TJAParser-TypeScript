// The chart model: TJAParser's `Runtime/TaikoChart.cs`, the fields the play and the canonical
// text read. Notes and bars are in `TaikoChart.notes` / `bars`, sorted by time as the C# lists
// are; everything that refers to one does so by a `NoteRef`.

import type { Fraction } from './fraction.ts'

/** Numbered by their TJA character, as C# `NoteKind`; 0 is a bar line. */
export const NoteKind = {
  Bar: 0,
  Don: 1,
  Ka: 2,
  BigDon: 3,
  BigKa: 4,
  Roll: 5,
  BigRoll: 6,
  Balloon: 7,
  Kusudama: 9,
  Mine: 12,
  AdLib: 15,
  Kadon: 16,
} as const
export type NoteKind = (typeof NoteKind)[keyof typeof NoteKind]

const noteKinds: ReadonlySet<number> = new Set([1, 2, 3, 4, 5, 6, 7, 9, 12, 15, 16])

/** The kind a note's number names; undefined for a number that names none (0 included). */
export function noteKindFromValue(value: number): NoteKind | undefined {
  return noteKinds.has(value) ? (value as NoteKind) : undefined
}

export const BranchRoute = { Normal: 0, Expert: 1, Master: 2 } as const
export type BranchRoute = (typeof BranchRoute)[keyof typeof BranchRoute]
export const ALL_ROUTES: readonly BranchRoute[] = [0, 1, 2]

export const ScrollMode = { Normal: 0, BMScroll: 1, HBScroll: 2 } as const
export type ScrollMode = (typeof ScrollMode)[keyof typeof ScrollMode]

/** `#BRANCHSTART` conditions, numbered as C# `BranchCondition` (the number is in the canonical text). */
export const BranchCondition = {
  Accuracy: 0,
  Drumroll: 1,
  Score: 2,
  PercentPerfect: 3,
  JudgePerfect: 4,
  JudgeGood: 5,
  JudgeBad: 6,
  BalloonHits: 7,
  None: 8,
} as const
export type BranchCondition = (typeof BranchCondition)[keyof typeof BranchCondition]

export type ChartNote = {
  kind: NoteKind
  /** Seconds from the audio's start, on the grid of chart times (`number.ts`, `time.onGrid`). */
  time: number
  endTime: number
  beat: number
  bpm: number
  scrollX: number
  scrollY: number
  tailBpm: number
  rawMs: number
  scrollMode: ScrollMode
  scrollClock: number
  endScrollClock: number
  suddenShow: number
  suddenMove: number
  /** A 32-bit integer. */
  balloonHits: number
  /**
   * Exact scoring duration of a long note (drumroll, balloon, kusudama), in microseconds: what
   * `ShinuchiScoring` budgets its hits by. Not part of the canonical text.
   */
  scoreDuration: Fraction
  /** Frame of the text drawn under the note (`moji.ts`); -1 for none. */
  moji: number
  branchId: number
  route: BranchRoute
  display: boolean
  isBranchStart: boolean
  partner: boolean
}

export function isBalloon(note: ChartNote): boolean {
  return note.kind === NoteKind.Balloon || note.kind === NoteKind.Kusudama
}
export function isDrumroll(note: ChartNote): boolean {
  return note.kind === NoteKind.Roll || note.kind === NoteKind.BigRoll
}
export function isLong(note: ChartNote): boolean {
  return isDrumroll(note) || isBalloon(note)
}
export function isKa(note: ChartNote): boolean {
  return note.kind === NoteKind.Ka || note.kind === NoteKind.BigKa
}
export function isBig(note: ChartNote): boolean {
  return note.kind === NoteKind.BigDon || note.kind === NoteKind.BigKa || note.kind === NoteKind.BigRoll
}
export function isKadon(note: ChartNote): boolean {
  return note.kind === NoteKind.Kadon
}
export function isAdlib(note: ChartNote): boolean {
  return note.kind === NoteKind.AdLib
}
export function isMine(note: ChartNote): boolean {
  return note.kind === NoteKind.Mine
}
/** TJAP3's quirk: SUDDEN with an appearance but no move time hides rolls and balloons. */
export function suddenHidesRoll(note: ChartNote): boolean {
  return Number.isFinite(note.suddenShow) && note.suddenMove === Infinity
}

/** A note (index into `TaikoChart.notes`) or a bar (index into `bars`). */
export type NoteRef = { readonly bar: boolean; readonly index: number }

/** One object of an authored note list in source order; a long note appears twice (head, tail). */
export type ChartEntry = { target: NoteRef; isTail: boolean }

export type ChartBranch = {
  id: number
  time: number
  endTime: number
  decisionTime: number
  condition: BranchCondition
  /** `thresholds[from][0]` reaches Expert, `[from][1]` Master. */
  thresholds: [[number, number], [number, number], [number, number]]
  bigOnly: boolean
  less: boolean
  holdRoutes: [boolean, boolean, boolean]
  firstEntries: [NoteRef | undefined, NoteRef | undefined, NoteRef | undefined]
  routes: [BranchRoute, BranchRoute, BranchRoute]
}

export function resolveRoute(branch: ChartBranch, requested: BranchRoute): BranchRoute {
  return branch.routes[requested]
}
export function hasAllRoutes(branch: ChartBranch): boolean {
  return branch.routes[1] === BranchRoute.Expert && branch.routes[2] === BranchRoute.Master
}
export function sameFromEveryRoute(branch: ChartBranch): boolean {
  // C# compares with double.Equals: NaN equals NaN.
  const same = (a: number, b: number) => a === b || (Number.isNaN(a) && Number.isNaN(b))
  return [1, 2].every((r) => same(branch.thresholds[r][0], branch.thresholds[0][0]) && same(branch.thresholds[r][1], branch.thresholds[0][1]))
}
/** The route the condition picks for `value` when `from` is being played (Master first). */
export function chooseRoute(branch: ChartBranch, value: number, from: BranchRoute): BranchRoute {
  const [expert, master] = branch.thresholds[from]
  if (branch.less) {
    if (value < master) return BranchRoute.Master
    if (value < expert) return BranchRoute.Expert
    return BranchRoute.Normal
  }
  if (value >= master) return BranchRoute.Master
  if (value >= expert) return BranchRoute.Expert
  return BranchRoute.Normal
}

export type ChartClockPoint = { time: number; rawMs: number; clock: number; bpm: number; branchId: number; route: BranchRoute }
export type ChartSection = { time: number; branchId: number; route: BranchRoute }
export type ChartGogo = { time: number; on: boolean; branchId: number; route: BranchRoute }
export type ChartTempo = { time: number; bpm: number; beat: number; resumeTime: number; branchId: number; route: BranchRoute }

/** One `#JPOSSCROLL`, in OpenTaiko's 1280-wide pixels, down positive. */
export type ChartJudgeMove = { time: number; duration: number; moveX: number; moveY: number; fromX: number; fromY: number }

/** One `#LANE_ALPHA` fade of the lane background (appearance only; not in the canonical text). */
export type ChartLaneAlpha = { time: number; startTime: number; endTime: number; alpha: number; branchId: number; route: BranchRoute }

export type TaikoChart = {
  title: string
  subtitle: string
  course: string
  level: number
  bpm: number
  offset: number
  duration: number
  notes: ChartNote[]
  bars: ChartNote[]
  branches: ChartBranch[]
  sections: ChartSection[]
  scrollClocks: ChartClockPoint[]
  judgeMoves: ChartJudgeMove[]
  levelHolds: number[]
  gogos: ChartGogo[]
  tempos: ChartTempo[]
  laneAlphas: ChartLaneAlpha[]
  /** The common part, then one list per route of each branch. */
  noteLists: ChartEntry[][]
  warnings: string[]
}

export function defaultChart(): TaikoChart {
  return {
    title: 'Untitled',
    subtitle: '',
    course: 'Oni',
    level: 0,
    bpm: 120,
    offset: 0,
    duration: 0,
    notes: [],
    bars: [],
    branches: [],
    sections: [],
    scrollClocks: [],
    judgeMoves: [],
    levelHolds: [],
    gogos: [],
    tempos: [],
    laneAlphas: [],
    noteLists: [],
    warnings: [],
  }
}

/** A copy that shares nothing with the chart it was made from (a play changes its own). */
export function cloneChart(chart: TaikoChart): TaikoChart {
  const note = (n: ChartNote): ChartNote => ({ ...n })
  return {
    ...chart,
    notes: chart.notes.map(note),
    bars: chart.bars.map(note),
    branches: chart.branches.map((b) => ({
      ...b,
      thresholds: [[...b.thresholds[0]], [...b.thresholds[1]], [...b.thresholds[2]]] as ChartBranch['thresholds'],
      holdRoutes: [...b.holdRoutes] as ChartBranch['holdRoutes'],
      firstEntries: [...b.firstEntries] as ChartBranch['firstEntries'],
      routes: [...b.routes] as ChartBranch['routes'],
    })),
    sections: chart.sections.map((s) => ({ ...s })),
    scrollClocks: chart.scrollClocks.map((s) => ({ ...s })),
    judgeMoves: chart.judgeMoves.map((s) => ({ ...s })),
    levelHolds: [...chart.levelHolds],
    gogos: chart.gogos.map((s) => ({ ...s })),
    tempos: chart.tempos.map((s) => ({ ...s })),
    laneAlphas: chart.laneAlphas.map((s) => ({ ...s })),
    noteLists: chart.noteLists.map((list) => list.map((e) => ({ ...e }))),
    warnings: [...chart.warnings],
  }
}
