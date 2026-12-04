// Faithful TypeScript port of the proved Rust chunk-window arithmetic in
// crates/tw-verified-core/src/chunker.rs (TW-MATH-04: params_valid, stride,
// window_count, window_at, chunk_windows, next_start, choose_end).
//
// Domain: positions are abstract non-negative safe integer offsets. The TS
// caller counts UTF-16 code units while Rust counts bytes; the arithmetic is
// identical. Only this window arithmetic is proved. The ADAPTIVE loop in
// chunkDocument (paragraph/newline/space cuts and surrogate handling) is
// property-tested, not proved.
//
// Unlike the old `end - start >= overlap` rule, nextStart uses a strict `>`,
// so a window that is exactly `overlap` long still advances and cannot stall.

/** `size > 0 && overlap < size`. */
export function paramsValid(size: number, overlap: number): boolean {
  return size > 0 && overlap < size;
}

/**
 * Distance between consecutive window starts: `size - overlap` for valid
 * parameters, 0 otherwise.
 */
export function stride(size: number, overlap: number): number {
  return paramsValid(size, overlap) ? size - overlap : 0;
}

/**
 * Number of fixed-stride windows needed to cover `0..len`.
 * 0 when `len === 0` or the parameters are invalid.
 */
export function windowCount(len: number, size: number, overlap: number): number {
  if (!paramsValid(size, overlap)) return 0;
  if (len === 0) return 0;
  if (len <= size) return 1;
  const s = size - overlap;
  const rem = len - size;
  const q = Math.floor(rem / s);
  const extra = rem % s === 0 ? 0 : 1;
  return 1 + q + extra;
}

/**
 * The `i`-th fixed-stride window `[start, end]`; `[0, 0]` if `i` is out of
 * range or the parameters are invalid.
 */
export function windowAt(
  len: number,
  size: number,
  overlap: number,
  i: number,
): [number, number] {
  const n = windowCount(len, size, overlap);
  if (i >= n) return [0, 0];
  const s = size - overlap;
  const start = i * s;
  const end = size >= len - start ? len : start + size;
  return [start, end];
}

/** All fixed-stride windows covering `0..len`, in order. */
export function chunkWindows(
  len: number,
  size: number,
  overlap: number,
): Array<[number, number]> {
  const n = windowCount(len, size, overlap);
  const out: Array<[number, number]> = [];
  let i = 0;
  while (i < n) {
    out.push(windowAt(len, size, overlap, i));
    i += 1;
  }
  return out;
}

/**
 * Where the next adaptive window starts after one that ran `start..end`.
 *
 * Keeps `overlap` offsets of context when the window is longer than `overlap`,
 * otherwise continues at `end`. Strictly greater than `start` whenever
 * `end > start`, so a caller loop always makes progress.
 */
export function nextStart(start: number, end: number, overlap: number): number {
  if (end > start && end - start > overlap) {
    return end - overlap;
  }
  return end;
}

/**
 * Best cut for an adaptive window: the **last** entry of `cuts` (ascending
 * offsets) that lies in `(start, hardEnd]`, else `hardEnd`.
 */
export function chooseEnd(start: number, hardEnd: number, cuts: readonly number[]): number {
  let best = hardEnd;
  for (const c of cuts) {
    if (c > start && c <= hardEnd) best = c;
  }
  return best;
}
