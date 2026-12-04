//! Markdown documentation linter (port of `reviewDocument` and
//! `parseTerminologyRules` from `src/lib/document-review.ts`).
//!
//! Implemented without a regex engine: every pattern is a small hand-written
//! scanner, so there is no backtracking and run time is linear in the input.

use serde::Serialize;
use std::collections::HashMap;

pub const MAX_TERMINOLOGY_RULES: usize = 25;
const MAX_TERM_LEN: usize = 80;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "kebab-case")]
pub enum Rule {
    HeadingLevelSkip,
    UnclosedCodeFence,
    EmptyLink,
    DuplicateHeading,
    Terminology,
    ApiEndpointDuplicate,
    ApiPathParameterNameMismatch,
    ReleaseNotesPlaceholder,
    ReleaseNotesMissingVersionOrDate,
    ReleaseNotesBreakingWithoutMigrationNote,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Warning,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Finding {
    pub rule: Rule,
    pub severity: Severity,
    pub line: usize,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct TerminologyRule {
    pub avoid: String,
    pub prefer: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ParsedTerminology {
    pub rules: Vec<TerminologyRule>,
    pub ignored_lines: usize,
}

fn clean_term(v: &str) -> String {
    let joined = v.split_whitespace().collect::<Vec<_>>().join(" ");
    joined.chars().take(MAX_TERM_LEN).collect()
}

/// Parse `avoid -> prefer` / `avoid => prefer` / `avoid | prefer` lines.
pub fn parse_terminology_rules(input: &str) -> ParsedTerminology {
    let mut rules: Vec<TerminologyRule> = Vec::new();
    let mut seen: Vec<String> = Vec::new();
    let mut ignored = 0usize;
    for raw in input.replace("\r\n", "\n").replace('\r', "\n").split('\n') {
        let t = raw.trim();
        if t.is_empty() {
            continue;
        }
        if rules.len() >= MAX_TERMINOLOGY_RULES {
            ignored += 1;
            continue;
        }
        let Some(delim) = ["->", "=>", "|"].into_iter().find(|d| t.contains(d)) else {
            ignored += 1;
            continue;
        };
        let mut parts = t.splitn(2, delim);
        let avoid = clean_term(parts.next().unwrap_or(""));
        let prefer = clean_term(parts.next().unwrap_or(""));
        let key = avoid.to_lowercase();
        if avoid.is_empty() || prefer.is_empty() || key == prefer.to_lowercase() {
            ignored += 1;
            continue;
        }
        if seen.contains(&key) {
            continue;
        }
        seen.push(key);
        rules.push(TerminologyRule { avoid, prefer });
    }
    ParsedTerminology {
        rules,
        ignored_lines: ignored,
    }
}

fn is_word(c: char) -> bool {
    c.is_alphanumeric() || c == '_'
}

/// Case-insensitive whole-word-ish match like `(^|\W)term(?=\W|$)`.
fn contains_term(line: &str, term: &str) -> bool {
    let term = term.trim();
    if term.is_empty() {
        return false;
    }
    let hay = line.to_lowercase();
    let needle = term.to_lowercase();
    let mut from = 0;
    while let Some(pos) = hay[from..].find(&needle) {
        let s = from + pos;
        let e = s + needle.len();
        let before_ok = hay[..s].chars().next_back().is_none_or(|c| !is_word(c));
        let after_ok = hay[e..].chars().next().is_none_or(|c| !is_word(c));
        if before_ok && after_ok {
            return true;
        }
        from = s + hay[s..].chars().next().map_or(1, |c| c.len_utf8());
        if from >= hay.len() {
            break;
        }
    }
    false
}

fn contains_word_ci(line: &str, words: &[&str]) -> bool {
    words.iter().any(|w| contains_term(line, w))
}

#[derive(Clone, Copy)]
struct Fence {
    ch: u8,
    len: usize,
    line: usize,
}

fn starts_fence(line: &str) -> Option<(u8, usize)> {
    let b = line.as_bytes();
    let indent = b.iter().take_while(|&&c| c == b' ').count();
    if indent > 3 {
        return None;
    }
    let ch = *b.get(indent)?;
    if ch != b'`' && ch != b'~' {
        return None;
    }
    let n = b[indent..].iter().take_while(|&&c| c == ch).count();
    if n >= 3 {
        Some((ch, n))
    } else {
        None
    }
}

fn closes_fence(line: &str, f: &Fence) -> bool {
    let b = line.as_bytes();
    let indent = b.iter().take_while(|&&c| c == b' ').count();
    if indent > 3 {
        return false;
    }
    let n = b[indent..].iter().take_while(|&&c| c == f.ch).count();
    n >= f.len && line[indent + n..].trim().is_empty()
}

struct Heading<'a> {
    level: usize,
    text: &'a str,
}

fn parse_heading(line: &str) -> Option<Heading<'_>> {
    let b = line.as_bytes();
    let indent = b.iter().take_while(|&&c| c == b' ').count();
    if indent > 3 {
        return None;
    }
    let level = b[indent..].iter().take_while(|&&c| c == b'#').count();
    if !(1..=6).contains(&level) {
        return None;
    }
    let rest = &line[indent + level..];
    if !rest.starts_with([' ', '\t']) {
        return None;
    }
    let text = rest.trim();
    if text.is_empty() {
        None
    } else {
        Some(Heading { level, text })
    }
}

fn normalize_heading(v: &str) -> String {
    let t = v.trim_end();
    let no_hash = t.trim_end_matches('#');
    let t = if no_hash.len() != t.len() && no_hash.ends_with([' ', '\t']) {
        no_hash
    } else {
        t
    };
    t.trim().to_lowercase()
}

#[derive(Clone)]
struct Endpoint {
    method: String,
    path: String,
    shape: String,
    params: Vec<String>,
    line: usize,
}

fn extract_endpoint(line: &str, line_no: usize) -> Option<Endpoint> {
    const METHODS: [&str; 7] = ["GET", "POST", "PUT", "PATCH", "DELETE", "HEAD", "OPTIONS"];
    let b = line.as_bytes();
    for m in METHODS {
        let mut from = 0;
        while let Some(p) = line[from..].find(m) {
            let s = from + p;
            let e = s + m.len();
            let before_ok = s == 0 || !is_word(line[..s].chars().next_back().unwrap_or(' '));
            if before_ok && e < b.len() && (b[e] == b' ' || b[e] == b'\t') {
                let mut i = e;
                while i < b.len() && (b[i] == b' ' || b[i] == b'\t') {
                    i += 1;
                }
                if i < b.len() && b[i] == b'/' {
                    let mut j = i;
                    while j < b.len()
                        && (b[j].is_ascii_alphanumeric() || b"._~:/{}-".contains(&b[j]))
                    {
                        j += 1;
                    }
                    let path = line[i..j]
                        .trim_end_matches([')', ',', '.', ';', ':'])
                        .to_string();
                    let (shape, params) = path_shape(&path);
                    return Some(Endpoint {
                        method: m.to_string(),
                        path,
                        shape,
                        params,
                        line: line_no,
                    });
                }
            }
            from = e;
        }
    }
    None
}

fn path_shape(path: &str) -> (String, Vec<String>) {
    let mut shape = String::new();
    let mut params = Vec::new();
    let mut rest = path;
    while let Some(o) = rest.find('{') {
        let after = &rest[o + 1..];
        if let Some(c) = after.find('}') {
            let name = &after[..c];
            let ok = name
                .chars()
                .next()
                .is_some_and(|ch| ch.is_ascii_alphabetic())
                && name
                    .chars()
                    .all(|ch| ch.is_ascii_alphanumeric() || ch == '_' || ch == '-');
            if ok {
                shape.push_str(&rest[..o]);
                shape.push_str("{}");
                params.push(name.to_string());
                rest = &after[c + 1..];
                continue;
            }
        }
        shape.push_str(&rest[..=o]);
        rest = after;
    }
    shape.push_str(rest);
    (shape, params)
}

/// `[text]()` or `![alt]( "title" )` with no destination.
fn has_empty_link(line: &str) -> bool {
    let b = line.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'[' {
            if let Some(close) = line[i + 1..].find(']') {
                let after = i + 1 + close + 1;
                if b.get(after) == Some(&b'(') {
                    if let Some(end) = line[after + 1..].find(')') {
                        let inner = line[after + 1..after + 1 + end].trim();
                        let empty = inner.is_empty()
                            || ((inner.starts_with('"')
                                && inner.ends_with('"')
                                && inner.len() >= 2
                                || inner.starts_with('\'')
                                    && inner.ends_with('\'')
                                    && inner.len() >= 2)
                                && !inner[1..inner.len() - 1]
                                    .contains(inner.chars().next().unwrap_or('"')));
                        if empty {
                            return true;
                        }
                    }
                }
            }
        }
        i += 1;
    }
    false
}

