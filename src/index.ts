// OurTaiko's TJA parser in TypeScript: the line reader, the parser, the chart model, the canonical
// text with its content hash, the 真打 scoring, the notes' text and where notes are on the lane.
// The C# library (TJAParser-CSharp, `Runtime/`) is the reference; compare.sh holds this to it.
// Each module can also be taken by its name (`tjaparser/lines`).

export * from './chart.ts'
export * as canonical from './canonical.ts'
export * as fraction from './fraction.ts'
export * as judgeShift from './judgeShift.ts'
export * as laneAlpha from './laneAlpha.ts'
export * as lines from './lines.ts'
export * as moji from './moji.ts'
export * as number from './number.ts'
export * as parser from './parser.ts'
export * as reference from './reference.ts'
export * as scoring from './scoring.ts'
export * as scroll from './scroll.ts'
export * as songInfo from './songInfo.ts'
export * as text from './text.ts'
export { LineKind } from './lines.ts'
export { TjaError, parse } from './parser.ts'
export type { SongInfo, TjaBlock } from './songInfo.ts'
