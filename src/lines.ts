// The line reader: TJAParser's `Runtime/TjaLines.cs`. Comments, case and block boundaries are
// decided here, for the parser, the block list and the editor alike.

import { eqIgnoreAsciiCase, isWhiteSpace, startsWithIgnoreAsciiCase, trim, upperInvariant } from './text.ts'
import { TextSpan } from './textSpan.ts'

export const LineKind = {
  /** `KEY:VALUE` outside a chart block. */
  Header: 0,
  /** `#START`, with its player (`P1`, `P2`) as `value`. */
  Start: 1,
  /** `#END`, or where a block without one ends (`implicit`). */
  End: 2,
  /** A note line or command inside `#START` … `#END`. */
  Body: 3,
  /** Anything else outside a block. */
  Other: 4,
} as const
export type LineKind = (typeof LineKind)[keyof typeof LineKind]

export type TjaLine = {
  kind: LineKind
  text: string
  /** A header's upper-case key. */
  key: string
  /** A header's trimmed value; `#START`'s player. */
  value: string
  implicit: boolean
  /** 1-based line of the file. */
  line: number
}

/**
 * Where a line's text stands in the file (`read` with positions, for an editor): `text[i]` is at
 * `sourceOffset(i)`. A line without comments is one stretch of the file; a line with comments is
 * several, kept as pairs (index in the text, offset in the file). An implicit #END has no text
 * and stands where the line that ended its block starts (or at the end of the file).
 */
export class LineSource {
  readonly offset: number
  private readonly pieces: readonly number[] | undefined

  constructor(offset: number, pieces?: readonly number[]) {
    this.offset = offset
    this.pieces = pieces
  }

  sourceOffset(index: number): number {
    const pieces = this.pieces
    if (pieces === undefined) return this.offset + index
    let k = 0
    while (k + 2 < pieces.length && pieces[k + 2] <= index) k += 2
    return pieces[k + 1] + (index - pieces[k])
  }

  /**
   * The file's span of `text[from..to)`: from its first to its last character (comments inside
   * included); empty where `from` stands when there are none.
   */
  span(from: number, to: number): TextSpan {
    return to <= from ? new TextSpan(this.sourceOffset(from), 0) : TextSpan.fromBounds(this.sourceOffset(from), this.sourceOffset(to - 1) + 1)
  }
}

function asciiLetter(code: number): boolean {
  return (code >= 0x41 && code <= 0x5a) || (code >= 0x61 && code <= 0x7a)
}

/** `#START` in any case, then anything but a letter: `#STARTP1` is another command. */
function isStart(line: string): boolean {
  return startsWithIgnoreAsciiCase(line, '#START') && (line.length === 6 || !asciiLetter(line.charCodeAt(6)))
}

/** `^COURSE\s*:` in any case. */
function isCourseLine(line: string): boolean {
  if (!startsWithIgnoreAsciiCase(line, 'COURSE')) return false
  let i = 6
  while (i < line.length && isWhiteSpace(line.charCodeAt(i))) i++
  return line[i] === ':'
}

function made(kind: LineKind, text: string, line: number, key = '', value = '', implicit = false): TjaLine {
  return { kind, text, key, value, implicit, line }
}

/**
 * The file's meaningful lines: without the BOM, `//` and `/* *\/` comments or surrounding
 * spaces; empty lines are skipped. CRLF and a lone CR end a line as LF does. Every Start gets
 * an End: a block without `#END` ends at the next `COURSE:`, `#START` or the file's end.
 *
 * With `positions`, each line's place in the file is added to it beside the line.
 */
