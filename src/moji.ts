// The text under each note, by the arcade rules (`NoteMoji.cs`). Frames of notes/moji:
// ドン ド コ カッ カ ドン(大) カッ(大) 連打ー 連打(大)ー ふうせん ーっ!! くすだま カドン.

import { NoteKind, isAdlib, isLong, type ChartEntry, type ChartNote, type TaikoChart } from './chart.ts'

export const DON = 0
export const DON_SHORT = 1
export const KO = 2
export const KA = 3
export const KA_SHORT = 4
export const BIG_DON = 5
export const BIG_KA = 6
export const ROLL = 7
export const BIG_ROLL = 8
export const BALLOON = 9
export const TAIL = 10
export const KUSUDAMA = 11
export const KADON = 12
/** No text: an Ad-Lib is not drawn, and a mine is drawn bare. */
export const NONE = -1

// Gaps in quarter-note beats.
const EIGHTH = 0.5
const TWENTY_FOURTH = 1 / 6
const TOLERANCE = 1e-3
// コ needs this many small dons: exactly 3, an odd run from 11, or an even run from 10 before a long note.
const TRIPLE = 3
const LONG_ODD_RUN = 11
const RUN_BEFORE_LONG = 10

/** Each list is processed alone, so streams never join the common part and a branch route. */
export function assign(chart: TaikoChart): void {
  for (const list of chart.noteLists) assignList(chart.notes, list)
}

/**
 * A hidden Ad-Lib has no text and does not break or join the streams around it. A mine is
 * drawn, so it takes its place in a stream like any note, but has no text and is not a don.
 */
export function assignList(all: ChartNote[], entries: readonly ChartEntry[]): void {
  const notes: ChartNote[] = []
  for (const entry of entries) {
    if (entry.target.bar || entry.isTail) continue
    const note = all[entry.target.index]
    if (isAdlib(note)) note.moji = NONE
    else notes.push(note)
  }
  for (let start = 0, end: number; start < notes.length; start = end + 1) {
    // A stream is a run of gaps shorter than an eighth. Notes outside such runs stand alone,
    // except that consecutive ones exactly an eighth apart form a stream.
    end = start
    while (joins(notes, end, true)) end++
    const dense = end > start
    if (!dense) while (joins(notes, end, false)) end++
    assignStream(notes, start, end, dense)
  }
}

function gap(notes: readonly ChartNote[], i: number): number {
  return notes[i + 1].beat - notes[i].beat
}

/** Whether notes[i + 1] continues the stream of notes[i]. A long note may end a stream but never continues one. */
function joins(notes: readonly ChartNote[], i: number, dense: boolean): boolean {
  if (i + 1 >= notes.length || isLong(notes[i])) return false
  const between = gap(notes, i)
  if (dense) return between < EIGHTH - TOLERANCE
  // An eighth stream stops before the first note of a dense one.
  return Math.abs(between - EIGHTH) <= TOLERANCE && !joins(notes, i + 1, true)
}

/** `i` may be one before the first note: then there is no such gap. */
function isEighth(notes: readonly ChartNote[], i: number): boolean {
  return i >= 0 && i + 1 < notes.length && Math.abs(gap(notes, i) - EIGHTH) <= TOLERANCE
}

function base(kind: NoteKind): number {
  switch (kind) {
    case NoteKind.Ka:
      return KA
    case NoteKind.BigDon:
      return BIG_DON
    case NoteKind.BigKa:
      return BIG_KA
    case NoteKind.Roll:
      return ROLL
    case NoteKind.BigRoll:
      return BIG_ROLL
    case NoteKind.Balloon:
      return BALLOON
    case NoteKind.Kusudama:
      return KUSUDAMA
    case NoteKind.Kadon:
      return KADON
    default:
      return DON
  }
}

function assignStream(notes: readonly ChartNote[], start: number, end: number, dense: boolean): void {
  for (let i = start; i <= end; i++) {
    const note = notes[i]
    // The last note is ドン／カッ unless it follows within a twenty-fourth.
    const full = i === end && (i === start || gap(notes, i - 1) > TWENTY_FOURTH + TOLERANCE)
    if (note.kind === NoteKind.Don) note.moji = full ? DON : DON_SHORT
    else if (note.kind === NoteKind.Ka) note.moji = full ? KA : KA_SHORT
    else if (note.kind === NoteKind.Mine) note.moji = NONE
    else note.moji = base(note.kind)
  }
  // コ only in streams of small dons; a dense one may end on a long note.
  const beforeLong = dense && isLong(notes[end])
  const dons = end - start + (beforeLong ? 0 : 1)
  for (let i = start; i < start + dons; i++) if (notes[i].kind !== NoteKind.Don) return
  let alternate: boolean
  // An eighth triple is ドコドン unless it sits an eighth away from both neighbours.
  if (!dense) alternate = dons === TRIPLE && !(isEighth(notes, start - 1) && isEighth(notes, end))
  else if (beforeLong) alternate = dons >= RUN_BEFORE_LONG && dons % 2 === 0
  else alternate = dons === TRIPLE || (dons >= LONG_ODD_RUN && dons % 2 === 1)
  if (!alternate) return
  for (let i = start + 1; i < start + dons; i += 2) notes[i].moji = KO
}
