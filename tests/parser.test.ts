// This parser against the C# one (TJAParser-CSharp), which is the reference. `compare.sh` has the C#
// library write its generated corpus and the files of tests/cases into reference/out, with what it
// reads from every block of every file (expected.tsv: the content hash, which covers the whole
// canonical text, the scoring, each note's text frame and each long note's exact scoring
// duration). The same files are read here and must give the same lines. Without that directory the
// comparison is skipped: run the script first.
//
// The rest are the readings that have no line in that file, with the answers .NET 10 gives.

import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { expect, test } from 'vitest'
import * as canonical from '../src/canonical.ts'
import { Fraction } from '../src/fraction.ts'
import * as judgeShift from '../src/judgeShift.ts'
import * as laneAlpha from '../src/laneAlpha.ts'
import { LineKind, read as readLines } from '../src/lines.ts'
import { formatR, parseDouble, parseInt, roundDigits, time, tjaNumber } from '../src/number.ts'
import { TjaError, dotnetSort, parse, scroll } from '../src/parser.ts'
import * as reference from '../src/reference.ts'
import { sha256Hex } from '../src/sha256.ts'
import * as songInfo from '../src/songInfo.ts'
import { upperInvariant } from '../src/text.ts'

const here = resolve(dirname(fileURLToPath(import.meta.url)), '..')
const dir = join(here, 'reference/out/files')
const expected = join(dir, 'expected.tsv')
const missing = !existsSync(expected)

test.skipIf(missing)(
  missing ? `reads what the C# library reads (skipped: no ${expected}; run compare.sh)` : 'reads what the C# library reads',
  () => {
    // What the C# library wrote for each file, a line a block; a file it lists no block of has none.
    const wanted = new Map<string, string[]>()
    for (const line of readFileSync(expected, 'utf8').split('\n')) {
      if (line.length === 0) continue
      const tab = line.indexOf('\t')
      const name = line.slice(0, tab)
      const lines = wanted.get(name)
      if (lines) lines.push(line.slice(tab + 1))
      else wanted.set(name, [line.slice(tab + 1)])
    }
    const files = readdirSync(dir).filter((name) => name.endsWith('.tja'))
    expect(files.length, 'the reference is too small').toBeGreaterThan(600)
    for (const name of wanted.keys()) expect(files, 'a file the C# library read is gone').toContain(name)
    let blocks = 0
    const wrong: string[] = []
    for (const name of files) {
      const want = wanted.get(name) ?? []
      // As the bytes are, without dropping a BOM: the line reader does that.
      const got = reference.lines(readFileSync(join(dir, name), 'utf8'))
      blocks += want.length
      if (got.length !== want.length) wrong.push(`${name}: C# lists ${want.length} blocks, TypeScript ${got.length}`)
      for (let i = 0; i < Math.min(got.length, want.length); i++) {
        if (got[i] !== want[i]) wrong.push(`${name}\n  C#         ${clip(want[i])}\n  TypeScript ${clip(got[i])}`)
      }
    }
    console.log(`${files.length} files, ${blocks} blocks: ${wrong.length} differ`)
    expect(wrong.slice(0, 20), `${wrong.length} blocks differ`).toEqual([])
  },
  120000,
)

/** A line cut where it stops fitting a report, keeping its start (course, side, hash, scoring). */
function clip(line: string): string {
  return line.length > 400 ? `${line.slice(0, 400)}… (${line.length} characters)` : line
}

