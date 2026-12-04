// Verus proof of the streaming `<artifact>` tag state machine (mirror of
// `crates/tw-verified-core/src/artifact.rs`), including the unbounded theorem
// that `k` properly nested artifacts emit exactly one artifact.
//
// Verified with: verus --triggers-mode silent artifact.rs
use vstd::prelude::*;

verus! {

#[derive(Clone, Copy)]
pub enum TagEvent {
    Other,
    Open,
    OpenSelfClosing,
    Close,
}

#[derive(Clone, Copy)]
pub enum State {
    Normal,
    Body { depth: usize },
}

#[derive(Clone, Copy)]
pub enum Action {
    Continue,
    Begin,
    Emit,
}

// ---------------------------------------------------------------- spec ----

pub open spec fn step_spec(st: State, ev: TagEvent) -> (State, Action) {
    match st {
        State::Normal => match ev {
            TagEvent::Open => (State::Body { depth: 0 }, Action::Begin),
            TagEvent::OpenSelfClosing => (State::Body { depth: 0 }, Action::Begin),
            TagEvent::Close => (State::Normal, Action::Continue),
            TagEvent::Other => (State::Normal, Action::Continue),
        },
        State::Body { depth } => match ev {
            TagEvent::Open => if depth == usize::MAX {
                (State::Body { depth }, Action::Continue)
            } else {
                (State::Body { depth: (depth + 1) as usize }, Action::Continue)
            },
            TagEvent::OpenSelfClosing => (State::Body { depth }, Action::Continue),
            TagEvent::Close => if depth == 0 {
                (State::Normal, Action::Emit)
            } else {
                (State::Body { depth: (depth - 1) as usize }, Action::Continue)
            },
            TagEvent::Other => (State::Body { depth }, Action::Continue),
        },
    }
}

pub open spec fn emit_count(a: Action) -> int {
    if a is Emit { 1int } else { 0int }
}

/// Fold of `step` over an event sequence, counting emitted artifacts.
pub open spec fn run_from(st: State, emitted: int, evs: Seq<TagEvent>) -> (State, int)
    decreases evs.len(),
{
    if evs.len() == 0 {
        (st, emitted)
    } else {
        let r = step_spec(st, evs[0]);
        run_from(r.0, emitted + emit_count(r.1), evs.skip(1))
    }
}

// ----------------------------------------------------------------- exec ---

pub fn step(state: State, ev: TagEvent) -> (r: (State, Action))
    ensures r == step_spec(state, ev),
{
    match state {
        State::Normal => match ev {
            TagEvent::Open => (State::Body { depth: 0 }, Action::Begin),
            TagEvent::OpenSelfClosing => (State::Body { depth: 0 }, Action::Begin),
            TagEvent::Close => (State::Normal, Action::Continue),
            TagEvent::Other => (State::Normal, Action::Continue),
        },
        State::Body { depth } => match ev {
            TagEvent::Open => {
                if depth == usize::MAX {
                    (State::Body { depth }, Action::Continue)
                } else {
                    (State::Body { depth: depth + 1 }, Action::Continue)
                }
            },
            TagEvent::OpenSelfClosing => (State::Body { depth }, Action::Continue),
            TagEvent::Close => {
                if depth == 0 {
                    (State::Normal, Action::Emit)
                } else {
                    (State::Body { depth: depth - 1 }, Action::Continue)
                }
            },
            TagEvent::Other => (State::Body { depth }, Action::Continue),
        },
    }
}

pub fn run(events: &[TagEvent]) -> (r: (State, usize))
    ensures
        (r.0, r.1 as int) == run_from(State::Normal, 0, events@),
{
    let mut st = State::Normal;
    let mut emitted: usize = 0;
    let mut i: usize = 0;
    proof {
        assert(events@.skip(0) =~= events@);
    }
    while i < events.len()
        invariant
            i <= events.len(),
            emitted <= i,
            run_from(State::Normal, 0, events@) == run_from(st, emitted as int, events@.skip(i as int)),
        decreases events.len() - i,
    {
        let (next, action) = step(st, events[i]);
        st = next;
        let is_emit = match action {
            Action::Emit => true,
            _ => false,
        };
        proof {
            assert(events@.skip(i as int).skip(1) =~= events@.skip(i as int + 1));
            assert(events@.skip(i as int)[0] == events@[i as int]);
        }
        if is_emit && emitted < usize::MAX {
            emitted += 1;
        }
        i += 1;
    }
    proof {
        assert(events@.skip(events.len() as int) =~= Seq::<TagEvent>::empty());
    }
    (st, emitted)
}

// -------------------------------------------------------------- lemmas ----

/// `run_from` distributes over concatenation.
proof fn run_from_concat(st: State, e: int, a: Seq<TagEvent>, b: Seq<TagEvent>)
    ensures
        run_from(st, e, a + b) == ({
            let r = run_from(st, e, a);
            run_from(r.0, r.1, b)
        }),
    decreases a.len(),
{
    if a.len() == 0 {
        assert(a + b =~= b);
    } else {
        let r = step_spec(st, a[0]);
        assert((a + b).skip(1) =~= a.skip(1) + b);
        assert((a + b)[0] == a[0]);
        run_from_concat(r.0, e + emit_count(r.1), a.skip(1), b);
    }
}

/// A one-event stream is one `step`.
proof fn run_from_single(st: State, e: int, x: TagEvent)
    ensures
        run_from(st, e, seq![x]) == ({
            let n = step_spec(st, x);
            (n.0, e + emit_count(n.1))
        }),
{
    let n = step_spec(st, x);
    assert(seq![x].len() == 1);
    assert(seq![x][0] == x);
    assert(seq![x].skip(1) =~= Seq::<TagEvent>::empty());
    assert(run_from(n.0, e + emit_count(n.1), Seq::<TagEvent>::empty()) == (n.0, e + emit_count(n.1)));
}

/// One more event on the right is one more `step`.
proof fn run_from_push(st: State, e: int, a: Seq<TagEvent>, x: TagEvent)
    ensures
        run_from(st, e, a.push(x)) == ({
            let r = run_from(st, e, a);
            let n = step_spec(r.0, x);
            (n.0, r.1 + emit_count(n.1))
        }),
{
    assert(a.push(x) =~= a + seq![x]);
    run_from_concat(st, e, a, seq![x]);
    let r = run_from(st, e, a);
    run_from_single(r.0, r.1, x);
}

pub open spec fn rep(ev: TagEvent, n: nat) -> Seq<TagEvent> {
    Seq::new(n, |i: int| ev)
}

/// `d + j` nested opens push the depth up by exactly `j`, emitting nothing.
proof fn opens_deepen(d: usize, e: int, j: nat)
    requires
        d + j <= usize::MAX,
    ensures
        run_from(State::Body { depth: d }, e, rep(TagEvent::Open, j))
            == (State::Body { depth: (d + j) as usize }, e),
    decreases j,
{
    if j == 0 {
        assert(rep(TagEvent::Open, 0) =~= Seq::<TagEvent>::empty());
    } else {
        let jm = (j - 1) as nat;
        assert(rep(TagEvent::Open, j) =~= rep(TagEvent::Open, jm).push(TagEvent::Open));
        opens_deepen(d, e, jm);
        run_from_push(State::Body { depth: d }, e, rep(TagEvent::Open, jm), TagEvent::Open);
    }
}

/// `j <= d` closes pop the depth by exactly `j`, emitting nothing.
proof fn closes_shallow(d: usize, e: int, j: nat)
    requires
        j <= d,
    ensures
        run_from(State::Body { depth: d }, e, rep(TagEvent::Close, j))
            == (State::Body { depth: (d - j) as usize }, e),
    decreases j,
{
    if j == 0 {
        assert(rep(TagEvent::Close, 0) =~= Seq::<TagEvent>::empty());
    } else {
        let jm = (j - 1) as nat;
        assert(rep(TagEvent::Close, j) =~= rep(TagEvent::Close, jm).push(TagEvent::Close));
        closes_shallow(d, e, jm);
        run_from_push(State::Body { depth: d }, e, rep(TagEvent::Close, jm), TagEvent::Close);
    }
}

/// Headline: `k >= 1` properly nested artifacts (`Open^k Close^k`) emit
/// exactly one artifact and end outside any artifact.
proof fn nested_emits_once(k: nat)
    requires
        k >= 1,
        k <= usize::MAX,
    ensures
        run_from(State::Normal, 0, rep(TagEvent::Open, k) + rep(TagEvent::Close, k))
            == (State::Normal, 1int),
{
    let km = (k - 1) as nat;
    run_from_concat(State::Normal, 0, rep(TagEvent::Open, k), rep(TagEvent::Close, k));
    // Open^k = Open :: Open^(k-1): the first open begins the body at depth 0.
    assert(rep(TagEvent::Open, k) =~= seq![TagEvent::Open] + rep(TagEvent::Open, km));
    run_from_concat(State::Normal, 0, seq![TagEvent::Open], rep(TagEvent::Open, km));
    run_from_single(State::Normal, 0, TagEvent::Open);
    opens_deepen(0, 0, km);
    // Close^k = Close^(k-1) ++ [Close]: pop to depth 0, then the last close emits.
    assert(rep(TagEvent::Close, k) =~= rep(TagEvent::Close, km).push(TagEvent::Close));
    run_from_push(State::Body { depth: km as usize }, 0, rep(TagEvent::Close, km), TagEvent::Close);
    closes_shallow(km as usize, 0, km);
}

/// A stream never emits more artifacts than it has events.
proof fn emits_bounded(st: State, e: int, evs: Seq<TagEvent>)
    ensures
        run_from(st, e, evs).1 <= e + evs.len(),
        run_from(st, e, evs).1 >= e,
    decreases evs.len(),
{
    if evs.len() > 0 {
        let r = step_spec(st, evs[0]);
        emits_bounded(r.0, e + emit_count(r.1), evs.skip(1));
    }
}

/// A stray `</artifact>` outside any artifact is inert.
proof fn stray_close_inert()
    ensures
        step_spec(State::Normal, TagEvent::Close) == (State::Normal, Action::Continue),
{
}

/// Only the outermost close emits.
proof fn emit_only_at_depth_zero(st: State, ev: TagEvent)
    ensures
        step_spec(st, ev).1 is Emit ==> (st == State::Body { depth: 0 } && ev is Close),
{
}

fn main() {}

} // verus!
