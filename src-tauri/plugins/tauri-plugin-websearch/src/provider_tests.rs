use super::*;
use serde_json::json;

fn preset(id: &str) -> WebSearchConfig {
    let preset = presets().iter().find(|p| p.id == id);
    preset.unwrap_or_else(|| panic!("no preset {id}")).config.clone()
}

fn base() -> reqwest::Url {
    reqwest::Url::parse("https://search.example/find?q=x").unwrap()
}

fn read(config: &WebSearchConfig, body: &str) -> Result<Vec<SearchResult>, String> {
    read_results(config, body, false, &base())
}

fn request(config: &WebSearchConfig, query: &str, count: u32) -> reqwest::Request {
    build_request(&reqwest::Client::new(), config, query, count).unwrap()
}

fn body_of(request: &reqwest::Request) -> String {
    String::from_utf8(request.body().unwrap().as_bytes().unwrap().to_vec()).unwrap()
}

#[test]
fn clamp_count_defaults_and_caps() {
    assert_eq!(clamp_count(None), SEARCH_DEFAULT_COUNT);
    assert_eq!(clamp_count(Some(0)), SEARCH_DEFAULT_COUNT);
    assert_eq!(clamp_count(Some(3)), 3);
    assert_eq!(clamp_count(Some(999)), SEARCH_MAX_COUNT);
}

/// Every preset is a complete, working description once its key is entered,
/// and says so itself when it needs one.
#[test]
fn presets_are_valid() {
    let expected = [
        "exa", "exa-api", "tavily", "searxng", "you", "you-api", "yacy", "duckduckgo", "bing",
        "yandex",
    ];
    assert_eq!(presets().iter().map(|p| p.id.as_str()).collect::<Vec<_>>(), expected);
    for preset in presets() {
        let mut config = preset.config.clone();
        assert!(config.api_key.is_empty(), "{}: a preset never carries a key", preset.id);
        assert_eq!(
            config.validate().is_err(),
            preset.todo.iter().any(|t| t == "api_key"),
            "{}: `todo` lists the API key exactly when the request needs one",
            preset.id
        );
        config.api_key = "key".into();
        config.validate().unwrap_or_else(|e| panic!("{}: {e}", preset.id));
        let request = request(&config, "a \"quoted\" & query", 5);
        if config.method == Method::Post {
            serde_json::from_str::<Value>(&body_of(&request))
                .unwrap_or_else(|e| panic!("{}: body is not JSON: {e}", preset.id));
        }
    }
}

#[test]
fn placeholders_are_escaped_for_where_they_land() {
    let mut config = WebSearchConfig {
        url: "https://s.example/?q={query}&n={count}&k={api_key}".into(),
        headers: "X-Key: {api_key}\nX-Query: {query}".into(),
        api_key: "a/b c".into(),
        ..Default::default()
    };
    let get = request(&config, "x&y=\"1\" 中", 7);
    assert_eq!(get.url().query(), Some("q=x%26y%3D%221%22+%E4%B8%AD&n=7&k=a%2Fb+c"));
    assert_eq!(get.headers()["X-Key"], "a/b c");
    assert_eq!(get.headers()["X-Query"].as_bytes(), "x&y=\"1\" 中".as_bytes());
    assert!(get.body().is_none());

    config.method = Method::Post;
    config.headers.clear();
    config.body = r#"{"q":"{query}","n":{count},"other":"{unknown}"}"#.into();
    let post = request(&config, "line\n\"q\"\\", 7);
    assert_eq!(post.headers()["content-type"], "application/json");
    assert_eq!(
        serde_json::from_str::<Value>(&body_of(&post)).unwrap(),
        json!({"q": "line\n\"q\"\\", "n": 7, "other": "{unknown}"})
    );

    config.headers = "Content-Type: application/x-www-form-urlencoded".into();
    config.body = "q={query}&n={count}".into();
    let form = request(&config, "a&b=c", 7);
    assert_eq!(body_of(&form), "q=a%26b%3Dc&n=7");
    assert_eq!(form.headers().get_all("content-type").iter().count(), 1);
}

