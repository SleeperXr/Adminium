//! # report.rs - Windows Update Compliance HTML Report Builder

use super::eol::{format_date, get_current_date};
use crate::html::escape_html;
use serde_json::Value;

const LOGO_BYTES: &[u8] = include_bytes!("../../../src/assets/logo.png");

pub fn base64_encode(bytes: &[u8]) -> String {
    const CHARSET: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut result = String::with_capacity(bytes.len() * 4 / 3 + 4);
    let mut i = 0;
    while i < bytes.len() {
        let chunk_len = bytes.len() - i;
        if chunk_len >= 3 {
            let b0 = bytes[i];
            let b1 = bytes[i + 1];
            let b2 = bytes[i + 2];
            result.push(CHARSET[(b0 >> 2) as usize] as char);
            result.push(CHARSET[(((b0 & 3) << 4) | (b1 >> 4)) as usize] as char);
            result.push(CHARSET[(((b1 & 15) << 2) | (b2 >> 6)) as usize] as char);
            result.push(CHARSET[(b2 & 63) as usize] as char);
            i += 3;
        } else if chunk_len == 2 {
            let b0 = bytes[i];
            let b1 = bytes[i + 1];
            result.push(CHARSET[(b0 >> 2) as usize] as char);
            result.push(CHARSET[(((b0 & 3) << 4) | (b1 >> 4)) as usize] as char);
            result.push(CHARSET[((b1 & 15) << 2) as usize] as char);
            result.push('=');
            break;
        } else if chunk_len == 1 {
            let b0 = bytes[i];
            result.push(CHARSET[(b0 >> 2) as usize] as char);
            result.push(CHARSET[((b0 & 3) << 4) as usize] as char);
            result.push('=');
            result.push('=');
            break;
        }
    }
    result
}

pub struct RiskAssessment {
    pub risk_level: &'static str,
    pub risk_bg: &'static str,
    pub risk_text: String,
    pub compliance_status: &'static str,
}

pub struct RiskEvaluationContext<'a> {
    pub eol_status: &'a str,
    pub eol_friendly: &'a str,
    pub eol_date_str: &'a str,
    pub esu_active: bool,
    pub critical_count: u64,
    pub important_count: u64,
    pub total_missing: u64,
}

/// "KB5001234, KB5005678", or "Ohne KB" for updates without an article.
fn kb_label(item: &Value) -> String {
    let numbers: Vec<String> = item
        .get("kbNumbers")
        .and_then(|v| v.as_array())
        .into_iter()
        .flatten()
        .filter_map(|v| v.as_str())
        .filter(|kb| !kb.is_empty())
        .map(|kb| {
            if kb.starts_with("KB") {
                kb.to_string()
            } else {
                format!("KB{}", kb)
            }
        })
        .collect();
    if numbers.is_empty() {
        "Ohne KB".to_string()
    } else {
        numbers.join(", ")
    }
}

pub struct UpdateReportGenerator;

impl UpdateReportGenerator {
    pub fn evaluate_risk_level(ctx: RiskEvaluationContext<'_>) -> RiskAssessment {
        if ctx.eol_status == "EOL" && !ctx.esu_active {
            return RiskAssessment {
                risk_level: "KRITISCH (EOL)",
                risk_bg: "#6f42c1",
                risk_text: format!(
                    "🚨 SYSTEM END-OF-LIFE: Dieses System ({}) wird seit dem {} nicht mehr unterstützt.",
                    ctx.eol_friendly, ctx.eol_date_str
                ),
                compliance_status: "NICHT ERFÜLLT (Strukturelles Risiko)",
            };
        }

        // Missing critical and important updates outrank a support date that
        // is only close, or covered by ESU; the date is then added to the text.
        let lifecycle = match ctx.eol_status {
            "EOL" => Some(RiskAssessment {
                risk_level: "MODERAT (EOL-ESU)",
                risk_bg: "#17a2b8",
                risk_text: format!(
                    "INFO: System ({}) ist EOL ({}), aber durch ESU geschützt.",
                    ctx.eol_friendly, ctx.eol_date_str
                ),
                compliance_status: "Bedingt Erfüllt (ESU)",
            }),
            "SOON" => Some(RiskAssessment {
                risk_level: "WARNUNG (BALD EOL)",
                risk_bg: "#fd7e14",
                risk_text: format!(
                    "⚠️ LEBENSZYKLUS-WARNUNG: Der Support für {} endet am {}. Planen Sie zeitnah eine Migration!",
                    ctx.eol_friendly, ctx.eol_date_str
                ),
                compliance_status: "Gefährdet (Lifecycle)",
            }),
            _ => None,
        };
        let with_lifecycle = |text: &str| match &lifecycle {
            Some(l) => format!("{text} {}", l.risk_text),
            None => text.to_string(),
        };

        if ctx.critical_count > 0 {
            return RiskAssessment {
                risk_level: "KRITISCH",
                risk_bg: "#dc3545",
                risk_text: with_lifecycle("Sofortiger Handlungsbedarf: Ransomware- und Remote-Code-Execution (RCE) Vektoren sind offen."),
                compliance_status: "Nicht erfüllt (DSGVO-Risiko)",
            };
        }

        if ctx.important_count > 0 {
            return RiskAssessment {
                risk_level: "HOCH",
                risk_bg: "#fd7e14",
                risk_text: with_lifecycle(
                    "Erhöhtes Risiko: Privilegien-Eskalation und mögliche Datenabflüsse.",
                ),
                compliance_status: "Gefährdet",
            };
        }

        if let Some(lifecycle) = lifecycle {
            return lifecycle;
        }

        if ctx.total_missing > 0 {
            return RiskAssessment {
                risk_level: "MODERAT",
                risk_bg: "#ffc107",
                risk_text: "System ist nicht auf dem neuesten Stand. Keine akuten kritischen Lücken bekannt.".to_string(),
                compliance_status: "Erfüllt (mit Empfehlungen)",
            };
        }

        RiskAssessment {
            risk_level: "SICHER",
            risk_bg: "#28a745",
            risk_text: "Das System ist vollständig gepatcht. Keine offenen Schwachstellen."
                .to_string(),
            compliance_status: "Vollständig Erfüllt",
        }
    }

