"""Contract checks for GROMACS Studio themes, fonts, plotting, 3D, and security guards."""

import py_compile
import re
from pathlib import Path
import unittest

REPO_ROOT = Path(__file__).resolve().parent.parent


class FrontendContractTests(unittest.TestCase):
    def test_nine_themes_cleartype_and_arial_yahei_fonts(self):
        css = (REPO_ROOT / "src" / "index.css").read_text(encoding="utf-8")
        index_html = (REPO_ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn('"Arial"', css)
        self.assertIn('"Microsoft YaHei"', css)
        # Windows ClearType fidelity: must not force grayscale antialiased smoothing
        self.assertIn("-webkit-font-smoothing: auto;", css)
        self.assertNotIn("-webkit-font-smoothing: antialiased;", css)
        self.assertNotIn('class="antialiased"', index_html)

        themes = (
            "light",
            "ivory",
            "cyan",
            "graphite",
            "nord",
            "midnight",
            "emerald",
            "amber",
            "obsidian",
        )
        for theme in themes:
            self.assertIn(f'[data-theme="{theme}"]', css)

        types_ts = (REPO_ROOT / "src" / "types" / "gromacs.ts").read_text(encoding="utf-8")
        for theme in themes:
            self.assertIn(f'"{theme}"', types_ts)

        appearance = (REPO_ROOT / "src" / "utils" / "appearance.ts").read_text(encoding="utf-8")
        self.assertIn("MIN_FONT_SIZE = 12", appearance)
        self.assertIn("MAX_FONT_SIZE = 26", appearance)
        self.assertIn("autoContrastTextColor", appearance)

    def test_publication_plotting_palettes_presets_and_exports(self):
        chart_theme = (REPO_ROOT / "src" / "utils" / "chartTheme.ts").read_text(encoding="utf-8")
        xvg_panel = (REPO_ROOT / "src" / "panels" / "XvgAnalyzerPanel.tsx").read_text(
            encoding="utf-8"
        )
        for palette in (
            "okabe_ito",
            "classic_br",
            "opv_binary",
            "opv_ternary",
            "nature_npg",
            "adv_mater",
            "jacs_acs",
            "science_aaas",
        ):
            self.assertIn(palette, chart_theme)
        for preset in ("acs_bold", "nature_minimal", "transparent_ink", "cn_thesis", "dark_talk"):
            self.assertIn(preset, chart_theme)
        self.assertIn("ecofig.style.v1", chart_theme)
        self.assertIn("buildEcofigStyleJson", chart_theme)
        self.assertIn("renderToSVGString", xvg_panel)
        self.assertIn("pixelRatio: 4", xvg_panel)
        self.assertIn("fontWeight: 700", xvg_panel)
        self.assertIn("borderWidth: 1.8", xvg_panel)
        self.assertIn("reverseX", xvg_panel)
        self.assertIn("reverseY", xvg_panel)
        self.assertIn("FloatingPlotCard", xvg_panel)
        self.assertIn("buildStatsCsv", xvg_panel)
        self.assertIn("buildStatsLatexTable", xvg_panel)
        self.assertIn("buildStatsWordThreeLineHtml", xvg_panel)

    def test_3d_viewport_licorice_labels_and_tauri_bridge_fix(self):
        vp = (REPO_ROOT / "src" / "panels" / "MoleculeViewport3D.tsx").read_text(encoding="utf-8")
        self.assertIn("licorice", vp)
        self.assertIn("labelScope", vp)
        self.assertIn("autoContrastTextColor", vp)
        self.assertIn("applyViewPreset", vp)

        bridge_files = [REPO_ROOT / "src" / "services" / "tauriBridge.ts"] + sorted(
            (REPO_ROOT / "src" / "services" / "bridge").glob("*.ts")
        )
        bridge = "\n".join(f.read_text(encoding="utf-8") for f in bridge_files)
        self.assertIn("afterSequence", bridge)
        self.assertNotIn("afterSeq }", bridge)
        self.assertNotIn("afterSeq,", bridge)
        self.assertIn("probeEnvironment", bridge)
        self.assertIn("rollbackBackup", bridge)
        self.assertIn("readManifest", bridge)
        self.assertIn("readMdTelemetry", bridge)
        self.assertIn("buildResumeMdrun", bridge)
        self.assertIn("probeRemoteCluster", bridge)
        self.assertIn("pullRemoteArtifact", bridge)
        self.assertIn("schedulerCancel", bridge)
        self.assertIn("detectAiCliBridges", bridge)
        self.assertIn("buildDiagnosticPrompt", bridge)
        self.assertIn("validateAiEndpoint", bridge)

    def test_v030_live_monitor_ssh_and_14_mcp_tools(self):
        monitor = (REPO_ROOT / "src" / "panels" / "LiveMonitorPanel.tsx").read_text(encoding="utf-8")
        self.assertIn("readMdTelemetry", monitor)
        self.assertIn("tailRemoteLog", monitor)
        self.assertIn("buildResumeMdrun", monitor)
        self.assertIn("CRITICAL", monitor)

        modal = (REPO_ROOT / "src" / "components" / "ServerChannelModal.tsx").read_text(encoding="utf-8")
        self.assertIn("probeRemoteCluster", modal)
        self.assertIn("pullRemoteArtifact", modal)
        self.assertIn("schedulerCancel", modal)
        self.assertIn("StrictHostKeyChecking=yes", modal)
        self.assertIn("buildSshDaemonTunnel", modal)

        mcp_tab = (REPO_ROOT / "src" / "tabs" / "McpStudioTab.tsx").read_text(encoding="utf-8")
        self.assertIn("list_gromacs_jobs", mcp_tab)
        self.assertIn("generate_scientific_report", mcp_tab)
        self.assertIn("prompt_handoff", mcp_tab)
        self.assertIn("cli_bridge", mcp_tab)
        self.assertIn("mcp_tools", mcp_tab)
        self.assertIn("buildMdpDiffProposal", mcp_tab)
        self.assertNotIn("dangerouslySetInnerHTML", mcp_tab)
        import re
        tool_cards = re.findall(r'\{\s*name:\s*"([^"]+)",\s*desc:', mcp_tab)
        self.assertEqual(len(tool_cards), 22, f"Expected 22 MCP tool cards, got {len(tool_cards)}: {tool_cards}")
        self.assertIn("inspect_xtc_trajectory", tool_cards)
        self.assertIn("seed_demo_workspace", tool_cards)
        self.assertIn("inspect_edr_energy", tool_cards)
        self.assertIn("audit_topology_and_qc_couplings", tool_cards)

        # Verify all 6 v0.5-prep full-closure contracts
        vp = (REPO_ROOT / "src" / "panels" / "MoleculeViewport3D.tsx").read_text(encoding="utf-8")
        self.assertIn("openXtcSession", vp)
        self.assertIn("getXtcFrameBinary", vp)
        self.assertIn("parseGmxfPacket", vp)

        tpls = (REPO_ROOT / "src" / "services" / "scriptTemplates.ts").read_text(encoding="utf-8")
        self.assertNotIn("\nSet-Location $PSScriptRoot", tpls)
        self.assertIn("if ($PSScriptRoot) { Set-Location $PSScriptRoot }", tpls)
        self.assertNotIn("${key}.mdp", tpls)
        self.assertIn("gmx-studio-sa-delete", tpls)

        traj_tab = (REPO_ROOT / "src" / "tabs" / "TrajectoryTab.tsx").read_text(encoding="utf-8")
        self.assertIn("buildThreeStepStandardPipeline", traj_tab)
        self.assertIn("requiresTpr", traj_tab)

        mmpbsa_tab = (REPO_ROOT / "src" / "tabs" / "MmpbsaTab.tsx").read_text(encoding="utf-8")
        self.assertIn("buildMmpbsaRunCommand", mmpbsa_tab)
        self.assertIn("parseMmpbsaResults", mmpbsa_tab)
        self.assertIn("gromacs_tpr_native", mmpbsa_tab)

        sampling_tab = (REPO_ROOT / "src" / "tabs" / "AdvancedSamplingTab.tsx").read_text(encoding="utf-8")
        self.assertIn("handleWriteToWorkspace", sampling_tab)
        self.assertIn("handleRunPlumedMdrun", sampling_tab)

        struct_tab = (REPO_ROOT / "src" / "tabs" / "StructureTab.tsx").read_text(encoding="utf-8")
        self.assertIn("integrateItpIntoTop", struct_tab)
        self.assertIn("auditTopologyPreflight", struct_tab)
        self.assertIn("tokenizeCliArgs", struct_tab)
        self.assertIn("frameCursorRef", vp)
        self.assertIn("dmtj_files", vp)
        self.assertIn("外部 MCP (22 工具)", mcp_tab)
        self.assertNotIn("18 工具", mcp_tab)
        self.assertNotIn("20 工具", mcp_tab)

        app_tsx = (REPO_ROOT / "src" / "App.tsx").read_text(encoding="utf-8")
        self.assertIn("dryRunCommands={s.dryRunCommands}", app_tsx)

        eco_panel = (REPO_ROOT / "src" / "panels" / "DualEngineEcosystemPanel.tsx").read_text(encoding="utf-8")
        self.assertIn("dynamol.run_bundle.v1", eco_panel)
        self.assertIn("molnova.scene.v1", eco_panel)
        self.assertIn("opv.qc_couplings.v1", eco_panel)
        self.assertIn("buildMolforgePipeline", eco_panel)
        self.assertIn("Equilibration Gatekeeper", eco_panel)

        vite_cfg = (REPO_ROOT / "vite.config.ts").read_text(encoding="utf-8")
        self.assertIn("vendor-3dmol", vite_cfg)
        self.assertIn("vendor-echarts", vite_cfg)
        self.assertIn("vendor-dockview", vite_cfg)
        self.assertFalse((REPO_ROOT / "src" / "components" / "MoleculeViewport.tsx").exists())

        tuner_panel = (REPO_ROOT / "src" / "panels" / "HardwareTunerPanel.tsx").read_text(encoding="utf-8")
        self.assertIn("sm_120", tuner_panel)
        self.assertIn("pinoffset", tuner_panel)
        self.assertIn("GMX_CUDA_GRAPH", tuner_panel)

    def test_backend_security_and_cross_platform_guards(self):
        text_rs = (REPO_ROOT / "crates" / "gmx-core" / "src" / "text.rs").read_text(encoding="utf-8")
        self.assertIn("decode_text_bytes", text_rs)
        self.assertIn("try_decode_gbk", text_rs)
        self.assertIn("validate_gmx_executable_path", text_rs)
        self.assertIn("read_file_tail_bounded", text_rs)

        jobs_rs = (REPO_ROOT / "crates" / "gmx-core" / "src" / "jobs.rs").read_text(encoding="utf-8")
        self.assertIn("ActiveRunGuard", jobs_rs)
        self.assertIn("is_safe_job_id", jobs_rs)
        self.assertIn("GetProcessTimes", jobs_rs)
        self.assertIn("prune_completed_disk_jobs", jobs_rs)
        self.assertIn("MAX_CONCURRENT_JOBS", jobs_rs)

        daemon_rs = (
            REPO_ROOT / "crates" / "gmx-mcp" / "src" / "bin" / "gmx-studio-daemon.rs"
        ).read_text(encoding="utf-8")
        self.assertIn("constant_time_eq", daemon_rs)
        self.assertIn("sec-fetch-site", daemon_rs)
        self.assertIn("Unsupported Media Type", daemon_rs)
        self.assertIn("allow_shell_scripts", daemon_rs)

        ws_rs = (REPO_ROOT / "crates" / "gmx-core" / "src" / "workspace.rs").read_text(
            encoding="utf-8"
        )
        self.assertIn("studio_atomtypes.itp", ws_rs)

        targets_rs = (REPO_ROOT / "crates" / "gmx-core" / "src" / "targets.rs").read_text(
            encoding="utf-8"
        )
        self.assertIn('"-s"', targets_rs)

        tauri_conf = (REPO_ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8")
        self.assertNotIn('"csp": null', tauri_conf)
        self.assertIn("worker-src 'self' blob:", tauri_conf)
        self.assertIn("https://ipc.localhost", tauri_conf)
        self.assertIn('"icons/icon.ico"', tauri_conf)
        self.assertIn('"icons/icon.icns"', tauri_conf)

        gitattr = (REPO_ROOT / ".gitattributes").read_text(encoding="utf-8")
        for ext in ("*.xtc binary", "*.edr binary", "*.dmtj binary", "*.tpr binary", "*.cpt binary"):
            self.assertIn(ext, gitattr)

    def test_no_legacy_hardcoded_dark_slate_or_uppercase_css(self):
        src_root = REPO_ROOT / "src"
        offenders = []
        for f in src_root.rglob("*.ts*"):
            txt = f.read_text(encoding="utf-8")
            for pat in ("bg-slate-9", "bg-slate-8", "border-slate-", "text-slate-"):
                if pat in txt:
                    offenders.append(f"{f.relative_to(REPO_ROOT)}:{pat}")
            if "uppercase" in txt:
                offenders.append(f"{f.relative_to(REPO_ROOT)}:uppercase")
        self.assertEqual(offenders, [], f"Legacy hardcoded classes remain: {offenders}")

    def test_manifest_versions_aligned(self):
        import json
        import re

        pkg_ver = json.loads((REPO_ROOT / "package.json").read_text(encoding="utf-8"))["version"]
        tauri_ver = json.loads(
            (REPO_ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8")
        )["version"]
        self.assertEqual(pkg_ver, tauri_ver)
        for cargo in (
            REPO_ROOT / "Cargo.toml",
            REPO_ROOT / "crates" / "gmx-mcp" / "Cargo.toml",
            REPO_ROOT / "src-tauri" / "Cargo.toml",
        ):
            m = re.search(r'^version\s*=\s*"([^"]+)"', cargo.read_text(encoding="utf-8"), re.M)
            self.assertIsNotNone(m, f"Missing version in {cargo}")
            self.assertEqual(m.group(1), pkg_ver, f"Version drift in {cargo}: {m.group(1)} != {pkg_ver}")
        cff = (REPO_ROOT / "CITATION.cff").read_text(encoding="utf-8")
        m_cff = re.search(r'^version:\s*"([^"]+)"', cff, re.M)
        self.assertIsNotNone(m_cff, "Missing version in CITATION.cff")
        self.assertEqual(m_cff.group(1), pkg_ver, f"Version drift in CITATION.cff: {m_cff.group(1)} != {pkg_ver}")

        mcp_cargo = (REPO_ROOT / "crates" / "gmx-mcp" / "Cargo.toml").read_text(encoding="utf-8")
        m_dep = re.search(r'gmx-core\s*=\s*\{[^}]*version\s*=\s*"([^"]+)"', mcp_cargo)
        self.assertIsNotNone(m_dep, "Missing gmx-core dependency version in crates/gmx-mcp/Cargo.toml")
        self.assertEqual(m_dep.group(1), pkg_ver, f"gmx-core dep version drift: {m_dep.group(1)} != {pkg_ver}")

    def test_mcp_smoke_script_compiles(self):
        py_compile.compile(str(REPO_ROOT / "tests" / "mcp_job_smoke.py"), doraise=True)
        py_compile.compile(str(REPO_ROOT / "tests" / "ci_real_gmx_and_daemon_e2e.py"), doraise=True)
        py_compile.compile(str(REPO_ROOT / "tests" / "ci_dual_engine_bundle_e2e.py"), doraise=True)

    def test_dynamol_studio_brand_and_joss_alignment(self):
        readme = (REPO_ROOT / "README.md").read_text(encoding="utf-8")
        self.assertIn("# DynaMol-Studio", readme)
        index_html = (REPO_ROOT / "index.html").read_text(encoding="utf-8")
        self.assertIn("DynaMol-Studio", index_html)
        tauri_conf = (REPO_ROOT / "src-tauri" / "tauri.conf.json").read_text(encoding="utf-8")
        self.assertIn('"productName": "DynaMol-Studio"', tauri_conf)
        paper_md = (REPO_ROOT / "paper" / "paper.md").read_text(encoding="utf-8")
        self.assertIn("# State of the Field", paper_md)
        self.assertIn("- WebGL", paper_md)
        self.assertNotIn("- WebGPU", paper_md)
        paper_bib = (REPO_ROOT / "paper" / "paper.bib").read_text(encoding="utf-8")
        self.assertNotIn("DynaMolStudio2026", paper_bib)
        self.assertIn("Humphrey1996", paper_bib)
        cited_keys = set(re.findall(r"\[@([A-Za-z0-9_:-]+)\]", paper_md))
        bib_keys = set(re.findall(r"@\w+\{([A-Za-z0-9_:-]+),", paper_bib))
        self.assertTrue(cited_keys, "paper/paper.md should cite bibliography entries")
        self.assertEqual(
            cited_keys - bib_keys,
            set(),
            f"Dangling JOSS citations in paper/paper.md: {sorted(cited_keys - bib_keys)}",
        )
        app_tsx = (REPO_ROOT / "src" / "App.tsx").read_text(encoding="utf-8")
        self.assertIn("useWorkspaceProfile", app_tsx)
        self.assertIn("DynaMol-Studio", app_tsx)


if __name__ == "__main__":
    unittest.main()