/// The query is the model's text. It must never be able to pull the key into
/// the request, or add a header.
#[test]
fn a_query_is_only_ever_text() {
    let mut config = WebSearchConfig {
        url: "https://s.example/?q={query}".into(),
        headers: "X-Key: {api_key}".into(),
        api_key: "secret".into(),
        ..Default::default()
    };
    let sent = request(&config, "{api_key} {count}", 5);
    assert_eq!(sent.url().query(), Some("q=%7Bapi_key%7D+%7Bcount%7D"));

    config.headers = "X-Query: {query}".into();
    let client = reqwest::Client::new();
    assert!(build_request(&client, &config, "a\r\nX-Evil: 1", 5).is_err());
}

#[test]
fn validate_names_what_is_missing() {
    let error = |c: &WebSearchConfig| c.validate().unwrap_err();
    let mut config = WebSearchConfig::default();
    assert!(!config.is_configured());
    assert!(error(&config).contains("no search site is configured"));
    config.url = "s.example".into();
    assert!(error(&config).contains("http://"));
    config.url = "https://s.example/".into();
    assert!(error(&config).contains("{query}"));
    config.url = "https://s.example/?q={query}&k={api_key}".into();
    assert!(error(&config).contains("API key"));
    config.api_key = "k".into();
    assert!(error(&config).contains("result list"));
    config.results = "results".into();
    assert!(error(&config).contains("link"));
    config.link = "url".into();
    assert_eq!(config.validate(), Ok(()));
    assert!(build_request(
        &reqwest::Client::new(),
        &WebSearchConfig { headers: "no colon".into(), ..config },
        "q",
        5
    )
    .is_err());
}

#[test]
fn debug_never_shows_the_key() {
    let config = WebSearchConfig {
        name: "N".into(),
        url: "https://s.example/?key=in-the-url".into(),
        api_key: "s3cret".into(),
        ..Default::default()
    };
    let shown = format!("{config:?}");
    assert!(!shown.contains("s3cret") && !shown.contains("in-the-url"), "{shown}");
    assert!(shown.contains("redacted"));
}

/// The key is kept in the secret store, so an empty one must not leave a
/// placeholder in what gets written to disk.
#[test]
fn config_round_trips_and_tolerates_missing_fields() {
    let config = preset("yandex");
    let text = serde_json::to_string(&config).unwrap();
    assert!(!text.contains("\"api_key\":"));
    assert_eq!(serde_json::from_str::<WebSearchConfig>(&text).unwrap(), config);
    let sparse: WebSearchConfig = serde_json::from_value(json!({"url": "https://x"})).unwrap();
    assert_eq!((sparse.method, sparse.format), (Method::Get, ResponseFormat::Json));
}

#[test]
fn json_results_map_clip_and_resolve_links() {
    let mut config = preset("searxng");
    let body = json!({"results": [
        {"title": "One", "url": "https://one.example", "content": "a\n  b", "publishedDate": "2026-01-02"},
        {"title": "", "url": "/two", "content": "x".repeat(900), "publishedDate": null},
        {"title": "no link"},
        {"title": "bad scheme", "url": "javascript:alert(1)"},
    ]})
    .to_string();
    let results = read(&config, &body).unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].snippet, "a b");
    assert_eq!(results[0].published_at.as_deref(), Some("2026-01-02"));
    assert_eq!(results[1].url, "https://search.example/two");
    assert_eq!(results[1].title, results[1].url, "an untitled result is named by its link");
    assert_eq!(results[1].snippet.chars().count(), SNIPPET_MAX_CHARS);
    assert_eq!(results[1].published_at, None);

    // Alternatives: the first location that has rows, then the first that has text.
    config.results = "missing || results".into();
    config.title = "headline || title".into();
    assert_eq!(read(&config, &body).unwrap()[0].title, "One");
    assert_eq!(read(&config, r#"{"results":[]}"#).unwrap(), vec![]);
    assert!(read(&config, "<html>").unwrap_err().contains("not valid JSON"));
}

#[test]
fn keyed_presets_read_their_documented_shapes() {
    let exa = json!({"results": [
        {"title": "T", "url": "https://e.example", "publishedDate": "2025", "highlights": ["hi"], "text": "body"},
        {"title": "U", "url": "https://f.example", "text": "body only"},
    ]});
    let results = read(&preset("exa-api"), &exa.to_string()).unwrap();
    assert_eq!((results[0].snippet.as_str(), results[1].snippet.as_str()), ("hi", "body only"));

    let tavily = json!({"query": "q", "results": [
        {"title": "T", "url": "https://t.example", "content": "c", "published_date": "2025"}]});
    assert_eq!(read(&preset("tavily"), &tavily.to_string()).unwrap()[0].snippet, "c");

    let you = json!({"results": {"web": [
        {"title": "Y", "url": "https://y.example", "snippets": ["s"], "page_age": "2025"}],
        "news": [{"title": "N", "url": "https://n.example"}]}});
    let results = read(&preset("you-api"), &you.to_string()).unwrap();
    assert_eq!(results.len(), 1);
    assert_eq!(results[0].snippet, "s");
}

#[test]
fn yacy_items_are_read_through_the_channel_list() {
    let body = json!({"channels": [{"title": "YaCy", "items": [
        {"title": "A", "link": "https://a.example/", "description": "d", "pubDate": "Mon, 01 Jan 2026"},
        {"title": "B", "link": "https://b.example/", "description": "", "pubDate": ""}]}]});
    let results = read(&preset("yacy"), &body.to_string()).unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].url, "https://a.example/");
    assert_eq!(results[1].published_at, None);
}

