// What .NET strings do and JavaScript's do differently: the C# TJAParser is the reference, and
// its `Trim`, `char.IsWhiteSpace`, `ToUpperInvariant` and ordinal comparisons decide what a line,
// a key or a number is. JavaScript's `trim` also takes U+FEFF and leaves U+0085; its
// `toUpperCase` turns `ß` into `SS` and `ı` into `I`, which .NET's invariant casing does not.

/** .NET `char.IsWhiteSpace`, which is Unicode's White_Space (and what .NET's regex `\s` matches). */
export function isWhiteSpace(code: number): boolean {
  if (code < 0x80) return code === 0x20 || (code >= 0x09 && code <= 0x0d)
  if (code < 0x1680) return code === 0x85 || code === 0xa0
  return (
    code === 0x1680 ||
    (code >= 0x2000 && code <= 0x200a) ||
    code === 0x2028 ||
    code === 0x2029 ||
    code === 0x202f ||
    code === 0x205f ||
    code === 0x3000
  )
}

/** The same characters, for a regular expression's character class. */
export const WHITE_SPACE = '\\t\\n\\v\\f\\r \\u0085\\u00a0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000'

/** .NET `string.TrimStart()`. */
export function trimStart(text: string): string {
  let start = 0
  while (start < text.length && isWhiteSpace(text.charCodeAt(start))) start++
  return start === 0 ? text : text.slice(start)
}

/** .NET `string.TrimEnd()`. */
export function trimEnd(text: string): string {
  let end = text.length
  while (end > 0 && isWhiteSpace(text.charCodeAt(end - 1))) end--
  return end === text.length ? text : text.slice(0, end)
}

/** .NET `string.Trim()`. */
export function trim(text: string): string {
  let start = 0
  let end = text.length
  while (start < end && isWhiteSpace(text.charCodeAt(start))) start++
  while (end > start && isWhiteSpace(text.charCodeAt(end - 1))) end--
  return start === 0 && end === text.length ? text : text.slice(start, end)
}

/** .NET `string.IsNullOrWhiteSpace`. */
export function isBlank(text: string): boolean {
  for (let i = 0; i < text.length; i++) if (!isWhiteSpace(text.charCodeAt(i))) return false
  return true
}

function asciiLower(code: number): number {
  return code >= 0x41 && code <= 0x5a ? code + 0x20 : code
}

/**
 * Equal but for the case of ASCII letters. This is what .NET's `OrdinalIgnoreCase` and an
 * invariant, case-insensitive regex come to against an ASCII word: no other character is taken
 * for an ASCII letter (`ſ` is not `s`, `ı` and `İ` are not `i`, the Kelvin sign is not `k`).
 */
export function eqIgnoreAsciiCase(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (asciiLower(a.charCodeAt(i)) !== asciiLower(b.charCodeAt(i))) return false
  return true
}

/** Whether `text` starts with the ASCII word `prefix` in any case. */
export function startsWithIgnoreAsciiCase(text: string, prefix: string): boolean {
  if (text.length < prefix.length) return false
  for (let i = 0; i < prefix.length; i++) if (asciiLower(text.charCodeAt(i)) !== asciiLower(prefix.charCodeAt(i))) return false
  return true
}

const ASCII_ONLY = /^[\x00-\x7f]*$/

/**
 * The Greek letters written with an iota below (ᾀ, ῃ, ῳ): JavaScript's upper case of one is two
 * letters, .NET's the one character with the iota beside it (ᾈ, ῌ, ῼ).
 */
function withIota(c: string): string {
  const code = c.charCodeAt(0)
  if ((code >= 0x1f80 && code <= 0x1f87) || (code >= 0x1f90 && code <= 0x1f97) || (code >= 0x1fa0 && code <= 0x1fa7)) return String.fromCharCode(code + 8)
  if (code === 0x1fb3 || code === 0x1fc3 || code === 0x1ff3) return String.fromCharCode(code + 9)
  return c
}

/** One character to one character, as .NET's invariant casing; a character whose JavaScript
 *  mapping is longer than itself has no such mapping and stays. */
function mapCase(text: string, upper: boolean, keep: string): string {
  if (ASCII_ONLY.test(text)) return upper ? text.toUpperCase() : text.toLowerCase()
  let out = ''
  for (const c of text) {
    if (keep.includes(c)) {
      out += c
      continue
    }
    const mapped = upper ? c.toUpperCase() : c.toLowerCase()
    out += mapped.length === c.length ? mapped : upper ? withIota(c) : c
  }
  return out
}

/**
 * .NET `ToUpperInvariant`: the simple case mapping, so `ß` and the ligatures stay as they are,
 * and the dotless `ı` is not `I` (while `ſ` is `S`).
 */
export function upperInvariant(text: string): string {
  return mapCase(text, true, '\u0131')
}

/** .NET `ToLowerInvariant`: the simple case mapping, and `İ` is not `i`. */
export function lowerInvariant(text: string): string {
  return mapCase(text, false, '\u0130')
}

/** .NET `string.Equals(a, b, StringComparison.OrdinalIgnoreCase)`, near enough: character by
 *  character in upper case, with no character but an ASCII letter equal to an ASCII letter. */
export function eqIgnoreCase(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  return mapCase(a, true, '\u0131\u017f') === mapCase(b, true, '\u0131\u017f')
}
