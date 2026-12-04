//! TW-MATH-01..03: the `<artifact>` tag state machine and canonical kinds.
//!
//! The byte scanner in `tw-math-core` classifies each tag it finds into a
//! [`TagEvent`] and feeds it to [`step`]. The nesting logic (what counts as
//! the end of an artifact) lives here so it can be proved.

use alloc::vec::Vec;

/// Classification of one `<...>` tag seen by the scanner.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum TagEvent {
    /// Any tag or text that is not an artifact tag.
    Other,
    /// `<artifact ...>` (not self-closing).
    Open,
    /// `<artifact ... />`.
    OpenSelfClosing,
    /// `</artifact>`.
    Close,
}

/// Parser state.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum State {
    /// Outside any artifact.
    Normal,
    /// Inside an artifact body with `depth` extra nested artifact tags open.
    Body { depth: usize },
}

/// What the scanner should do after a step.
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Action {
    Continue,
    /// An outermost artifact just opened.
    Begin,
    /// The outermost artifact just closed: emit it.
    Emit,
}

/// One transition. Total: every (state, event) pair has exactly one result and
/// the depth counter can neither underflow nor overflow.
pub fn step(state: State, ev: TagEvent) -> (State, Action) {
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
            }
            TagEvent::OpenSelfClosing => (State::Body { depth }, Action::Continue),
            TagEvent::Close => {
                if depth == 0 {
                    (State::Normal, Action::Emit)
                } else {
                    (State::Body { depth: depth - 1 }, Action::Continue)
                }
            }
            TagEvent::Other => (State::Body { depth }, Action::Continue),
        },
    }
}

/// Run a whole event stream; returns the final state and how many artifacts
/// were emitted.
pub fn run(events: &[TagEvent]) -> (State, usize) {
    let mut st = State::Normal;
    let mut emitted: usize = 0;
    let mut i: usize = 0;
    while i < events.len() {
        let (next, action) = step(st, events[i]);
        st = next;
        if action == Action::Emit && emitted < usize::MAX {
            emitted += 1;
        }
        i += 1;
    }
    (st, emitted)
}

/// Event stream of `k` properly nested artifacts, as a test/spec helper:
/// `Open^k Close^k`.
pub fn nested_stream(k: usize) -> Vec<TagEvent> {
    let mut v: Vec<TagEvent> = Vec::new();
    let mut i: usize = 0;
    while i < k {
        v.push(TagEvent::Open);
        i += 1;
    }
    let mut j: usize = 0;
    while j < k {
        v.push(TagEvent::Close);
        j += 1;
    }
    v
}

// ---------------------------------------------------------------------------
// Canonical artifact kinds
// ---------------------------------------------------------------------------

/// Canonical artifact kinds (mirror of `artifact-types.ts`).
#[derive(Clone, Copy, PartialEq, Eq)]
pub enum Kind {
    Code,
    Html,
    Svg,
    Mermaid,
    React,
    Katex,
    Markmap,
    D2,
    Vega,
    Graphviz,
    Plantuml,
    Flowchart,
    Deck,
    Document,
    Archify,
}

/// Number of canonical kinds.
pub const KIND_COUNT: u8 = 15;

/// Stable id of the canonical spelling of a kind.
pub fn canonical_id(k: Kind) -> u8 {
    match k {
        Kind::Code => 0,
        Kind::Html => 1,
        Kind::Svg => 2,
        Kind::Mermaid => 3,
        Kind::React => 4,
        Kind::Katex => 5,
        Kind::Markmap => 6,
        Kind::D2 => 7,
        Kind::Vega => 8,
        Kind::Graphviz => 9,
        Kind::Plantuml => 10,
        Kind::Flowchart => 11,
        Kind::Deck => 12,
        Kind::Document => 13,
        Kind::Archify => 14,
    }
}