export function read(text: string, positions?: LineSource[]): TjaLine[] {
  const lines: TjaLine[] = []
  let inBlock = false
  const comment = { open: false }
  // The pieces of a commented line, as (index in what is kept, offset in the file).
  const pieces: number[] | undefined = positions ? [] : undefined
  let number = 0
  let next = 0
  while (next < text.length && text.charCodeAt(next) === 0xfeff) next++
  // The last line is the (maybe empty) text after the final break.
  while (next <= text.length) {
    const start = next
    let end = start
    while (end < text.length) {
      const code = text.charCodeAt(end)
      if (code === 0x0a || code === 0x0d) break
      end++
    }
    if (end >= text.length) next = text.length + 1
    else next = end + (text.charCodeAt(end) === 0x0d && text.charCodeAt(end + 1) === 0x0a ? 2 : 1)
    number++
    if (pieces) pieces.length = 0
    const line = uncomment(text.slice(start, end), comment, pieces, start)
    if (line.length === 0) continue
    const source = pieces && sourceOf(text, start, pieces)
    const starts = isStart(line)
    if (inBlock && (starts || isCourseLine(line))) {
      inBlock = false
      if (source) positions?.push(new LineSource(source.offset))
      lines.push(made(LineKind.End, '#END', number, '', '', true))
    }
    if (source) positions?.push(source)
    if (starts) {
      inBlock = true
      lines.push(made(LineKind.Start, line, number, '', upperInvariant(trim(line.slice(6)))))
    } else if (eqIgnoreAsciiCase(line, '#END')) {
      inBlock = false
      lines.push(made(LineKind.End, line, number))
    } else if (inBlock) {
      lines.push(made(LineKind.Body, line, number))
    } else {
      const colon = line.indexOf(':')
      if (colon < 0) lines.push(made(LineKind.Other, line, number))
      else lines.push(made(LineKind.Header, line, number, upperInvariant(trim(line.slice(0, colon))), trim(line.slice(colon + 1))))
    }
  }
  if (inBlock) {
    positions?.push(new LineSource(text.length))
    lines.push(made(LineKind.End, '#END', number, '', '', true))
  }
  return lines
}

/** Where a line that is not empty stands: from its first character kept, `pieces` of a commented one. */
function sourceOf(text: string, start: number, pieces: readonly number[]): LineSource {
  if (pieces.length === 0) {
    let offset = start
    while (isWhiteSpace(text.charCodeAt(offset))) offset++
    return new LineSource(offset)
  }
  // The last number is how many spaces were trimmed off the start of what was kept.
  const lead = pieces[pieces.length - 1]
  const map: number[] = []
  for (let k = 0; k + 1 < pieces.length; k += 2) map.push(pieces[k] - lead, pieces[k + 1])
  return new LineSource(new LineSource(0, map).sourceOffset(0), map)
}

/**
 * One line without its comments, trimmed. `//` runs to the end of the line; `/* … *\/` may span
 * lines and leaves a space within a line. Neither can be escaped, so `TITLE:http://…` ends at
 * `http:`, as in OpenTaiko.
 *
 * `pieces`, when given, gets the kept pieces of a line with comments and then the number of
 * spaces trimmed off their start (see `sourceOf`); it stays empty for a line kept whole.
 */
function uncomment(line: string, comment: { open: boolean }, pieces: number[] | undefined, start: number): string {
  if (!comment.open && !line.includes('/')) return trim(line)
  let kept = ''
  let i = 0
  while (i < line.length) {
    if (comment.open) {
      const close = line.indexOf('*/', i)
      if (close < 0) break
      comment.open = false
      pieces?.push(kept.length, start + close)
      kept += ' '
      i = close + 2
      continue
    }
    const slash = line.indexOf('//', i)
    const block = line.indexOf('/*', i)
    pieces?.push(kept.length, start + i)
    if (block < 0 || (slash >= 0 && slash < block)) {
      kept += line.slice(i, slash < 0 ? line.length : slash)
      break
    }
    kept += line.slice(i, block)
    comment.open = true
    i = block + 2
  }
  if (pieces) {
    let lead = 0
    while (lead < kept.length && isWhiteSpace(kept.charCodeAt(lead))) lead++
    pieces.push(lead)
  }
  return trim(kept)
}
