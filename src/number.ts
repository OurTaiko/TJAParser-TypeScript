// Numbers as TJAParser reads them (`TjaNumber.cs`, `TjaTime.cs`) and the .NET behaviours they
// lean on: `double.Parse` with `NumberStyles.Float`, `int.Parse`, `Math.Round`, the `R` format
// and the casts to whole numbers.

import { eqIgnoreAsciiCase, trim } from './text.ts'

// .NET's number parser: white space is U+0009–U+000D and the space; a number may be followed by
// NUL characters (a C string's end), which are ignored.
const DOUBLE = /^[\t-\r ]*([+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?)[\t-\r ]*\0*$/
const INT = /^[\t-\r ]*([+-]?\d+)[\t-\r ]*\0*$/

/**
 * .NET `double.TryParse(text, NumberStyles.Float, InvariantCulture)`: leading and trailing white
 * space, a sign, digits with a decimal point, an exponent. What is no such number may still be
 * `Infinity` or `NaN` by name, in any case, signed, between any Unicode white space.
 */
export function parseDouble(text: string): number | undefined {
  const match = DOUBLE.exec(text)
  // The decimal is already known to be plain: `Number` rounds it correctly, as .NET does.
  if (match) return Number(match[1])
  const name = trim(text)
  if (eqIgnoreAsciiCase(name, 'Infinity') || eqIgnoreAsciiCase(name, '+Infinity')) return Infinity
  if (eqIgnoreAsciiCase(name, '-Infinity')) return -Infinity
  if (eqIgnoreAsciiCase(name, 'NaN') || eqIgnoreAsciiCase(name, '+NaN') || eqIgnoreAsciiCase(name, '-NaN')) return NaN
  return undefined
}

/** .NET `int.TryParse(text)` (`NumberStyles.Integer`): undefined past 32 bits. */
export function parseInt(text: string): number | undefined {
  const match = INT.exec(text)
  if (!match) return undefined
  const value = Number(match[1])
  if (value < -2147483648 || value > 2147483647) return undefined
  return value === 0 ? 0 : value
}

/** `TjaNumber.Normalize`: a trailing comma is dropped and a comma inside is a decimal point. */
export function normalize(value: string): string {
  const text = trim(value)
  let end = text.length
  while (end > 0 && (text[end - 1] === ',' || text[end - 1] === ' ')) end--
  return text.slice(0, end).replaceAll(',', '.')
}

/** `TjaNumber.TryParse`. */
export function tjaNumber(value: string): number | undefined {
  return parseDouble(normalize(value))
}

/** .NET `Math.Round(value)`: to the nearest whole number, halves to the even one. */
export function roundTiesEven(value: number): number {
  // Math.round takes halves up; only a half needs another answer.
  return Math.abs(value % 1) === 0.5 ? 2 * Math.round(value / 2) : Math.round(value)
}

/** .NET `MidpointRounding.AwayFromZero`: halves away from zero. */
export function roundAway(value: number): number {
  return value < 0 ? -Math.round(-value) : Math.round(value)
}

/** .NET `Math.Round(value, digits)`: to even, by scaling with a power of ten. */
export function roundDigits(value: number, digits: number): number {
  if (Math.abs(value) < 1e16) {
    const power = POWERS[digits] ?? Number(`1e${digits}`)
    return roundTiesEven(value * power) / power
  }
  return value
}

const POWERS: number[] = Array.from({ length: 16 }, (_, digits) => Number(`1e${digits}`))

/** A cast to a 32-bit integer (C# `(int)` on .NET 9 and later): toward zero, kept in range, NaN as 0. */
export function toI32(value: number): number {
  if (Number.isNaN(value)) return 0
  return Math.max(-2147483648, Math.min(2147483647, Math.trunc(value))) + 0
}

const I64_LIMIT = 2 ** 63

/**
 * A cast to a 64-bit integer (C# `(long)`), as a number: toward zero, NaN as 0,
 * kept in range. The largest 64-bit integer is not a double, so it comes out as 2^63.
 */
export function toI64(value: number): number {
  if (Number.isNaN(value)) return 0
  return Math.max(-I64_LIMIT, Math.min(I64_LIMIT, Math.trunc(value))) + 0
}

/** Whether sums of two such integers are exact as numbers. */
function small(value: number): boolean {
  return value > -4503599627370496 && value < 4503599627370496
}

function i64(value: number): bigint {
  return value >= I64_LIMIT ? 0x7fffffffffffffffn : BigInt(value)
}

/**
 * `a < b + c` for 64-bit integers held as numbers (`toI64`), as C# compares `long`s: the sum is
 * exact, which a number cannot keep past 2^53, and past 64 bits it wraps around.
 */
export function lessThanSumI64(a: number, b: number, c: number): boolean {
  return small(b) && small(c) ? a < b + c : i64(a) < BigInt.asIntN(64, i64(b) + i64(c))
}

/**
 * `a - b` of two such integers, as C# subtracts two `long`s (past 64 bits it wraps around), as
 * the double that difference converts to.
 */
export function subI64(a: number, b: number): number {
  return small(a) && small(b) ? a - b : Number(BigInt.asIntN(64, i64(a) - i64(b)))
}

/** C# `double.CompareTo`: NaN is below everything and equal to itself. */
export function compareTo(a: number, b: number): number {
  if (a < b) return -1
  if (a > b) return 1
  if (a === b) return 0
  if (Number.isNaN(a)) return Number.isNaN(b) ? 0 : -1
  return 1
}

/** `TjaTime`: chart times are seconds on a grid of a thousandth of a millisecond. */
export const time = {
  /** A chart time from milliseconds: the nearest point of the grid, halves away from zero. */
  onGrid(ms: number): number {
    return roundAway(ms * 1000) / 1e6
  },

  /** A chart time in milliseconds, exact to the grid. */
  millis(seconds: number): number {
    return roundAway(seconds * 1e6) / 1000
  },

  /**
   * A time in whole milliseconds, cut toward zero. A `long` in C#; here a
   * number holding that integer (`toI64`): exact for every time a chart can have, and past 2^53
   * still the same double the 64-bit integer converts to.
   */
  ms(seconds: number): number {
    return toI64(roundDigits(seconds * 1000, 6))
  },

  /** A time cut to its whole millisecond, in seconds (`TjaTime.Truncate`). */
  truncate(seconds: number): number {
    return time.ms(seconds) / 1000
  },
}

/**
 * .NET `double.ToString("R", InvariantCulture)` (.NET Core 3.0 and later): the shortest digits
 * that read back to the same double; scientific (`1E+17`, `1E-05`) when the decimal exponent is
 * 17 or more, or below -4. Callers handle NaN, infinities and zero themselves.
 */
export function formatR(value: number): string {
  // The same shortest digits JavaScript writes, taken from its exponent form: `1.2345e-5`.
  const scientific = value.toExponential()
  const e = scientific.indexOf('e')
  const exponent = Number(scientific.slice(e + 1))
  const negative = scientific.charCodeAt(0) === 0x2d
  const mantissa = scientific.slice(negative ? 1 : 0, e)
  const digits = mantissa.length > 1 ? mantissa[0] + mantissa.slice(2) : mantissa
  let out = negative ? '-' : ''
  if (exponent >= 17 || exponent < -4) {
    out += digits[0]
    if (digits.length > 1) out += '.' + digits.slice(1)
    out += 'E' + (exponent < 0 ? '-' : '+') + String(Math.abs(exponent)).padStart(2, '0')
  } else if (exponent < 0) {
    out += '0.' + '0'.repeat(-exponent - 1) + digits
  } else {
    const whole = exponent + 1
    if (digits.length <= whole) out += digits + '0'.repeat(whole - digits.length)
    else out += digits.slice(0, whole) + '.' + digits.slice(whole)
  }
  return out
}
