//! Native web search driven entirely by a user-entered site description.
//!
//! There is one code path. A [`WebSearchConfig`] says where to send the query
//! (URL, method, headers, body) and how to read the answer (response format and
//! where the results, titles, links and snippets are in it); [`search`] does
//! exactly that. No search engine is known to this code by name.
//!
//! The engines offered in the settings are [`presets`]: plain data in
//! `presets.json` that fills the same form the user can type into. Applying one
//! selects nothing here - the filled-in values are all that is ever sent.
//!
//! [`fetch`] reads a page straight from its own server and never involves the
//! search site.
//!
//! Every answer is normalized into [`SearchResult`] / [`FetchedPage`] and
//! bounded, so a tool result can't blow up the model's context.

use serde::{Deserialize, Serialize};
use serde_json::{Map, Value};
use std::sync::OnceLock;

const FETCH_MAX_CHARS: usize = 40_000;
const SNIPPET_MAX_CHARS: usize = 500;
pub const SEARCH_DEFAULT_COUNT: u32 = 5;
pub const SEARCH_MAX_COUNT: u32 = 20;
const REQUEST_TIMEOUT_SECS: u64 = 30;
/// Nesting past this is read as plain text, so a hostile document cannot
/// exhaust the stack.
const MAX_XML_DEPTH: usize = 64;

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct SearchResult {
    pub title: String,
    pub url: String,
    pub snippet: String,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub published_at: Option<String>,
}

#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct FetchedPage {
    pub url: String,
    pub title: String,
    pub content: String,
    pub truncated: bool,
}

#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "UPPERCASE")]
pub enum Method {
    #[default]
    #[serde(alias = "get")]
    Get,
    #[serde(alias = "post")]
    Post,
}

/// How the site's answer is written.
#[derive(Debug, Clone, Copy, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum ResponseFormat {
    /// JSON, or JSON inside a `text/event-stream`. Fields are dotted paths.
    #[default]
    Json,
    /// XML, RSS or Atom. Fields are dotted paths; `@name` is an attribute.
    Xml,
    /// A web page. Fields are CSS selectors; `selector@name` is an attribute.
    Html,
}

/// The search site: where the query goes and how its answer is read. Exactly
/// the fields of the settings form.
///
/// `url`, `headers` and `body` may use `{query}`, `{count}` and `{api_key}`;
/// each value is escaped for the place it lands in.
///
/// The five field locations may list alternatives separated by `||`; the first
/// that yields text wins. `link` may end in `?name` to take the target out of a
/// redirect link's `name` parameter.
#[derive(Clone, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(default)]
pub struct WebSearchConfig {
    /// Shown to the user; never sent and never interpreted.
    pub name: String,
    pub url: String,
    pub method: Method,
    /// One `Name: value` per line.
    pub headers: String,
    pub body: String,
    pub format: ResponseFormat,
    pub results: String,
    pub title: String,
    pub link: String,
    pub snippet: String,
    pub date: String,
    #[serde(skip_serializing_if = "String::is_empty")]
    pub api_key: String,
}

impl std::fmt::Debug for WebSearchConfig {
    /// Hand-written so a key never reaches a log: hosts embed this in structs
    /// that derive `Debug`. The URL, headers and body are templates the user
    /// may have pasted a key into, so they are left out too.
    fn fmt(&self, f: &mut std::fmt::Formatter<'_>) -> std::fmt::Result {
        f.debug_struct("WebSearchConfig")
            .field("name", &self.name)
            .field("format", &self.format)
            .field("configured", &self.is_configured())
            .field("api_key", &(!self.api_key.is_empty()).then_some("<redacted>"))
            .finish_non_exhaustive()
    }
}

impl WebSearchConfig {
    /// Whether a site has been entered at all.
    pub fn is_configured(&self) -> bool {
        !self.url.trim().is_empty()
    }

    fn uses_api_key(&self) -> bool {
        [&self.url, &self.headers, &self.body]
            .iter()
            .any(|t| t.contains("{api_key}"))
    }

