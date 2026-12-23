use super::types::{DnsSecurityCheckResponse, DnsSecurityReport};

/// Joins the quoted strings of one TXT record. DNS limits a string to 255
/// characters, so longer SPF and DKIM records arrive in several pieces.
fn join_quoted_strings(text: &str) -> Option<String> {
    let mut joined = String::new();
    let mut found = false;
    let mut quoted = false;
    let mut chars = text.chars();
    while let Some(c) = chars.next() {
        match c {
            '"' => {
                quoted = !quoted;
                found = true;
            }
            '\\' if quoted => joined.extend(chars.next()),
            c if quoted => joined.push(c),
            _ => {}
        }
    }
    found.then_some(joined)
}

/// Value of `tag` in a `tag=value; tag=value` record such as DMARC.
fn record_tag<'a>(record: &'a str, tag: &str) -> Option<&'a str> {
    record.split(';').find_map(|part| {
        let (name, value) = part.split_once('=')?;
        name.trim().eq_ignore_ascii_case(tag).then(|| value.trim())
    })
}

fn parse_doh_answers(parsed: &serde_json::Value) -> Vec<String> {
    let mut txts = Vec::new();
    let Some(answers) = parsed.get("Answer").and_then(|v| v.as_array()) else {
        return txts;
    };

    for ans in answers {
        let is_txt_record = ans.get("type").and_then(|v| v.as_i64()).unwrap_or(0) == 16;
        if !is_txt_record {
            continue;
        }

        let Some(data) = ans.get("data").and_then(|v| v.as_str()) else {
            continue;
        };

        txts.push(join_quoted_strings(data).unwrap_or_else(|| data.to_string()));
    }

    txts
}

/// DoH endpoints by IP address, not by name: a local resolver that blocks
/// dns.google or cloudflare-dns.com (Pi-hole, AdGuard and UniFi do that to
/// stop clients bypassing them) made curl fail with code 6 before any query
/// was sent. Both certificates cover these IP addresses.
const DOH_ENDPOINTS: [(&str, &str, &str); 2] = [
    ("google", "Google DoH (8.8.8.8)", "https://8.8.8.8/resolve"),
    (
        "cloudflare",
        "Cloudflare DoH (1.1.1.1)",
        "https://1.1.1.1/dns-query",
    ),
];

/// Builds the JSON query URL; `None` for a name or type that would leave the
/// query string (only letters, digits, `.`, `-` and `_` pass).
fn doh_url(base: &str, name: &str, record_type: &str) -> Option<String> {
    let valid = |s: &str| {
        !s.is_empty()
            && s.chars()
                .all(|c| c.is_ascii_alphanumeric() || matches!(c, '.' | '-' | '_'))
    };
    if !valid(name) || !valid(record_type) {
        return None;
    }
    Some(format!("{}?name={}&type={}", base, name, record_type))
}

pub async fn fetch_txt_records_doh(domain: &str, provider: &str) -> Result<Vec<String>, String> {
    let Some(&(_, _, base)) = DOH_ENDPOINTS.iter().find(|(id, _, _)| *id == provider) else {
        return Err("Ungültiger Provider".to_string());
    };
    let parsed = doh_query(base, domain, "TXT").await?;
    if parsed.get("Status").and_then(|v| v.as_i64()).unwrap_or(0) != 0 {
        return Err("DoH Server meldete Fehler-Status".to_string());
    }
    Ok(parse_doh_answers(&parsed))
}

