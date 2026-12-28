//! Contract & schema verification matrix for the DynaMol-Studio MCP Server (`gmx-mcp`).

use std::collections::BTreeSet;

use gmx_mcp::GmxMcpServer;
use rmcp::ServerHandler;

#[test]
fn mcp_server_reports_dynamol_studio_identity_and_capabilities() {
    let server = GmxMcpServer::new();
    let info = server.get_info();
    assert_eq!(info.server_info.name, "gmx-mcp");
    assert_eq!(info.server_info.version, env!("CARGO_PKG_VERSION"));
    assert!(info.capabilities.tools.is_some());
    let instructions = info.instructions.expect("server instructions");
    assert!(instructions.contains("DynaMol-Studio"));
    assert!(instructions.contains("GROMACS"));
    assert!(instructions.contains("DynaMol"));
}

#[test]
fn mcp_default_matches_new_metadata() {
    let a = GmxMcpServer::new().get_info();
    let b = GmxMcpServer::default().get_info();
    assert_eq!(a.server_info.name, b.server_info.name);
    assert_eq!(a.server_info.version, b.server_info.version);
    assert_eq!(a.instructions, b.instructions);
}

#[test]
fn mcp_exposes_exact_22_unique_documented_tools() {
    let tools = GmxMcpServer::list_tools_metadata();
    assert_eq!(tools.len(), 22, "MCP server must expose exactly 22 tools");

    let mut names = BTreeSet::new();
    for tool in &tools {
        assert!(!tool.name.trim().is_empty(), "tool name must be non-empty");
        assert!(
            names.insert(tool.name.to_string()),
            "duplicate MCP tool name detected: {}",
            tool.name
        );
        let desc: &str = tool.description.as_ref();
        assert!(
            desc.len() >= 12,
            "tool '{}' description is too short: '{}'",
            tool.name,
            desc
        );
    }
}

#[test]
fn mcp_core_simulation_and_inspection_tools_present() {
    let names: BTreeSet<String> = GmxMcpServer::list_tools_metadata()
        .into_iter()
        .map(|t| t.name.to_string())
        .collect();

    for required in [
        "submit_mdrun",
        "gromacs_job_status",
        "list_gromacs_jobs",
        "cancel_gromacs_job",
        "inspect_workspace",
        "inspect_xtc_trajectory",
        "inspect_edr_energy",
        "audit_topology_and_qc_couplings",
        "seed_demo_workspace",
        "generate_scientific_report",
    ] {
        assert!(
            names.contains(required),
            "missing required core MCP tool: {required}"
        );
    }
}

#[test]
fn mcp_dual_engine_and_ecosystem_tools_present() {
    let names: BTreeSet<String> = GmxMcpServer::list_tools_metadata()
        .into_iter()
        .map(|t| t.name.to_string())
        .collect();

    for eco_tool in [
        "manage_dynamol_run_bundle",
        "evaluate_stage_equilibration_gate",
        "export_molnova_scene_bundle",
        "audit_and_tune_mdp",
        "check_grompp_safety",
    ] {
        assert!(
            names.contains(eco_tool),
            "missing dual-engine/ecosystem MCP tool: {eco_tool}"
        );
    }
}

#[test]
fn mcp_all_tool_input_schemas_are_valid_json_objects() {
    let tools = GmxMcpServer::list_tools_metadata();
    for tool in &tools {
        let schema_val =
            serde_json::to_value(&*tool.input_schema).expect("serialize tool input schema");
        assert!(
            schema_val.is_object(),
            "tool '{}' input_schema must be a JSON object",
            tool.name
        );
    }
}
