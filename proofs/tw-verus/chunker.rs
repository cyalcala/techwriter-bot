// Verus proof of the fixed-stride chunk-window kernel (mirror of
// `crates/tw-verified-core/src/chunker.rs`).
//
// Verified with: verus chunker.rs
use vstd::arithmetic::div_mod::lemma_fundamental_div_mod;
use vstd::arithmetic::mul::lemma_mul_inequality;
use vstd::prelude::*;

verus! {

// ---------------------------------------------------------------- spec ----

pub open spec fn params_valid(size: int, overlap: int) -> bool {
    size > 0 && 0 <= overlap && overlap < size
}

/// Number of windows covering `len` bytes with the given size and overlap.
pub open spec fn count_spec(len: int, size: int, overlap: int) -> int {
    if !params_valid(size, overlap) || len == 0 {
        0
    } else if len <= size {
        1
    } else {
        1 + (len - size) / (size - overlap) + (if (len - size) % (size - overlap) == 0 {
            0int
        } else {
            1int
        })
    }
}

pub open spec fn start_spec(size: int, overlap: int, i: int) -> int {
    i * (size - overlap)
}

pub open spec fn end_spec(len: int, size: int, overlap: int, i: int) -> int {
    if size >= len - start_spec(size, overlap, i) {
        len
    } else {
        start_spec(size, overlap, i) + size
    }
}

// --------------------------------------------------------------- lemmas ---

/// Arithmetic core: with q = rem / s and r = rem % s, the window count is
/// 1 + q + (r != 0), and the last window starts at s*q + (r != 0)*s.
proof fn count_facts(len: int, size: int, overlap: int)
    requires
        params_valid(size, overlap),
        len > size,
    ensures
        ({
            let s = size - overlap;
            let rem = len - size;
            let q = rem / s;
            let r = rem % s;
            &&& s > 0
            &&& rem == s * q + r
            &&& 0 <= r < s
            &&& q >= 0
            &&& count_spec(len, size, overlap) == 1 + q + (if r == 0 { 0int } else { 1int })
        }),
{
    let s = size - overlap;
    let rem = len - size;
    lemma_fundamental_div_mod(rem, s);
    assert(rem / s >= 0) by (nonlinear_arith)
        requires rem > 0, s > 0 {}
}

/// The key facts about window `i` (0 <= i < n).
proof fn window_facts(len: int, size: int, overlap: int, i: int)
    requires
        params_valid(size, overlap),
        len > 0,
        0 <= i < count_spec(len, size, overlap),
    ensures
        ({
            let s = size - overlap;
            let n = count_spec(len, size, overlap);
            let st = start_spec(size, overlap, i);
            let en = end_spec(len, size, overlap, i);
            &&& 0 <= st < en
            &&& en <= len
            &&& en - st <= size
            &&& (i + 1 < n ==> en == st + size && en - (st + s) == overlap && st + s <= en)
            &&& (i + 1 == n ==> en == len)
            &&& (i == 0 ==> st == 0)
        }),
{
    let s = size - overlap;
    let n = count_spec(len, size, overlap);
    assert(s > 0);
    assert(i * s >= 0) by (nonlinear_arith)
        requires i >= 0, s > 0 {}
    if len <= size {
        assert(n == 1);
        assert(i == 0);
        assert(0 * s == 0);
    } else {
        count_facts(len, size, overlap);
        let rem = len - size;
        let q = rem / s;
        let r = rem % s;
        let extra: int = if r == 0 { 0 } else { 1 };
        let last = n - 1;
        assert(last == q + extra);
        // last * s = s*q + extra*s
        assert(last * s == s * q + extra * s) by (nonlinear_arith)
            requires last == q + extra {}
        lemma_mul_inequality(i, last, s);
        if r == 0 {
            assert(extra * s == 0) by (nonlinear_arith) requires extra == 0 {}
            assert(last * s == rem);
        } else {
            assert(extra * s == s) by (nonlinear_arith) requires extra == 1 {}
            assert(last * s == s * q + s);
        }
        if i + 1 < n {
            let prev = n - 2;
            assert(prev * s == last * s - s) by (nonlinear_arith)
                requires prev == last - 1 {}
            lemma_mul_inequality(i, prev, s);
            // start + size < len, so the window is full-sized
            if r == 0 {
                assert(prev * s == rem - s);
            } else {
                assert(prev * s == s * q);
                assert(s * q < rem);
            }
            assert(i * s + size < len);
        } else {
            assert(i == last);
            if r == 0 {
                assert(len - last * s == size);
            } else {
                assert(len - last * s < size);
            }
        }
    }
}

/// Byte `p` lies inside some window.
pub open spec fn covered(len: int, size: int, overlap: int, p: int) -> bool {
    exists|i: int|
        0 <= i < count_spec(len, size, overlap) && start_spec(size, overlap, i) <= p && p
            < end_spec(len, size, overlap, i)
}

/// Every byte position is covered by some window.
proof fn coverage(len: int, size: int, overlap: int, p: int)
    requires
        params_valid(size, overlap),
        0 <= p < len,
    ensures
        covered(len, size, overlap, p),
{
    let s = size - overlap;
    let n = count_spec(len, size, overlap);
    if len > size {
        count_facts(len, size, overlap);
    }
    assert(n >= 1);
    let i0 = p / s;
    lemma_fundamental_div_mod(p, s);
    assert(i0 >= 0) by (nonlinear_arith)
        requires p >= 0, s > 0, i0 == p / s {}
    assert(s * i0 <= p && p < s * i0 + s) by (nonlinear_arith)
        requires p == s * i0 + p % s, 0 <= p % s < s, i0 >= 0 {}
    assert(start_spec(size, overlap, i0) == s * i0) by (nonlinear_arith)
        requires s == size - overlap {}
    if i0 <= n - 1 {
        window_facts(len, size, overlap, i0);
        assert(0 <= i0 < n);
        assert(start_spec(size, overlap, i0) <= p);
        assert(p < end_spec(len, size, overlap, i0));
    } else {
        let last = n - 1;
        window_facts(len, size, overlap, last);
        lemma_mul_inequality(last, i0, s);
        assert(last * s <= i0 * s);
        assert(i0 * s == s * i0) by (nonlinear_arith);
        assert(start_spec(size, overlap, last) <= p);
        assert(0 <= last < n);
    }
}

/// Headline theorem on the spec: for valid parameters and non-empty input the
/// windows (A) lie inside the input and are non-empty and at most `size`
/// long, (B) have strictly increasing starts with each non-final window
/// full-sized and overlapping its successor by exactly `overlap`, (C) start
/// at 0 and end at `len`, and (D) cover every byte.
proof fn chunker_correct(len: int, size: int, overlap: int)
    requires
        params_valid(size, overlap),
        len > 0,
    ensures
        count_spec(len, size, overlap) >= 1,
        forall|i: int|
            0 <= i < count_spec(len, size, overlap) ==> {
                &&& 0 <= start_spec(size, overlap, i) < end_spec(len, size, overlap, i)
                &&& end_spec(len, size, overlap, i) <= len
                &&& end_spec(len, size, overlap, i) - start_spec(size, overlap, i) <= size
            },
        forall|i: int|
            0 <= i && i + 1 < count_spec(len, size, overlap) ==> {
                &&& start_spec(size, overlap, i + 1) > start_spec(size, overlap, i)
                &&& end_spec(len, size, overlap, i) - start_spec(size, overlap, i + 1) == overlap
            },
        start_spec(size, overlap, 0) == 0,
        end_spec(len, size, overlap, count_spec(len, size, overlap) - 1) == len,
        forall|p: int| 0 <= p < len ==> #[trigger] covered(len, size, overlap, p),
{
    let n = count_spec(len, size, overlap);
    if len > size {
        count_facts(len, size, overlap);
    }
    assert(n >= 1);
    assert forall|i: int| 0 <= i < n implies {
        &&& 0 <= start_spec(size, overlap, i) < end_spec(len, size, overlap, i)
        &&& end_spec(len, size, overlap, i) <= len
        &&& end_spec(len, size, overlap, i) - start_spec(size, overlap, i) <= size
    } by {
        window_facts(len, size, overlap, i);
    }
    assert forall|i: int| 0 <= i && i + 1 < n implies {
        &&& start_spec(size, overlap, i + 1) > start_spec(size, overlap, i)
        &&& end_spec(len, size, overlap, i) - start_spec(size, overlap, i + 1) == overlap
    } by {
        window_facts(len, size, overlap, i);
        assert(start_spec(size, overlap, i + 1) == start_spec(size, overlap, i) + (size - overlap))
            by (nonlinear_arith);
    }
    window_facts(len, size, overlap, 0);
    window_facts(len, size, overlap, n - 1);
    assert forall|p: int| 0 <= p < len implies #[trigger] covered(len, size, overlap, p) by {
        coverage(len, size, overlap, p);
    }
}