fn mcp_text(text: &str) -> String {
    let frame = json!({"jsonrpc": "2.0", "id": 1, "result": {"content": [{"type": "text", "text": text}]}});
    format!(
        "event: message\ndata: {}\n\nevent: message\ndata: {frame}\n\n",
        json!({"jsonrpc": "2.0", "method": "notifications/progress"})
    )
}

#[test]
fn event_stream_with_labelled_text() {
    let text = "Title: First\nURL: https://one.example\nPublished: 2026-01-01T00:00:00.000Z\nAuthor: N/A\nHighlights:\nline one\n...\nURL: not a field here\n\n---\n\nTitle: Second\nURL: https://two.example\nPublished: N/A\nHighlights:\nx";
    let results = read_results(&preset("exa"), &mcp_text(text), true, &base()).unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].title, "First");
    assert_eq!(results[0].url, "https://one.example/");
    assert_eq!(results[0].snippet, "line one URL: not a field here");
    assert_eq!(results[1].published_at, None);
}

#[test]
fn event_stream_with_json_text() {
    let text = json!({"results": {"web": [
        {"title": "Y", "url": "https://y.example", "description": "d"}]}});
    let results = read_results(&preset("you"), &mcp_text(&text.to_string()), true, &base()).unwrap();
    assert_eq!(results[0].snippet, "d");
}

/// A refusal must not reach the model as "no results": it would read as "the
/// web has nothing on this".
#[test]
fn refusals_are_errors_not_empty_results() {
    let limited = mcp_text("Rate limited. Please slow down.");
    for id in ["exa", "you"] {
        let error = read_results(&preset(id), &limited, true, &base()).unwrap_err();
        assert!(error.contains("Rate limited"), "{id}: {error}");
    }
    let error = read(&preset("tavily"), r#"{"error":{"message":"bad key"}}"#).unwrap_err();
    assert!(error.contains("bad key"), "{error}");
    let error = read(&preset("exa"), r#"{"jsonrpc":"2.0","error":{"code":-32000,"message":"nope"}}"#);
    assert!(error.unwrap_err().contains("nope"));
}

#[test]
fn rss_results() {
    let rss = r#"<?xml version="1.0" encoding="utf-8" ?><rss version="2.0"><channel>
        <title>Bing: q</title><link>https://www.bing.com/</link>
        <item><title>One &amp; only</title><link>https://one.example/a?b=1&amp;c=2</link>
          <description>First <b>bold</b> text</description><pubDate>Mon, 28 Dec 2026</pubDate></item>
        <item><title>Two</title><link>https://two.example/</link><description/></item>
      </channel></rss>"#;
    let results = read(&preset("bing"), rss).unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].title, "One & only");
    assert_eq!(results[0].url, "https://one.example/a?b=1&c=2");
    assert_eq!(results[0].snippet, "First bold text");
    assert_eq!(results[1].snippet, "");

    // One result is an element, not a list of one, and reads the same.
    let one = r#"<rss><channel><item><title>T</title><link>https://t.example/</link></item></channel></rss>"#;
    assert_eq!(read(&preset("bing"), one).unwrap().len(), 1);
    let none = "<rss><channel><title>Bing: q</title></channel></rss>";
    assert_eq!(read(&preset("bing"), none).unwrap(), vec![]);
    assert!(read(&preset("bing"), "<!DOCTYPE html><p>robot check").is_err());
}

