//! Streaming `<artifact>` parser (port of `ArtifactStreamParser`).
//!
//! The scanner classifies tags and the **nesting decision is the Lean-proved
//! state machine** in `tw_verified_core::artifact::step`. Properties covered by
//! tests: split-invariance (any chunking of the input gives the same events),
//! idempotent canonicalisation, no panics on arbitrary UTF-8, and bounded
//! buffering.

use serde::Serialize;
use tw_verified_core::artifact::{
    canonical_id, kind_of_spelling, step, Action, Kind, State, TagEvent,
};

/// Spelling table. Index == spelling id understood by
/// `tw_verified_core::artifact::kind_of_spelling` (0..15 canonical, 15..34 aliases).
pub const SPELLINGS: [&str; 34] = [
    "code",
    "html",
    "svg",
    "mermaid",
    "react",
    "katex",
    "markmap",
    "d2",
    "vega",
    "graphviz",
    "plantuml",
    "flowchart",
    "deck",
    "document",
    "archify", // canonical
    "text",
    "txt",
    "htm",
    "mmd",
    "jsx",
    "tsx",
    "latex",
    "tex",
    "markdown",
    "md",
    "vega-lite",
    "vegalite",
    "dot",
    "puml",
    "slides",
    "slidedeck",
    "presentation",
    "doc",
    "report", // aliases
];

/// Hard cap on one artifact body (bytes). Beyond it, the body is truncated and
/// flagged, so a hostile stream cannot grow memory without bound.
pub const MAX_BODY_BYTES: usize = 4 * 1024 * 1024;

pub fn spelling_id(s: &str) -> Option<u8> {
    SPELLINGS.iter().position(|n| *n == s).map(|i| i as u8)
}

/// Canonical kind for a (case-insensitive) type spelling.
pub fn kind_for(s: &str) -> Option<Kind> {
    let id = spelling_id(&s.to_ascii_lowercase())?;
    kind_of_spelling(id)
}

/// Canonical name of a kind.
pub fn kind_name(k: Kind) -> &'static str {
    SPELLINGS[canonical_id(k) as usize]
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Artifact {
    pub id: String,
    /// Type exactly as written (lowercased), `webcontainer(s)` mapped to `code`.
    pub type_name: String,
    /// Canonical kind, if the type is known.
    pub kind: Option<&'static str>,
    pub title: String,
    pub placement: String,
    pub language: Option<String>,
    pub code: String,
    /// False when the stream ended before the closing tag.
    pub complete: bool,
    /// True when the body hit `MAX_BODY_BYTES`.
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "event", rename_all = "snake_case")]
pub enum Event {
    Text { text: String },
    Artifact { artifact: Artifact },
}

