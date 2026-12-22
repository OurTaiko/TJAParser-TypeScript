// What the parser finds wrong with a block: the TJA1xxx and TJA2xxx of the C# library's
// `Runtime/TjaDiagnostic.cs`, a stable code and the English message for each, with {0}, {1} for
// its variable parts. A read for play throws the errors and keeps the warnings' texts; an
// editor's read (`recording.ts`) notes each with where it is. The checks only an editor makes
// (TJA3xxx) are the editor's.

/**
 * `error`: the block cannot be played as written (`parse` throws). `warning`: read with
 * OpenTaiko's tolerance (`TaikoChart.warnings`). `information`: a note for the chart's author.
 */
export type TjaSeverity = 'error' | 'warning' | 'information'

export type ProblemArg = string | number

/** The format with {0}, {1} … replaced, as .NET's `string.Format` writes strings and whole numbers. */
export function formatMessage(format: string, args: readonly ProblemArg[]): string {
  return format.replace(/\{(\d+)\}/g, (_, i: string) => String(args[Number(i)]))
}

export class TjaDiagnosticKind {
  readonly code: string
  readonly severity: TjaSeverity
  readonly format: string
  /** An error `parse` throws as `notSupported` rather than `format`. */
  readonly notSupported: boolean

  constructor(code: string, severity: TjaSeverity, format: string, notSupported = false) {
    this.code = code
    this.severity = severity
    this.format = format
    this.notSupported = notSupported
  }

  message(args: readonly ProblemArg[]): string {
    return formatMessage(this.format, args)
  }

  /** Whether the parser reports it (TJA1xxx, TJA2xxx); TJA3xxx are the editor's checks. */
  get fromParser(): boolean {
    return !this.code.startsWith('TJA3')
  }

  toString(): string {
    return this.code
  }
}

const error = (code: string, format: string, notSupported = false) => new TjaDiagnosticKind(code, 'error', format, notSupported)
const warning = (code: string, format: string) => new TjaDiagnosticKind(code, 'warning', format)

export const PROBLEMS = {
  EmptyChart: error('TJA1001', 'The TJA chart is empty.'),
  CourseNotFound: error('TJA1002', 'No {0} course (#START) on the {1} side.'),
  /**
   * A number that does not read (BPM, OFFSET or LEVEL in force, #BPMCHANGE, #MEASURE): .NET's own
   * message, such as `The input string 'x' was not in a correct format.`
   */
  NumberUnreadable: error('TJA1003', '{0}'),
  BpmNotPositive: error('TJA1004', 'BPM must be positive and finite.'),
  UnclosedBracket: error('TJA1005', 'Unclosed [ in: {0}'),
  BracketWithoutNote: error('TJA1006', '[ without a note before it in: {0}'),
  MissingCommaBeforeBranch: error('TJA1007', 'A measure is missing its comma before a branch boundary.'),
  UnsupportedNote: error('TJA1008', 'Unsupported TJA note: {0}', true),
  CountOnNonBalloon: error('TJA1009', 'A balloon count on a note that is not a balloon: {0}'),
  InvalidBalloonCount: error('TJA1010', 'Invalid balloon count: {0}'),
  InvalidBpmChange: error('TJA1011', 'Invalid BPMCHANGE.'),
  MeasureWithoutSlash: error('TJA1012', 'Invalid MEASURE (a/b): {0}'),
  InvalidMeasure: error('TJA1013', 'Invalid MEASURE.'),
  BranchEndWithoutStart: error('TJA1014', '#BRANCHEND without #BRANCHSTART.'),
  RouteWithoutBranch: error('TJA1015', 'Route marker without #BRANCHSTART.'),
  DuplicateRoute: error('TJA1016', 'Duplicate branch route: {0}'),
  /**
   * A note has one end, so a long note the routes share cannot end on one of them: end it before
   * #BRANCHSTART, or let it run through the branch and end after it.
   */
  RollEndsInRoute: error('TJA1017', 'A long note opened before the routes ends inside one (measure {0}): end it before #BRANCHSTART or after the branch.'),

  EndMissing: warning('TJA2001', '#END missing'),
  /** A BALLOON, BALLOONNOR, BALLOONEXP or BALLOONMAS line that does not read, as written. */
  BalloonHeaderUnreadable: warning('TJA2002', '{0}'),
  LastMeasureWithoutComma: warning('TJA2003', 'Last measure without a comma'),
  RollEndedByEnd: warning('TJA2004', 'An unended roll is ended by #END'),
  BranchWithoutNormal: warning('TJA2006', 'Branch {0} has no #N: its normal route is empty'),
  BranchConditionUnreadable: warning('TJA2007', '#BRANCHSTART {0}'),
  CommonNotesInBranch: warning('TJA2008', 'Notes between #BRANCHSTART and its first #N/#E/#M are common and overlap the routes (measure {0})'),
  /** A command the parser does not know, by its name. */
  UnknownCommand: warning('TJA2009', '{0}'),
  /** A command whose arguments do not read (SCROLL, DELAY, JPOSSCROLL, SUDDEN, LANE_ALPHA), dropped, as written. */
  CommandDropped: warning('TJA2010', '{0}'),
  LaneAlphaBeforeDecision: warning('TJA2011', '#LANE_ALPHA on a route starts before branch {0} is decided: {1}'),
  StrayRollEnd: warning('TJA2012', 'A stray 8 with no roll to end is treated as a blank (measure {0})'),
  RollHeadInRoll: warning('TJA2013', 'A roll head inside a roll is treated as a blank (measure {0})'),
  RollEndedByNote: warning('TJA2014', 'An unended roll is ended by a note of type {0} (measure {1})'),
  UnusedNoteE: warning('TJA2015', 'The unused note E is treated as a blank (measure {0})'),
  BalloonWithoutCount: warning('TJA2016', 'A balloon has no count in {0}; it takes 5 hits (measure {1})'),
} as const
