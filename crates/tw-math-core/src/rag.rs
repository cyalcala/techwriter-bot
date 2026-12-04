//! RAG chunker (port of `chunkDocument` in `src/lib/rag-client.ts`).
//!
//! Offsets are **bytes**, always on UTF-8 character boundaries. Window math
//! (`choose_end`, `next_start`) comes from the Lean-proved `tw-verified-core`.
//! Differences from TypeScript, all deliberate:
//! * `end - start == overlap` no longer stalls (strict `>` in `next_start`);
//! * invalid parameters (`size == 0`, `overlap >= size`) are an error, not a loop;
//! * multibyte text is never split inside a character.

use serde::Serialize;
use tw_verified_core::chunker;

pub const DEFAULT_CHUNK_SIZE: usize = 700;
pub const DEFAULT_OVERLAP: usize = 120;
pub const DEFAULT_MAX_CHUNKS: usize = 500;

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Chunk {
    pub text: String,
    pub filename: String,
    pub start_byte: usize,
    pub end_byte: usize,
    pub start_line: usize,
    pub end_line: usize,
    pub heading: Option<String>,
    /// `ceil(chars / 4)`, an integer approximation of the token count.
    pub est_tokens: usize,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct ChunkResult {
    pub chunks: Vec<Chunk>,
    pub truncated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ChunkError {
    /// `size` must be > 0 and `overlap` must be < `size`.
    InvalidParams { size: usize, overlap: usize },
}

impl core::fmt::Display for ChunkError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            ChunkError::InvalidParams { size, overlap } => write!(
                f,
                "invalid chunk parameters: size={size}, overlap={overlap} (need size > 0 and overlap < size)"
            ),
        }
    }
}

impl std::error::Error for ChunkError {}

/// Integer token estimate: `ceil(chars / 4)`.
pub fn estimate_tokens(text: &str) -> usize {
    text.chars().count().div_ceil(4)
}

/// Filename with path separators and control characters removed.
pub fn safe_filename(name: &str) -> String {
    let base = name.rsplit(['/', '\\']).next().unwrap_or("");
    let cleaned: String = base.chars().filter(|c| !c.is_control()).collect();
    let cleaned = cleaned.trim().to_string();
    if cleaned.is_empty() {
        "document".to_string()
    } else {
        cleaned.chars().take(120).collect()
    }
}

fn floor_boundary(text: &str, mut i: usize) -> usize {
    if i >= text.len() {
        return text.len();
    }
    while i > 0 && !text.is_char_boundary(i) {
        i -= 1;
    }
    i
}

fn ceil_boundary(text: &str, mut i: usize) -> usize {
    while i < text.len() && !text.is_char_boundary(i) {
        i += 1;
    }
    i.min(text.len())
}

/// Offsets just after each blank-line separator (`\n[ \t]*\n`).
fn paragraph_cuts(text: &str) -> Vec<usize> {
    let b = text.as_bytes();
    let mut cuts = Vec::new();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\n' {
            let mut j = i + 1;
            while j < b.len() && (b[j] == b' ' || b[j] == b'\t') {
                j += 1;
            }
            if j < b.len() && b[j] == b'\n' {
                cuts.push(j + 1);
                i = j + 1;
                continue;
            }
        }
        i += 1;
    }
    cuts
}

/// 1-based line number containing byte `offset`.
pub fn line_for_offset(text: &str, offset: usize) -> usize {
    let end = offset.min(text.len());
    1 + text.as_bytes()[..end]
        .iter()
        .filter(|&&c| c == b'\n')
        .count()
}

fn heading_text(line: &str) -> Option<&str> {
    let t = line.trim_start_matches([' ']);
    if line.len() - t.len() > 3 {
        return None;
    }
    let hashes = t.bytes().take_while(|&c| c == b'#').count();
    if !(1..=6).contains(&hashes) {
        return None;
    }
    let rest = &t[hashes..];
    if !rest.starts_with([' ', '\t']) {
        return None;
    }
    let rest = rest.trim();
    if rest.is_empty() {
        None
    } else {
        Some(rest)
    }
}

/// Nearest heading at or above 1-based `line`.
pub fn heading_for_line(lines: &[&str], line: usize) -> Option<String> {
    let mut i = line.min(lines.len());
    while i >= 1 {
        if let Some(h) = heading_text(lines[i - 1]) {
            return Some(h.to_string());
        }
        i -= 1;
    }
    None
}

