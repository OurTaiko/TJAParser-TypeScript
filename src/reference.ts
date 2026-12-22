// What this parser is compared with the C# library by: the lines `tjaparser-reference`
// (TJAParser, dotnet~/OurTaiko.TjaParser.Reference) writes for each block of a file, written
// here from this parser's own reading. Equal lines mean an equal canonical text (the hash) and
// equal scoring, note text and scoring durations. `compare.sh` has the C# library write its lines;
// `tests/parser.test.ts` compares.

import { hashFile, type BlockHash } from './canonical.ts'
import { isLong, type TaikoChart } from './chart.ts'
import { TjaError } from './parser.ts'
import { ShinuchiScoring } from './scoring.ts'

/**
 * What is read from a block beyond its canonical text:
 * `good,ok,kiwami,N,route notes ×3,B,T | each note's moji | each long note's score duration`.
 */
export function details(chart: TaikoChart): string {
  const s = ShinuchiScoring.of(chart)
  if (!s) return 'no scoring'
  const scoring = [s.goodPoints, s.okPoints, s.kiwamiThreshold, s.judgeableNotes, ...s.routeNotes, s.balloonHits, s.rollMicroseconds].join(',')
  const mojis = chart.notes.map((note) => note.moji).join(',')
  const durations = chart.notes
    .filter(isLong)
    .map((note) => note.scoreDuration.toString())
    .join(',')
  return `${scoring}|${mojis}|${durations}`
}

/** A block's line without its file: course, side, then the hash and the details, or `error`. */
export function line(block: BlockHash): string {
  if (block.hash !== undefined && block.chart) return `${block.course}\t${block.side}\t${block.hash}\t${details(block.chart)}`
  return `${block.course}\t${block.side}\terror`
}

/** A file's lines; a file refused whole has the one line `-`, `-`, `refused`. */
export function lines(text: string): string[] {
  try {
    return hashFile(text).map(line)
  } catch (error) {
    if (!(error instanceof TjaError)) throw error
    return ['-\t-\trefused']
  }
}
