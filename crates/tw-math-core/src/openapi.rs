//! OpenAPI 3.x analysis for YAML and JSON documents.
//!
//! Parsing is hardened: bounded input size, a YAML alias budget (so a
//! "billion laughs" document is rejected *before* it can expand), bounded
//! traversal, and `$ref` resolution that is a pure JSON-pointer lookup (no
//! files, no network). Findings point at JSON pointers, e.g.
//! `/paths/~1users~1{id}/get`.

use serde::Serialize;
use serde_json::Value;
use std::collections::HashMap;

pub const MAX_INPUT_BYTES: usize = 2 * 1024 * 1024;
pub const MAX_YAML_ALIASES: usize = 20;
pub const MAX_NODES: usize = 200_000;
const METHODS: [&str; 8] = [
    "get", "put", "post", "delete", "options", "head", "patch", "trace",
];

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum ParseError {
    TooLarge { bytes: usize },
    TooManyAliases { count: usize },
    Syntax(String),
    NotAnObject,
}

impl core::fmt::Display for ParseError {
    fn fmt(&self, f: &mut core::fmt::Formatter<'_>) -> core::fmt::Result {
        match self {
            ParseError::TooLarge { bytes } => {
                write!(
                    f,
                    "document is {bytes} bytes; the limit is {MAX_INPUT_BYTES}"
                )
            }
            ParseError::TooManyAliases { count } => {
                write!(
                    f,
                    "YAML uses {count} aliases; the limit is {MAX_YAML_ALIASES}"
                )
            }
            ParseError::Syntax(m) => write!(f, "could not parse document: {m}"),
            ParseError::NotAnObject => write!(f, "top-level value must be an object"),
        }
    }
}

impl std::error::Error for ParseError {}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum Severity {
    Warning,
    Error,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Finding {
    pub rule: &'static str,
    pub severity: Severity,
    pub pointer: String,
    pub message: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Operation {
    pub method: String,
    pub path: String,
    pub pointer: String,
    pub operation_id: Option<String>,
    pub summary: Option<String>,
    pub deprecated: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
pub struct Report {
    pub version: Option<String>,
    pub title: Option<String>,
    pub operations: Vec<Operation>,
    pub findings: Vec<Finding>,
}

impl Report {
    pub fn error_count(&self) -> usize {
        self.findings
            .iter()
            .filter(|f| f.severity == Severity::Error)
            .count()
    }
}

/// Count `*alias` references (outside quotes, comments handled loosely).
fn count_yaml_aliases(text: &str) -> usize {
    let mut count = 0;
    for line in text.lines() {
        let mut in_single = false;
        let mut in_double = false;
        let mut prev = ' ';
        let mut it = line.chars().peekable();
        while let Some(c) = it.next() {
            match c {
                '\'' if !in_double => in_single = !in_single,
                '"' if !in_single => in_double = !in_double,
                '#' if !in_single && !in_double && prev.is_whitespace() => break,
                '*' if !in_single
                    && !in_double
                    && (prev.is_whitespace() || "[{,-:".contains(prev))
                    && it
                        .peek()
                        .is_some_and(|n| !n.is_whitespace() && !",]}".contains(*n)) =>
                {
                    count += 1;
                }
                _ => {}
            }
            prev = c;
        }
    }
    count
}

/// Parse YAML or JSON into a `serde_json::Value` (key order preserved).
pub fn parse_document(text: &str) -> Result<Value, ParseError> {
    if text.len() > MAX_INPUT_BYTES {
        return Err(ParseError::TooLarge { bytes: text.len() });
    }
    let trimmed = text.trim_start_matches('\u{feff}').trim_start();
    let value: Value = if trimmed.starts_with('{') {
        serde_json::from_str(trimmed).map_err(|e| ParseError::Syntax(e.to_string()))?
    } else {
        let aliases = count_yaml_aliases(text);
        if aliases > MAX_YAML_ALIASES {
            return Err(ParseError::TooManyAliases { count: aliases });
        }
        serde_yaml_ng::from_str(trimmed).map_err(|e| ParseError::Syntax(e.to_string()))?
    };
    if !value.is_object() {
        return Err(ParseError::NotAnObject);
    }
    Ok(value)
}

fn escape_token(t: &str) -> String {
    t.replace('~', "~0").replace('/', "~1")
}

fn path_params(path: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut rest = path;
    while let Some(o) = rest.find('{') {
        match rest[o + 1..].find('}') {
            Some(c) => {
                out.push(rest[o + 1..o + 1 + c].to_string());
                rest = &rest[o + 1 + c + 1..];
            }
            None => break,
        }
    }
    out
}

fn shape(path: &str) -> String {
    let mut s = String::new();
    let mut rest = path;
    while let Some(o) = rest.find('{') {
        match rest[o + 1..].find('}') {
            Some(c) => {
                s.push_str(&rest[..o]);
                s.push_str("{}");
                rest = &rest[o + 1 + c + 1..];
            }
            None => break,
        }
    }
    s.push_str(rest);
    s
}

fn declared_path_params(params: Option<&Value>, out: &mut Vec<String>) {
    if let Some(Value::Array(a)) = params {
        for p in a {
            if p.get("in").and_then(Value::as_str) == Some("path") {
                if let Some(n) = p.get("name").and_then(Value::as_str) {
                    out.push(n.to_string());
                }
            }
            // A $ref parameter is resolved by the caller of this helper's pass
            // over refs; treat unresolved refs as "may declare anything".
        }
    }
}

fn has_ref_param(params: Option<&Value>) -> bool {
    matches!(params, Some(Value::Array(a)) if a.iter().any(|p| p.get("$ref").is_some()))
}

/// Resolve `#/a/b` against the root. Pure JSON-pointer lookup.
pub fn resolve_local_ref<'a>(root: &'a Value, reference: &str) -> Option<&'a Value> {
    let ptr = reference.strip_prefix('#')?;
    if ptr.is_empty() {
        return Some(root);
    }
    // Reject percent-decoding tricks: use the pointer as written.
    root.pointer(ptr)
}

/// Analyse a parsed document.
pub fn analyze_value(root: &Value) -> Report {
    let mut findings: Vec<Finding> = Vec::new();
    let mut push = |rule: &'static str, severity: Severity, pointer: String, message: String| {
        findings.push(Finding {
            rule,
            severity,
            pointer,
            message,
        });
    };