    /// Refuse a description that cannot work, naming what is missing.
    pub fn validate(&self) -> Result<(), String> {
        let url = self.url.trim();
        if url.is_empty() {
            return Err("no search site is configured; enter one in Settings > Web Search".into());
        }
        if !(url.starts_with("http://") || url.starts_with("https://")) {
            return Err(format!("the search URL must start with http:// or https://, got: {url}"));
        }
        if ![&self.url, &self.headers, &self.body]
            .iter()
            .any(|t| t.contains("{query}"))
        {
            return Err("{query} is not used anywhere in the search request".into());
        }
        if self.uses_api_key() && self.api_key.trim().is_empty() {
            return Err("this search request uses {api_key}, but no API key is entered".into());
        }
        if self.results.trim().is_empty() {
            return Err("where the result list is in the response is not set".into());
        }
        if self.link.trim().is_empty() {
            return Err("where a result's link is in the response is not set".into());
        }
        Ok(())
    }
}

/// A ready-made set of form values. Only data: nothing refers back to a preset
/// once its values are in the form.
#[derive(Debug, Clone, Deserialize, Serialize)]
pub struct Preset {
    pub id: String,
    pub label: String,
    /// Form fields the user still has to complete, e.g. a server address.
    #[serde(default)]
    pub todo: Vec<String>,
    pub config: WebSearchConfig,
}

/// The presets, from the same `presets.json` the desktop settings page reads.
pub fn presets() -> &'static [Preset] {
    static PRESETS: OnceLock<Vec<Preset>> = OnceLock::new();
    PRESETS.get_or_init(|| {
        serde_json::from_str(include_str!("../presets.json"))
            .expect("presets.json is checked by presets_are_valid")
    })
}

/// Search the configured site.
pub async fn search(
    config: &WebSearchConfig,
    query: &str,
    count: u32,
) -> Result<Vec<SearchResult>, String> {
    config.validate()?;
    let (request_url, body, sse) = send(config, query, count).await?;
    let mut results = read_results(config, &body, sse, &request_url)?;
    results.truncate(count as usize);
    Ok(results)
}

/// What a placeholder's value has to be escaped for.
#[derive(Clone, Copy)]
enum Escape {
    Url,
    JsonString,
    None,
}

/// Fill a template in one pass, so a query that itself contains `{api_key}` is
/// sent as text instead of being replaced by the key.
fn fill(template: &str, query: &str, count: u32, api_key: &str, escape: Escape) -> String {
    let put = |out: &mut String, value: &str| match escape {
        Escape::Url => out.extend(form_urlencoded::byte_serialize(value.as_bytes())),
        Escape::JsonString => {
            let quoted = Value::from(value).to_string();
            out.push_str(&quoted[1..quoted.len() - 1]);
        }
        Escape::None => out.push_str(value),
    };
    let mut out = String::with_capacity(template.len() + query.len());
    let mut rest = template;
    while let Some(open) = rest.find('{') {
        out.push_str(&rest[..open]);
        rest = &rest[open..];
        if let Some(after) = rest.strip_prefix("{query}") {
            put(&mut out, query);
            rest = after;
        } else if let Some(after) = rest.strip_prefix("{count}") {
            out.push_str(&count.to_string());
            rest = after;
        } else if let Some(after) = rest.strip_prefix("{api_key}") {
            put(&mut out, api_key);
            rest = after;
        } else {
            out.push('{');
            rest = &rest[1..];
        }
    }
    out.push_str(rest);
    out
}

fn parse_headers(lines: &str) -> Result<Vec<(String, String)>, String> {
    lines
        .lines()
        .map(str::trim)
        .filter(|l| !l.is_empty())
        .map(|line| {
            line.split_once(':')
                .map(|(name, value)| (name.trim().to_string(), value.trim().to_string()))
                .filter(|(name, _)| !name.is_empty())
                .ok_or_else(|| "a header line is not written as 'Name: value'".to_string())
        })
        .collect()
}

fn build_request(
    client: &reqwest::Client,
    config: &WebSearchConfig,
    query: &str,
    count: u32,
) -> Result<reqwest::Request, String> {
    let key = config.api_key.trim();
    let url = fill(config.url.trim(), query, count, key, Escape::Url);
    let url = reqwest::Url::parse(&url).map_err(|e| format!("the search URL is not valid: {e}"))?;
    let mut headers = parse_headers(&config.headers)?;
    let mut request = match config.method {
        Method::Get => client.get(url),
        Method::Post => {
            let content_type = headers
                .iter()
                .find(|(name, _)| name.eq_ignore_ascii_case("content-type"))
                .map(|(_, value)| value.to_ascii_lowercase());
            if content_type.is_none() {
                headers.push(("Content-Type".into(), "application/json".into()));
            }
            let escape = match content_type.as_deref() {
                Some(t) if t.contains("x-www-form-urlencoded") => Escape::Url,
                Some(t) if !t.contains("json") => Escape::None,
                _ => Escape::JsonString,
            };
            client
                .post(url)
                .body(fill(&config.body, query, count, key, escape))
        }
    };
    for (name, value) in &headers {
        // Bytes rather than text: a query need not be ASCII. Line breaks are
        // still rejected, so neither value can add a header.
        let value = fill(value, query, count, key, Escape::None);
        let value = reqwest::header::HeaderValue::from_bytes(value.as_bytes())
            .map_err(|_| format!("the value of the '{name}' header cannot be sent"))?;
        request = request.header(name, value);
    }
    request
        .build()
        .map_err(|e| format!("the search request is not valid: {}", e.without_url()))
}