/// Sends one DoH JSON query with curl.exe and returns the parsed answer.
async fn doh_query(base: &str, name: &str, record_type: &str) -> Result<serde_json::Value, String> {
    let url = doh_url(base, name, record_type)
        .ok_or_else(|| format!("Ungültiger Name für DoH: {}", name))?;

    #[cfg(target_os = "windows")]
    {
        let output = tokio::process::Command::new("curl.exe")
            .args([
                "-s",
                "-m",
                "5",
                "-L",
                "-H",
                "Accept: application/dns-json",
                &url,
            ])
            .creation_flags(0x08000000)
            .output()
            .await
            .map_err(|e| format!("curl Fehler: {}", e))?;

        if !output.status.success() {
            return Err(format!(
                "curl fehlgeschlagen mit Code {}",
                output.status.code().unwrap_or(-1)
            ));
        }

        let body = String::from_utf8_lossy(&output.stdout);
        serde_json::from_str(&body).map_err(|e| format!("Ungültiges DoH-JSON: {}", e))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = url;
        Err("DoH query requires windows curl.exe shell".to_string())
    }
}

/// TXT records from nslookup output. Each record starts at a `text =` line and
/// its strings follow in quotes, on the same line or on the lines below.
pub fn parse_nslookup_txt_records(stdout: &str) -> Vec<String> {
    let mut records: Vec<String> = Vec::new();
    for line in stdout.lines() {
        let line = line.trim();
        let strings = match line.split_once("text =") {
            Some((_, rest)) if !line.starts_with('"') => {
                records.push(String::new());
                rest
            }
            _ if line.starts_with('"') => line,
            _ => continue,
        };
        if let (Some(record), Some(text)) = (records.last_mut(), join_quoted_strings(strings)) {
            record.push_str(&text);
        }
    }
    records.retain(|record| !record.is_empty());
    records
}

pub fn parse_nslookup_server_info(stdout: &str) -> (String, String) {
    let mut srv_name = "System".to_string();
    let mut srv_addr = "System".to_string();

    for line in stdout.lines() {
        if let Some(stripped) = line.strip_prefix("Server:") {
            srv_name = stripped.trim().to_string();
        } else if let Some(stripped) = line.strip_prefix("Address:") {
            srv_addr = stripped.trim().to_string();
        } else if let Some(stripped) = line.strip_prefix("Adresse:") {
            srv_addr = stripped.trim().to_string();
        }
    }
    (srv_name, srv_addr)
}

pub async fn try_doh_fallback(
    domain: &str,
    context: &str,
) -> Result<(Vec<String>, String, String), String> {
    let doh_domain = domain.trim_end_matches('.');
    let mut last_err = String::new();
    for &prov in &["google", "cloudflare"] {
        match fetch_txt_records_doh(doh_domain, prov).await {
            Ok(recs) if !recs.is_empty() => {
                return Ok((
                    recs,
                    format!("{} DoH ({})", prov, context),
                    "Extern".to_string(),
                ))
            }
            Ok(_) => {}
            Err(e) => last_err = e,
        }
    }
    Err(format!(
        "DoH-Abfrage fehlgeschlagen ({}): {}",
        context, last_err
    ))
}

pub async fn fetch_txt_records(
    domain: &str,
    dns_server: Option<String>,
    force_doh: bool,
) -> Result<(Vec<String>, String, String), String> {
    let ns_domain = if domain.ends_with('.') {
        domain.to_string()
    } else {
        format!("{}.", domain)
    };

    if force_doh {
        return try_doh_fallback(domain, "forced").await;
    }

    let mut args = vec!["-q=TXT", &ns_domain];
    let server_ip = dns_server.clone().unwrap_or_default();
    if let Some(ref srv) = dns_server {
        args.push(srv);
    }

    #[cfg(target_os = "windows")]
    {
        let output = tokio::process::Command::new("nslookup.exe")
            .args(&args)
            .creation_flags(0x08000000)
            .output()
            .await;

        match output {
            Ok(out) => {
                let stdout_str = String::from_utf8_lossy(&out.stdout);
                let stderr_str = String::from_utf8_lossy(&out.stderr);

                if stderr_str.contains("***")
                    && !server_ip.is_empty()
                    && stderr_str.contains(&server_ip)
                {
                    return Err(format!("DNS-Server '{}' nicht erreichbar.", server_ip));
                }
                if stdout_str.to_lowercase().contains("time out")
                    || stdout_str.to_lowercase().contains("timed out")
                {
                    return Err("DNS-Timeout.".to_string());
                }

                let (srv_name, srv_addr) = parse_nslookup_server_info(&stdout_str);
                let records = parse_nslookup_txt_records(&stdout_str);

                if records.is_empty() {
                    return try_doh_fallback(domain, "Fallback")
                        .await
                        .or(Ok((records, srv_name, srv_addr)));
                }

                Ok((records, srv_name, srv_addr))
            }
            Err(e) => try_doh_fallback(domain, "Fallback")
                .await
                .map_err(|doh_err| {
                    format!("Lookup fehlgeschlagen. Lokal: {}, DoH: {}", e, doh_err)
                }),
        }
    }
    #[cfg(not(target_os = "windows"))]
    {
        Err("dns txt fetch is only supported on Windows".to_string())
    }
}