#[test]
fn atom_links_are_read_from_an_attribute() {
    let config = WebSearchConfig {
        format: ResponseFormat::Xml,
        results: "feed.entry".into(),
        title: "title".into(),
        link: "link.@href".into(),
        ..Default::default()
    };
    let atom = r#"<feed xmlns="http://www.w3.org/2005/Atom"><entry><title type="html">T</title>
        <link href="https://t.example/"/></entry></feed>"#;
    let results = read(&config, atom).unwrap();
    assert_eq!((results[0].title.as_str(), results[0].url.as_str()), ("T", "https://t.example/"));
}

#[test]
fn xml_carried_as_base64_inside_json() {
    use base64::Engine;
    let answer = |xml: &str| {
        json!({"rawData": base64::engine::general_purpose::STANDARD.encode(xml)}).to_string()
    };
    let xml = r#"<?xml version="1.0" encoding="utf-8"?><yandexsearch version="1.0"><response><results><grouping>
      <group id="0"><doc id="a"><url>https://a.example/</url><title>The <hlword>query</hlword> page</title>
        <passages><passage>One <hlword>query</hlword>.</passage><passage>Two.</passage></passages></doc></group>
      <group id="1"><doc id="b"><url>https://b.example/</url><title>B</title><headline>H</headline></doc></group>
      </grouping></results></response></yandexsearch>"#;
    let results = read(&preset("yandex"), &answer(xml)).unwrap();
    assert_eq!(results.len(), 2);
    assert_eq!(results[0].title, "The query page");
    assert_eq!(results[0].snippet, "One query. Two.");
    assert_eq!(results[1].snippet, "H");

    let refused = r#"<yandexsearch><response><error code="42">Invalid key</error></response></yandexsearch>"#;
    let error = read(&preset("yandex"), &answer(refused)).unwrap_err();
    assert!(error.contains("Invalid key"), "{error}");
}

const DDG_PAGE: &str = r#"<html><head><title>q at DuckDuckGo</title></head><body>
  <div class="result results_links web-result">
    <h2 class="result__title"><a class="result__a" href="//duckduckgo.com/l/?uddg=https%3A%2F%2Fone.example%2Fa%3Fb%3D1&amp;rut=x">One <b>q</b></a></h2>
    <a class="result__snippet" href="/l/">About   <b>q</b>.</a></div>
  <div class="result result--ad"><a class="result__a" href="https://ad.example/">Ad</a></div>
  <div class="result"><a class="result__a" href="https://two.example/">Two</a></div>
</body></html>"#;

#[test]
fn html_results_unwrap_redirect_links() {
    let results = read(&preset("duckduckgo"), DDG_PAGE).unwrap();
    assert_eq!(results.len(), 2, "the ad is left out");
    assert_eq!(results[0].url, "https://one.example/a?b=1");
    assert_eq!(results[0].title, "One q");
    assert_eq!(results[0].snippet, "About q.");
    assert_eq!(results[1].url, "https://two.example/");

    let error = read(&preset("duckduckgo"), "<title>Robot check</title><p>hi").unwrap_err();
    assert!(error.contains("Robot check"), "{error}");
    let mut config = preset("duckduckgo");
    config.results = "::nope(".into();
    assert!(read(&config, DDG_PAGE).unwrap_err().contains("not a valid CSS selector"));
}

#[test]
fn deeply_nested_documents_do_not_overflow() {
    let xml = format!("{}x{}", "<a>".repeat(500), "</a>".repeat(500));
    let _ = parse_xml(&xml);
    let html = format!("{}x", "<div>".repeat(3_000));
    assert_eq!(html_to_text(&html), "x");
}