/// Send the request. Returns the address that answered (what relative links are
/// relative to), the body, and whether it is an event stream.
async fn send(
    config: &WebSearchConfig,
    query: &str,
    count: u32,
) -> Result<(reqwest::Url, String, bool), String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(REQUEST_TIMEOUT_SECS))
        .build()
        .map_err(|e| format!("failed to build the HTTP client: {e}"))?;
    let request = build_request(&client, config, query, count)?;
    // `without_url` throughout: the URL may carry the API key.
    let resp = client
        .execute(request)
        .await
        .map_err(|e| format!("search request failed: {}", describe(e)))?;
    let status = resp.status();
    let url = resp.url().clone();
    let sse = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.starts_with("text/event-stream"));
    let body = resp
        .text()
        .await
        .map_err(|e| format!("failed to read the search response: {}", describe(e)))?;
    if !status.is_success() {
        return Err(format!(
            "the search site answered HTTP {}: {}",
            status.as_u16(),
            clip_chars(body.trim(), 400)
        ));
    }
    Ok((url, body, sse))
}

/// A transport error with its cause and without its URL. The bare message only
/// says that a request failed, not that the server is not running.
fn describe(error: reqwest::Error) -> String {
    let error = error.without_url();
    let mut text = error.to_string();
    let mut source = std::error::Error::source(&error);
    while let Some(cause) = source {
        let cause_text = cause.to_string();
        if !text.contains(&cause_text) {
            text = format!("{text}: {cause_text}");
        }
        source = cause.source();
    }
    text
}

fn read_results(
    config: &WebSearchConfig,
    body: &str,
    sse: bool,
    base: &reqwest::Url,
) -> Result<Vec<SearchResult>, String> {
    match config.format {
        ResponseFormat::Html => read_html(config, body, base),
        ResponseFormat::Xml => {
            let document = parse_xml(body)
                .map_err(|e| format!("the search response is not valid XML: {e}"))?;
            read_tree(config, &document, base)
        }
        ResponseFormat::Json => {
            let document = parse_json_body(config, body, sse)?;
            read_tree(config, &document, base)
        }
    }
}

/// The JSON document to read. An event stream may carry progress messages
/// ahead of the answer, so the frame that holds the results is the one used,
/// and the last frame when none does.
fn parse_json_body(config: &WebSearchConfig, body: &str, sse: bool) -> Result<Value, String> {
    if sse || body.trim_start().starts_with("event:") || body.trim_start().starts_with("data:") {
        let mut frames: Vec<Value> = body
            .lines()
            .filter_map(|l| l.strip_prefix("data:"))
            .filter_map(|frame| serde_json::from_str(frame.trim()).ok())
            .collect();
        let answer = frames
            .iter()
            .position(|frame| !select(frame, &config.results).is_empty())
            .unwrap_or(frames.len().saturating_sub(1));
        if answer < frames.len() {
            return Ok(frames.swap_remove(answer));
        }
    }
    serde_json::from_str(body.trim()).map_err(|e| {
        format!(
            "the search response is not valid JSON ({e}): {}",
            clip_chars(body.trim(), 200)
        )
    })
}