fn has_release_identity(s: &str) -> bool {
    // v?N.N(.N)? | YYYY-MM-DD | [bracketed]
    let b = s.as_bytes();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'[' && s[i + 1..].contains(']') {
            return true;
        }
        if b[i].is_ascii_digit() && (i == 0 || !is_word(s[..i].chars().next_back().unwrap_or(' ')))
        {
            let mut j = i;
            while j < b.len() && b[j].is_ascii_digit() {
                j += 1;
            }
            // date
            if j - i == 4
                && b.get(j) == Some(&b'-')
                && b.get(j + 1).is_some_and(u8::is_ascii_digit)
                && b.get(j + 2).is_some_and(u8::is_ascii_digit)
                && b.get(j + 3) == Some(&b'-')
                && b.get(j + 4).is_some_and(u8::is_ascii_digit)
                && b.get(j + 5).is_some_and(u8::is_ascii_digit)
            {
                return true;
            }
            // version
            if b.get(j) == Some(&b'.') && b.get(j + 1).is_some_and(u8::is_ascii_digit) {
                return true;
            }
            i = j;
            continue;
        }
        i += 1;
    }
    false
}

fn has_placeholder(line: &str) -> bool {
    if contains_word_ci(
        line,
        &["TODO", "TBD", "FIXME", "coming soon", "placeholder"],
    ) {
        return true;
    }
    // [ ... todo|tbd|insert|placeholder ... ]
    let mut rest = line;
    while let Some(o) = rest.find('[') {
        if let Some(c) = rest[o + 1..].find(']') {
            let inner = &rest[o + 1..o + 1 + c];
            if contains_word_ci(inner, &["todo", "tbd", "insert", "placeholder"]) {
                return true;
            }
            rest = &rest[o + 1 + c + 1..];
        } else {
            break;
        }
    }
    false
}

