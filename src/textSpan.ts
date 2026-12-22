// A stretch of a text (TJAParser's `Runtime/TextSpan.cs`): `start` is a UTF-16 index into the
// text as given (a BOM included), `end` is just past its last character.

export class TextSpan {
  readonly start: number
  readonly length: number

  constructor(start: number, length: number) {
    this.start = start
    this.length = length
  }

  get end(): number {
    return this.start + this.length
  }

  static fromBounds(start: number, end: number): TextSpan {
    return new TextSpan(start, end - start)
  }

  contains(offset: number): boolean {
    return offset >= this.start && offset < this.start + this.length
  }

  equals(other: TextSpan): boolean {
    return this.start === other.start && this.length === other.length
  }

  toString(): string {
    return `[${this.start}..${this.end})`
  }
}

/** Nowhere in particular: C#'s `default(TextSpan)`. */
export const NO_SPAN = new TextSpan(0, 0)
