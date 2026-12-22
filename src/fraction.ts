// An exact rational number (`TjaFraction.cs`): the scoring clock's numbers never pass through a
// float. On JavaScript's `bigint`.

import { normalize } from './number.ts'

/** Decimal places kept when reading a number: far past a double's 17 significant digits. */
const MAX_DECIMALS = 40n
/** A power of ten past a double's range (about 1e308). */
const MAX_MAGNITUDE = 400n

function gcd(a: bigint, b: bigint): bigint {
  if (a < 0n) a = -a
  if (b < 0n) b = -b
  while (b !== 0n) [a, b] = [b, a % b]
  return a
}

// .NET `BigInteger.TryParse` with `AllowLeadingSign`: an optional sign and digits, nothing else
// but NUL characters after them, which .NET's number parser ignores.
const INTEGER = /^([+-]?\d+)\0*$/

function integer(text: string): bigint | undefined {
  const match = INTEGER.exec(text)
  if (!match) return undefined
  return BigInt(match[1][0] === '+' ? match[1].slice(1) : match[1])
}

/** Numerator over a positive denominator, in lowest terms. The default is zero. */
export class Fraction {
  private readonly top: bigint
  private readonly bottom: bigint

  /** Throws for a zero denominator, as the C# constructor does; `Fraction.new` gives undefined instead. */
  constructor(numerator: bigint | number = 0n, denominator: bigint | number = 1n) {
    let top = BigInt(numerator)
    let bottom = BigInt(denominator)
    if (bottom === 0n) throw new RangeError('A fraction over zero.')
    if (bottom < 0n) {
      top = -top
      bottom = -bottom
    }
    if (bottom !== 1n) {
      const divisor = gcd(top, bottom)
      if (divisor !== 1n) {
        top /= divisor
        bottom /= divisor
      }
    }
    this.top = top
    this.bottom = bottom
  }

  /** Undefined for a zero denominator. */
  static new(numerator: bigint | number, denominator: bigint | number): Fraction | undefined {
    return BigInt(denominator) === 0n ? undefined : new Fraction(numerator, denominator)
  }

  static fromInt(value: bigint | number): Fraction {
    return new Fraction(value, 1n)
  }

  /** A whole number. */
  static from(value: bigint | number): Fraction {
    return new Fraction(value, 1n)
  }

  /** Zero. */
  static default(): Fraction {
    return ZERO
  }

  numerator(): bigint {
    return this.top
  }

  denominator(): bigint {
    return this.bottom
  }

  isZero(): boolean {
    return this.top === 0n
  }

  isPositive(): boolean {
    return this.top > 0n
  }

  isInteger(): boolean {
    return this.bottom === 1n
  }

  floor(): bigint {
    const quotient = this.top / this.bottom
    return this.top % this.bottom < 0n ? quotient - 1n : quotient
  }

  ceiling(): bigint {
    const quotient = this.top / this.bottom
    return this.top % this.bottom > 0n ? quotient + 1n : quotient
  }

  /** As a double, for showing: the nearest the division of the two parts gives. */
  toF64(): number {
    return Number(this.top) / Number(this.bottom)
  }

  /**
   * Reads the decimal spelling directly, including exponents and TJA decimal commas, rounded
   * half away from zero to forty places. Undefined only for a spelling that is not a decimal
   * number, or one past a double's range.
   */
  static parse(text: string): Fraction | undefined {
    let spelled = normalize(text)
    let exponent = 0n
    const e = spelled.search(/[eE]/)
    if (e >= 0) {
      const read = integer(spelled.slice(e + 1))
      if (read === undefined) return undefined
      exponent = read
      spelled = spelled.slice(0, e)
    }
    const dot = spelled.indexOf('.')
    // C# counts every character after the point, a trailing NUL too.
    let scale = BigInt(dot < 0 ? 0 : spelled.length - dot - 1) - exponent
    if (dot >= 0) spelled = spelled.slice(0, dot) + spelled.slice(dot + 1)
    let digits = integer(spelled)
    if (digits === undefined) return undefined
    if (digits === 0n) return ZERO
    if (scale < 0n) {
      // digits ≥ 1, so the value is at least 10^-scale.
      if (-scale > MAX_MAGNITUDE) return undefined
      return new Fraction(digits * 10n ** -scale, 1n)
    }
    if (scale > MAX_DECIMALS) {
      // Dropping more places than the digits has leaves less than 0.1 of the last kept place,
      // which rounds to zero.
      const drop = scale - MAX_DECIMALS
      if (drop > BigInt(spelled.length)) return ZERO
      const unit = 10n ** drop
      // Truncating division, as BigInteger.DivRem.
      let quotient = digits / unit
      const remainder = digits % unit
      if ((remainder < 0n ? -remainder : remainder) * 2n >= unit) quotient += digits < 0n ? -1n : 1n
      digits = quotient
      scale = MAX_DECIMALS
    }
    return new Fraction(digits, 10n ** scale)
  }

  /** `numerator/denominator`, as the C# `TjaFraction.ToString`. */
  toString(): string {
    return `${this.top}/${this.bottom}`
  }

  neg(): Fraction {
    return this.top === 0n ? this : new Fraction(-this.top, this.bottom)
  }

  add(other: Fraction): Fraction {
    if (this.top === 0n) return other
    if (other.top === 0n) return this
    if (this.bottom === other.bottom) return new Fraction(this.top + other.top, this.bottom)
    return new Fraction(this.top * other.bottom + other.top * this.bottom, this.bottom * other.bottom)
  }

  sub(other: Fraction): Fraction {
    return this.add(other.neg())
  }

  mul(other: Fraction): Fraction {
    return new Fraction(this.top * other.top, this.bottom * other.bottom)
  }

  /** Undefined when dividing by zero. */
  div(other: Fraction): Fraction | undefined {
    return other.top === 0n ? undefined : new Fraction(this.top * other.bottom, this.bottom * other.top)
  }

  /** -1, 0 or 1: below, equal to or above `other`. */
  cmp(other: Fraction): -1 | 0 | 1 {
    const left = this.top * other.bottom
    const right = other.top * this.bottom
    return left < right ? -1 : left > right ? 1 : 0
  }

  eq(other: Fraction): boolean {
    return this.top === other.top && this.bottom === other.bottom
  }

  lt(other: Fraction): boolean {
    return this.cmp(other) < 0
  }

  gt(other: Fraction): boolean {
    return this.cmp(other) > 0
  }

  min(other: Fraction): Fraction {
    return other.cmp(this) < 0 ? other : this
  }

  max(other: Fraction): Fraction {
    return other.cmp(this) > 0 ? other : this
  }
}

const ZERO = new Fraction(0n, 1n)
