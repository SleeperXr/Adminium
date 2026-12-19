use super::types::PingStats;

pub fn parse_ping_ms(line: &str) -> Option<f64> {
    let line_lower = line.to_lowercase();
    for pattern in &["zeit=", "time=", "zeit<", "time<"] {
        let Some(idx) = line_lower.find(pattern) else {
            continue;
        };
        let start = idx + pattern.len();
        let sub = &line_lower[start..];
        let mut digits = String::new();
        for c in sub.chars() {
            if c.is_ascii_digit() || c == '.' {
                digits.push(c);
            } else {
                break;
            }
        }
        if let Ok(ms) = digits.parse::<f64>() {
            return Some(ms);
        }
    }
    None
}

pub fn calculate_stdev(data: &[f64], mean: f64) -> f64 {
    if data.len() < 2 {
        return 0.0;
    }
    let variance = data
        .iter()
        .map(|val| {
            let diff = val - mean;
            diff * diff
        })
        .sum::<f64>()
        / (data.len() - 1) as f64;
    variance.sqrt()
}

pub async fn run_ping_measurements(host: &str, count: u32) -> PingStats {
    let count_str = count.to_string();
    let mut args = Vec::new();
    if !host.contains(':') {
        args.push("-4");
    }

    #[cfg(target_os = "windows")]
    let spawn_res = {
        let mut win_args = args.clone();
        win_args.extend(["-n", &count_str, "-w", "1000", host]);
        tokio::process::Command::new("ping.exe")
            .args(&win_args)
            .creation_flags(0x08000000)
            .output()
            .await
    };

    #[cfg(not(target_os = "windows"))]
    let spawn_res = {
        let mut unix_args = args.clone();
        unix_args.extend(["-c", &count_str, "-W", "1", host]);
        tokio::process::Command::new("ping")
            .args(&unix_args)
            .output()
            .await
    };

    let Ok(out) = spawn_res else {
        return PingStats {
            ping_ms: 0.0,
            jitter_ms: 0.0,
            loss_pct: 100.0,
        };
    };

    let stdout_str = String::from_utf8_lossy(&out.stdout);
    let times: Vec<f64> = stdout_str.lines().filter_map(parse_ping_ms).collect();

    let received = times.len();
    if received == 0 {
        return PingStats {
            ping_ms: 0.0,
            jitter_ms: 0.0,
            loss_pct: 100.0,
        };
    }

    let loss = ((count - received as u32) as f64 / count as f64) * 100.0;
    let avg = times.iter().sum::<f64>() / received as f64;
    let jitter = calculate_stdev(&times, avg);

    PingStats {
        ping_ms: avg,
        jitter_ms: jitter,
        loss_pct: loss,
    }
}