/// Resolve any spelling id (canonical ids 0..15, alias ids 15..34) to its kind.
/// The string -> id table lives in `tw-math-core`; this is the verified half.
pub fn kind_of_spelling(id: u8) -> Option<Kind> {
    match id {
        0 => Some(Kind::Code),
        1 => Some(Kind::Html),
        2 => Some(Kind::Svg),
        3 => Some(Kind::Mermaid),
        4 => Some(Kind::React),
        5 => Some(Kind::Katex),
        6 => Some(Kind::Markmap),
        7 => Some(Kind::D2),
        8 => Some(Kind::Vega),
        9 => Some(Kind::Graphviz),
        10 => Some(Kind::Plantuml),
        11 => Some(Kind::Flowchart),
        12 => Some(Kind::Deck),
        13 => Some(Kind::Document),
        14 => Some(Kind::Archify),
        // aliases, same table as `TYPE_ALIASES` in `src/lib/artifact-types.ts`
        15 => Some(Kind::Code),     // "text"
        16 => Some(Kind::Code),     // "txt"
        17 => Some(Kind::Html),     // "htm"
        18 => Some(Kind::Mermaid),  // "mmd"
        19 => Some(Kind::React),    // "jsx"
        20 => Some(Kind::React),    // "tsx"
        21 => Some(Kind::Katex),    // "latex"
        22 => Some(Kind::Katex),    // "tex"
        23 => Some(Kind::Markmap),  // "markdown"
        24 => Some(Kind::Markmap),  // "md"
        25 => Some(Kind::Vega),     // "vega-lite"
        26 => Some(Kind::Vega),     // "vegalite"
        27 => Some(Kind::Graphviz), // "dot"
        28 => Some(Kind::Plantuml), // "puml"
        29 => Some(Kind::Deck),     // "slides"
        30 => Some(Kind::Deck),     // "slidedeck"
        31 => Some(Kind::Deck),     // "presentation"
        32 => Some(Kind::Document), // "doc"
        33 => Some(Kind::Document), // "report"
        _ => None,
    }
}

/// Normalising an already-canonical spelling returns the same kind
/// (idempotent canonicalisation): `kind_of_spelling(canonical_id(k)) == Some(k)`.
pub fn normalize_kind(k: Kind) -> Kind {
    match kind_of_spelling(canonical_id(k)) {
        Some(c) => c,
        None => k,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn nested_balanced_streams_emit_once() {
        for k in 1..20 {
            let (st, n) = run(&nested_stream(k));
            assert!(st == State::Normal);
            assert_eq!(n, 1);
        }
        let (st, n) = run(&[]);
        assert!(st == State::Normal && n == 0);
    }

    #[test]
    fn stray_close_is_ignored_and_unclosed_stays_in_body() {
        let (st, n) = run(&[TagEvent::Close, TagEvent::Other]);
        assert!(st == State::Normal && n == 0);
        let (st, n) = run(&[TagEvent::Open, TagEvent::Open, TagEvent::Close]);
        assert!(st == State::Body { depth: 0 } && n == 0);
        let (st, n) = run(&[TagEvent::Open, TagEvent::OpenSelfClosing, TagEvent::Close]);
        assert!(st == State::Normal && n == 1);
    }

    #[test]
    fn kinds_roundtrip() {
        let all = [
            Kind::Code,
            Kind::Html,
            Kind::Svg,
            Kind::Mermaid,
            Kind::React,
            Kind::Katex,
            Kind::Markmap,
            Kind::D2,
            Kind::Vega,
            Kind::Graphviz,
            Kind::Plantuml,
            Kind::Flowchart,
            Kind::Deck,
            Kind::Document,
            Kind::Archify,
        ];
        for k in all {
            assert!(kind_of_spelling(canonical_id(k)) == Some(k));
            assert!(normalize_kind(normalize_kind(k)) == normalize_kind(k));
            assert!(canonical_id(k) < KIND_COUNT);
        }
        assert!(kind_of_spelling(34).is_none());
        assert!(kind_of_spelling(255).is_none());
    }
}
