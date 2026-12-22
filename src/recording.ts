// What an editor's read of a block keeps beyond the chart: every problem where it is, and where
// each part of the chart is written. The parser (`parser.ts`) tells a `Recorder` as it reads; a
// read for play has none. What is made of it (diagnostics, completion …) is the editor's.

import type { BranchRoute, ChartNote, NoteKind, ScrollMode } from './chart.ts'
import type { LineSource } from './lines.ts'
import type { ProblemArg, TjaDiagnosticKind } from './problems.ts'
import type { TextSpan } from './textSpan.ts'

/**
 * One measure of an analysed block (C# `ChartMeasure`): its number as written, across routes,
 * where it is written (first note to comma), when it starts and ends, the BPM and length (in
 * whole notes: 1 is 4/4) it starts with, its note slots, and its bar line.
 */
export type ChartMeasure = {
  readonly index: number
  /**
   * Its number as a player meets it: the routes of a branch each count on from the branch's
   * start, and the measures after it from the last route written (as their times do).
   */
  readonly playedIndex: number
  readonly span: TextSpan
  readonly startTime: number
  readonly endTime: number
  readonly bpm: number
  readonly length: number
  readonly slots: number
  /** -1 on the common part. */
  readonly branchId: number
  readonly route: BranchRoute
  readonly bar: ChartNote
}

/**
 * What is in force at a position of a block (C# `TjaPositionState`). `time`, `beat`, `bpm`,
 * `scrollX`, `scrollY`, `scrollMode`, `suddenShow` and `suddenMove` are what a note written there
 * would get.
 */
export type TjaPositionState = {
  readonly time: number
  readonly beat: number
  readonly bpm: number
  /** The measure's length in whole notes (#MEASURE 3/4 is 0.75). */
  readonly measureLength: number
  readonly scrollX: number
  readonly scrollY: number
  readonly scrollMode: ScrollMode
  readonly barline: boolean
  readonly gogo: boolean
  readonly suddenShow: number
  readonly suddenMove: number
  /** The measure being written (its `index`), the note slot in it, and how many it has (0 and 0 between measures). */
  readonly measure: number
  /** Its number as played (`ChartMeasure.playedIndex`). */
  readonly playedMeasure: number
  readonly slot: number
  readonly slots: number
  /**
   * The branch being written (-1 outside one), and its route (undefined before the first
   * #N/#E/#M, where notes are common, and outside a branch).
   */
  readonly branchId: number
  readonly route: BranchRoute | undefined
  /** The kind of the roll still open on the route being written, if any. */
  readonly openRoll: NoteKind | undefined
  /**
   * The list the next balloon takes its count from, its place there, and the count: from the list
   * (`balloonListed`), or 5 past its end.
   */
  readonly balloonList: string
  readonly balloonIndex: number
  readonly nextBalloonHits: number
  readonly balloonListed: boolean
}

export interface Recorder {
  /** Where each of the lines read stands (`lines.read` with positions). */
  readonly positions: readonly LineSource[]
  /** An offset to stop at with the state before the first token at or after it (C# `StateAt`); -1 reads the block whole. */
  readonly captureAt: number
  problem(kind: TjaDiagnosticKind, message: string, args: readonly ProblemArg[], line: number, span: TextSpan): void
  /** A bar line, or an event of the chart (tempo, gogo, section, judge move, lane alpha, branch), by the object in the chart. */
  item(item: object, span: TextSpan): void
  note(note: ChartNote, span: TextSpan): void
  tail(note: ChartNote, span: TextSpan): void
  measure(measure: ChartMeasure): void
}