/// Read a JSON or XML document.
fn read_tree(
    config: &WebSearchConfig,
    document: &Value,
    base: &reqwest::Url,
) -> Result<Vec<SearchResult>, String> {
    let mut rows: Vec<Value> = Vec::new();
    for found in alternatives(&config.results).map(|path| select(document, path)) {
        for value in found {
            match decode(&value) {
                Value::Array(items) => rows.extend(items),
                Value::Null => {}
                other => rows.push(other),
            }
        }
        if !rows.is_empty() {
            break;
        }
    }
    if rows.is_empty() {
        // An error object reads as "no results" to the paths above.
        return match site_error(document) {
            Some(error) => Err(format!("the search site reported an error: {error}")),
            None => Ok(Vec::new()),
        };
    }
    // Prose where the results should be: how a site that wraps its answer in
    // text refuses a request. Reported as success, it would read to a model as
    // "the web has nothing".
    if let [Value::String(text)] = rows.as_slice() {
        return Err(format!(
            "the search site answered with a message instead of results: {}",
            clip_chars(text.trim(), 400)
        ));
    }
    let (link_path, link_param) = split_param(&config.link);
    Ok(rows
        .iter()
        .filter_map(|row| {
            let field = |spec: &str| {
                alternatives(spec)
                    .map(|path| {
                        let parts: Vec<String> = select(row, path)
                            .iter()
                            .map(text_of)
                            .filter(|t| !t.is_empty())
                            .collect();
                        parts.join(" ")
                    })
                    .find(|t| !t.is_empty())
                    .unwrap_or_default()
            };
            result_from(
                &field(&config.title),
                &field(link_path),
                link_param,
                &field(&config.snippet),
                &field(&config.date),
                base,
            )
        })
        .collect())
}

fn read_html(
    config: &WebSearchConfig,
    body: &str,
    base: &reqwest::Url,
) -> Result<Vec<SearchResult>, String> {
    let document = scraper::Html::parse_document(body);
    let (link_spec, link_param) = split_param(&config.link);
    // Parsed up front so a mistyped selector is an error, not an empty answer.
    let title = parse_selectors(&config.title)?;
    let link = parse_selectors(link_spec)?;
    let snippet = parse_selectors(&config.snippet)?;
    let date = parse_selectors(&config.date)?;
    for row_selector in alternatives(&config.results) {
        let selector = parse_selector(row_selector)?;
        let mut matched = false;
        let results: Vec<SearchResult> = document
            .select(&selector)
            .inspect(|_| matched = true)
            .filter_map(|row| {
                result_from(
                    &html_field(row, &title),
                    &html_field(row, &link),
                    link_param,
                    &html_field(row, &snippet),
                    &html_field(row, &date),
                    base,
                )
            })
            .collect();
        if matched {
            return Ok(results);
        }
    }
    // A page is always something: a consent wall, a robot check, a redesign.
    // None of them means the web has nothing on the query.
    let page = extract_html_title(body).unwrap_or_else(|| "untitled page".into());
    Err(format!(
        "the search page has no element matching '{}' (page title: {page})",
        config.results
    ))
}

type HtmlField = (Option<scraper::Selector>, Option<String>);

fn parse_selector(selector: &str) -> Result<scraper::Selector, String> {
    scraper::Selector::parse(selector.trim())
        .map_err(|e| format!("'{selector}' is not a valid CSS selector: {e}"))
}

/// `selector`, `selector@attribute`, or `@attribute` of the result itself.
fn parse_selectors(spec: &str) -> Result<Vec<HtmlField>, String> {
    alternatives(spec)
        .map(|one| {
            let (selector, attribute) = match one.rsplit_once('@') {
                Some((selector, attribute)) => (selector.trim(), Some(attribute.trim().to_string())),
                None => (one, None),
            };
            let selector = if selector.is_empty() {
                None
            } else {
                Some(parse_selector(selector)?)
            };
            Ok((selector, attribute))
        })
        .collect()
}

fn html_field(row: scraper::ElementRef<'_>, field: &[HtmlField]) -> String {
    for (selector, attribute) in field {
        let element = match selector {
            Some(selector) => row.select(selector).next(),
            None => Some(row),
        };
        let text = element
            .map(|el| match attribute {
                Some(name) => el.value().attr(name).unwrap_or_default().trim().to_string(),
                None => collapse(&el.text().collect::<String>()),
            })
            .unwrap_or_default();
        if !text.is_empty() {
            return text;
        }
    }
    String::new()
}

/// One normalized result, or `None` for a row without a usable link.
fn result_from(
    title: &str,
    link: &str,
    link_param: Option<&str>,
    snippet: &str,
    date: &str,
    base: &reqwest::Url,
) -> Option<SearchResult> {
    if link.is_empty() {
        return None;
    }
    let mut url = base.join(link).ok()?;
    if let Some(target) = link_param.and_then(|name| {
        url.query_pairs()
            .find(|(key, _)| key == name)
            .and_then(|(_, value)| reqwest::Url::parse(&value).ok())
    }) {
        url = target;
    }
    if !matches!(url.scheme(), "http" | "https") {
        return None;
    }
    let url = url.to_string();
    Some(SearchResult {
        title: if title.is_empty() { url.clone() } else { collapse(title) },
        url,
        snippet: clip_chars(&collapse(snippet), SNIPPET_MAX_CHARS),
        published_at: Some(collapse(date)).filter(|d| !d.is_empty() && d != "N/A"),
    })
}

