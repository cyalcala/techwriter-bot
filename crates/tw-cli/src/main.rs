//! `tw`: command-line front end for `tw-math-core`.
//!
//! ```text
//! tw openapi   <file>             analyse an OpenAPI 3.x YAML/JSON file
//! tw lint      <file> [--terms F] lint a markdown file
//! tw chunk     <file> [--size N --overlap N --max-chunks N]
//! tw artifacts <file>             list <artifact> blocks in a model response
//! ```
//! `<file>` may be `-` for stdin. `--json` prints the stable JSON envelope.
//! `--fail-on warning|error|never` sets the exit threshold (default `error`).
//! Exit codes: 0 ok, 1 findings at/above `--fail-on`, 2 usage or I/O error.
#![forbid(unsafe_code)]

use clap::{Parser, Subcommand, ValueEnum};
use std::io::Read;
use std::process::ExitCode;
use tw_math_core::{api, artifact, linter, openapi, rag};

#[derive(Parser)]
#[command(
    name = "tw",
    version,
    about = "techwriter-bot document math: OpenAPI, markdown lint, RAG chunking, artifacts"
)]
struct Cli {
    #[command(subcommand)]
    command: Cmd,
    /// Print the stable JSON envelope instead of human text.
    #[arg(long, global = true)]
    json: bool,
    /// Lowest severity that makes the exit code 1.
    #[arg(long, global = true, value_enum, default_value = "error")]
    fail_on: FailOn,
}

#[derive(Clone, Copy, ValueEnum, PartialEq, Eq)]
enum FailOn {
    Warning,
    Error,
    Never,
}

#[derive(Subcommand)]
enum Cmd {
    /// Analyse an OpenAPI 3.x document (YAML or JSON).
    Openapi { file: String },
    /// Lint a markdown document.
    Lint {
        file: String,
        /// File of `avoid -> prefer` terminology rules, one per line.
        #[arg(long)]
        terms: Option<String>,
    },
    /// Split a document into overlapping RAG chunks.
    Chunk {
        file: String,
        #[arg(long, default_value_t = rag::DEFAULT_CHUNK_SIZE)]
        size: usize,
        #[arg(long, default_value_t = rag::DEFAULT_OVERLAP)]
        overlap: usize,
        #[arg(long, default_value_t = rag::DEFAULT_MAX_CHUNKS)]
        max_chunks: usize,
    },
    /// List `<artifact>` blocks.
    Artifacts { file: String },
}

fn read_input(path: &str) -> std::io::Result<String> {
    if path == "-" {
        let mut bytes = Vec::new();
        std::io::stdin().read_to_end(&mut bytes)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    } else {
        let bytes = std::fs::read(path)?;
        Ok(String::from_utf8_lossy(&bytes).into_owned())
    }
}

fn exit_for(errors: usize, warnings: usize, fail_on: FailOn) -> ExitCode {
    let fail = match fail_on {
        FailOn::Never => false,
        FailOn::Error => errors > 0,
        FailOn::Warning => errors + warnings > 0,
    };
    if fail {
        ExitCode::from(1)
    } else {
        ExitCode::SUCCESS
    }
}

fn run(cli: Cli) -> Result<ExitCode, String> {
    match cli.command {
        Cmd::Openapi { file } => {
            let text = read_input(&file).map_err(|e| format!("{file}: {e}"))?;
            let result = openapi::analyze(&text);
            if cli.json {
                println!("{}", api::analyze_openapi_json(&text));
            }
            match result {
                Ok(r) => {
                    if !cli.json {
                        println!(
                            "{} {} - {} operation(s)",
                            r.title.as_deref().unwrap_or("(untitled)"),
                            r.version.as_deref().unwrap_or("?"),
                            r.operations.len()
                        );
                        for f in &r.findings {
                            let sev = if f.severity == openapi::Severity::Error {
                                "error"
                            } else {
                                "warning"
                            };
                            println!("{sev}[{}] {}: {}", f.rule, f.pointer, f.message);
                        }
                    }
                    Ok(exit_for(
                        r.error_count(),
                        r.findings.len() - r.error_count(),
                        cli.fail_on,
                    ))
                }
                Err(e) => {
                    if !cli.json {
                        eprintln!("error: {e}");
                    }
                    Ok(exit_for(1, 0, cli.fail_on))
                }
            }
        }
        Cmd::Lint { file, terms } => {
            let text = read_input(&file).map_err(|e| format!("{file}: {e}"))?;
            let terms_text = match terms {
                Some(p) => read_input(&p).map_err(|e| format!("{p}: {e}"))?,
                None => String::new(),
            };
            let parsed = linter::parse_terminology_rules(&terms_text);
            let findings = linter::review_document(&text, &parsed.rules);
            let errors = findings
                .iter()
                .filter(|f| f.severity == linter::Severity::Error)
                .count();
            if cli.json {
                println!("{}", api::lint_markdown_json(&text, &terms_text));
            } else {
                for f in &findings {
                    let sev = if f.severity == linter::Severity::Error {
                        "error"
                    } else {
                        "warning"
                    };
                    println!("{file}:{}: {sev}: {} [{:?}]", f.line, f.message, f.rule);
                }
                if findings.is_empty() {
                    println!("{file}: no findings");
                }
            }
            Ok(exit_for(errors, findings.len() - errors, cli.fail_on))
        }
        Cmd::Chunk {
            file,
            size,
            overlap,
            max_chunks,
        } => {
            let text = read_input(&file).map_err(|e| format!("{file}: {e}"))?;
            if cli.json {
                println!(
                    "{}",
                    api::chunk_markdown_json(&text, &file, size, overlap, max_chunks)
                );
                return Ok(ExitCode::SUCCESS);
            }
            let r = rag::chunk_document(&text, &file, size, overlap, max_chunks)
                .map_err(|e| e.to_string())?;
            for (i, c) in r.chunks.iter().enumerate() {
                println!(
                    "#{i:<3} bytes {}..{} lines {}-{} ~{} tok  {}",
                    c.start_byte,
                    c.end_byte,
                    c.start_line,
                    c.end_line,
                    c.est_tokens,
                    c.heading.as_deref().unwrap_or("-")
                );
            }
            println!(
                "{} chunk(s){}",
                r.chunks.len(),
                if r.truncated { " (truncated)" } else { "" }
            );
            Ok(ExitCode::SUCCESS)
        }
        Cmd::Artifacts { file } => {
            let text = read_input(&file).map_err(|e| format!("{file}: {e}"))?;
            if cli.json {
                println!("{}", api::parse_artifacts_json(&text));
                return Ok(ExitCode::SUCCESS);
            }
            let mut n = 0;
            for e in artifact::parse_all(&text) {
                if let artifact::Event::Artifact { artifact: a } = e {
                    n += 1;
                    println!(
                        "{} type={} kind={} placement={} title={:?} {} bytes{}",
                        a.id,
                        a.type_name,
                        a.kind.unwrap_or("unknown"),
                        a.placement,
                        a.title,
                        a.code.len(),
                        if a.complete { "" } else { " (unclosed)" }
                    );
                }
            }
            println!("{n} artifact(s)");
            Ok(ExitCode::SUCCESS)
        }
    }
}

fn main() -> ExitCode {
    match run(Cli::parse()) {
        Ok(code) => code,
        Err(msg) => {
            eprintln!("tw: {msg}");
            ExitCode::from(2)
        }
    }
}
