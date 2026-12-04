use std::io::Write;
use std::process::{Command, Stdio};

fn tw() -> Command {
    Command::new(env!("CARGO_BIN_EXE_tw"))
}

fn fixture(name: &str) -> String {
    format!(
        "{}/../tw-math-core/tests/fixtures/{name}",
        env!("CARGO_MANIFEST_DIR")
    )
}

fn run(args: &[&str]) -> (i32, String, String) {
    let o = tw().args(args).output().unwrap();
    (
        o.status.code().unwrap_or(-1),
        String::from_utf8_lossy(&o.stdout).into_owned(),
        String::from_utf8_lossy(&o.stderr).into_owned(),
    )
}

#[test]
fn openapi_clean_exits_zero() {
    let (c, out, _) = run(&["openapi", &fixture("petstore.yaml")]);
    assert_eq!(c, 0, "{out}");
    assert!(out.contains("Petstore 3.0.3 - 3 operation(s)"));
}

#[test]
fn openapi_errors_exit_one_and_fail_on_never_overrides() {
    let (c, out, _) = run(&["openapi", &fixture("broken.yaml")]);
    assert_eq!(c, 1);
    assert!(out.contains("broken-ref"));
    let (c, _, _) = run(&["openapi", &fixture("broken.yaml"), "--fail-on", "never"]);
    assert_eq!(c, 0);
}

#[test]
fn openapi_json_envelope() {
    let (_, out, _) = run(&["openapi", &fixture("petstore.yaml"), "--json"]);
    let v: serde_json::Value = serde_json::from_str(out.trim()).unwrap();
    assert_eq!(v["ok"], true);
    assert_eq!(v["data"]["operations"].as_array().unwrap().len(), 3);
}

#[test]
fn alias_bomb_is_a_clean_error() {
    let (c, _, err) = run(&["openapi", &fixture("alias-bomb.yaml")]);
    assert_eq!(c, 1);
    assert!(err.contains("aliases"), "{err}");
}

#[test]
fn lint_with_terms_and_fail_on_warning() {
    let dir = std::env::temp_dir();
    let doc = dir.join("tw-cli-doc.md");
    let terms = dir.join("tw-cli-terms.txt");
    std::fs::write(&doc, "# T\n\nPlease utilize this.\n").unwrap();
    std::fs::write(&terms, "utilize -> use\n").unwrap();
    let (c, out, _) = run(&[
        "lint",
        doc.to_str().unwrap(),
        "--terms",
        terms.to_str().unwrap(),
    ]);
    assert_eq!(c, 0, "warnings alone do not fail by default");
    assert!(out.contains("Prefer \"use\""));
    let (c, _, _) = run(&[
        "lint",
        doc.to_str().unwrap(),
        "--terms",
        terms.to_str().unwrap(),
        "--fail-on",
        "warning",
    ]);
    assert_eq!(c, 1);
}

#[test]
fn lint_unclosed_fence_fails_by_default_via_stdin() {
    let mut child = tw()
        .args(["lint", "-"])
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .spawn()
        .unwrap();
    child
        .stdin
        .take()
        .unwrap()
        .write_all(b"```\nnever closed")
        .unwrap();
    let o = child.wait_with_output().unwrap();
    assert_eq!(o.status.code(), Some(1));
}

#[test]
fn chunk_text_and_json_and_bad_params() {
    let (c, out, _) = run(&[
        "chunk",
        &fixture("tagalog.md"),
        "--size",
        "120",
        "--overlap",
        "30",
    ]);
    assert_eq!(c, 0);
    assert!(out.contains("chunk(s)"));
    let (_, out, _) = run(&[
        "chunk",
        &fixture("tagalog.md"),
        "--size",
        "120",
        "--overlap",
        "30",
        "--json",
    ]);
    let v: serde_json::Value = serde_json::from_str(out.trim()).unwrap();
    assert!(v["data"]["chunks"].as_array().unwrap().len() >= 3);
    let (c, _, err) = run(&[
        "chunk",
        &fixture("tagalog.md"),
        "--size",
        "10",
        "--overlap",
        "10",
    ]);
    assert_eq!(c, 2);
    assert!(err.contains("invalid chunk parameters"));
}

#[test]
fn artifacts_listing() {
    let (c, out, _) = run(&["artifacts", &fixture("artifacts-nested.txt")]);
    assert_eq!(c, 0);
    assert!(out.contains("3 artifact(s)"));
    assert!(out.contains("(unclosed)"));
}

#[test]
fn missing_file_is_usage_error() {
    let (c, _, err) = run(&["openapi", "/definitely/not/here.yaml"]);
    assert_eq!(c, 2);
    assert!(err.contains("not/here.yaml"));
}