    let version = root
        .get("openapi")
        .or_else(|| root.get("swagger"))
        .map(|v| {
            v.as_str()
                .map(str::to_string)
                .unwrap_or_else(|| v.to_string())
        });
    match (&version, root.get("openapi").is_some()) {
        (None, _) => push(
            "not-openapi",
            Severity::Error,
            "".into(),
            "Document has neither an `openapi` nor a `swagger` field.".into(),
        ),
        (Some(v), true) if !v.starts_with("3.") => push(
            "unsupported-version",
            Severity::Warning,
            "/openapi".into(),
            format!("OpenAPI version `{v}` is not 3.x."),
        ),
        (Some(v), false) => push(
            "unsupported-version",
            Severity::Warning,
            "/swagger".into(),
            format!("Swagger `{v}` (OpenAPI 2.x) is only partially checked."),
        ),
        _ => {}
    }

    let title = root
        .pointer("/info/title")
        .and_then(Value::as_str)
        .map(str::to_string);
    if title.as_deref().is_none_or(|t| t.trim().is_empty()) {
        push(
            "missing-info-title",
            Severity::Error,
            "/info/title".into(),
            "`info.title` is required.".into(),
        );
    }
    if root
        .pointer("/info/version")
        .and_then(Value::as_str)
        .is_none_or(|t| t.trim().is_empty())
    {
        push(
            "missing-info-version",
            Severity::Error,
            "/info/version".into(),
            "`info.version` is required.".into(),
        );
    }

    let mut operations = Vec::new();
    let mut op_ids: HashMap<String, String> = HashMap::new();
    let mut shapes: HashMap<String, String> = HashMap::new();

