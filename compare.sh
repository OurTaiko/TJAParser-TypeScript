#!/bin/sh
# Compares this parser with the C# one (TJAParser-CSharp), which is the reference: the C# side
# writes its generated corpus and what it reads from every block
# (dotnet~/OurTaiko.TjaParser.Reference there), then this parser reads the same files and must
# write the same lines. Compared too: tests/cases (the corners where JavaScript and .NET would
# part) and the .tja files given as arguments.
#
# The C# checkout is $TJAPARSER_CSHARP, or the sibling folder TJAParser-CSharp (TJAParser, the
# repository's earlier name, is looked for as well). Needs the .NET SDK. Nothing is written there.
set -eu
here=$(cd "$(dirname "$0")" && pwd)
csharp=${TJAPARSER_CSHARP:-}
for candidate in "$here/../TJAParser-CSharp" "$here/../TJAParser"; do
  [ -n "$csharp" ] || { [ -d "$candidate/dotnet~/OurTaiko.TjaParser.Reference" ] && csharp=$candidate; } || true
done
[ -n "$csharp" ] || { echo "no C# checkout: set TJAPARSER_CSHARP" >&2; exit 2; }
out="$here/reference/out/files"
rm -rf "$out"
mkdir -p "$out"
echo "reference: $(git -C "$csharp" describe --tags --always --dirty 2>/dev/null || echo unknown) at $csharp"
for case in "$here"/tests/cases/*.tja; do set -- "$@" "$case"; done
dotnet run --project "$csharp/dotnet~/OurTaiko.TjaParser.Reference" --configuration Release \
  --artifacts-path "$here/reference/out/build" -- "$out" "$@"
cd "$here" && pnpm exec vitest run