/// Review a markdown document.
pub fn review_document(content: &str, terminology: &[TerminologyRule]) -> Vec<Finding> {
    let norm = content.replace("\r\n", "\n").replace('\r', "\n");
    let lines: Vec<&str> = norm.split('\n').collect();
    let mut findings = Vec::new();
    let mut seen_headings: HashMap<String, usize> = HashMap::new();
    let mut seen_endpoints: HashMap<String, Endpoint> = HashMap::new();
    let mut seen_shapes: HashMap<String, Endpoint> = HashMap::new();
    let mut placeholders: Vec<usize> = Vec::new();
    let mut breaking: Vec<usize> = Vec::new();
    let mut prev_level = 0usize;
    let mut open: Option<Fence> = None;
    let mut signals = 0usize;
    let mut has_identity = false;
    let mut has_migration = false;

    for (idx, line) in lines.iter().enumerate() {
        let line_no = idx + 1;
        let start = starts_fence(line);
        if let Some(f) = open {
            if closes_fence(line, &f) {
                open = None;
            }
            continue;
        }
        if let Some((ch, len)) = start {
            open = Some(Fence {
                ch,
                len,
                line: line_no,
            });
            continue;
        }

        let heading = parse_heading(line);
        if let Some(h) = &heading {
            if h.level > prev_level + 1 {
                findings.push(Finding {
                    rule: Rule::HeadingLevelSkip,
                    severity: Severity::Warning,
                    line: line_no,
                    message: format!(
                        "Heading jumps from level {prev_level} to level {}.",
                        h.level
                    ),
                });
            }
            let nh = normalize_heading(h.text);
            if contains_word_ci(h.text, &["release notes", "release note", "changelog"]) {
                signals += 2;
            }
            if [
                "added",
                "changed",
                "deprecated",
                "fixed",
                "removed",
                "security",
            ]
            .contains(&nh.as_str())
            {
                signals += 1;
            }
            if has_release_identity(h.text) {
                has_identity = true;
            }
            if !nh.is_empty() {
                if let Some(first) = seen_headings.get(&nh) {
                    findings.push(Finding {
                        rule: Rule::DuplicateHeading,
                        severity: Severity::Warning,
                        line: line_no,
                        message: format!("Heading duplicates the heading on line {first}."),
                    });
                } else {
                    seen_headings.insert(nh, line_no);
                }
            }
            prev_level = h.level;
        }

        if has_release_identity(line) {
            has_identity = true;
        }
        if contains_word_ci(
            line,
            &[
                "migration",
                "migrate",
                "upgrade",
                "action required",
                "manual step",
                "rollback",
                "compatibility",
                "workaround",
            ],
        ) {
            has_migration = true;
        }
        if has_placeholder(line) {
            placeholders.push(line_no);
        }
        if heading.is_none()
            && contains_word_ci(
                line,
                &[
                    "breaking",
                    "removed",
                    "deprecated",
                    "not backward compatible",
                    "incompatible",
                ],
            )
        {
            breaking.push(line_no);
        }

        if has_empty_link(line) {
            findings.push(Finding {
                rule: Rule::EmptyLink,
                severity: Severity::Warning,
                line: line_no,
                message: "Markdown link has no destination.".into(),
            });
        }

        for r in terminology {
            if contains_term(line, &r.avoid) {
                findings.push(Finding {
                    rule: Rule::Terminology,
                    severity: Severity::Warning,
                    line: line_no,
                    message: format!("Prefer \"{}\" instead of \"{}\".", r.prefer, r.avoid),
                });
            }
        }

        if let Some(ep) = extract_endpoint(line, line_no) {
            let key = format!("{} {}", ep.method, ep.path);
            let shape_key = format!("{} {}", ep.method, ep.shape);
            if let Some(first) = seen_endpoints.get(&key) {
                findings.push(Finding {
                    rule: Rule::ApiEndpointDuplicate,
                    severity: Severity::Warning,
                    line: line_no,
                    message: format!(
                        "{} {} duplicates the endpoint on line {}.",
                        ep.method, ep.path, first.line
                    ),
                });
            } else {
                seen_endpoints.insert(key, ep.clone());
            }
            match seen_shapes.get(&shape_key) {
                Some(first) if first.params != ep.params => findings.push(Finding {
                    rule: Rule::ApiPathParameterNameMismatch,
                    severity: Severity::Warning,
                    line: line_no,
                    message: format!(
                        "{} {} uses path parameter names that differ from line {}.",
                        ep.method, ep.path, first.line
                    ),
                }),
                Some(_) => {}
                None => {
                    seen_shapes.insert(shape_key, ep);
                }
            }
        }
    }

    if signals >= 2 {
        if !has_identity {
            findings.push(Finding {
                rule: Rule::ReleaseNotesMissingVersionOrDate,
                severity: Severity::Warning,
                line: 1,
                message: "Release notes should identify the release version or date.".into(),
            });
        }
        for l in placeholders {
            findings.push(Finding {
                rule: Rule::ReleaseNotesPlaceholder,
                severity: Severity::Warning,
                line: l,
                message: "Release notes still contain placeholder draft text.".into(),
            });
        }
        if !has_migration {
            for l in breaking {
                findings.push(Finding {
                    rule: Rule::ReleaseNotesBreakingWithoutMigrationNote,
                    severity: Severity::Warning,
                    line: l,
                    message: "Breaking, removed, or deprecated release notes should include migration or action-required guidance."
                        .into(),
                });
            }
        }
    }

    if let Some(f) = open {
        findings.push(Finding {
            rule: Rule::UnclosedCodeFence,
            severity: Severity::Error,
            line: f.line,
            message: "Fenced code block is not closed.".into(),
        });
    }
    findings
}