#[tauri::command]
pub async fn check_spf(
    domain: String,
    dns_server: Option<String>,
    force_doh: bool,
) -> DnsSecurityCheckResponse {
    let (records, srv_name, srv_ip) = match fetch_txt_records(&domain, dns_server, force_doh).await
    {
        Ok(res) => res,
        Err(e) => {
            return DnsSecurityCheckResponse {
                valid: false,
                record: None,
                error: Some(e),
                warnings: Vec::new(),
                server: "Fehlgeschlagen".to_string(),
            }
        }
    };

    if let Some(rec) = records.into_iter().find(|r| r.starts_with("v=spf1")) {
        let mut warnings = Vec::new();
        if rec.contains("+all") {
            warnings.push("Warnung: '+all' erlaubt jedem das Senden (unsicher).".to_string());
        }
        if rec.contains("?all") {
            warnings.push("Warnung: '?all' ist neutral (kein Schutz).".to_string());
        }
        DnsSecurityCheckResponse {
            valid: true,
            record: Some(rec),
            error: None,
            warnings,
            server: format!("{} ({})", srv_name, srv_ip),
        }
    } else {
        DnsSecurityCheckResponse {
            valid: false,
            record: None,
            error: Some("Kein SPF-Record gefunden.".to_string()),
            warnings: Vec::new(),
            server: format!("{} ({})", srv_name, srv_ip),
        }
    }
}

#[tauri::command]
pub async fn check_dmarc(
    domain: String,
    dns_server: Option<String>,
    force_doh: bool,
) -> DnsSecurityCheckResponse {
    let dmarc_target = format!("_dmarc.{}", domain);
    let (records, srv_name, srv_ip) =
        match fetch_txt_records(&dmarc_target, dns_server, force_doh).await {
            Ok(res) => res,
            Err(e) => {
                return DnsSecurityCheckResponse {
                    valid: false,
                    record: None,
                    error: Some(e),
                    warnings: Vec::new(),
                    server: "Fehlgeschlagen".to_string(),
                }
            }
        };

    if let Some(rec) = records.into_iter().find(|r| r.starts_with("v=DMARC1")) {
        let mut warnings = Vec::new();
        if record_tag(&rec, "p").is_some_and(|p| p.eq_ignore_ascii_case("none")) {
            warnings
                .push("Policy ist auf 'none' gesetzt (Nur Reporting, kein Schutz).".to_string());
        }
        DnsSecurityCheckResponse {
            valid: true,
            record: Some(rec),
            error: None,
            warnings,
            server: format!("{} ({})", srv_name, srv_ip),
        }
    } else {
        DnsSecurityCheckResponse {
            valid: false,
            record: None,
            error: Some("Kein DMARC-Record gefunden.".to_string()),
            warnings: Vec::new(),
            server: format!("{} ({})", srv_name, srv_ip),
        }
    }
}