test('formats numbers like .NET', () => {
  expect(formatR(1.5)).toBe('1.5')
  expect(formatR(120)).toBe('120')
  expect(formatR(-0.375)).toBe('-0.375')
  expect(formatR(0.0001)).toBe('0.0001')
  expect(formatR(0.00001)).toBe('1E-05')
  expect(formatR(9.5e-5)).toBe('9.5E-05')
  expect(formatR(1e15)).toBe('1000000000000000')
  expect(formatR(1e16)).toBe('10000000000000000')
  expect(formatR(1.5e16)).toBe('15000000000000000')
  expect(formatR(1e17)).toBe('1E+17')
  expect(formatR(1e21)).toBe('1E+21')
  expect(formatR(1e-7)).toBe('1E-07')
  expect(formatR(1.2345e-5)).toBe('1.2345E-05')
  expect(formatR(-2.5e20)).toBe('-2.5E+20')
  expect(formatR(999999999999999.9)).toBe('999999999999999.9')
  expect(formatR(123456789012345.0)).toBe('123456789012345')
  expect(formatR(1.2345678901234568e17)).toBe('1.2345678901234568E+17')
  expect(formatR(0.1 + 0.2)).toBe('0.30000000000000004')
  expect(formatR(5e-324)).toBe('5E-324')
  expect(formatR(1.7976931348623157e308)).toBe('1.7976931348623157E+308')
  expect(formatR(123456789.123456789)).toBe('123456789.12345679')
  expect(canonical.number(-0)).toBe('0')
  expect(canonical.number(NaN)).toBe('nan')
  expect(canonical.number(-Infinity)).toBe('-inf')
  expect(canonical.number(9007199254740992)).toBe('9007199254740992')
  expect(canonical.number(-1e-5)).toBe('-1E-05')
})

test('reads numbers like .NET', () => {
  expect(tjaNumber('120,5')).toBe(120.5)
  expect(tjaNumber(' 120, ')).toBe(120)
  expect(parseDouble('inf')).toBeUndefined()
  expect(parseDouble('-Infinity')).toBe(-Infinity)
  expect(parseDouble('+infinity')).toBe(Infinity)
  expect(parseDouble('1e')).toBeUndefined()
  expect(parseDouble('1e+')).toBeUndefined()
  expect(parseDouble('.')).toBeUndefined()
  expect(parseDouble('.e5')).toBeUndefined()
  expect(parseDouble('.5')).toBe(0.5)
  expect(parseDouble('5.')).toBe(5)
  expect(parseDouble('5.e5')).toBe(500000)
  expect(parseDouble('+.5e-3')).toBe(0.0005)
  expect(parseDouble('\t1\n')).toBe(1)
  expect(parseDouble('\u00a01')).toBeUndefined()
  expect(parseDouble('1 e5')).toBeUndefined()
  expect(parseDouble('- 1')).toBeUndefined()
  expect(parseDouble('1e400')).toBe(Infinity)
  expect(parseDouble('1e-400')).toBe(0)
  expect(Object.is(parseDouble('-0'), -0)).toBe(true)
  // .NET's own: a signed NaN, a name between any white space, NULs after a number.
  expect(parseDouble('+NaN')).toBeNaN()
  expect(parseDouble('-nan')).toBeNaN()
  expect(parseDouble('\u00a0NaN\u00a0')).toBeNaN()
  expect(parseDouble('\u0131nfinity')).toBeUndefined()
  expect(parseDouble('1.5\0')).toBe(1.5)
  expect(parseDouble('1.5 \0')).toBe(1.5)
  expect(parseDouble('1.5\0 ')).toBeUndefined()
  expect(parseDouble('NaN\0')).toBeUndefined()
  expect(parseDouble('\0')).toBeUndefined()
  expect(parseInt(' +5 ')).toBe(5)
  expect(Object.is(parseInt('-0'), 0)).toBe(true)
  expect(parseInt('1\0\0')).toBe(1)
  expect(parseInt('2147483647')).toBe(2147483647)
  expect(parseInt('2147483648')).toBeUndefined()
  expect(parseInt('-2147483648')).toBe(-2147483648)
  expect(parseInt('5 5')).toBeUndefined()
  expect(parseInt('\u0665')).toBeUndefined()
  expect(parseInt('1.0')).toBeUndefined()
  expect(time.ms(1.9999999999)).toBe(2000)
  expect(time.ms(-0.0005)).toBe(0)
  expect(time.ms(NaN)).toBe(0)
  expect(time.ms(Infinity)).toBe(2 ** 63)
  expect(time.onGrid(-0.0005)).toBe(-0.000001)
  expect(roundDigits(2.5, 0)).toBe(2)
  expect(roundDigits(3.5, 0)).toBe(4)
  expect(roundDigits(-2.5, 0)).toBe(-2)
  expect(roundDigits(123456.7890125, 6)).toBe(123456.789012)
  expect(roundDigits(0.1234575, 6)).toBe(0.123458)
  // The product is rounded before the division, as in .NET.
  expect(roundDigits(1000000000000000.5, 12)).toBe(1000000000000000.6)
  expect(roundDigits(1e300, 6)).toBe(1e300)
})

