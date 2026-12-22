// The block list of a file: the part of TJAParser's `Runtime/SongInfo.cs` that the content hash
// and a player need (every `#START` block with its course and side, and the headers a player
// reads). Titles by language, makers and the other header fields are not here.

import { LineKind, type TjaLine } from './lines.ts'
import { parseInt, tjaNumber, toI32 } from './number.ts'
import { TjaError, hasNote, sideOfStart } from './parser.ts'
import { eqIgnoreAsciiCase, startsWithIgnoreAsciiCase, trim } from './text.ts'

/** TJA COURSE names of Easy..Ura, as charts, scores and servers spell them. */
export const COURSE_NAMES = ['Easy', 'Normal', 'Hard', 'Oni', 'Edit'] as const

/** The difficulty (0 Easy … 4 Ura/Edit) a COURSE value names, if it names one. */
export function difficultyOf(course: string): number | undefined {
  const value = trim(course).split('_')[0]
  const n = parseInt(value)
  if (n !== undefined) return n >= 0 && n < COURSE_NAMES.length ? n : undefined
  if (eqIgnoreAsciiCase(value, 'Ura')) return 4
  const named = COURSE_NAMES.findIndex((name) => eqIgnoreAsciiCase(value, name))
  return named < 0 ? undefined : named
}

/** One `#START` block of a file, in file order. */
export type TjaBlock = {
  line: number
  /** COURSE as written, passed back to `parser.parse`. */
  course: string
  difficulty: number
  side: string
  level: number
  isBranching: boolean
  hasNotes: boolean
}

export type SongInfo = {
  title: string
  subtitle: string
  wave: string
  movie: string
  movieOffset: number
  /** BGIMAGE, as written: the picture behind the play, relative to the chart. */
  bgImage: string
  bpm: number
  offset: number
  /** SCENEPRESET: the name of the play backdrop the chart asks for. */
  scenePreset: string
  /** LYRICS (or LYRICFILE): the lyric files in the order written. Only the first such header is read, as in OpenTaiko. */
  lyrics: string[]
  blocks: TjaBlock[]
}

/**
 * Every block is one the game can list: an unsupported COURSE, a repeated difficulty and side,
 * or a `#START` player other than P1/P2 refuse the whole file (a `TjaError` of kind `format`).
 */
export function read(lines: readonly TjaLine[]): SongInfo {
  // Whole-file checks first: an unsupported course anywhere stops the read.
  for (const line of lines) {
    if (line.kind === LineKind.Header && line.key === 'COURSE' && difficultyOf(line.value) === undefined) {
      throw new TjaError('format', `Unsupported COURSE '${line.value}' (line ${line.line}).`)
    }
  }
  const info: SongInfo = { title: 'Untitled', subtitle: '', wave: '', movie: '', movieOffset: 0, bgImage: '', bpm: 120, offset: 0, scenePreset: '', lyrics: [], blocks: [] }
  let course = 'Oni'
  let level = 0
  for (const line of lines) {
    switch (line.kind) {
      case LineKind.Start: {
        if (line.value !== '' && line.value !== 'P1' && line.value !== 'P2') {
          throw new TjaError('format', `#START takes P1 or P2, not '${line.value}' (line ${line.line}).`)
        }
        // Checked above: every COURSE names a difficulty, and so does the default.
        const difficulty = difficultyOf(course) ?? 3
        const side = sideOfStart(line.value)
        const twice = info.blocks.find((b) => b.difficulty === difficulty && b.side === side)
        if (twice) {
          throw new TjaError('format', `${COURSE_NAMES[difficulty]}/${side} is written twice (lines ${twice.line} and ${line.line}).`)
        }
        info.blocks.push({ line: line.line, course, difficulty, side, level, isBranching: false, hasNotes: false })
        break
      }
      case LineKind.Body: {
        // A body line follows a #START.
        const block = info.blocks[info.blocks.length - 1]
        if (startsWithIgnoreAsciiCase(line.text, '#BRANCHSTART')) block.isBranching = true
        else if (line.text[0] !== '#' && hasNote(line.text)) block.hasNotes = true
        break
      }
      case LineKind.Header: {
        const value = line.value
        switch (line.key) {
          case 'TITLE':
            info.title = value
            break
          case 'SUBTITLE':
            info.subtitle = value.replace(/^[-+]+/, '')
            break
          case 'WAVE':
            info.wave = value
            break
          case 'BGMOVIE':
            info.movie = value
            break
          case 'BGIMAGE':
            info.bgImage = value
            break
          case 'MOVIEOFFSET':
            info.movieOffset = tjaNumber(value) ?? 0
            break
          case 'SCENEPRESET':
            info.scenePreset = trim(value)
            break
          case 'LYRICS':
          case 'LYRICFILE':
            if (info.lyrics.length > 0) break
            info.lyrics = value
              .split(',')
              .map(trim)
              .filter((file) => file.length > 0)
            break
          case 'BPM':
            info.bpm = tjaNumber(value) ?? info.bpm
            break
          case 'OFFSET':
            info.offset = tjaNumber(value) ?? 0
            break
          case 'COURSE':
            course = value
            level = 0
            break
          case 'LEVEL':
            level = toI32(tjaNumber(value) ?? 0)
            break
        }
        break
      }
    }
  }
  return info
}