#[tauri::command]
pub async fn check_dkim(
    domain: String,
    selector: String,
    dns_server: Option<String>,
    force_doh: bool,
) -> DnsSecurityCheckResponse {
    if selector.trim().is_empty() {
        return DnsSecurityCheckResponse {
            valid: false,
            record: None,
            error: Some("Kein Selektor angegeben.".to_string()),
            warnings: Vec::new(),
            server: "".to_string(),
        };
    }

    let dkim_target = format!("{}._domainkey.{}", selector.trim(), domain);
    let (records, srv_name, srv_ip) =
        match fetch_txt_records(&dkim_target, dns_server, force_doh).await {
            Ok(res) => res,
            Err(e) => {
                return DnsSecurityCheckResponse {
                    valid: false,
                    record: None,
                    error: Some(e),
                    warnings: Vec::new(),
                    server: "Fehlgeschlagen".to_string(),
                }
            }
        };

    if let Some(rec) = records
        .into_iter()
        .find(|r| r.contains("v=DKIM1") || r.contains("p="))
    {
        DnsSecurityCheckResponse {
            valid: true,
            record: Some(rec),
            error: None,
            warnings: Vec::new(),
            server: format!("{} ({})", srv_name, srv_ip),
        }
    } else {
        DnsSecurityCheckResponse {
            valid: false,
            record: None,
            error: Some(format!(
                "Kein DKIM-Record für Selektor '{}' gefunden.",
                selector
            )),
            warnings: Vec::new(),
            server: format!("{} ({})", srv_name, srv_ip),
        }
    }
}

pub async fn run_all_dns_checks(
    domain: String,
    dkim_selector: Option<String>,
    dns_server: Option<String>,
    force_doh: bool,
) -> Result<DnsSecurityReport, String> {
    let spf = check_spf(domain.clone(), dns_server.clone(), force_doh).await;
    let dmarc = check_dmarc(domain.clone(), dns_server.clone(), force_doh).await;
    let dkim = if let Some(sel) = dkim_selector {
        check_dkim(domain, sel, dns_server, force_doh).await
    } else {
        DnsSecurityCheckResponse {
            valid: false,
            record: None,
            error: Some("Kein DKIM-Selektor angegeben".to_string()),
            warnings: Vec::new(),
            server: "".to_string(),
        }
    };

    Ok(DnsSecurityReport { spf, dmarc, dkim })
}

#[tauri::command]
pub async fn check_dns_security(
    domain: String,
    dkim_selector: Option<String>,
    dns_server: Option<String>,
    force_doh: bool,
) -> Result<DnsSecurityReport, String> {
    run_all_dns_checks(domain, dkim_selector, dns_server, force_doh).await
}

fn dns_type_name(code: i64) -> String {
    match code {
        1 => "A".to_string(),
        2 => "NS".to_string(),
        5 => "CNAME".to_string(),
        6 => "SOA".to_string(),
        12 => "PTR".to_string(),
        15 => "MX".to_string(),
        16 => "TXT".to_string(),
        28 => "AAAA".to_string(),
        33 => "SRV".to_string(),
        other => format!("TYPE{}", other),
    }
}

/// Renders a DoH JSON answer as text in the style of the nslookup output, so
/// the diagnostics panel shows both the same way (it reads `raw_output`).
fn format_doh_output(
    server: &str,
    name: &str,
    record_type: &str,
    parsed: &serde_json::Value,
) -> String {
    let mut out = format!("Server:  {}\n\n", server);
    let status = parsed.get("Status").and_then(|v| v.as_i64()).unwrap_or(0);
    if status != 0 {
        let reason = match status {
            2 => "Server failed".to_string(),
            3 => "Non-existent domain".to_string(),
            5 => "Query refused".to_string(),
            other => format!("DNS-Status {}", other),
        };
        out.push_str(&format!("*** {} wurde nicht gefunden: {}\n", name, reason));
        return out;
    }

    let answers = parsed
        .get("Answer")
        .and_then(|v| v.as_array())
        .map(Vec::as_slice)
        .unwrap_or_default();
    if answers.is_empty() {
        out.push_str(&format!(
            "*** Keine {}-Einträge für {}\n",
            record_type, name
        ));
        return out;
    }
    for ans in answers {
        let owner = ans.get("name").and_then(|v| v.as_str()).unwrap_or(name);
        let rtype = dns_type_name(ans.get("type").and_then(|v| v.as_i64()).unwrap_or(0));
        let data = ans.get("data").and_then(|v| v.as_str()).unwrap_or("");
        out.push_str(&format!(
            "{}\t{}\t{}\n",
            owner.trim_end_matches('.'),
            rtype,
            data
        ));
    }
    out
}

