//! # eol.rs - Windows End-of-Life & Gregorian Date Evaluation Engine

pub fn parse_date_de(s: &str) -> Option<(u32, u32, u32)> {
    let parts: Vec<&str> = s.split('.').collect();
    if parts.len() == 3 {
        let day = parts[0].parse::<u32>().ok()?;
        let month = parts[1].parse::<u32>().ok()?;
        let year = parts[2].parse::<u32>().ok()?;
        Some((year, month, day))
    } else {
        None
    }
}

pub fn is_leap_year(year: u32) -> bool {
    (year % 4 == 0 && year % 100 != 0) || (year % 400 == 0)
}

pub fn get_current_date() -> (u32, u32, u32) {
    let secs = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .unwrap_or_default()
        .as_secs();

    let mut year = 1970;
    let mut days = secs / 86400;

    loop {
        let days_in_year = if is_leap_year(year) { 366 } else { 365 };
        if days >= days_in_year {
            days -= days_in_year;
            year += 1;
        } else {
            break;
        }
    }

    let month_days = if is_leap_year(year) {
        [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    } else {
        [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31]
    };

    let mut month = 1;
    for &d in &month_days {
        if days >= d {
            days -= d;
            month += 1;
        } else {
            break;
        }
    }

    (year, month, (days + 1) as u32)
}

pub fn days_diff(d1: (u32, u32, u32), d2: (u32, u32, u32)) -> i32 {
    let to_days = |(y, m, d): (u32, u32, u32)| {
        let mut days = y as i32 * 365 + (y as i32 / 4) - (y as i32 / 100) + (y as i32 / 400);
        let month_days = [0, 31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
        days += month_days.iter().take(m as usize).skip(1).sum::<i32>();
        if is_leap_year(y) && m > 2 {
            days += 1;
        }
        days + d as i32
    };
    to_days(d2) - to_days(d1)
}

pub fn evaluate_eol_date(
    date_str: &'static str,
    friendly: &str,
    now: (u32, u32, u32),
) -> (&'static str, String, &'static str) {
    if let Some(eol_date) = parse_date_de(date_str) {
        if now > eol_date {
            return ("EOL", friendly.to_string(), date_str);
        }
        let diff = days_diff(now, eol_date);
        if diff < 365 {
            return ("SOON", friendly.to_string(), date_str);
        }
    }
    ("SUPPORTED", friendly.to_string(), date_str)
}

/// Windows 11 feature updates: first build, name, end of servicing for
/// Home/Pro (24 months) and for Enterprise/Education (36 months). Microsoft
/// ends servicing on the second Tuesday of October (November for 23H2).
/// Builds newer than the last entry are unknown releases and are never
/// labelled with an older version's end date.
const WIN11_RELEASES: [(u32, &str, &str, &str); 6] = [
    (26300, "Windows 11 26H2", "10.10.2028", "09.10.2029"),
    (26200, "Windows 11 25H2", "12.10.2027", "10.10.2028"),
    (26100, "Windows 11 24H2", "13.10.2026", "12.10.2027"),
    (22631, "Windows 11 23H2", "11.11.2025", "10.11.2026"),
    (22621, "Windows 11 22H2", "08.10.2024", "14.10.2025"),
    (22000, "Windows 11 21H2", "10.10.2023", "08.10.2024"),
];

/// First build of the release after the newest one in [`WIN11_RELEASES`].
/// Feature updates have so far moved the build by 100 (26100, 26200, 26300).
const WIN11_NEXT_UNKNOWN_BUILD: u32 = 26400;

pub fn evaluate_win11_eol(
    build_number: u32,
    enterprise: bool,
    now: (u32, u32, u32),
) -> Option<(&'static str, String, &'static str)> {
    if build_number >= WIN11_NEXT_UNKNOWN_BUILD {
        return Some((
            "SUPPORTED",
            format!("Windows 11 (Build {build_number})"),
            "",
        ));
    }
    if build_number > 0 {
        for &(min_build, friendly, consumer_eol, enterprise_eol) in &WIN11_RELEASES {
            if build_number >= min_build {
                let date_str = if enterprise {
                    enterprise_eol
                } else {
                    consumer_eol
                };
                return Some(evaluate_eol_date(date_str, friendly, now));
            }
        }
    }
    Some((
        "SUPPORTED",
        "Windows 11 (Version unbekannt)".to_string(),
        "",
    ))
}

pub fn evaluate_win10_eol(
    build_number: u32,
    now: (u32, u32, u32),
) -> Option<(&'static str, String, &'static str)> {
    let win10_builds = [
        (19045, "Windows 10 22H2", "14.10.2025"),
        (19044, "Windows 10 21H2", "13.06.2023"),
        (19043, "Windows 10 21H1", "13.12.2022"),
        (19042, "Windows 10 20H2", "10.05.2022"),
        (19041, "Windows 10 2004", "14.12.2021"),
    ];

    if build_number > 0 {
        for &(min_build, friendly, date_str) in &win10_builds {
            if build_number >= min_build {
                return Some(evaluate_eol_date(date_str, friendly, now));
            }
        }
    }
    Some(evaluate_eol_date(
        "14.10.2025",
        "Windows 10 (Alle Versionen)",
        now,
    ))
}

pub fn evaluate_server_eol(
    os_name: &str,
    now: (u32, u32, u32),
) -> Option<(&'static str, String, &'static str)> {
    let support_roadmap = [
        ("Server 2025", "Windows Server 2025", "14.10.2035"),
        ("Server 2022", "Windows Server 2022", "14.10.2031"),
        ("Server 2019", "Windows Server 2019", "09.01.2029"),
        ("Server 2016", "Windows Server 2016", "12.01.2027"),
        ("Server 2012", "Windows Server 2012 / 2012 R2", "10.10.2023"),
        ("Server 2008", "Windows Server 2008 / 2008 R2", "14.01.2020"),
        ("Windows 7", "Windows 7", "14.01.2020"),
        ("Windows 8", "Windows 8 / 8.1", "10.01.2023"),
    ];

    for &(sub, friendly, date_str) in &support_roadmap {
        if os_name.to_lowercase().contains(&sub.to_lowercase()) {
            return Some(evaluate_eol_date(date_str, friendly, now));
        }
    }
    None
}

pub fn evaluate_eol(os_name: &str, build_number: u32) -> (&'static str, String, &'static str) {
    if os_name.is_empty() {
        return ("SUPPORTED", "".to_string(), "");
    }
    if os_name.contains("Insider") || os_name.contains("Preview") {
        return ("SUPPORTED", os_name.to_string(), "Beta/Insider Channel");
    }

    let now = get_current_date();
    let os_lower = os_name.to_lowercase();

    if os_lower.contains("windows 11") {
        let enterprise = os_lower.contains("enterprise") || os_lower.contains("education");
        if let Some(res) = evaluate_win11_eol(build_number, enterprise, now) {
            return res;
        }
    }

    if os_lower.contains("windows 10") {
        if let Some(res) = evaluate_win10_eol(build_number, now) {
            return res;
        }
    }

    if let Some(res) = evaluate_server_eol(os_name, now) {
        return res;
    }

    ("SUPPORTED", os_name.to_string(), "")
}

pub fn extract_build_number(os_version: &str) -> u32 {
    os_version
        .split('.')
        .next_back()
        .and_then(|part| part.parse::<u32>().ok())
        .unwrap_or(0)
}

pub fn format_date(date_str: &str) -> String {
    if date_str.is_empty() {
        return "---".to_string();
    }
    let Some(t_idx) = date_str.find('T') else {
        return date_str.to_string();
    };
    let ymd = &date_str[..t_idx];
    let parts: Vec<&str> = ymd.split('-').collect();
    if parts.len() == 3 {
        format!("{}.{}.{}", parts[2], parts[1], parts[0])
    } else {
        date_str.to_string()
    }
}