#[cfg(test)]
mod tests {
    use super::*;

    fn rules(f: &[Finding]) -> Vec<Rule> {
        f.iter().map(|x| x.rule).collect()
    }

    #[test]
    fn heading_skip_and_duplicate() {
        let f = review_document("# A\n\n### B\n\n## B\n\n### B\n", &[]);
        assert!(rules(&f).contains(&Rule::HeadingLevelSkip));
        assert!(rules(&f).contains(&Rule::DuplicateHeading));
    }

    #[test]
    fn closing_hashes_do_not_hide_duplicates() {
        let f = review_document("# A\n\n## Setup ##\n\n## Setup\n", &[]);
        assert!(rules(&f).contains(&Rule::DuplicateHeading));
    }

    #[test]
    fn unclosed_fence_is_error_on_open_line() {
        let f = review_document("# T\n\n```js\nlet a;\n", &[]);
        let u = f
            .iter()
            .find(|x| x.rule == Rule::UnclosedCodeFence)
            .unwrap();
        assert_eq!(u.line, 3);
        assert_eq!(u.severity, Severity::Error);
    }

    #[test]
    fn fenced_content_is_ignored() {
        let f = review_document("# T\n\n```\n### skipped\n[x]()\n```\n", &[]);
        assert!(f.is_empty());
    }