    pub fn build_missing_rows(missing_updates: &[Value]) -> String {
        if missing_updates.is_empty() {
            return "<tr><td colspan='4'>Keine fehlenden Updates gefunden. Das System ist auf dem neuesten Stand.</td></tr>".to_string();
        }

        let mut sorted_missing = missing_updates.to_vec();
        sorted_missing.sort_by_key(|a| {
            let sev = a
                .get("severity")
                .and_then(|v| v.as_str())
                .unwrap_or("")
                .to_lowercase();
            match sev.as_str() {
                "critical" => 0,
                "important" => 1,
                _ => 2,
            }
        });

        let mut missing_rows = String::new();
        for item in sorted_missing {
            let kb_str = kb_label(&item);

            let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("-");
            let severity = item
                .get("severity")
                .and_then(|v| v.as_str())
                .unwrap_or("Unspecified");
            let date = format_date(
                item.get("lastDeploymentDate")
                    .and_then(|v| v.as_str())
                    .unwrap_or(""),
            );

            let badge_class = match severity.to_lowercase().as_str() {
                "critical" => "badge-critical",
                "important" => "badge-important",
                _ => "badge-moderate",
            };

            missing_rows.push_str(&format!(
                "<tr><td><b>{}</b></td><td>{}</td><td><span class='badge {}'>{}</span></td><td>{}</td></tr>",
                escape_html(&kb_str),
                escape_html(title),
                badge_class,
                escape_html(severity),
                escape_html(&date)
            ));
        }
        missing_rows
    }

    pub fn build_installed_rows(installed_updates: &[Value]) -> String {
        if installed_updates.is_empty() {
            return "<tr><td colspan='3'>Keine Update-Historie gefunden.</td></tr>".to_string();
        }

        let mut sorted_installed = installed_updates.to_vec();
        sorted_installed.sort_by_key(|a| {
            let d = a
                .get("date")
                .and_then(|v| v.as_str())
                .unwrap_or("0000")
                .to_string();
            std::cmp::Reverse(d)
        });

        let mut installed_rows = String::new();
        for item in sorted_installed {
            let kb_str = kb_label(&item);

            let title = item.get("title").and_then(|v| v.as_str()).unwrap_or("-");
            let date = format_date(item.get("date").and_then(|v| v.as_str()).unwrap_or(""));

            installed_rows.push_str(&format!(
                "<tr><td><b>{}</b></td><td>{}</td><td>{}</td></tr>",
                escape_html(&kb_str),
                escape_html(title),
                escape_html(&date)
            ));
        }
        installed_rows
    }