    match root.get("paths") {
        None => push(
            "no-paths",
            Severity::Warning,
            "/paths".into(),
            "Document defines no `paths`.".into(),
        ),
        Some(Value::Object(paths)) => {
            if paths.is_empty() {
                push(
                    "no-paths",
                    Severity::Warning,
                    "/paths".into(),
                    "`paths` is empty.".into(),
                );
            }
            for (path, item) in paths {
                let item_ptr = format!("/paths/{}", escape_token(path));
                if !path.starts_with('/') {
                    push(
                        "path-must-start-with-slash",
                        Severity::Error,
                        item_ptr.clone(),
                        format!("Path `{path}` must start with `/`."),
                    );
                }
                let sh = shape(path);
                if let Some(first) = shapes.get(&sh) {
                    if first != path {
                        push(
                            "path-template-conflict",
                            Severity::Warning,
                            item_ptr.clone(),
                            format!("`{path}` and `{first}` differ only in parameter names."),
                        );
                    }
                } else {
                    shapes.insert(sh, path.clone());
                }

                let Some(item_obj) = item.as_object() else {
                    continue;
                };
                let mut shared = Vec::new();
                declared_path_params(item_obj.get("parameters"), &mut shared);
                let shared_ref = has_ref_param(item_obj.get("parameters"));

                for method in METHODS {
                    let Some(op) = item_obj.get(method) else {
                        continue;
                    };
                    let op_ptr = format!("{item_ptr}/{method}");
                    let op_id = op
                        .get("operationId")
                        .and_then(Value::as_str)
                        .map(str::to_string);
                    if let Some(id) = &op_id {
                        if let Some(first) = op_ids.get(id) {
                            push(
                                "duplicate-operation-id",
                                Severity::Error,
                                format!("{op_ptr}/operationId"),
                                format!("operationId `{id}` is already used at {first}."),
                            );
                        } else {
                            op_ids.insert(id.clone(), op_ptr.clone());
                        }
                    }
                    if op
                        .get("responses")
                        .and_then(Value::as_object)
                        .is_none_or(|r| r.is_empty())
                    {
                        push(
                            "missing-responses",
                            Severity::Error,
                            format!("{op_ptr}/responses"),
                            "Operation must define at least one response.".into(),
                        );
                    }
                    let mut declared = shared.clone();
                    declared_path_params(op.get("parameters"), &mut declared);
                    let any_ref = shared_ref || has_ref_param(op.get("parameters"));
                    if !any_ref {
                        for p in path_params(path) {
                            if !declared.contains(&p) {
                                push(
                                    "path-parameter-undeclared",
                                    Severity::Error,
                                    op_ptr.clone(),
                                    format!("Path `{path}` uses `{{{p}}}` but the operation declares no `in: path` parameter with that name."),
                                );
                            }
                        }
                    }
                    operations.push(Operation {
                        method: method.to_uppercase(),
                        path: path.clone(),
                        pointer: op_ptr,
                        operation_id: op_id,
                        summary: op
                            .get("summary")
                            .and_then(Value::as_str)
                            .map(str::to_string),
                        deprecated: op
                            .get("deprecated")
                            .and_then(Value::as_bool)
                            .unwrap_or(false),
                    });
                }
            }
        }
        Some(_) => push(
            "paths-not-object",
            Severity::Error,
            "/paths".into(),
            "`paths` must be an object.".into(),
        ),
    }

    // $ref pass: iterative, node-capped.
    let mut stack: Vec<(&Value, String)> = vec![(root, String::new())];
    let mut visited = 0usize;
    while let Some((v, ptr)) = stack.pop() {
        visited += 1;
        if visited > MAX_NODES {
            push(
                "traversal-limit",
                Severity::Warning,
                ptr,
                format!("Stopped checking `$ref`s after {MAX_NODES} nodes."),
            );
            break;
        }
        match v {
            Value::Object(m) => {
                if let Some(Value::String(r)) = m.get("$ref") {
                    if r.starts_with('#') {
                        if resolve_local_ref(root, r).is_none() {
                            push(
                                "broken-ref",
                                Severity::Error,
                                format!("{ptr}/$ref"),
                                format!("`$ref` {r} does not resolve."),
                            );
                        }
                    } else {
                        push(
                            "external-ref",
                            Severity::Warning,
                            format!("{ptr}/$ref"),
                            format!("External `$ref` {r} is not followed."),
                        );
                    }
                }
                for (k, child) in m {
                    stack.push((child, format!("{ptr}/{}", escape_token(k))));
                }
            }
            Value::Array(a) => {
                for (i, child) in a.iter().enumerate() {
                    stack.push((child, format!("{ptr}/{i}")));
                }
            }
            _ => {}
        }
    }