    #[test]
    fn tilde_fence_needs_matching_char_and_length() {
        let f = review_document("~~~~\n```\n~~~\n", &[]);
        assert!(rules(&f).contains(&Rule::UnclosedCodeFence));
    }

    #[test]
    fn empty_links() {
        let f = review_document("# T\n\nsee [here]() and ![img](  ) and [ok](x)\n", &[]);
        assert_eq!(
            rules(&f).iter().filter(|r| **r == Rule::EmptyLink).count(),
            1
        );
        assert!(!review_document("[ok](http://x)", &[])
            .iter()
            .any(|x| x.rule == Rule::EmptyLink));
    }

    #[test]
    fn terminology_word_boundaries() {
        let t = parse_terminology_rules(
            "e-mail -> email\nlogin => sign in\nbad | good\njunk\nsame -> same",
        );
        assert_eq!(t.rules.len(), 3);
        assert_eq!(t.ignored_lines, 2);
        let f = review_document(
            "# T\n\nSend an E-Mail. Use login now. Plogin is fine.\n",
            &t.rules,
        );
        let n = f.iter().filter(|x| x.rule == Rule::Terminology).count();
        assert_eq!(n, 2);
    }

    #[test]
    fn terminology_rule_cap_and_dupes() {
        let input: String = (0..40)
            .map(|i| format!("a{i} -> b{i}\n"))
            .collect::<String>()
            + "A0 -> z\n";
        let t = parse_terminology_rules(&input);
        assert_eq!(t.rules.len(), MAX_TERMINOLOGY_RULES);
        assert!(t.ignored_lines >= 15);
    }

    #[test]
    fn api_endpoint_duplicates_and_param_names() {
        let doc = "# API\n\nGET /users/{id}\n\nGET /users/{id}\n\nGET /users/{userId}\n\nPOST /users/{id}.\n";
        let f = review_document(doc, &[]);
        assert!(rules(&f).contains(&Rule::ApiEndpointDuplicate));
        assert!(rules(&f).contains(&Rule::ApiPathParameterNameMismatch));
        assert_eq!(
            f.iter()
                .filter(|x| x.rule == Rule::ApiEndpointDuplicate)
                .count(),
            1
        );
    }

    #[test]
    fn release_notes_rules() {
        let doc = "# Release Notes\n\n## Added\n\n- TODO write this\n\n## Removed\n\n- Removed the legacy API\n";
        let f = review_document(doc, &[]);
        let r = rules(&f);
        assert!(r.contains(&Rule::ReleaseNotesMissingVersionOrDate));
        assert!(r.contains(&Rule::ReleaseNotesPlaceholder));
        assert!(r.contains(&Rule::ReleaseNotesBreakingWithoutMigrationNote));
        let ok = "# Release Notes v1.2.0\n\n## Removed\n\n- Removed X. Migration: use Y.\n";
        assert!(review_document(ok, &[]).is_empty());
    }

    #[test]
    fn crlf_and_unicode_do_not_panic() {
        let f = review_document("# Pamagat\r\n\r\n### Ñandú 🎉\r\n[x]()\r\n", &[]);
        assert!(rules(&f).contains(&Rule::HeadingLevelSkip));
        assert!(rules(&f).contains(&Rule::EmptyLink));
    }

    #[test]
    fn no_findings_for_clean_doc() {
        assert!(review_document("# A\n\n## B\n\ntext\n", &[]).is_empty());
    }
}
