//! TW-MATH-04: window arithmetic for the RAG chunker.
//!
//! Two layers:
//!
//! * Fixed-stride windows (`window_count`, `window_at`, `chunk_windows`):
//!   closed-form, so coverage is provable without reasoning about a loop.
//! * Adaptive step helpers (`next_start`, `choose_end`) used by the
//!   boundary-aware chunker in `tw-math-core` (cuts at paragraph / line /
//!   char boundaries). They guarantee progress for any caller loop.
//!
//! All positions are byte offsets. Parameters are valid when `size > 0` and
//! `overlap < size` (see [`params_valid`]). This is what fixes the TypeScript
//! chunker, whose `end - start >= overlap` rule stalls when they are equal.

use alloc::vec::Vec;

/// `size > 0 && overlap < size`.
pub fn params_valid(size: usize, overlap: usize) -> bool {
    size > 0 && overlap < size
}

/// Distance between consecutive window starts: `size - overlap` for valid
/// parameters, 0 otherwise.
pub fn stride(size: usize, overlap: usize) -> usize {
    if params_valid(size, overlap) {
        size - overlap
    } else {
        0
    }
}

/// Number of fixed-stride windows needed to cover `0..len`.
/// 0 when `len == 0` or the parameters are invalid.
pub fn window_count(len: usize, size: usize, overlap: usize) -> usize {
    if !params_valid(size, overlap) {
        return 0;
    }
    if len == 0 {
        return 0;
    }
    if len <= size {
        return 1;
    }
    let s = size - overlap;
    let rem = len - size;
    let q = rem / s;
    let extra = if rem % s == 0 { 0 } else { 1 };
    1 + q + extra
}

/// The `i`-th fixed-stride window `(start, end)`; `(0, 0)` if `i` is out of
/// range or the parameters are invalid.
pub fn window_at(len: usize, size: usize, overlap: usize, i: usize) -> (usize, usize) {
    let n = window_count(len, size, overlap);
    if i >= n {
        return (0, 0);
    }
    let s = size - overlap;
    let start = i * s;
    let end = if size >= len - start {
        len
    } else {
        start + size
    };
    (start, end)
}

/// All fixed-stride windows covering `0..len`, in order.
pub fn chunk_windows(len: usize, size: usize, overlap: usize) -> Vec<(usize, usize)> {
    let n = window_count(len, size, overlap);
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut i: usize = 0;
    while i < n {
        out.push(window_at(len, size, overlap, i));
        i += 1;
    }
    out
}

/// Where the next adaptive window starts after one that ran `start..end`.
///
/// Keeps `overlap` bytes of context when the window is longer than `overlap`,
/// otherwise continues at `end`. Strictly greater than `start` whenever
/// `end > start`, so a caller loop always makes progress.
pub fn next_start(start: usize, end: usize, overlap: usize) -> usize {
    if end > start && end - start > overlap {
        end - overlap
    } else {
        end
    }
}

/// Best cut for an adaptive window: the **last** entry of `cuts` (ascending
/// byte offsets) that lies in `(start, hard_end]`, else `hard_end`.
pub fn choose_end(start: usize, hard_end: usize, cuts: &[usize]) -> usize {
    let mut best = hard_end;
    let mut i: usize = 0;
    while i < cuts.len() {
        let c = cuts[i];
        if c > start && c <= hard_end {
            best = c;
        }
        i += 1;
    }
    best
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn counts() {
        assert_eq!(window_count(0, 10, 2), 0);
        assert_eq!(window_count(10, 10, 2), 1);
        assert_eq!(window_count(11, 10, 2), 2);
        assert_eq!(window_count(18, 10, 2), 2);
        assert_eq!(window_count(19, 10, 2), 3);
        assert_eq!(window_count(5, 10, 10), 0);
        assert_eq!(window_count(5, 0, 0), 0);
    }

    #[test]
    fn windows_cover_without_gaps() {
        for len in 0..80usize {
            for size in 1..14usize {
                for overlap in 0..size {
                    let w = chunk_windows(len, size, overlap);
                    assert_eq!(w.len(), window_count(len, size, overlap));
                    if len == 0 {
                        assert!(w.is_empty());
                        continue;
                    }
                    assert_eq!(w[0].0, 0);
                    assert_eq!(w[w.len() - 1].1, len);
                    for (i, &(s, e)) in w.iter().enumerate() {
                        assert!(s < e && e <= len && e - s <= size);
                        if i + 1 < w.len() {
                            assert!(w[i + 1].0 > s);
                            assert!(w[i + 1].0 <= e);
                        }
                    }
                }
            }
        }
    }

    #[test]
    fn equal_overlap_makes_progress() {
        // The TS rule `end - start >= overlap ? end - overlap : end` stalls here.
        assert_eq!(next_start(0, 4, 4), 4);
        assert_eq!(next_start(0, 5, 4), 1);
        assert_eq!(next_start(3, 3, 4), 3);
    }

    #[test]
    fn choose_end_picks_last_cut_in_range() {
        assert_eq!(choose_end(0, 10, &[3, 7, 12]), 7);
        assert_eq!(choose_end(7, 10, &[3, 7, 12]), 10);
        assert_eq!(choose_end(0, 10, &[]), 10);
    }
}
