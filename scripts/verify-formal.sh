#!/usr/bin/env bash
# Run every formal-verification layer for the Rust core. Exits non-zero if any
# layer fails. Needs the box-local toolchain (Charon, Aeneas, Lean + Mathlib,
# Kani, Verus, TLC) under $VFH_TOOLCHAIN (default /workspace/vfh-toolchain).
#
#   scripts/verify-formal.sh            all layers
#   scripts/verify-formal.sh lean tlc   only the named layers
#       layers: tests regen lean kani verus tlc
set -uo pipefail
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
# shellcheck disable=SC1091
source "${VFH_TOOLCHAIN:-/workspace/vfh-toolchain}/env.sh"
export CARGO_TARGET_DIR="$ROOT/target"
cd "$ROOT"

LAYERS=("$@")
[ ${#LAYERS[@]} -eq 0 ] && LAYERS=(tests regen lean kani verus tlc)

declare -a NAMES RESULTS TIMES
run() { # name, function
  local name="$1" fn="$2" t0 t1
  echo; echo "=== $name ==="
  t0=$(date +%s)
  if "$fn"; then r=PASS; else r=FAIL; fi
  t1=$(date +%s)
  NAMES+=("$name"); RESULTS+=("$r"); TIMES+=("$((t1 - t0))s")
  echo "--- $name: $r ($((t1 - t0))s)"
}

layer_tests() { cargo test --workspace --quiet; }

layer_regen() { scripts/lean-regen.sh --check; }

layer_lean() {
  ( cd proofs/tw-math-lean && lake build ) || return 1
  # no sorry / admit / axiom / native_decide in hand-written proofs (comments
  # stripped; generated Types.lean/Funs.lean are excluded)
  python3 - <<'PY' || { echo "found sorry/axiom in Lean proofs" >&2; return 1; }
import glob, re, sys
bad = 0
for f in sorted(glob.glob("proofs/tw-math-lean/Tw*Theorems.lean")) + ["proofs/tw-math-lean/Axioms.lean"]:
    src = open(f).read()
    src = re.sub(r"/-.*?-/", "", src, flags=re.S)
    src = re.sub(r"--[^\n]*", "", src)
    for m in re.finditer(r"\b(sorry|admit|native_decide|axiom|unsafe|opaque)\b", src):
        line = src.count("\n", 0, m.start()) + 1
        print(f"{f}: forbidden `{m.group(1)}` (comment-stripped line {line})")
        bad = 1
sys.exit(bad)
PY
  local out
  out="$(cd proofs/tw-math-lean && lake env lean Axioms.lean 2>&1)" || { echo "$out"; return 1; }
  echo "$out" | grep -c "depends on axioms" | sed 's/^/theorems audited: /'
  if echo "$out" | grep -E "sorryAx|error"; then return 1; fi
  # every axiom list must be a subset of the standard three
  if echo "$out" | grep "depends on axioms" \
      | sed -E 's/.*\[(.*)\].*/\1/' | tr ',' '\n' | sed 's/ //g' | grep -v '^$' \
      | grep -vxE 'propext|Classical.choice|Quot.sound'; then
    echo "non-standard axiom used" >&2; return 1
  fi
  echo "axioms: only propext / Classical.choice / Quot.sound"
}

layer_kani() { cargo kani -p tw-verified-core; }

layer_verus() {
  local f
  for f in chunker policy_quota artifact; do
    ( cd proofs/tw-verus && verus --triggers-mode silent "$f.rs" ) || return 1
  done
}

layer_tlc() {
  local spec out
  for spec in RequestGate ArtifactStream; do
    out="$(cd specs/tla && tlc -workers auto -metadir "$(mktemp -d)" -config "$spec.cfg" "$spec.tla" 2>&1)" || true
    echo "$out" | grep -E "states generated|distinct states|Error|No error"
    echo "$out" | grep -q "Model checking completed. No error has been found." \
      || { echo "TLC failed on $spec" >&2; return 1; }
  done
}

for l in "${LAYERS[@]}"; do
  case "$l" in
    tests) run "cargo test --workspace" layer_tests ;;
    regen) run "charon+aeneas extraction matches source" layer_regen ;;
    lean)  run "lean 4 + mathlib proofs (lake build, axioms)" layer_lean ;;
    kani)  run "kani (cargo kani -p tw-verified-core)" layer_kani ;;
    verus) run "verus (proofs/tw-verus)" layer_verus ;;
    tlc)   run "tla+ / tlc (specs/tla)" layer_tlc ;;
    *) echo "unknown layer: $l" >&2; exit 2 ;;
  esac
done

echo; echo "================ summary ================"
rc=0
for i in "${!NAMES[@]}"; do
  printf '%-52s %s  %s\n' "${NAMES[$i]}" "${RESULTS[$i]}" "${TIMES[$i]}"
  [ "${RESULTS[$i]}" = PASS ] || rc=1
done
exit $rc