    pub fn render_html_template(
        risk: &RiskAssessment,
        host: &Value,
        critical_count: u64,
        important_count: u64,
        missing_rows: &str,
        installed_rows: &str,
    ) -> String {
        let hostname = host
            .get("hostname")
            .and_then(|v| v.as_str())
            .unwrap_or("UnknownHost");
        let os_name = host.get("osName").and_then(|v| v.as_str()).unwrap_or("");

        let logo_base64 = base64_encode(LOGO_BYTES);
        let logo_tag = format!(
            "<img src=\"data:image/png;base64,{}\" style=\"height: 50px; width: auto;\" alt=\"Logo\">",
            logo_base64
        );

        let now = get_current_date();
        let check_date_str = chrono::Local::now().format("%d.%m.%Y | %H:%M").to_string();
        let doc_id = format!("SR{:02}{:02}{:02}", now.0 % 100, now.1, now.2);

        format!(
            r#"<!DOCTYPE html>
<html lang="de">
<head>
    <meta charset="UTF-8">
    <meta name="viewport" content="width=device-width, initial-scale=1.0">
    <title>Security & Risk Report | Adminium</title>
    <link href="https://fonts.googleapis.com/css2?family=Montserrat:wght@300;400;600;700;800&display=swap" rel="stylesheet">
    <style>
        :root {{
            --brand-primary: #0f172a;
            --brand-muted: #94a3b8;
            --text-main: #ffffff;
            --bg-card: #162033;
        }}

        * {{ margin: 0; padding: 0; box-sizing: border-box; }}
        body {{
            font-family: 'Montserrat', sans-serif;
            background-color: var(--brand-primary);
            color: var(--text-main);
            line-height: 1.6;
            padding-bottom: 80px;
        }}

        .container {{ max-width: 1000px; margin: 0 auto; padding: 40px 20px; }}

        header {{
            display: flex;
            justify-content: space-between;
            align-items: center;
            padding: 30px 0;
            border-bottom: 2px solid var(--brand-muted);
            margin-bottom: 50px;
        }}

        .logo-container {{ display: flex; align-items: center; gap: 15px; }}

        .report-badge {{
            background-color: {risk_bg};
            border: 1px solid {risk_bg};
            color: white;
            padding: 6px 16px;
            border-radius: 4px;
            font-size: 11px;
            font-weight: 700;
            text-transform: uppercase;
            letter-spacing: 1px;
        }}

        h1 {{ font-weight: 800; font-size: 32px; margin-bottom: 10px; }}
        h2 {{ font-weight: 700; font-size: 20px; margin-top: 60px; margin-bottom: 25px; color: var(--brand-muted); text-transform: uppercase; letter-spacing: 1px; display: flex; align-items: center; gap: 10px; }}
        h2::after {{ content: ''; flex: 1; height: 1px; background: rgba(136, 139, 141, 0.2); }}

        .meta {{ font-size: 14px; color: var(--brand-muted); margin-bottom: 40px; font-weight: 300; }}

        .risk-banner {{
            background: {risk_bg};
            color: white;
            padding: 20px 30px;
            border-radius: 6px;
            margin-bottom: 40px;
            box-shadow: 0 10px 30px rgba(0,0,0,0.3);
        }}
        .risk-banner h2 {{ margin: 0 0 10px 0; color: white; display: block; border: none; font-size: 24px; }}
        .risk-banner h2::after {{ display: none; }}
        .risk-banner p {{ font-weight: 600; font-size: 15px; }}

        .threat-matrix {{ display: grid; grid-template-columns: repeat(auto-fit, minmax(280px, 1fr)); gap: 20px; margin-bottom: 40px; }}
        .threat-card {{
            background: var(--bg-card);
            padding: 25px;
            border-radius: 4px;
            border-top: 4px solid var(--brand-muted);
        }}
        .threat-card.critical {{ border-top-color: #dc3545; }}
        .threat-card.important {{ border-top-color: #fd7e14; }}
        .threat-card h3 {{ font-size: 16px; margin-bottom: 10px; text-transform: uppercase; letter-spacing: 1px; }}
        .threat-card p {{ font-size: 14px; font-weight: 300; opacity: 0.9; }}
        .metric-huge {{ font-size: 48px; font-weight: 800; line-height: 1; margin: 15px 0; }}

        .data-box {{ background: var(--bg-card); border-radius: 4px; border: 1px solid rgba(255,255,255,0.05); margin-top: 10px; overflow: hidden; }}
        table {{ width: 100%; border-collapse: collapse; }}
        th {{ text-align: left; padding: 18px 20px; background: rgba(0,0,0,0.2); font-size: 12px; font-weight: 700; text-transform: uppercase; color: var(--brand-muted); letter-spacing: 1px; }}
        td {{ padding: 15px 20px; border-bottom: 1px solid rgba(255,255,255,0.03); font-size: 14px; font-weight: 400; }}
        tr:last-child td {{ border-bottom: none; }}
        tr:hover td {{ background: rgba(255,255,255,0.02); }}

        .badge {{ padding: 4px 8px; border-radius: 4px; font-size: 11px; font-weight: 700; text-transform: uppercase; }}
        .badge-critical {{ background: rgba(220, 53, 69, 0.2); color: #ff6b7a; border: 1px solid #dc3545; }}
        .badge-important {{ background: rgba(253, 126, 20, 0.2); color: #ffb067; border: 1px solid #fd7e14; }}
        .badge-moderate {{ background: rgba(255, 193, 7, 0.2); color: #ffe69c; border: 1px solid #ffc107; }}

        footer {{ margin-top: 100px; padding: 40px 0; border-top: 1px solid rgba(255,255,255,0.05); text-align: center; font-size: 12px; color: var(--brand-muted); }}
    </style>
</head>
<body>
    <div class="container">
        <header>
            <div class="logo-container">
                {logo_tag}
            </div>
            <div class="report-badge">System Status: {risk_level}</div>
        </header>

        <h1>Security & Risk Report</h1>
        <p class="meta">
            Dokument-ID: {doc_id}<br>
            Prüfdatum: {check_date_str} Uhr<br>
            Geprüftes System: {hostname} ({os_name})
        </p>

        <div class="risk-banner">
            <h2>Risiko-Bewertung: {risk_level}</h2>
            <p>{risk_text}</p>
        </div>

        <h2>Management Summary</h2>
        <div class="threat-matrix">
            <div class="threat-card {crit_card_class}">
                <h3>Kritische Updates</h3>
                <div class="metric-huge" style="color: {crit_color}">{critical_count}</div>
                <p>Anzahl der fehlenden sicherheitskritischen Microsoft-Patches. Diese ermöglichen sofortige Remote-Angriffe (z.B. Ransomware).</p>
            </div>
            <div class="threat-card {imp_card_class}">
                <h3>Wichtige Updates</h3>
                <div class="metric-huge" style="color: {imp_color}">{important_count}</div>
                <p>Fehlende Updates, die zu lokalen Rechteausweitungen oder Datendiebstahl führen können.</p>
            </div>
            <div class="threat-card">
                <h3>Compliance & DSGVO</h3>
                <div class="metric-huge" style="font-size: 24px;">{compliance_status}</div>
                <p style="margin-top: 10px;">Ein ungepatchtes System, das mit dem Internet verbunden ist oder Kundendaten verarbeitet, stellt einen Verstoß gegen Art. 32 DSGVO dar (Sicherheit der Verarbeitung, Stand der Technik).</p>
            </div>
        </div>

        <h2>Fehlende Sicherheits-Updates (Auszug)</h2>
        <div class="data-box">
            <table>
                <thead>
                    <tr><th>KB Artikel</th><th>Titel</th><th>Schweregrad</th><th>Datum (Microsoft)</th></tr>
                </thead>
                <tbody>
                    {missing_rows}
                </tbody>
            </table>
        </div>

        <h2>Erfolgreich Installierte Updates (Historie)</h2>
        <div class="data-box">
            <table>
                <thead>
                    <tr><th>KB Artikel</th><th>Titel</th><th>Installation am</th></tr>
                </thead>
                <tbody>
                    {installed_rows}
                </tbody>
            </table>
        </div>

        <footer>
            Dieses Assessment wurde automatisiert durch Adminium generiert.
        </footer>
    </div>
</body>
</html>"#,
            logo_tag = logo_tag,
            risk_level = risk.risk_level,
            risk_bg = risk.risk_bg,
            doc_id = doc_id,
            check_date_str = check_date_str,
            hostname = escape_html(hostname),
            os_name = escape_html(os_name),
            risk_text = risk.risk_text,
            crit_card_class = if critical_count > 0 { "critical" } else { "" },
            crit_color = if critical_count > 0 {
                "#ff6b7a"
            } else {
                "white"
            },
            critical_count = critical_count,
            imp_card_class = if important_count > 0 { "important" } else { "" },
            imp_color = if important_count > 0 {
                "#ffb067"
            } else {
                "white"
            },
            important_count = important_count,
            compliance_status = risk.compliance_status,
            missing_rows = missing_rows,
            installed_rows = installed_rows,
        )
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn rows_escape_titles_and_name_updates_without_kb() {
        let updates = [json!({
            "title": "<script>alert('x')</script> & more",
            "kbNumbers": [],
            "severity": "Critical"
        })];
        for rows in [
            UpdateReportGenerator::build_missing_rows(&updates),
            UpdateReportGenerator::build_installed_rows(&updates),
        ] {
            assert!(!rows.contains("<script>"), "{rows}");
            assert!(rows.contains("&lt;script&gt;") && rows.contains("&amp; more"));
            assert!(rows.contains("Ohne KB"));
        }
        assert_eq!(kb_label(&json!({"kbNumbers": ["1", "KB2"]})), "KB1, KB2");
    }
}