/// DoH lookup for the diagnostics panel: Google first, Cloudflare if Google
/// is not reachable.
pub async fn perform_doh_lookup(
    domain: String,
    record_type: String,
) -> Result<serde_json::Value, String> {
    let name = domain.trim_end_matches('.');
    let mut errors = Vec::new();
    for (_, label, base) in DOH_ENDPOINTS {
        match doh_query(base, name, &record_type).await {
            Ok(parsed) => {
                return Ok(serde_json::json!({
                    "target": domain,
                    "dns_server_used": label,
                    "server_address": base,
                    "raw_output": format_doh_output(label, name, &record_type, &parsed),
                }))
            }
            Err(e) => errors.push(format!("{}: {}", label, e)),
        }
    }
    Err(errors.join("; "))
}

/// The name handed to nslookup. A dotted name gets a trailing dot so the DNS
/// suffix of the adapter is not appended; a single label ("dns", "nas") keeps
/// none, as `dns.` asks the root zone and always ends in Non-existent domain.
fn nslookup_query_name(target: &str) -> String {
    let is_ip = target.parse::<std::net::IpAddr>().is_ok();
    if is_ip || target.ends_with('.') || !target.contains('.') {
        target.to_string()
    } else {
        format!("{}.", target)
    }
}

#[tauri::command]
pub async fn dns_lookup(
    target: String,
    dns_server: Option<String>,
    record_type: String,
    force_doh: bool,
) -> Result<serde_json::Value, String> {
    if force_doh {
        return perform_doh_lookup(target, record_type).await;
    }

    let mut args = vec![
        format!("-type={}", record_type),
        nslookup_query_name(&target),
    ];
    if let Some(ref srv) = dns_server {
        args.push(srv.clone());
    }

    #[cfg(target_os = "windows")]
    {
        let output = tokio::process::Command::new("nslookup.exe")
            .args(&args)
            .creation_flags(0x08000000)
            .output()
            .await
            .map_err(|e| e.to_string())?;

        let stdout_str = crate::portable::decode_oem_to_utf8(&output.stdout)
            .trim()
            .to_string();
        // nslookup writes "Non-existent domain", timeouts and refused queries
        // to stderr, ahead of the server lines as in a console; without it the
        // panel showed only the server lines.
        let stderr_str = crate::portable::decode_oem_to_utf8(&output.stderr)
            .trim()
            .to_string();
        let (srv_used, srv_addr) = parse_nslookup_server_info(&stdout_str);
        let raw_output = if stderr_str.is_empty() {
            stdout_str
        } else {
            format!("{}\n{}", stderr_str, stdout_str)
        };

        Ok(serde_json::json!({
            "target": target,
            "dns_server_used": srv_used,
            "server_address": srv_addr,
            "raw_output": raw_output,
        }))
    }
    #[cfg(not(target_os = "windows"))]
    {
        let _ = (dns_server, record_type);
        Err("DNS lookup is only supported on Windows".to_string())
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn single_label_names_keep_the_search_suffix() {
        // "dns." asks the root zone: the UniFi answered Non-existent domain
        // for a host that "nslookup dns" finds as dns.example.lan.
        assert_eq!(nslookup_query_name("dns"), "dns");
        assert_eq!(nslookup_query_name("example.com"), "example.com.");
        assert_eq!(nslookup_query_name("example.com."), "example.com.");
        assert_eq!(nslookup_query_name("192.168.100.1"), "192.168.100.1");
        assert_eq!(nslookup_query_name("fe80::1"), "fe80::1");
    }

    #[test]
    fn split_txt_records_are_joined() {
        let stdout = "Server:  dns\nAddress:  192.0.2.1\n\n\
            example.com\ttext =\n\n\t\"v=spf1 include:a.example \"\n\t\"-all\"\n\
            example.com\ttext =\n\n\t\"second record\"\n";
        assert_eq!(
            parse_nslookup_txt_records(stdout),
            vec!["v=spf1 include:a.example -all", "second record"]
        );
        assert_eq!(
            parse_nslookup_txt_records("example.com text = \"one\" \"two\""),
            vec!["onetwo"]
        );
        let doh = serde_json::json!({"Answer": [{"type": 16, "data": "\"v=DKIM1; p=AB\" \"CD\""}]});
        assert_eq!(parse_doh_answers(&doh), vec!["v=DKIM1; p=ABCD"]);
        let plain = serde_json::json!({"Answer": [{"type": 16, "data": "v=spf1 -all"}]});
        assert_eq!(parse_doh_answers(&plain), vec!["v=spf1 -all"]);
    }

    #[test]
    fn dmarc_policy_is_not_confused_with_the_subdomain_policy() {
        let record = "v=DMARC1; p=reject; sp=none; rua=mailto:a@example.com";
        assert_eq!(record_tag(record, "p"), Some("reject"));
        assert_eq!(record_tag("v=DMARC1; P = none", "p"), Some("none"));
        assert_eq!(record_tag("v=DMARC1", "p"), None);
    }

    #[test]
    fn doh_goes_to_ip_addresses_not_names() {
        // A resolver that blocks dns.google made curl exit with code 6.
        for (_, _, base) in DOH_ENDPOINTS {
            let host = base
                .trim_start_matches("https://")
                .split('/')
                .next()
                .unwrap();
            assert!(host.parse::<std::net::IpAddr>().is_ok(), "{}", base);
        }
    }

    #[test]
    fn doh_url_rejects_names_that_leave_the_query() {
        assert_eq!(
            doh_url("https://8.8.8.8/resolve", "example.com", "A").as_deref(),
            Some("https://8.8.8.8/resolve?name=example.com&type=A")
        );
        assert!(doh_url("https://8.8.8.8/resolve", "a.com&type=TXT", "A").is_none());
        assert!(doh_url("https://8.8.8.8/resolve", "", "A").is_none());
    }

    #[test]
    fn doh_output_lists_answers_like_nslookup() {
        let parsed = serde_json::json!({
            "Status": 0,
            "Answer": [
                {"name": "example.com.", "type": 1, "TTL": 300, "data": "104.21.17.37"},
                {"name": "example.com.", "type": 1, "TTL": 300, "data": "172.67.220.132"}
            ]
        });
        let out = format_doh_output("Google DoH (8.8.8.8)", "example.com", "A", &parsed);
        assert!(out.starts_with("Server:  Google DoH (8.8.8.8)"));
        assert!(out.contains("example.com\tA\t104.21.17.37"));
        assert!(out.contains("example.com\tA\t172.67.220.132"));
    }

    #[test]
    fn doh_output_names_nxdomain_and_empty_answers() {
        let nx = serde_json::json!({"Status": 3});
        assert!(format_doh_output("x", "nope.invalid", "A", &nx).contains("Non-existent domain"));
        let empty = serde_json::json!({"Status": 0});
        assert!(format_doh_output("x", "example.com", "MX", &empty).contains("Keine MX-Einträge"));
    }
}
