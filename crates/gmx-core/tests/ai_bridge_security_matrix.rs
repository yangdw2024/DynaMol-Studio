use std::net::IpAddr;
use std::path::Path;

use gmx_core::ai_bridge::{
    build_diagnostic_prompt, build_mdp_hitl_diff_proposal, build_openai_curl_request_plan,
    is_forbidden_ssrf_ip, redact_sensitive_text, truncate_utf8_safe, validate_openai_endpoint_url,
    ValidatedEndpoint, MAX_AI_PROMPT_BYTES,
};

#[test]
fn truncate_utf8_safe_never_panics_on_multibyte_boundaries() {
    let zh = "分子动力学模拟收敛正常🔥测试";
    for limit in 0..=zh.len() + 4 {
        let sliced = truncate_utf8_safe(zh, limit);
        assert!(sliced.len() <= limit);
        assert!(zh.starts_with(sliced));
    }
    assert_eq!(truncate_utf8_safe("hello", 0), "");
    assert_eq!(truncate_utf8_safe("hello", 5), "hello");
    assert_eq!(truncate_utf8_safe("hello", 99), "hello");
    // 3-byte Chinese char: limit 1 or 2 backs off to 0, limit 3 keeps first char
    assert_eq!(truncate_utf8_safe("分子", 1), "");
    assert_eq!(truncate_utf8_safe("分子", 2), "");
    assert_eq!(truncate_utf8_safe("分子", 3), "分");
    // 4-byte emoji: limit 3 backs off to 0, limit 4 keeps emoji
    assert_eq!(truncate_utf8_safe("🔥ok", 3), "");
    assert_eq!(truncate_utf8_safe("🔥ok", 4), "🔥");
}

#[test]
fn redact_sensitive_text_scrubs_expanded_token_families_and_preserves_science() {
    let sample = concat!(
        "auth=Bearer eyJhbGciOiJIUzI1NiJ9.payload.sig ",
        "openai=sk-proj_1234567890abcdef ",
        "google=AIzaSyA1234567890abcdefghijk ",
        "ghp=ghp_1234567890abcdefghij1234 ",
        "gho=gho_ABCDEFGHIJ1234567890abcd ",
        "ghpat=github_pat_11AAABBBCCC_1234567890abcdef ",
        "slack=xoxb-1234567890-abcdefghij ",
        "aws=AKIAIOSFODNN7EXAMPLE ",
        "science: GROMACS 2024.3 LINCS WARNING rmsd=0.142 nm T=300.0 K"
    );
    let redacted = redact_sensitive_text(sample);
    for leaked in [
        "eyJhbGciOiJIUzI1NiJ9",
        "sk-proj_1234567890abcdef",
        "AIzaSyA1234567890abcdefghijk",
        "ghp_1234567890abcdefghij1234",
        "gho_ABCDEFGHIJ1234567890abcd",
        "github_pat_11AAABBBCCC_1234567890abcdef",
        "xoxb-1234567890-abcdefghij",
        "AKIAIOSFODNN7EXAMPLE",
    ] {
        assert!(
            !redacted.contains(leaked),
            "secret leaked after redaction: {leaked}"
        );
    }
    assert!(redacted.contains("[REDACTED]"));
    assert!(redacted.contains("GROMACS 2024.3 LINCS WARNING rmsd=0.142 nm T=300.0 K"));
}