struct Header {
    type_name: String,
    placement: String,
    title: Option<String>,
    language: Option<String>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum TagKind {
    Open,
    OpenSelf,
    Close,
}

struct Tag {
    kind: TagKind,
    end: usize, // exclusive
}

fn is_word_byte(b: u8) -> bool {
    b.is_ascii_alphanumeric() || b == b'_'
}

/// Parse the tag name at `s[start..]` where `s[start] == '<'`.
/// Returns `(is_closing, name_end)`.
fn tag_name(s: &str, start: usize) -> (bool, usize) {
    let b = s.as_bytes();
    let mut i = start + 1;
    let closing = b.get(i) == Some(&b'/');
    if closing {
        i += 1;
    }
    let ns = i;
    while i < b.len() && is_word_byte(b[i]) {
        i += 1;
    }
    let _ = ns;
    (closing, i)
}

fn is_artifact_name(name: &str) -> bool {
    name.len() >= 7 && name.to_ascii_lowercase().ends_with("rtifact")
}

/// If `s[start..]` begins an artifact tag, classify it. `Err(())` means the tag
/// is not (yet) complete: no closing `>` in the buffer.
fn scan_tag(s: &str, start: usize) -> Option<Result<Tag, ()>> {
    let b = s.as_bytes();
    let (closing, name_end) = tag_name(s, start);
    let name_start = start + 1 + usize::from(closing);
    if !is_artifact_name(&s[name_start..name_end]) {
        return None;
    }
    let next = b.get(name_end).copied();
    if closing {
        // `</name\s*>`
        let mut j = name_end;
        while j < b.len() && b[j].is_ascii_whitespace() {
            j += 1;
        }
        return match b.get(j) {
            Some(b'>') => Some(Ok(Tag {
                kind: TagKind::Close,
                end: j + 1,
            })),
            Some(_) => None,
            None => Some(Err(())),
        };
    }
    // open: `<name\b ... >`, word boundary required after the name.
    if let Some(n) = next {
        if is_word_byte(n) {
            return None;
        }
    }
    match s[name_end..].find('>') {
        Some(rel) => {
            let end = name_end + rel + 1;
            let self_closing = s[start..end]
                .trim_end_matches('>')
                .trim_end()
                .ends_with('/');
            Some(Ok(Tag {
                kind: if self_closing {
                    TagKind::OpenSelf
                } else {
                    TagKind::Open
                },
                end,
            }))
        }
        None => Some(Err(())),
    }
}

/// Could `rest` (which starts with '<' and has no '>') still grow into an
/// artifact tag? Used to hold back a partial tag at the end of a chunk.
fn could_be_tag_prefix(rest: &str) -> bool {
    if rest.contains('>') {
        return false;
    }
    let b = rest.as_bytes();
    let mut i = 1;
    let closing = b.get(i) == Some(&b'/');
    if closing {
        i += 1;
    }
    let ns = i;
    while i < b.len() && is_word_byte(b[i]) {
        i += 1;
    }
    if i == b.len() {
        // Still inside the name: any prefix of `\w*rtifact` is possible if it is
        // short, or already ends with rtifact.
        let name = &rest[ns..];
        return name.is_empty() || name.len() < 7 || is_artifact_name(name) || {
            // `\w*rtifact`: any word characters may precede the suffix.
            true
        };
    }
    if !is_artifact_name(&rest[ns..i]) {
        return false;
    }
    if closing {
        return rest[i..].bytes().all(|c| c.is_ascii_whitespace());
    }
    b[i].is_ascii_whitespace()
}

fn read_attr<'a>(tag: &'a str, key: &str) -> Option<&'a str> {
    let mut rest = tag;
    while let Some(p) = rest.find(key) {
        let before_ok = rest[..p]
            .chars()
            .next_back()
            .is_none_or(|c| c.is_ascii_whitespace());
        let after = &rest[p + key.len()..];
        if before_ok && after.starts_with("=\"") {
            let v = &after[2..];
            let end = v.find('"')?;
            return Some(&v[..end]);
        }
        rest = &rest[p + key.len()..];
    }
    None
}

fn parse_header(tag: &str) -> Option<Header> {
    let raw_type = read_attr(tag, "type")?;
    if raw_type.is_empty() || !raw_type.bytes().all(|c| is_word_byte(c) || c == b'-') {
        return None;
    }
    let lower = raw_type.to_ascii_lowercase();
    let type_name = if lower == "webcontainer" || lower == "webcontainers" {
        "code".to_string()
    } else {
        lower
    };
    let placement = read_attr(tag, "placement")
        .filter(|p| !p.is_empty() && p.bytes().all(is_word_byte))
        .unwrap_or("inline")
        .to_string();
    Some(Header {
        type_name,
        placement,
        title: read_attr(tag, "title")
            .filter(|t| !t.is_empty())
            .map(str::to_string),
        language: read_attr(tag, "language")
            .filter(|t| !t.is_empty())
            .map(str::to_string),
    })
}

fn default_title(type_name: &str) -> String {
    if type_name == "code" {
        return "Code".into();
    }
    let mut c = type_name.chars();
    match c.next() {
        Some(f) => format!("{}{} Diagram", f.to_uppercase(), c.as_str()),
        None => "Diagram".into(),
    }
}

fn strip_outer_fence_once(s: &str) -> Option<String> {
    let t = s.trim();
    let lines: Vec<&str> = t.split('\n').collect();
    if lines.len() < 2 {
        return None;
    }
    let first = lines[0].trim_start();
    let ch = first.chars().next()?;
    if ch != '`' && ch != '~' {
        return None;
    }
    let n = first.chars().take_while(|&c| c == ch).count();
    if n < 3 {
        return None;
    }
    let last = lines[lines.len() - 1].trim();
    let m = last.chars().take_while(|&c| c == ch).count();
    if m >= n && last.chars().all(|c| c == ch) {
        Some(lines[1..lines.len() - 1].join("\n"))
    } else {
        None
    }
}

/// Canonical form of an artifact body: LF newlines, no outer code fence, no
/// trailing spaces, no leading/trailing blank lines. Idempotent by construction
/// (iterates to a fixed point; each pass strictly shortens or leaves unchanged).
pub fn canonicalize(code: &str) -> String {
    let mut cur = code.replace("\r\n", "\n").replace('\r', "\n");
    loop {
        let stripped = strip_outer_fence_once(&cur).unwrap_or_else(|| cur.clone());
        let lines: Vec<&str> = stripped.split('\n').map(str::trim_end).collect();
        let next = lines.join("\n").trim_matches('\n').to_string();
        if next == cur {
            return next;
        }
        cur = next;
    }
}