test('reads decimals exactly', () => {
  const same = (text: string, numerator: bigint, denominator: bigint) => expect(Fraction.parse(text)?.toString()).toBe(`${numerator}/${denominator}`)
  same('120,5', 241n, 2n)
  same('1.5e2', 150n, 1n)
  same('-0.25 ,', -1n, 4n)
  same('+.5', 1n, 2n)
  same('5.', 5n, 1n)
  expect(Fraction.parse('1e401')).toBeUndefined()
  expect(Fraction.parse('abc')).toBeUndefined()
  expect(Fraction.parse('Infinity')).toBeUndefined()
  // What a double takes (white space after the digits) and BigInteger does not.
  expect(Fraction.parse('1.5\t,')).toBeUndefined()
  expect(tjaNumber('1.5\t,')).toBe(1.5)
  // Past forty places: rounded half away from zero.
  same(`0.${'0'.repeat(40)}5`, 1n, 10n ** 40n)
  same(`0.${'0'.repeat(40)}4`, 0n, 1n)
  // C# counts a NUL after the digits as a decimal place.
  same('1.5\0', 3n, 20n)
  const f = new Fraction(-7, 2)
  expect([f.floor(), f.ceiling()]).toEqual([-4n, -3n])
  expect(new Fraction(1, 3).lt(new Fraction(1, 2))).toBe(true)
  expect(new Fraction(2, -4).toString()).toBe('-1/2')
  expect(Fraction.new(1, 0)).toBeUndefined()
  expect(new Fraction(9007199254740993n, 1n).toF64()).toBe(9007199254740992)
})

test('reads lines, comments and blocks', () => {
  const lines = readLines('\uFEFFTITLE:a // b\r\nCOURSE:Oni\r#START P1\n1, /* x */ 2,\n/* open\nstill */ #end\nCOURSE:Easy\n#start\n1,')
  expect(lines.map((line) => line.kind)).toEqual([
    LineKind.Header,
    LineKind.Header,
    LineKind.Start,
    LineKind.Body,
    LineKind.End,
    LineKind.Header,
    LineKind.Start,
    LineKind.Body,
    LineKind.End,
  ])
  expect(lines[0].value).toBe('a')
  expect(lines[2].value).toBe('P1')
  expect(lines[3].text).toBe('1,   2,')
  expect(lines[4].implicit).toBe(false)
  expect(lines[8].implicit).toBe(true)
  // .NET's invariant upper case: one character to one, and the dotless i is not I.
  expect(upperInvariant('ſtraße ı ﬀ')).toBe('STRAßE ı ﬀ')
  // JavaScript's trim would take the BOM inside the file and leave U+0085.
  expect(readLines('TITLE:\uFEFFa\u0085')[0].value).toBe('\uFEFFa')
})