#[test]
fn ssrf_ip_matrix_blocks_ipv4_ipv6_nat64_and_allows_public_ips() {
    let forbidden = [
        "127.0.0.1",
        "10.0.0.1",
        "172.16.0.1",
        "192.168.1.1",
        "169.254.169.254",
        "100.64.0.1",
        "100.127.255.254",
        "0.0.0.0",
        "0.1.2.3",
        "198.18.0.1",
        "198.19.255.254",
        "224.0.0.1",
        "255.255.255.255",
        "::1",
        "::",
        "fc00::1",
        "fd12:3456::1",
        "fe80::1",
        "ff02::1",
        "2001:db8::1",
        "::ffff:127.0.0.1",
        "::ffff:169.254.169.254",
        "::ffff:10.0.0.8",
        "64:ff9b::127.0.0.1",
        "64:ff9b::169.254.169.254",
        "64:ff9b::10.0.0.1",
        "::127.0.0.1",
    ];
    for raw in forbidden {
        let ip: IpAddr = raw.parse().expect("valid IP literal");
        assert!(is_forbidden_ssrf_ip(ip), "expected forbidden IP: {raw}");
    }

    let allowed = [
        "1.1.1.1",
        "8.8.8.8",
        "93.184.216.34",
        "2606:4700:4700::1111",
        "64:ff9b::93.184.216.34",
    ];
    for raw in allowed {
        let ip: IpAddr = raw.parse().expect("valid IP literal");
        assert!(!is_forbidden_ssrf_ip(ip), "expected public IP: {raw}");
    }
}

#[test]
fn endpoint_url_validator_blocks_smuggling_localhost_variants_and_bad_schemes() {
    let rejected = [
        "http://api.openai.com/v1/chat/completions",
        "file:///etc/passwd",
        "https://",
        "https://user:pass@api.openai.com/v1/chat/completions",
        "https://localhost/v1/chat/completions",
        "https://localhost./v1/chat/completions",
        "https://api.localhost/v1/chat/completions",
        "https://api.localhost./v1/chat/completions",
        "https://127.0.0.1?x=1",
        "https://127.0.0.1#frag",
        "https://169.254.169.254?latest=1",
        "https://[::1]/v1/chat/completions",
        "https://[fe80::1]/v1/chat/completions",
        "https://[::ffff:127.0.0.1]/v1/chat/completions",
        "https://[2001:db8::1]/v1/chat/completions",
        "https://example.invalid/v1/chat/completions",
        "https://1.1.1.1:0/v1/chat/completions",
        "https://[2606:4700:4700::1111/v1/chat/completions",
    ];
    for url in rejected {
        assert!(
            validate_openai_endpoint_url(url).is_err(),
            "expected URL to be rejected: {url}"
        );
    }
}

#[test]
fn endpoint_url_validator_accepts_public_ipv4_and_ipv6_literals_with_query_split() {
    let ep4 = validate_openai_endpoint_url("https://93.184.216.34:8443?api-version=2025")
        .expect("public IPv4 literal with query should validate");
    assert_eq!(ep4.host, "93.184.216.34");
    assert_eq!(ep4.port, 8443);
    assert_eq!(ep4.pinned_ip, "93.184.216.34".parse::<IpAddr>().unwrap());

    let ep6 = validate_openai_endpoint_url("https://[2606:4700:4700::1111]/v1/chat/completions")
        .expect("public IPv6 literal should validate");
    assert_eq!(ep6.host, "2606:4700:4700::1111");
    assert_eq!(ep6.port, 443);
    assert_eq!(
        ep6.pinned_ip,
        "2606:4700:4700::1111".parse::<IpAddr>().unwrap()
    );
}

#[test]
fn curl_request_plan_pins_dns_forbids_redirects_and_isolates_api_key_to_stdin() {
    let ep4 = ValidatedEndpoint {
        url: "https://api.example.com/v1/chat/completions".into(),
        host: "api.example.com".into(),
        port: 443,
        pinned_ip: "93.184.216.34".parse().unwrap(),
    };
    let secret = "sk-live-secret-token-999999";
    let plan = build_openai_curl_request_plan(&ep4, secret, Path::new("/tmp/body.json"), 999)
        .expect("valid curl plan");

    assert_eq!(plan.resolve_entry, "api.example.com:443:93.184.216.34");
    assert!(plan.args.windows(2).any(|w| w == ["--proto", "=https"]));
    assert!(plan.args.windows(2).any(|w| w == ["--max-redirs", "0"]));
    assert!(plan
        .args
        .windows(2)
        .any(|w| w == ["--max-filesize", "2097152"]));
    assert!(plan.args.windows(2).any(|w| w == ["--max-time", "180"]));
    assert!(plan
        .args
        .windows(2)
        .any(|w| w == ["--resolve", "api.example.com:443:93.184.216.34"]));
    assert!(plan.args.windows(2).any(|w| w == ["-K", "-"]));
    assert!(
        plan.args.iter().all(|a| !a.contains(secret)),
        "API key must NEVER appear in curl argv"
    );
    assert!(plan
        .stdin_config
        .contains("header = \"Authorization: Bearer sk-live-secret-token-999999\""));
    assert!(!plan.stdin_config.contains("data-binary"));

    // IPv6 pinning must bracket the address inside --resolve
    let ep6 = ValidatedEndpoint {
        url: "https://ipv6.example.com/v1/chat/completions".into(),
        host: "ipv6.example.com".into(),
        port: 8443,
        pinned_ip: "2606:4700:4700::1111".parse().unwrap(),
    };
    let plan6 = build_openai_curl_request_plan(&ep6, "", Path::new("/tmp/body.json"), 1)
        .expect("valid ipv6 curl plan");
    assert_eq!(
        plan6.resolve_entry,
        "ipv6.example.com:8443:[2606:4700:4700::1111]"
    );
    assert!(plan6.args.windows(2).any(|w| w == ["--max-time", "5"]));
    assert!(!plan6.stdin_config.contains("Authorization:"));
}