fn alternatives(spec: &str) -> impl Iterator<Item = &str> {
    spec.split("||").map(str::trim).filter(|s| !s.is_empty())
}

/// Split a trailing `?name` off the link field.
fn split_param(spec: &str) -> (&str, Option<&str>) {
    match spec.trim().rsplit_once('?') {
        Some((path, name)) if !name.trim().is_empty() => (path.trim(), Some(name.trim())),
        _ => (spec.trim(), None),
    }
}

/// Walk a dotted path. A number picks an array element; a name applied to an
/// array applies to each of its elements; text that itself holds a document
/// (JSON, XML, either in base64, or labelled lines) is opened on the way.
fn select(root: &Value, path: &str) -> Vec<Value> {
    let mut current = vec![root.clone()];
    for step in path.split('.').map(str::trim).filter(|s| !s.is_empty()) {
        current = current
            .iter()
            .flat_map(|value| match decode(value) {
                Value::Object(mut map) => map.remove(step).into_iter().collect::<Vec<_>>(),
                Value::Array(mut items) => match step.parse::<usize>() {
                    Ok(index) if index < items.len() => vec![items.swap_remove(index)],
                    Ok(_) => Vec::new(),
                    Err(_) => items
                        .into_iter()
                        .flat_map(|item| match decode(&item) {
                            Value::Object(mut map) => map.remove(step),
                            _ => None,
                        })
                        .collect(),
                },
                // An XML element that occurs once is not a list, but `0` of it
                // is still that element.
                other if step == "0" => vec![other],
                _ => Vec::new(),
            })
            .collect();
    }
    current.retain(|v| !v.is_null());
    current
}

/// Open a document carried inside a string; anything else is returned as is.
fn decode(value: &Value) -> Value {
    let Value::String(text) = value else {
        return value.clone();
    };
    open_document(text)
        .or_else(|| {
            use base64::Engine;
            // Long enough that ordinary words are not tried.
            let compact = text.trim();
            if compact.len() < 32 {
                return None;
            }
            let bytes = base64::engine::general_purpose::STANDARD.decode(compact).ok()?;
            open_document(&String::from_utf8(bytes).ok()?)
        })
        .or_else(|| parse_labelled_text(text))
        .unwrap_or_else(|| value.clone())
}

fn open_document(text: &str) -> Option<Value> {
    let trimmed = text.trim_start_matches('\u{feff}').trim();
    match trimmed.as_bytes().first()? {
        b'{' | b'[' => serde_json::from_str(trimmed).ok(),
        b'<' => parse_xml(trimmed).ok(),
        _ => None,
    }
}

/// Results written as text: blocks separated by a line of dashes, each a list
/// of `Label: value` lines. A label with nothing after it takes the lines that
/// follow. `None` unless some block has a `URL` label.
fn parse_labelled_text(text: &str) -> Option<Value> {
    if !text.contains("URL:") {
        return None;
    }
    let mut blocks = Vec::new();
    for block in text.split("\n---\n") {
        let mut fields = Map::new();
        let mut open: Option<(String, Vec<&str>)> = None;
        for line in block.lines().map(str::trim) {
            if let Some((_, lines)) = open.as_mut() {
                if line != "..." && !line.is_empty() {
                    lines.push(line);
                }
                continue;
            }
            let Some((label, value)) = line.split_once(':') else {
                continue;
            };
            let is_label = !label.is_empty()
                && label.len() <= 32
                && label.chars().all(|c| c.is_alphanumeric() || c == ' ' || c == '_');
            if !is_label {
                continue;
            }
            if value.trim().is_empty() {
                open = Some((label.to_string(), Vec::new()));
            } else {
                fields.insert(label.to_string(), Value::from(value.trim()));
            }
        }
        if let Some((label, lines)) = open {
            fields.insert(label, Value::from(lines.join(" ")));
        }
        if fields.contains_key("URL") {
            blocks.push(Value::Object(fields));
        }
    }
    (!blocks.is_empty()).then_some(Value::Array(blocks))
}

