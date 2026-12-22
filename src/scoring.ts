// The 真打 (shinuchi) scoring of a chart (`ShinuchiScoring.cs`): what a 良, a 可 and a long-note
// hit are worth, and the kiwami line. It depends on the chart alone and is not part of the
// canonical text: changing it changes no content hash.
//
//   c = 6 / 7.5 / 10 / 15 / 15 (Easy / Normal / Hard / Oni / Edit)
//   reserve(t) = ceil(9 × floor(c × t) / 8): the hits budgeted for t seconds of drumroll
//   H = reserve(T); B = Σ min(hits, reserve(its length)) over the balloons and kusudamas
//   A = 100 × (B + H)
//   良 = max(10, 10 × ceil((1000000 − A) / (10 × N))); 1000000 without judged notes
//   可 = half the 良, down to ten points
//   kiwami = max(1000000, N × 良 + A)
//
// N, B and T count the common notes and each branch's Master route (or the route drawn in its
// place).

import { ALL_ROUTES, BranchRoute, NoteKind, isBalloon, isDrumroll, resolveRoute, type ChartNote, type TaikoChart } from './chart.ts'
import { Fraction } from './fraction.ts'
import { difficultyOf } from './songInfo.ts'

/** Every hit of a drumroll, balloon or kusudama. */
export const LONG_HIT_POINTS = 100

const I32_MAX = 2147483647n
const MILLION = Fraction.from(1000000)

/**
 * Notes 1–4 and the Kadon (G): judged 良/可/不可 and counted for score and gauge. An Ad-Lib (F)
 * is not: hit, it scores and fills the gauge on top, as a bonus. Nor is a mine (C): hit, it
 * only costs.
 */
export function isJudgeable(note: ChartNote): boolean {
  return (
    note.kind === NoteKind.Don || note.kind === NoteKind.Ka || note.kind === NoteKind.BigDon || note.kind === NoteKind.BigKa || note.kind === NoteKind.Kadon
  )
}

/**
 * ceil(9 × floor(c × t) / 8): the hits budgeted for t microseconds of drumroll; none for a
 * reversed one.
 */
function rollReserve(microseconds: Fraction, rate: Fraction): bigint {
  if (!microseconds.isPositive()) return 0n
  // A million is not zero.
  const k = (microseconds.mul(rate).div(MILLION) ?? Fraction.default()).floor()
  return (k * 9n + 7n) / 8n
}

export class ShinuchiScoring {
  /** N: notes judged 良/可/不可 (1–4 and the Kadon). */
  judgeableNotes: number
  /**
   * Judgeable notes on each whole route (Normal, Expert, Master), which size the soul gauge
   * increments of that route.
   */
  routeNotes: [number, number, number]
  /**
   * B: the hits the balloons and kusudamas count, each at most what a drumroll of its
   * `scoreDuration` reserves. A `long` in C#; here a number: each balloon
   * adds less than 2^31, so the sum is exact for any chart with fewer than four million of them.
   */
  balloonHits: number
  /** T: the drumrolls' `scoreDuration` summed, in microseconds. A reversed roll (negative #DELAY) adds nothing. */
  rollMicroseconds: Fraction
  goodPoints: number
  okPoints: number
  /** Rank thresholds are 32-bit; a budget past that saturates at 2147483647. */
  kiwamiThreshold: number

  /** Use `ShinuchiScoring.of`. */
  private constructor(
    judgeableNotes: number,
    routeNotes: [number, number, number],
    balloonHits: number,
    rollMicroseconds: Fraction,
    goodPoints: number,
    okPoints: number,
    kiwamiThreshold: number,
  ) {
    this.judgeableNotes = judgeableNotes
    this.routeNotes = routeNotes
    this.balloonHits = balloonHits
    this.rollMicroseconds = rollMicroseconds
    this.goodPoints = goodPoints
    this.okPoints = okPoints
    this.kiwamiThreshold = kiwamiThreshold
  }

  /** Undefined for a course that names no difficulty (the C# throws `ArgumentException`). */
  static of(chart: TaikoChart): ShinuchiScoring | undefined {
    const difficulty = difficultyOf(chart.course)
    if (difficulty === undefined) return undefined
    // c: the drumroll hits a second is budgeted at.
    const rate = difficulty === 0 ? Fraction.from(6) : difficulty === 1 ? new Fraction(15, 2) : difficulty === 2 ? Fraction.from(10) : Fraction.from(15)
    const on = (note: ChartNote, route: BranchRoute): boolean => note.branchId < 0 || note.route === resolveRoute(chart.branches[note.branchId], route)
    let judgeable = 0
    let balloonHits = 0n
    let rollMicroseconds = Fraction.default()
    const routeNotes: [number, number, number] = [0, 0, 0]
    for (const note of chart.notes) {
      if (isJudgeable(note)) {
        for (const route of ALL_ROUTES) if (on(note, route)) routeNotes[route]++
      }
      // A branch without #M counts the route drawn in its place.
      if (!on(note, BranchRoute.Master)) continue
      if (isJudgeable(note)) {
        judgeable++
      } else if (isBalloon(note)) {
        const hits = BigInt(Math.max(0, note.balloonHits))
        const reserve = rollReserve(note.scoreDuration, rate)
        balloonHits += hits < reserve ? hits : reserve
      } else if (isDrumroll(note) && note.scoreDuration.isPositive()) {
        rollMicroseconds = rollMicroseconds.add(note.scoreDuration)
      }
    }
    const budget = (balloonHits + rollReserve(rollMicroseconds, rate)) * BigInt(LONG_HIT_POINTS)
    // With an exhausted budget a 良 is still worth ten points; the kiwami line keeps the budget.
    let goodPoints = 1000000
    if (judgeable !== 0) {
      const points = new Fraction(1000000n - budget, 10n * BigInt(judgeable)).ceiling() * 10n
      goodPoints = Number(points < 10n ? 10n : points)
    }
    let kiwami = BigInt(goodPoints) * BigInt(judgeable) + budget
    if (kiwami < 1000000n) kiwami = 1000000n
    if (kiwami > I32_MAX) kiwami = I32_MAX
    return new ShinuchiScoring(
      judgeable,
      routeNotes,
      Number(balloonHits),
      rollMicroseconds,
      goodPoints,
      Math.trunc(Math.trunc(goodPoints / 2) / 10) * 10,
      Number(kiwami),
    )
  }
}