test('reads what a chart names beside it', () => {
  const info = songInfo.read(readLines('WAVE:a.ogg\nBGMOVIE:movie.mp4\nMOVIEOFFSET:-1.5\nBGIMAGE: back.png \nSCENEPRESET: night \nLYRICS: a.lrc, ,b.lrc\nCOURSE:Oni\n#START\n1,\n#END'))
  expect(info).toMatchObject({ wave: 'a.ogg', movie: 'movie.mp4', movieOffset: -1.5, bgImage: 'back.png', scenePreset: 'night', lyrics: ['a.lrc', 'b.lrc'] })
  expect(songInfo.read(readLines('COURSE:Oni\n#START\n1,\n#END')).bgImage).toBe('')
})

test('sorts like .NET', () => {
  // The order .NET 10 gives `List.Sort` by `a[i] = (i * 7) % 5` over 40 items.
  const notes = Array.from({ length: 40 }, (_, i) => ({ time: (i * 7) % 5 }))
  expect(dotnetSort(notes)).toEqual([
    0, 20, 15, 30, 10, 25, 35, 5, 23, 8, 33, 28, 13, 3, 38, 18, 6, 21, 1, 36, 16, 26, 11, 31, 34, 29, 19, 14, 9, 4, 24, 39, 27, 22, 17, 12, 32, 7, 2, 37,
  ])
})

test('reads #SCROLL', () => {
  expect(scroll('1.5')).toEqual([1.5, 0])
  expect(scroll('1+2i')).toEqual([1, 2])
  expect(scroll('1 2i')).toEqual([1, 2])
  expect(scroll('-i')).toEqual([0, -1])
  expect(scroll('1e-1 -2.5i')).toEqual([0.1, -2.5])
  // As the C# regex splits it: "-" alone does not read.
  expect(scroll('1e-1 - 2.5i')).toBeUndefined()
  expect(scroll('x')).toBeUndefined()
  expect(scroll('inf')).toEqual([Infinity, 0])
  // .NET's case-insensitive match takes İ for an i.
  expect(scroll('\u0130NF')).toEqual([Infinity, 0])
})