/// The text of a field: lists are joined, an XML element is all of its text.
fn text_of(value: &Value) -> String {
    match value {
        Value::String(s) => s.trim().to_string(),
        Value::Number(n) => n.to_string(),
        Value::Bool(b) => b.to_string(),
        Value::Array(items) => items
            .iter()
            .map(text_of)
            .filter(|t| !t.is_empty())
            .collect::<Vec<_>>()
            .join(" "),
        Value::Object(map) => map.get("#text").map(text_of).unwrap_or_default(),
        Value::Null => String::new(),
    }
}

/// The message of the first `error` in the answer, at any of the levels APIs
/// nest one at. Only looked for when there are no results.
fn site_error(document: &Value) -> Option<String> {
    fn find(value: &Value, depth: usize) -> Option<String> {
        let Value::Object(map) = decode(value) else {
            return None;
        };
        if let Some(error) = map.get("error") {
            let text = error.get("message").map_or_else(|| text_of(error), text_of);
            if !text.is_empty() && text != "false" {
                return Some(clip_chars(&text, 400));
            }
        }
        (depth > 0)
            .then(|| map.values().find_map(|child| find(child, depth - 1)))
            .flatten()
    }
    find(document, 4)
}

/// Turn XML into the same tree JSON gives, so one set of paths reads both. A
/// leaf is its text; an element with children is an object that also keeps its
/// whole text under `#text`; repeated children become a list; attributes are
/// `@name`. The root element is a key, as it is in the document.
fn parse_xml(xml: &str) -> Result<Value, String> {
    // A DTD is refused by default, so entities cannot be used to expand a
    // small response into a huge one.
    let document = roxmltree::Document::parse(xml.trim_start_matches('\u{feff}').trim())
        .map_err(|e| e.to_string())?;
    let root = document.root_element();
    let mut top = Map::new();
    top.insert(root.tag_name().name().to_string(), xml_value(root, 0));
    Ok(Value::Object(top))
}

fn xml_value(node: roxmltree::Node<'_, '_>, depth: usize) -> Value {
    let deep_text = || {
        collapse(
            &node
                .descendants()
                .filter(|n| n.is_text())
                .filter_map(|n| n.text())
                .collect::<String>(),
        )
    };
    let has_children = node.children().any(|c| c.is_element());
    let has_attributes = node.attributes().len() > 0;
    if depth >= MAX_XML_DEPTH || (!has_children && !has_attributes) {
        return Value::from(deep_text());
    }
    let mut map = Map::new();
    for attribute in node.attributes() {
        map.insert(format!("@{}", attribute.name()), Value::from(attribute.value()));
    }
    for child in node.children().filter(|c| c.is_element()) {
        let value = xml_value(child, depth + 1);
        match map.get_mut(child.tag_name().name()) {
            Some(Value::Array(items)) => items.push(value),
            Some(existing) => {
                let first = existing.take();
                *existing = Value::Array(vec![first, value]);
            }
            None => {
                map.insert(child.tag_name().name().to_string(), value);
            }
        }
    }
    map.insert("#text".into(), Value::from(deep_text()));
    Value::Object(map)
}

/// Redirect hops a page fetch follows, each re-vetted.
const DIRECT_FETCH_MAX_REDIRECTS: usize = 5;

/// Whether `ip` is an address on the public internet. A direct fetch runs
/// from the user's machine on a URL the model chose, so loopback, private,
/// link-local (cloud metadata), CGNAT, multicast and unspecified targets are
/// refused: otherwise a prompt-injected page could make the agent read local
/// services and LAN hosts through an auto-allowed tool.
fn is_public_ip(ip: std::net::IpAddr) -> bool {
    use std::net::IpAddr;
    match ip {
        IpAddr::V4(v4) => {
            let o = v4.octets();
            !(v4.is_loopback()
                || v4.is_private()
                || v4.is_link_local()
                || v4.is_unspecified()
                || v4.is_broadcast()
                || v4.is_multicast()
                || v4.is_documentation()
                || o[0] == 0
                // 100.64.0.0/10, carrier-grade NAT.
                || (o[0] == 100 && (o[1] & 0xc0) == 64))
        }
        IpAddr::V6(v6) => {
            if let Some(v4) = v6.to_ipv4_mapped() {
                return is_public_ip(IpAddr::V4(v4));
            }
            let s = v6.segments();
            let embedded = |hi: u16, lo: u16| {
                std::net::Ipv4Addr::new((hi >> 8) as u8, hi as u8, (lo >> 8) as u8, lo as u8)
            };
            // NAT64 (64:ff9b::/96) and 6to4 (2002::/16) carry an IPv4 address
            // a translating network delivers to; judge them by it.
            if s[..6] == [0x64, 0xff9b, 0, 0, 0, 0] {
                return is_public_ip(IpAddr::V4(embedded(s[6], s[7])));
            }
            if s[0] == 0x2002 {
                return is_public_ip(IpAddr::V4(embedded(s[1], s[2])));
            }
            !(v6.is_loopback()
                || v6.is_unspecified()
                || v6.is_multicast()
                // fc00::/7 unique local, fe80::/10 link-local, fec0::/10
                // deprecated site-local.
                || (s[0] & 0xfe00) == 0xfc00
                || (s[0] & 0xffc0) == 0xfe80
                || (s[0] & 0xffc0) == 0xfec0)
        }
    }
}