// ----------------------------------------------------------------- exec ---

pub fn window_count(len: usize, size: usize, overlap: usize) -> (n: usize)
    ensures
        n as int == count_spec(len as int, size as int, overlap as int),
{
    if !(size > 0 && overlap < size) {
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
    let extra: usize = if rem % s == 0 { 0 } else { 1 };
    proof {
        count_facts(len as int, size as int, overlap as int);
        // 1 + q + extra <= len: s*q <= rem and s >= 1; when extra == 1, r > 0
        // so s*q < rem and 1 + q + 1 <= rem + 1 <= len.
        let qi = q as int;
        let si = s as int;
        assert(qi <= rem as int) by (nonlinear_arith)
            requires si >= 1, qi >= 0, rem as int == si * qi + (rem as int) % si, (rem as int) % si >= 0 {}
        if extra == 1 {
            assert(si * qi < rem as int);
            assert(qi < rem as int) by (nonlinear_arith)
                requires si >= 1, qi >= 0, si * qi < rem as int {}
        }
    }
    1 + q + extra
}

pub fn window_at(len: usize, size: usize, overlap: usize, i: usize) -> (w: (usize, usize))
    ensures
        i as int >= count_spec(len as int, size as int, overlap as int) ==> w == (0usize, 0usize),
        (i as int) < count_spec(len as int, size as int, overlap as int) ==> (w.0 as int
            == start_spec(size as int, overlap as int, i as int) && w.1 as int == end_spec(
            len as int,
            size as int,
            overlap as int,
            i as int,
        )),
{
    let n = window_count(len, size, overlap);
    if i >= n {
        return (0, 0);
    }
    proof {
        window_facts(len as int, size as int, overlap as int, i as int);
    }
    let s = size - overlap;
    // start = i * s < len (window_facts), so the product fits in usize
    let start = i * s;
    let end = if size >= len - start {
        len
    } else {
        start + size
    };
    (start, end)
}

pub fn chunk_windows(len: usize, size: usize, overlap: usize) -> (out: Vec<(usize, usize)>)
    ensures
        out.len() as int == count_spec(len as int, size as int, overlap as int),
        forall|j: int|
            0 <= j < out.len() ==> (out[j].0 as int == start_spec(size as int, overlap as int, j)
                && out[j].1 as int == end_spec(len as int, size as int, overlap as int, j)),
{
    let n = window_count(len, size, overlap);
    let mut out: Vec<(usize, usize)> = Vec::new();
    let mut i: usize = 0;
    while i < n
        invariant
            i <= n,
            n as int == count_spec(len as int, size as int, overlap as int),
            out.len() == i,
            forall|j: int|
                0 <= j < out.len() ==> (out[j].0 as int == start_spec(
                    size as int,
                    overlap as int,
                    j,
                ) && out[j].1 as int == end_spec(len as int, size as int, overlap as int, j)),
        decreases n - i,
    {
        let w = window_at(len, size, overlap, i);
        out.push(w);
        i += 1;
    }
    out
}

fn main() {}

} // verus!