/// Split `text` into overlapping chunks.
pub fn chunk_document(
    text: &str,
    filename: &str,
    size: usize,
    overlap: usize,
    max_chunks: usize,
) -> Result<ChunkResult, ChunkError> {
    if !chunker::params_valid(size, overlap) {
        return Err(ChunkError::InvalidParams { size, overlap });
    }
    let safe = safe_filename(filename);
    let lines: Vec<&str> = text
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l))
        .collect();
    let cuts = paragraph_cuts(text);
    let len = text.len();
    let mut chunks = Vec::new();
    let mut truncated = false;
    let mut start = 0usize;

    while start < len {
        if chunks.len() >= max_chunks {
            truncated = true;
            break;
        }
        let mut hard_end = floor_boundary(text, start.saturating_add(size).min(len));
        if hard_end <= start {
            // A single character wider than `size`: take it whole.
            hard_end = ceil_boundary(text, start + 1);
        }
        let end = if hard_end >= len {
            len
        } else {
            let cut = chunker::choose_end(start, hard_end, &cuts);
            if cut != hard_end {
                cut
            } else {
                let window = &text.as_bytes()[start..hard_end];
                let br = window
                    .iter()
                    .rposition(|&c| c == b'\n')
                    .or_else(|| window.iter().rposition(|&c| c == b' '));
                match br {
                    Some(p) if start + p + 1 > start => start + p + 1,
                    _ => hard_end,
                }
            }
        };
        debug_assert!(end > start && end <= len && text.is_char_boundary(end));

        let piece = &text[start..end];
        if !piece.trim().is_empty() {
            let start_line = line_for_offset(text, start);
            chunks.push(Chunk {
                text: piece.to_string(),
                filename: safe.clone(),
                start_byte: start,
                end_byte: end,
                start_line,
                end_line: line_for_offset(text, start.max(end - 1)),
                heading: heading_for_line(&lines, start_line),
                est_tokens: estimate_tokens(piece),
            });
        }
        if end >= len {
            break;
        }
        let next = ceil_boundary(text, chunker::next_start(start, end, overlap));
        // `next_start` guarantees start < next <= end; ceil keeps both.
        start = if next > start { next } else { end };
    }
    Ok(ChunkResult { chunks, truncated })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn run(text: &str, size: usize, overlap: usize) -> ChunkResult {
        chunk_document(text, "doc.md", size, overlap, 10_000).unwrap()
    }

    #[test]
    fn rejects_invalid_params() {
        assert!(chunk_document("abc", "a", 0, 0, 10).is_err());
        assert!(chunk_document("abc", "a", 5, 5, 10).is_err());
        assert!(chunk_document("abc", "a", 5, 9, 10).is_err());
    }

    #[test]
    fn empty_and_blank_input() {
        assert!(run("", 10, 2).chunks.is_empty());
        assert!(run("   \n\n  ", 10, 2).chunks.is_empty());
    }

    #[test]
    fn short_text_single_chunk() {
        let r = run("# Title\n\nhello", 700, 120);
        assert_eq!(r.chunks.len(), 1);
        assert_eq!(r.chunks[0].heading.as_deref(), Some("Title"));
        assert!(!r.truncated);
    }

    #[test]
    fn equal_end_start_overlap_terminates_without_duplicates() {
        // The TS rule stalls when a chunk is exactly `overlap` long.
        let text = "aaaa\n\nbbbb\n\ncccc\n\ndddd\n\n";
        let r = run(text, 6, 6 - 1);
        let mut seen = std::collections::HashSet::new();
        for c in &r.chunks {
            assert!(seen.insert((c.start_byte, c.end_byte)), "duplicate chunk");
        }
        assert!(r.chunks.len() < 40);
    }

    #[test]
    fn multibyte_never_split() {
        let text = "Magandang umaga po! 🎉🎉🎉 日本語のテキスト Ñandú 🇵🇭 ".repeat(30);
        let r = run(&text, 17, 5);
        for c in &r.chunks {
            assert!(text.is_char_boundary(c.start_byte) && text.is_char_boundary(c.end_byte));
            assert_eq!(&text[c.start_byte..c.end_byte], c.text);
        }
        assert_covers(&text, &r);
    }

    #[test]
    fn single_wide_char_wider_than_size() {
        let r = run("🎉🎉🎉", 1, 0);
        assert_eq!(r.chunks.len(), 3);
    }

    fn assert_covers(text: &str, r: &ChunkResult) {
        if r.truncated {
            return;
        }
        let mut covered = vec![false; text.len()];
        for c in &r.chunks {
            covered[c.start_byte..c.end_byte].fill(true);
        }
        for (i, ch) in text.char_indices() {
            if !ch.is_whitespace() {
                assert!(covered[i], "byte {i} ({ch:?}) not covered");
            }
        }
    }

    #[test]
    fn coverage_on_paragraphs() {
        let text =
            "para one line\nsecond\n\npara two\n\n\n  \npara three is a bit longer than the rest\n";
        for size in 4..30 {
            for overlap in 0..size.min(8) {
                assert_covers(text, &run(text, size, overlap));
            }
        }
    }

    #[test]
    fn max_chunks_truncates() {
        let text = "word ".repeat(1000);
        let r = chunk_document(&text, "a", 20, 5, 3).unwrap();
        assert_eq!(r.chunks.len(), 3);
        assert!(r.truncated);
    }

    #[test]
    fn lines_and_headings() {
        let text = "# A\nintro\n## B\nbody body body body body body\n";
        let r = run(text, 20, 4);
        assert!(r.chunks.iter().any(|c| c.heading.as_deref() == Some("B")));
        assert_eq!(r.chunks[0].start_line, 1);
    }

    #[test]
    fn safe_filename_strips_paths() {
        assert_eq!(safe_filename("../../etc/passwd"), "passwd");
        assert_eq!(safe_filename("C:\\x\\y.md"), "y.md");
        assert_eq!(safe_filename("\n"), "document");
    }

    #[test]
    fn token_estimate() {
        assert_eq!(estimate_tokens(""), 0);
        assert_eq!(estimate_tokens("abcd"), 1);
        assert_eq!(estimate_tokens("abcde"), 2);
        assert_eq!(estimate_tokens("🎉🎉🎉🎉🎉"), 2);
    }
}