/// Resolve `url`'s host and return the address to connect to, refusing any
/// target that is not public. Every resolved address must pass, so a name with
/// one public and one private record cannot be used to reach the private one.
async fn vet_direct_target(url: &reqwest::Url) -> Result<std::net::SocketAddr, String> {
    if !matches!(url.scheme(), "http" | "https") {
        return Err(format!("only http(s) URLs can be fetched, got: {url}"));
    }
    let port = url
        .port_or_known_default()
        .ok_or_else(|| format!("no port for {url}"))?;
    let host = url
        .host_str()
        .filter(|h| !h.is_empty())
        .ok_or_else(|| format!("no host in {url}"))?;
    // An IPv6 literal comes back bracketed; a literal is used as-is so it is
    // vetted without a lookup.
    let literal = host.trim_start_matches('[').trim_end_matches(']');
    let addrs: Vec<std::net::SocketAddr> = match literal.parse::<std::net::IpAddr>() {
        Ok(ip) => vec![(ip, port).into()],
        Err(_) => tokio::net::lookup_host((host, port))
            .await
            .map_err(|e| format!("could not resolve {host}: {e}"))?
            .collect(),
    };
    let first = *addrs
        .first()
        .ok_or_else(|| format!("no address for {url}"))?;
    if let Some(bad) = addrs.iter().find(|a| !is_public_ip(a.ip())) {
        return Err(format!(
            "refusing to fetch {url}: it resolves to a local or private address ({})",
            bad.ip()
        ));
    }
    Ok(first)
}