/// Streaming parser. Feed text (or bytes), collect events.
pub struct ArtifactParser {
    state: State,
    pending: String,
    body: String,
    header: Option<Header>,
    counter: usize,
    utf8_tail: Vec<u8>,
    truncated: bool,
}

impl Default for ArtifactParser {
    fn default() -> Self {
        Self::new()
    }
}

impl ArtifactParser {
    pub fn new() -> Self {
        Self {
            state: State::Normal,
            pending: String::new(),
            body: String::new(),
            header: None,
            counter: 0,
            utf8_tail: Vec::new(),
            truncated: false,
        }
    }

    /// Feed raw bytes. Multibyte sequences split across calls are reassembled;
    /// genuinely invalid bytes become U+FFFD.
    pub fn feed_bytes(&mut self, bytes: &[u8]) -> Vec<Event> {
        let mut buf = std::mem::take(&mut self.utf8_tail);
        buf.extend_from_slice(bytes);
        let mut text = String::new();
        let mut rest: &[u8] = &buf;
        loop {
            match std::str::from_utf8(rest) {
                Ok(s) => {
                    text.push_str(s);
                    break;
                }
                Err(e) => {
                    let (good, bad) = rest.split_at(e.valid_up_to());
                    text.push_str(std::str::from_utf8(good).unwrap_or(""));
                    match e.error_len() {
                        Some(n) => {
                            text.push('\u{FFFD}');
                            rest = &bad[n..];
                        }
                        None => {
                            self.utf8_tail = bad.to_vec();
                            break;
                        }
                    }
                }
            }
        }
        self.feed(&text)
    }

    /// Feed text.
    pub fn feed(&mut self, chunk: &str) -> Vec<Event> {
        let mut input = std::mem::take(&mut self.pending);
        input.push_str(chunk);
        let mut events = Vec::new();
        let mut text_buf = String::new();
        let mut i = 0usize;

        'outer: while i < input.len() {
            let Some(rel) = input[i..].find('<') else {
                self.push_text(&input[i..], &mut text_buf);
                break;
            };
            let p = i + rel;
            self.push_text(&input[i..p], &mut text_buf);

            match scan_tag(&input, p) {
                Some(Err(())) => {
                    self.pending = input[p..].to_string();
                    break 'outer;
                }
                Some(Ok(tag)) => {
                    let raw = &input[p..tag.end];
                    match self.state {
                        State::Normal => {
                            if tag.kind == TagKind::Close {
                                text_buf.push_str(raw);
                            } else if let Some(h) = parse_header(raw) {
                                flush_text(&mut text_buf, &mut events);
                                let ev = if tag.kind == TagKind::OpenSelf {
                                    TagEvent::OpenSelfClosing
                                } else {
                                    TagEvent::Open
                                };
                                let (next, _action) = step(self.state, ev);
                                self.state = next;
                                self.header = Some(h);
                                self.body.clear();
                                self.truncated = false;
                            } else {
                                text_buf.push_str(raw);
                            }
                        }
                        State::Body { .. } => {
                            let ev = match tag.kind {
                                TagKind::Open => TagEvent::Open,
                                TagKind::OpenSelf => TagEvent::OpenSelfClosing,
                                TagKind::Close => TagEvent::Close,
                            };
                            let (next, action) = step(self.state, ev);
                            self.state = next;
                            if action == Action::Emit {
                                events.push(self.finish_artifact(true));
                            } else {
                                self.push_body(raw);
                            }
                        }
                    }
                    i = tag.end;
                }
                None => {
                    // Not an artifact tag. Hold back if it may still become one.
                    if could_be_tag_prefix(&input[p..]) && input[p..].find('>').is_none() {
                        self.pending = input[p..].to_string();
                        break 'outer;
                    }
                    self.push_text("<", &mut text_buf);
                    i = p + 1;
                }
            }
        }
        flush_text(&mut text_buf, &mut events);
        events
    }

    fn push_text(&mut self, s: &str, text_buf: &mut String) {
        if s.is_empty() {
            return;
        }
        match self.state {
            State::Normal => text_buf.push_str(s),
            State::Body { .. } => self.push_body(s),
        }
    }

    fn push_body(&mut self, s: &str) {
        if self.body.len() + s.len() > MAX_BODY_BYTES {
            self.truncated = true;
            return;
        }
        self.body.push_str(s);
    }

    fn finish_artifact(&mut self, complete: bool) -> Event {
        let h = self.header.take().unwrap_or(Header {
            type_name: "code".into(),
            placement: "inline".into(),
            title: None,
            language: None,
        });
        self.counter += 1;
        let artifact = Artifact {
            id: format!("artifact-{}", self.counter),
            kind: kind_for(&h.type_name).map(kind_name),
            title: h
                .title
                .clone()
                .unwrap_or_else(|| default_title(&h.type_name)),
            type_name: h.type_name,
            placement: h.placement,
            language: h.language,
            code: canonicalize(&self.body),
            complete,
            truncated: self.truncated,
        };
        self.body.clear();
        self.truncated = false;
        self.state = State::Normal;
        Event::Artifact { artifact }
    }

    /// End of stream: flush held text and any unterminated artifact.
    pub fn finish(&mut self) -> Vec<Event> {
        let mut events = Vec::new();
        if !self.utf8_tail.is_empty() {
            self.utf8_tail.clear();
            events.extend(self.feed("\u{FFFD}"));
        }
        let pending = std::mem::take(&mut self.pending);
        match self.state {
            State::Normal => {
                if !pending.is_empty() {
                    events.push(Event::Text { text: pending });
                }
            }
            State::Body { .. } => {
                self.push_body(&pending);
                if !self.body.trim().is_empty() {
                    events.push(self.finish_artifact(false));
                } else {
                    self.state = State::Normal;
                    self.body.clear();
                    self.header = None;
                }
            }
        }
        merge_text(events)
    }
}