    findings.sort_by(|a, b| a.pointer.cmp(&b.pointer).then(a.rule.cmp(b.rule)));
    Report {
        version,
        title,
        operations,
        findings,
    }
}

/// Parse then analyse.
pub fn analyze(text: &str) -> Result<Report, ParseError> {
    Ok(analyze_value(&parse_document(text)?))
}

#[cfg(test)]
mod tests {
    use super::*;

    const GOOD: &str = r##"
openapi: 3.0.3
info: {title: Pets, version: "1.0"}
paths:
  /pets/{id}:
    parameters:
      - {name: id, in: path, required: true, schema: {type: string}}
    get:
      operationId: getPet
      summary: Get a pet
      responses:
        "200": {description: ok, content: {application/json: {schema: {$ref: "#/components/schemas/Pet"}}}}
    delete:
      operationId: deletePet
      deprecated: true
      responses: {"204": {description: gone}}
components:
  schemas:
    Pet: {type: object}
"##;

    fn rules(r: &Report) -> Vec<&'static str> {
        r.findings.iter().map(|f| f.rule).collect()
    }

    #[test]
    fn good_document_is_clean() {
        let r = analyze(GOOD).unwrap();
        assert!(r.findings.is_empty(), "{:?}", r.findings);
        assert_eq!(r.operations.len(), 2);
        assert!(r.operations[1].deprecated);
        assert_eq!(r.title.as_deref(), Some("Pets"));
    }

    #[test]
    fn json_input_works() {
        let r = analyze(r##"{"openapi":"3.1.0","info":{"title":"t","version":"1"},"paths":{"/a":{"get":{"responses":{"200":{"description":"x"}}}}}}"##).unwrap();
        assert!(r.findings.is_empty());
    }

    #[test]
    fn broken_ref_and_pointer_escaping() {
        let doc = r##"{"openapi":"3.0.0","info":{"title":"t","version":"1"},"paths":{"/a/b":{"get":{"responses":{"200":{"description":"x","content":{"x":{"schema":{"$ref":"#/components/schemas/Nope"}}}}}}}}}"##;
        let r = analyze(doc).unwrap();
        let f = r.findings.iter().find(|f| f.rule == "broken-ref").unwrap();
        assert!(f.pointer.starts_with("/paths/~1a~1b/get/responses/200"));
        assert_eq!(f.severity, Severity::Error);
    }

    #[test]
    fn undeclared_path_param_and_missing_responses() {
        let doc = "openapi: 3.0.0\ninfo: {title: t, version: '1'}\npaths:\n  /u/{id}:\n    get:\n      operationId: a\n";
        let r = analyze(doc).unwrap();
        assert!(rules(&r).contains(&"path-parameter-undeclared"));
        assert!(rules(&r).contains(&"missing-responses"));
    }

    #[test]
    fn duplicate_operation_id_and_template_conflict() {
        let doc = "openapi: 3.0.0\ninfo: {title: t, version: '1'}\npaths:\n  /u/{id}:\n    parameters: [{name: id, in: path}]\n    get: {operationId: x, responses: {'200': {description: d}}}\n  /u/{uid}:\n    parameters: [{name: uid, in: path}]\n    get: {operationId: x, responses: {'200': {description: d}}}\n";
        let r = analyze(doc).unwrap();
        assert!(rules(&r).contains(&"duplicate-operation-id"));
        assert!(rules(&r).contains(&"path-template-conflict"));
    }

    #[test]
    fn missing_metadata_and_non_openapi() {
        let r = analyze("foo: bar\n").unwrap();
        assert!(rules(&r).contains(&"not-openapi"));
        let r = analyze("openapi: 3.0.0\npaths: {}\n").unwrap();
        assert!(rules(&r).contains(&"missing-info-title"));
        assert!(rules(&r).contains(&"missing-info-version"));
        assert!(rules(&r).contains(&"no-paths"));
    }

    #[test]
    fn path_without_slash_and_version_warning() {
        let r =
            analyze("openapi: 2.0\ninfo: {title: t, version: '1'}\npaths:\n  users: {}\n").unwrap();
        assert!(rules(&r).contains(&"path-must-start-with-slash"));
        assert!(rules(&r).contains(&"unsupported-version"));
    }

    #[test]
    fn external_refs_are_not_followed() {
        let doc = "openapi: 3.0.0\ninfo: {title: t, version: '1'}\npaths:\n  /a:\n    get:\n      responses:\n        '200': {$ref: 'https://evil.example/x.yaml#/a'}\n";
        let r = analyze(doc).unwrap();
        assert!(rules(&r).contains(&"external-ref"));
    }

    #[test]
    fn malformed_inputs_error_cleanly() {
        assert!(matches!(analyze("{ not json"), Err(ParseError::Syntax(_))));
        assert!(matches!(analyze("a: [1, 2"), Err(ParseError::Syntax(_))));
        assert!(matches!(
            analyze("- a\n- b\n"),
            Err(ParseError::NotAnObject)
        ));
        assert!(matches!(
            analyze("just a string"),
            Err(ParseError::NotAnObject)
        ));
        assert!(analyze("").is_err());
        assert!(
            analyze("\u{feff}openapi: 3.0.0\ninfo: {title: t, version: '1'}\npaths: {}\n").is_ok()
        );
    }

    #[test]
    fn oversize_input_rejected() {
        let big = "a: ".to_string() + &"x".repeat(MAX_INPUT_BYTES + 1);
        assert!(matches!(analyze(&big), Err(ParseError::TooLarge { .. })));
    }

    #[test]
    fn yaml_alias_bomb_is_rejected_before_expansion() {
        let mut doc = String::from("a0: &a0 [lol,lol,lol,lol,lol,lol,lol,lol,lol]\n");
        for i in 1..12 {
            let p = i - 1;
            doc.push_str(&format!(
                "a{i}: &a{i} [*a{p},*a{p},*a{p},*a{p},*a{p},*a{p},*a{p},*a{p},*a{p}]\n"
            ));
        }
        let t = std::time::Instant::now();
        assert!(matches!(
            analyze(&doc),
            Err(ParseError::TooManyAliases { .. })
        ));
        assert!(t.elapsed().as_millis() < 500);
    }

    #[test]
    fn small_alias_use_is_fine() {
        let doc = "openapi: 3.0.0\ninfo: &i {title: t, version: '1'}\nx-copy: *i\npaths: {}\n";
        assert!(analyze(doc).is_ok());
    }

    #[test]
    fn quoted_asterisks_are_not_aliases() {
        assert_eq!(
            count_yaml_aliases("a: '*x'\nb: \"*y\"\nc: 2 * 3\nd: x # *z\n"),
            0
        );
        assert_eq!(count_yaml_aliases("a: *x\nb: [*y, *z]\n"), 3);
    }

    #[test]
    fn deep_json_hits_parser_limit_not_stack() {
        let doc = "{\"a\":".repeat(1000) + "1" + &"}".repeat(1000);
        assert!(analyze(&doc).is_err());
    }

    #[test]
    fn findings_are_sorted_and_deterministic() {
        let a = analyze("openapi: 3.0.0\npaths: {}\n").unwrap();
        let b = analyze("openapi: 3.0.0\npaths: {}\n").unwrap();
        assert_eq!(a, b);
        let ptrs: Vec<_> = a.findings.iter().map(|f| f.pointer.clone()).collect();
        let mut sorted = ptrs.clone();
        sorted.sort();
        assert_eq!(ptrs, sorted);
    }
}