#[test]
fn pages_read_as_text() {
    let html = r#"<html><head><title> A
        page </title><style>p{}</style></head><body><nav>menu</nav><h1>Head</h1><p>One <b>two</b>
        three</p><script>var x</script><ul><li>a</li><li>b</li></ul></body></html>"#;
    let page = read_page("https://p.example", "text/html; charset=utf-8", html);
    assert_eq!(page.title, "A page");
    assert_eq!(page.content, "Head\nOne two three\na\nb");
    assert!(!page.truncated);

    let only_nav = read_page("https://p.example", "text/html", "<body><nav>all there is</nav>");
    assert_eq!(only_nav.content, "all there is");

    let text = read_page("https://p.example", "text/plain", &"x".repeat(FETCH_MAX_CHARS + 1));
    assert!(text.truncated);
    assert_eq!(text.content.chars().count(), FETCH_MAX_CHARS);
}

#[test]
fn public_ip_check_refuses_local_and_private_ranges() {
    for ip in [
        "127.0.0.1", "10.1.2.3", "172.16.0.1", "192.168.1.1", "169.254.169.254", "0.0.0.0",
        "100.64.0.1", "::1", "fe80::1", "fd00::1", "::ffff:127.0.0.1",
    ] {
        assert!(!is_public_ip(ip.parse().unwrap()), "{ip}");
    }
    for ip in ["1.1.1.1", "2606:4700:4700::1111"] {
        assert!(is_public_ip(ip.parse().unwrap()), "{ip}");
    }
}

#[tokio::test]
async fn fetch_refuses_local_targets() {
    for url in ["http://127.0.0.1:1337/", "http://localhost/", "http://[::1]/", "http://10.0.0.1/"] {
        assert!(fetch(url).await.is_err(), "{url}");
    }
}

/// A search site may be on this machine (YaCy, SearXNG): entering its address
/// is the user's decision, unlike a page address, which is the model's.
#[tokio::test]
async fn search_reaches_a_local_site() {
    use tokio::io::{AsyncReadExt, AsyncWriteExt};
    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let port = listener.local_addr().unwrap().port();
    let server = tokio::spawn(async move {
        let (mut stream, _) = listener.accept().await.unwrap();
        let mut request = vec![0; 4096];
        let n = stream.read(&mut request).await.unwrap();
        let body = r#"{"channels":[{"items":[{"title":"T","link":"https://t.example/"},{"title":"U","link":"https://u.example/"}]}]}"#;
        let answer = format!("HTTP/1.1 200 OK\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{body}", body.len());
        stream.write_all(answer.as_bytes()).await.unwrap();
        String::from_utf8_lossy(&request[..n]).into_owned()
    });
    let mut config = preset("yacy");
    config.url = config.url.replace("8090", &port.to_string());
    let results = search(&config, "hello world", 1).await.unwrap();
    assert_eq!(results.len(), 1, "held to the requested count");
    let request = server.await.unwrap();
    assert!(request.starts_with("GET /yacysearch.json?query=hello+world&maximumRecords=1&"), "{request}");
}

#[tokio::test]
async fn a_failed_request_never_shows_the_key() {
    let config = WebSearchConfig {
        url: "http://127.0.0.1:1/?q={query}&key={api_key}".into(),
        results: "r".into(),
        link: "l".into(),
        api_key: "s3cret".into(),
        ..Default::default()
    };
    let error = search(&config, "q", 1).await.unwrap_err();
    assert!(!error.contains("s3cret"), "{error}");
}

/// Live check of the presets that need no key and no server. Ignored by
/// default; run with `cargo test -- --ignored presets_live --nocapture`.
#[tokio::test]
#[ignore]
async fn presets_live() {
    for id in ["exa", "you", "duckduckgo", "bing"] {
        match search(&preset(id), "capital of France", 3).await {
            Ok(results) => println!("{id}: {results:#?}"),
            Err(e) => println!("{id}: ERROR {e}"),
        }
    }
    println!("{:?}", fetch("https://example.com/").await);
}