#[test]
fn curl_request_plan_rejects_malicious_api_key_characters() {
    let ep = ValidatedEndpoint {
        url: "https://api.example.com/v1/chat/completions".into(),
        host: "api.example.com".into(),
        port: 443,
        pinned_ip: "93.184.216.34".parse().unwrap(),
    };
    for bad_key in [
        "sk-abc\"def123456",
        "sk-abc\\def123456",
        "sk-abc\ndef123456",
        "sk-abc\rdef123456",
        "sk-abc\0def123456",
    ] {
        assert!(
            build_openai_curl_request_plan(&ep, bad_key, Path::new("/tmp/body.json"), 30).is_err(),
            "expected malicious API key to fail: {bad_key:?}"
        );
    }
}

#[test]
fn hitl_mdp_diff_proposal_enforces_size_path_and_large_file_fallback_boundaries() {
    // Rejects control characters in path
    assert!(
        build_mdp_hitl_diff_proposal("bad\npath.mdp", "integrator = steep\n", 8, false).is_err()
    );

    // Rejects oversized MDP input (> 8 * MAX_AI_PROMPT_BYTES)
    let huge = "a".repeat(MAX_AI_PROMPT_BYTES * 8 + 1);
    assert!(build_mdp_hitl_diff_proposal("huge.mdp", &huge, 8, false).is_err());

    // >800 lines triggers linear fallback hunk diff without O(N*M) blowup
    let mut big_mdp =
        String::from("integrator = md\ndt = 0.002\npcoupl = berendsen\ntau_p = 0.5\n");
    for i in 0..820 {
        big_mdp.push_str(&format!("; comment line {i}\n"));
    }
    let prop = build_mdp_hitl_diff_proposal("runs/big_npt.mdp", &big_mdp, 16, true)
        .expect("large MDP should use fallback hunk diff");
    assert!(prop.has_changes);
    assert!(prop.unified_diff.contains("--- a/big_npt.mdp"));
    assert!(prop.unified_diff.contains("+++ b/big_npt.mdp"));
    assert!(prop.unified_diff.contains("-pcoupl = berendsen"));
    assert!(prop.unified_diff.contains("C-rescale"));
}

#[test]
fn diagnostic_prompt_handles_all_task_kinds_and_omits_empty_optional_sections() {
    for kind in ["lincs_nan", "optimize", "general"] {
        let p = build_diagnostic_prompt(
            kind,
            "Windows 11 / RTX 4090 / ghp_1234567890abcdefghij1234",
            Some("   "),
            "Energy=-1.2e5 kJ/mol",
            None,
            Some(""),
        );
        assert!(p.contains("DynaMol-Studio"));
        assert!(p.contains("[REDACTED]"));
        assert!(!p.contains("ghp_1234567890abcdefghij1234"));
        assert!(!p.contains("simulation_manifest.json"));
        assert!(!p.contains("XVG 区间统计"));
        assert!(!p.contains("用户补充问题"));
    }
}