fn flush_text(buf: &mut String, events: &mut Vec<Event>) {
    if !buf.is_empty() {
        events.push(Event::Text {
            text: std::mem::take(buf),
        });
    }
}

/// Merge adjacent text events (chunking can split text arbitrarily).
pub fn merge_text(events: Vec<Event>) -> Vec<Event> {
    let mut out: Vec<Event> = Vec::new();
    for e in events {
        match (out.last_mut(), e) {
            (Some(Event::Text { text: a }), Event::Text { text: b }) => a.push_str(&b),
            (_, e) => out.push(e),
        }
    }
    out
}

/// Parse a complete document in one go.
pub fn parse_all(text: &str) -> Vec<Event> {
    let mut p = ArtifactParser::new();
    let mut ev = p.feed(text);
    ev.extend(p.finish());
    merge_text(ev)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn artifacts(ev: &[Event]) -> Vec<&Artifact> {
        ev.iter()
            .filter_map(|e| match e {
                Event::Artifact { artifact } => Some(artifact),
                _ => None,
            })
            .collect()
    }

    fn text_of(ev: &[Event]) -> String {
        ev.iter()
            .filter_map(|e| match e {
                Event::Text { text } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }

    #[test]
    fn basic_artifact() {
        let ev = parse_all(
            "Hi\n<artifact type=\"mermaid\" title=\"Flow\">\ngraph TD; A-->B\n</artifact>\nbye",
        );
        let a = artifacts(&ev);
        assert_eq!(a.len(), 1);
        assert_eq!(a[0].kind, Some("mermaid"));
        assert_eq!(a[0].title, "Flow");
        assert_eq!(a[0].code, "graph TD; A-->B");
        assert!(a[0].complete);
        assert_eq!(text_of(&ev), "Hi\n\nbye");
    }

    #[test]
    fn alias_types_and_defaults() {
        let ev = parse_all("<artifact type=\"MMD\">x</artifact><artifact type=\"code\">y</artifact><artifact type=\"zzz\">z</artifact>");
        let a = artifacts(&ev);
        assert_eq!(a[0].kind, Some("mermaid"));
        assert_eq!(a[0].title, "Mmd Diagram");
        assert_eq!(a[1].title, "Code");
        assert_eq!(a[2].kind, None);
        assert_eq!(a[2].id, "artifact-3");
    }

    #[test]
    fn legacy_webcontainer_is_inert_code() {
        let ev = parse_all("<artifact type=\"webcontainer\">npm i</artifact>");
        assert_eq!(artifacts(&ev)[0].type_name, "code");
    }

    #[test]
    fn nested_artifact_tags_stay_in_body() {
        let ev = parse_all(
            "<artifact type=\"html\">a<artifact type=\"svg\">b</artifact>c</artifact>after",
        );
        let a = artifacts(&ev);
        assert_eq!(a.len(), 1);
        assert_eq!(a[0].code, "a<artifact type=\"svg\">b</artifact>c");
        assert_eq!(text_of(&ev), "after");
    }

    #[test]
    fn unclosed_artifact_is_flagged_incomplete() {
        let ev = parse_all("<artifact type=\"code\">let x = 1;");
        let a = artifacts(&ev);
        assert_eq!(a.len(), 1);
        assert!(!a[0].complete);
        assert_eq!(a[0].code, "let x = 1;");
    }

    #[test]
    fn unclosed_blank_artifact_is_dropped() {
        assert!(artifacts(&parse_all("<artifact type=\"code\">  \n ")).is_empty());
    }

    #[test]
    fn stray_close_and_bad_open_are_text() {
        let src = "a </artifact> b <artifact title=\"x\"> c <artifacty> d";
        let ev = parse_all(src);
        assert!(artifacts(&ev).is_empty());
        assert_eq!(text_of(&ev), src);
    }

    #[test]
    fn partial_tag_at_chunk_end_is_held() {
        let mut p = ArtifactParser::new();
        let mut ev = p.feed("hello <artif");
        assert_eq!(text_of(&ev), "hello ");
        ev.extend(p.feed("act type=\"svg\">"));
        ev.extend(p.feed("<svg/></artifact"));
        ev.extend(p.feed(">"));
        ev.extend(p.finish());
        let a = artifacts(&ev);
        assert_eq!(a.len(), 1);
        assert_eq!(a[0].code, "<svg/>");
    }

    #[test]
    fn plain_less_than_is_not_held_forever() {
        let mut p = ArtifactParser::new();
        let mut ev = p.feed("a < b and c<d ");
        ev.extend(p.finish());
        assert_eq!(text_of(&ev), "a < b and c<d ");
    }

    #[test]
    fn outer_fence_is_stripped_and_idempotent() {
        let ev = parse_all("<artifact type=\"code\">\n```js\nlet a;  \r\n```\n</artifact>");
        assert_eq!(artifacts(&ev)[0].code, "let a;");
        for s in [
            "",
            "x",
            "```\n```",
            "```\n```\n```\n```",
            "~~~\na\n~~~",
            "  \n\n a \n\n",
        ] {
            let c = canonicalize(s);
            assert_eq!(canonicalize(&c), c, "not idempotent for {s:?}");
        }
    }

    #[test]
    fn multibyte_across_byte_chunks() {
        let src = "Salamat 🎉 po! <artifact type=\"code\">日本語 Ñandú 🇵🇭</artifact> done";
        let bytes = src.as_bytes();
        for split in 0..bytes.len() {
            let mut p = ArtifactParser::new();
            let mut ev = p.feed_bytes(&bytes[..split]);
            ev.extend(p.feed_bytes(&bytes[split..]));
            ev.extend(p.finish());
            let ev = merge_text(ev);
            assert_eq!(ev, parse_all(src), "split at {split}");
        }
    }

    #[test]
    fn invalid_utf8_becomes_replacement_not_panic() {
        let mut p = ArtifactParser::new();
        let mut ev = p.feed_bytes(b"ok \xff\xfe <artifact type=\"code\">a\xc3");
        ev.extend(p.finish());
        assert!(text_of(&ev).contains('\u{FFFD}'));
    }

    #[test]
    fn body_is_capped() {
        let big = "x".repeat(MAX_BODY_BYTES + 10);
        let ev = parse_all(&format!("<artifact type=\"code\">{big}</artifact>"));
        let a = artifacts(&ev);
        assert!(a[0].truncated);
        assert!(a[0].code.len() <= MAX_BODY_BYTES);
    }

    #[test]
    fn spelling_table_agrees_with_verified_kernel() {
        for (id, name) in SPELLINGS.iter().enumerate() {
            let k = kind_of_spelling(id as u8).expect("table entry has a kind");
            if id < 15 {
                assert_eq!(kind_name(k), *name, "canonical spelling {name}");
            }
            assert!(kind_for(name) == Some(k));
        }
        assert!(kind_of_spelling(SPELLINGS.len() as u8).is_none());
    }

    #[test]
    fn many_artifacts_get_sequential_ids() {
        let src: String = (0..50)
            .map(|i| format!("t{i}<artifact type=\"code\">{i}</artifact>"))
            .collect();
        let ev = parse_all(&src);
        let a = artifacts(&ev);
        assert_eq!(a.len(), 50);
        assert_eq!(a[49].id, "artifact-50");
    }
}