test('hashes with SHA-256', () => {
  const hex = (text: string) => sha256Hex(new TextEncoder().encode(text))
  expect(hex('')).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
  expect(hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
  expect(hex('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')).toBe('248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1')
  expect(hex('a'.repeat(1000000))).toBe('cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0')
})

test('judge shift and lane alpha read as the reference', () => {
  // #JPOSSCROLL 1 200 1 at 2 s, then back in half a second at 4 s; #LANE_ALPHA 20 500 at 2 s.
  const text = 'BPM:120\nCOURSE:Oni\nLEVEL:8\n#START\n1111,\n#JPOSSCROLL 1 200 1\n#LANE_ALPHA 20 500\n1111,\n#JPOSSCROLL 0.5 200 0\n1111,\n#END\n'
  const chart = parse(text, 'Oni', 'single')
  const shift = (seconds: number) => judgeShift.at(chart.judgeMoves, seconds)
  expect([shift(1), shift(2.5), shift(3.5), shift(4.25), shift(9)]).toEqual([
    [0, 0],
    [150, 0],
    [300, 0],
    [150, 0],
    [0, 0],
  ])
  expect(judgeShift.maxAcross(chart.judgeMoves)).toBe(300)
  const alpha = (seconds: number) => laneAlpha.at(chart.laneAlphas, seconds)
  expect([alpha(1), alpha(2.25), alpha(3)]).toEqual([1, 0.6, 0.2])
})

test('words warnings and errors as the C# library does', () => {
  const text =
    'BPM:120\nBALLOON:x\nCOURSE:Oni\nLEVEL:8\n#START\n8,\n#FOO 1\n#SCROLL x\n7005,\n1E,\n#BRANCHSTART q,1,2\n1,\n#M\n9,\n' +
    '#LANE_ALPHA 50 -9000\n#BRANCHSTART p,1,2\n#N\n1\n'
  expect(parse(text).warnings).toEqual([
    'BALLOON:x (line 2)',
    '#END missing (line 19)',
    'A stray 8 with no roll to end is treated as a blank (measure 1, line 6)',
    '#FOO (line 7)',
    '#SCROLL x (line 8)',
    'A balloon has no count in BALLOON; it takes 5 hits (measure 2, line 9)',
    'A roll head inside a roll is treated as a blank (measure 2, line 9)',
    'An unended roll is ended by a note of type 1 (measure 3, line 10)',
    'The unused note E is treated as a blank (measure 3, line 10)',
    '#BRANCHSTART q,1,2 (line 11)',
    'Notes between #BRANCHSTART and its first #N/#E/#M are common and overlap the routes (measure 4, line 12)',
    'A balloon has no count in BALLOONMAS; it takes 5 hits (measure M-4, line 14)',
    '#LANE_ALPHA on a route starts before branch 0 is decided: #LANE_ALPHA 50 -9000 (line 15)',
    'Branch 0 has no #N: its normal route is empty (line 16)',
    'Last measure without a comma (line 18)',
    'An unended roll is ended by #END (line 19)',
  ])
  const error = (body: string, bpm = '120'): string | undefined => canonical.hashFile(`BPM:${bpm}\n#START\n${body}\n#END`)[0].error
  expect(error('1D,')).toBe('Unsupported TJA note: D')
  expect(error('1[3],')).toBe('A balloon count on a note that is not a balloon: 1[3]')
  expect(error('1,', 'x,')).toBe("The input string 'x' was not in a correct format.")
  expect(error('#MEASURE 4\n1,')).toBe('Invalid MEASURE (a/b): #MEASURE 4')
  expect(error('5,\n#BRANCHSTART p,1,2\n#N\n8,')).toBe(
    'A long note opened before the routes ends inside one (measure N-2): end it before #BRANCHSTART or after the branch.',
  )
  expect(error('#BRANCHSTART p,1,2\n#N\n1,\n#N\n1,')).toBe('Duplicate branch route: Normal')
  // Where the C# ends with an exception of .NET's own: a division by zero, a number BigInteger does not read.
  expect(error('1,', '1e-50')).toBe('Attempted to divide by zero.')
  expect(error('#DELAY 1\t,\n1,')).toBe('Exact timing number is unreadable.')
})

test('hashes a block as if its OFFSET were 0', () => {
  const file = (offset: string) => `BPM:133\nOFFSET:${offset}\nCOURSE:Oni\nLEVEL:8\n#START\n1011,\n5008,\n#BPMCHANGE 99.5\n1212,\n#END\n`
  const [early] = canonical.hashFile(file('-1.2345'), true)
  const [late] = canonical.hashFile(file('0.75'), true)
  const [none] = canonical.hashFile(file('0'), true)
  expect(early.hash).not.toBe(late.hash)
  expect(early.hashWithoutOffset).toBe(late.hashWithoutOffset)
  expect(none.hashWithoutOffset).toBe(none.hash)
  expect(early.chart?.offset).toBe(-1.2345)
  expect(canonical.hashFile(file('0.75'))[0].hashWithoutOffset).toBeUndefined()
})

test('refuses what the C# library refuses', () => {
  const kind = (run: () => unknown): string => {
    try {
      run()
    } catch (error) {
      if (error instanceof TjaError) return error.kind
      throw error
    }
    return 'read'
  }
  expect(kind(() => parse('  \n'))).toBe('format')
  expect(kind(() => parse('BPM:120\n#START\n1,\n#END', 'Oni', 'p3'))).toBe('argument')
  expect(kind(() => parse('BPM:120\n#START\n1,\n#END', 'Hard'))).toBe('format')
  expect(kind(() => parse('BPM:120\n#START\n1D,\n#END'))).toBe('notSupported')
  expect(kind(() => parse('BPM:120\n#START\n1,\n#END'))).toBe('read')
  expect(kind(() => canonical.hashFile('COURSE:Tower\n#START\n1,\n#END'))).toBe('format')
})
