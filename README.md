# TJAParser-TypeScript

OurTaiko's TJA parser in TypeScript: the same reading of a TJA file as the C# library
([TJAParser-CSharp](https://github.com/OurTaiko/TJAParser-CSharp)), for web pages and whatever else
runs JavaScript. The C# library is the reference; this package is kept equal to it and is checked
against it (below). There is a Rust one too
([TJAParser-Rust](https://github.com/OurTaiko/TJAParser-Rust)).

**Equal to TJAParser-CSharp `v0.25.0`** (content hash algorithm `v2`). The package's version is the
C# version it equals.

It has no dependencies and touches neither the page nor the file system.
[OTView](https://github.com/OurTaiko/OTView) plays charts with it and
[OurTaikoEdit](https://github.com/OurTaiko/OurTaikoEdit) edits them; both have it as a submodule and
compile its sources, `tjaparser` standing for `src/`.

```ts
import { canonical, lines, parse, scoring, songInfo } from 'tjaparser'

const chart = parse(text, 'Oni', 'single')          // TjaParser.Parse; throws a TjaError
const hash = canonical.hash(chart)                  // ChartHash.Of: "v2:…"
const points = scoring.ShinuchiScoring.of(chart)    // ShinuchiScoring.Of
const blocks = canonical.hashFile(text)             // ChartHash.OfFile
const info = songInfo.read(lines.read(text))        // SongInfo
```

Each module can also be taken by its name (`tjaparser/lines`).

The language itself is specified in the C# repository: `Documentation~/TJA-Specification.md`.

## What is here

| Module | C# (`Runtime/`) |
|---|---|
| `lines`, `text`, `number`, `fraction` | `TjaLines`, `TjaNumber`, `TjaTime`, `TjaFraction`, and what .NET does with text and numbers where JavaScript differs |
| `parser` | `TjaParser` |
| `problems`, `recording`, `textSpan` | the parser's part of `TjaDiagnostic`, `TjaAnalysis` and `ChartSourceMap`: what is wrong and where things are written, told while reading |
| `chart` | `TaikoChart`, `ChartSide` |
| `songInfo` | `SongInfo` |
| `canonical`, `sha256` | `ChartCanonical`, `ChartHash` |
| `scoring` | `ShinuchiScoring` |
| `moji` | `NoteMoji` |
| `scroll` | `NoteScroll`, `ScrollClockTimeline` |
| `judgeShift`, `laneAlpha` | `JudgeShift`, `LaneAlpha` |

One parser serves both kinds of read. For play (`parse`), the first error ends the block, as in C#.
An editor gives it a `Recorder` (`parser.record`): it is then told every problem and where each
part of the chart is written, and the read goes on past errors.

Not here: what an editor makes of that (completion, hover, lint, formatting …), which is
OurTaikoEdit's `src/tja/analysis`, and the header fields only a song list shows (`SongInfo`'s titles
in other languages, `GENRE`, `MAKER`, `PREIMAGE`).

## Kept equal to the C# library

`./compare.sh [extra.tja …]` needs a checkout of TJAParser-CSharp beside this one (or
`TJAPARSER_CSHARP`) and the .NET SDK. The C# library writes its generated corpus and, for every
block of every file, the block's content hash (which covers the whole canonical text), its scoring,
each note's text frame and each long note's exact scoring duration; this parser then reads the same
files and must write the same lines (`src/reference.ts`). `pnpm test` repeats the comparison over
what `compare.sh` left in `reference/out`, and skips it when nothing is there. How problems and
positions are told is compared by OurTaikoEdit's tests, together with what it makes of them.

When the C# library changes what it reads, the same change is made here, `compare.sh` is run against
that C# version, and this package takes that version's number. Then OTView and OurTaikoEdit move
their submodules.

## Development

```sh
pnpm install
pnpm check
pnpm test
pnpm build   # lib/: JavaScript and types
```

## Licence

GPL-3.0-or-later, as the C# library.