/// Read a page straight from its own server and return its text.
///
/// Each hop (the URL and every redirect) is vetted by [`vet_direct_target`],
/// and the connection is pinned to the vetted address so a second DNS answer
/// cannot swap in a private one.
///
/// Proxies from the environment are ignored on purpose: a proxy resolves the
/// name itself, so the pin would no longer decide what is fetched, and a name
/// that is only private inside the proxy's network would pass the vetting.
pub async fn fetch(url: &str) -> Result<FetchedPage, String> {
    let mut current =
        reqwest::Url::parse(url).map_err(|e| format!("invalid URL {url}: {e}"))?;
    let mut hops = 0;
    let resp = loop {
        let addr = vet_direct_target(&current).await?;
        let mut builder = reqwest::Client::builder()
            .timeout(std::time::Duration::from_secs(REQUEST_TIMEOUT_SECS))
            .redirect(reqwest::redirect::Policy::none())
            .no_proxy();
        if let Some(domain) = current.domain() {
            builder = builder.resolve(domain, addr);
        }
        let client = builder
            .build()
            .map_err(|e| format!("failed to build the HTTP client: {e}"))?;
        let resp = client
            .get(current.clone())
            .send()
            .await
            .map_err(|e| format!("could not fetch {current}: {}", describe(e)))?;
        if !resp.status().is_redirection() {
            break resp;
        }
        hops += 1;
        if hops > DIRECT_FETCH_MAX_REDIRECTS {
            return Err(format!("too many redirects for {url}"));
        }
        let location = resp
            .headers()
            .get(reqwest::header::LOCATION)
            .and_then(|v| v.to_str().ok())
            .ok_or_else(|| format!("{current} redirects without a Location header"))?;
        current = current
            .join(location)
            .map_err(|e| format!("bad redirect target {location}: {e}"))?;
    };
    let status = resp.status();
    if !status.is_success() {
        return Err(format!("fetching {url} failed with HTTP {}", status.as_u16()));
    }
    let content_type = resp
        .headers()
        .get(reqwest::header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
        .unwrap_or_default()
        .to_ascii_lowercase();
    if ["image/", "audio/", "video/", "font/", "application/pdf", "application/zip", "application/octet-stream"]
        .iter()
        .any(|binary| content_type.starts_with(binary))
    {
        return Err(format!("{url} is not a text page ({content_type})"));
    }
    let body = resp
        .text()
        .await
        .map_err(|e| format!("failed to read {url}: {}", describe(e)))?;
    Ok(read_page(url, &content_type, &body))
}

fn read_page(url: &str, content_type: &str, body: &str) -> FetchedPage {
    let is_html = content_type.contains("html")
        || (content_type.is_empty() && body.trim_start().starts_with('<'));
    let (title, text) = if is_html {
        (extract_html_title(body).unwrap_or_default(), html_to_text(body))
    } else {
        (String::new(), body.trim().to_string())
    };
    let (content, truncated) = bound_text(&text);
    FetchedPage {
        url: url.to_string(),
        title,
        content,
        truncated,
    }
}

fn extract_html_title(html: &str) -> Option<String> {
    let document = scraper::Html::parse_document(html);
    let selector = scraper::Selector::parse("title").ok()?;
    let title = collapse(&document.select(&selector).next()?.text().collect::<String>());
    (!title.is_empty()).then_some(title)
}

/// The readable text of a page: scripts, styles and page furniture dropped, one
/// line per block. Falls back to the whole page when dropping leaves nothing.
fn html_to_text(html: &str) -> String {
    const HIDDEN: &[&str] = &[
        "script", "style", "noscript", "template", "svg", "head", "iframe", "canvas", "button",
        "select", "nav", "footer", "aside", "form",
    ];
    const ALWAYS_HIDDEN: &[&str] = &["script", "style", "template", "svg", "head"];
    let document = scraper::Html::parse_document(html);
    let text = visible_text(&document, HIDDEN);
    if text.is_empty() {
        visible_text(&document, ALWAYS_HIDDEN)
    } else {
        text
    }
}

fn visible_text(document: &scraper::Html, hidden: &[&str]) -> String {
    use ego_tree::iter::Edge;
    const BLOCKS: &[&str] = &[
        "address", "article", "blockquote", "br", "dd", "div", "dl", "dt", "figcaption", "figure",
        "h1", "h2", "h3", "h4", "h5", "h6", "header", "hr", "li", "main", "ol", "p", "pre",
        "section", "table", "tr", "ul",
    ];
    let mut out = String::new();
    let mut skipping = 0usize;
    // Iterative, not recursive: page nesting is chosen by the page.
    for edge in document.tree.root().traverse() {
        let (node, opening) = match edge {
            Edge::Open(node) => (node, true),
            Edge::Close(node) => (node, false),
        };
        match node.value() {
            scraper::Node::Element(element) => {
                let name = element.name();
                if hidden.contains(&name) {
                    if opening {
                        skipping += 1;
                    } else {
                        skipping -= 1;
                    }
                } else if skipping == 0 {
                    if BLOCKS.contains(&name) {
                        out.push('\n');
                    } else if matches!(name, "td" | "th") && !opening {
                        out.push('\t');
                    }
                }
            }
            scraper::Node::Text(text) if opening && skipping == 0 => {
                // Line breaks in the source are only spaces; blocks make lines.
                out.extend(text.chars().map(|c| if c.is_whitespace() { ' ' } else { c }));
            }
            _ => {}
        }
    }
    out.lines()
        .map(collapse)
        .filter(|line| !line.is_empty())
        .collect::<Vec<_>>()
        .join("\n")
}

fn collapse(text: &str) -> String {
    text.split_whitespace().collect::<Vec<_>>().join(" ")
}

fn clip_chars(s: &str, max: usize) -> String {
    if s.chars().count() <= max {
        s.to_string()
    } else {
        s.chars().take(max).collect()
    }
}

fn bound_text(s: &str) -> (String, bool) {
    if s.chars().count() <= FETCH_MAX_CHARS {
        (s.to_string(), false)
    } else {
        (s.chars().take(FETCH_MAX_CHARS).collect(), true)
    }
}

pub fn clamp_count(requested: Option<u64>) -> u32 {
    match requested {
        Some(0) | None => SEARCH_DEFAULT_COUNT,
        Some(n) => n.min(SEARCH_MAX_COUNT as u64) as u32,
    }
}

#[cfg(test)]
#[path = "provider_tests.rs"]
mod tests;
