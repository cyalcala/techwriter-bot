#!/usr/bin/env bash
# Charon -> Aeneas extraction of crates/tw-verified-core into Lean.
#   scripts/lean-regen.sh --check   regenerate into a temp dir and fail if the
#                                   committed Types.lean/Funs.lean differ
#                                   (ignoring `Source: ... lines` comments)
#   scripts/lean-regen.sh --write   overwrite the committed files, then run
#                                   `lake build` in proofs/tw-math-lean
# Never runs aeneas in place: output always goes to a temp dir first.
set -euo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
source "${VFH_TOOLCHAIN:-/workspace/vfh-toolchain}/env.sh"
MODE="${1:---check}"
TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
export CARGO_TARGET_DIR="$ROOT/target-charon"

( cd "$ROOT/crates/tw-verified-core" \
  && charon cargo --preset=aeneas --dest-file "$TMP/tw_verified_core.llbc" >/dev/null 2>&1 )
aeneas -backend lean -split-files "$TMP/tw_verified_core.llbc" -dest "$TMP/out" >/dev/null 2>&1

# Aeneas emits the Lean `module` system; the proofs use the plain import style
# and a CamelCase namespace.
for f in Types Funs; do
  sed -e '/^module$/d' \
      -e 's/^public import /import /' \
      -e '/^@\[expose\] public section$/d' \
      -e 's/namespace tw_verified_core/namespace TwVerifiedCore/' \
      -e 's/end tw_verified_core/end TwVerifiedCore/' \
      "$TMP/out/$f.lean" > "$TMP/$f.lean"
done

DEST="$ROOT/proofs/tw-math-lean/TwVerifiedCore"
case "$MODE" in
  --check)
    status=0
    for f in Types Funs; do
      if ! diff -q <(grep -v "Source: '" "$TMP/$f.lean") <(grep -v "Source: '" "$DEST/$f.lean") >/dev/null; then
        echo "DRIFT: $f.lean differs from a fresh Charon/Aeneas extraction" >&2
        diff <(grep -v "Source: '" "$TMP/$f.lean") <(grep -v "Source: '" "$DEST/$f.lean") | head -20 >&2
        status=1
      fi
    done
    [ $status -eq 0 ] && echo "lean-regen: committed Types.lean/Funs.lean match the Rust source"
    exit $status
    ;;
  --write)
    cp "$TMP/Types.lean" "$TMP/Funs.lean" "$DEST/"
    ( cd "$ROOT/proofs/tw-math-lean" && lake build )
    ;;
  *) echo "usage: $0 [--check|--write]" >&2; exit 2 ;;
esac
