"""Architecture modularity, zero-unwrap, and Desktop/Daemon RPC parity guards."""

from pathlib import Path
import re
import unittest

REPO_ROOT = Path(__file__).resolve().parent.parent


class ArchitectureModularityTests(unittest.TestCase):
    def test_gmx_core_production_zero_unwrap(self):
        offenders = []
        for rs in (REPO_ROOT / "crates" / "gmx-core" / "src").rglob("*.rs"):
            lines = rs.read_text(encoding="utf-8").splitlines()
            in_test = False
            for idx, line in enumerate(lines, 1):
                if re.match(r"^\s*#\[cfg\(.*test", line):
                    in_test = True
                if not in_test and ".unwrap(" in line:
                    offenders.append(f"{rs.relative_to(REPO_ROOT)}:{idx}: {line.strip()}")
        self.assertEqual(offenders, [], f"Production .unwrap() found in gmx-core: {offenders}")

    def test_src_tauri_is_thin_rpc_shell(self):
        tauri_lib = (REPO_ROOT / "src-tauri" / "src" / "lib.rs").read_text(encoding="utf-8")
        line_count = len(tauri_lib.splitlines())
        self.assertLessEqual(
            line_count,
            200,
            f"src-tauri/src/lib.rs must stay a thin shell over gmx_core::rpc (got {line_count} lines)",
        )
        self.assertIn("dispatch_studio_rpc", tauri_lib)
        self.assertIn("invoke_studio_rpc_cmd", tauri_lib)

    def test_modular_bridge_and_ecosystem_bounds(self):
        tb_lines = len(
            (REPO_ROOT / "src" / "services" / "tauriBridge.ts")
            .read_text(encoding="utf-8")
            .splitlines()
        )
        self.assertLessEqual(tb_lines, 80, f"tauriBridge.ts should stay a thin barrel (got {tb_lines} lines)")

        for bridge_file in (REPO_ROOT / "src" / "services" / "bridge").glob("*.ts"):
            cnt = len(bridge_file.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(cnt, 550, f"Bridge module too large: {bridge_file.name} ({cnt} lines)")

        eco_dir = REPO_ROOT / "crates" / "gmx-core" / "src" / "ecosystem"
        self.assertTrue(eco_dir.is_dir(), "ecosystem should remain modularized as a directory module")
        for eco_file in eco_dir.glob("*.rs"):
            cnt = len(eco_file.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(cnt, 700, f"Ecosystem submodule too large: {eco_file.name} ({cnt} lines)")

    def test_frontend_rpc_commands_exist_in_rust_dispatcher(self):
        rpc_rs = (REPO_ROOT / "crates" / "gmx-core" / "src" / "rpc.rs").read_text(encoding="utf-8")
        rpc_cmds = set(re.findall(r'^\s*"([a-z0-9_]+)"\s*=>', rpc_rs, re.M))

        bridge_text = "\n".join(
            f.read_text(encoding="utf-8")
            for f in (REPO_ROOT / "src" / "services" / "bridge").glob("*.ts")
        )
        fe_cmds = set(
            re.findall(r'invoke(?:OrPreview|StudioRpc)(?:<[^>]+>)?\(\s*"([a-z0-9_]+)"', bridge_text)
        )
        self.assertGreaterEqual(len(fe_cmds), 60)
        missing = sorted(fe_cmds - rpc_cmds)
        self.assertEqual(missing, [], f"Frontend bridge calls unknown RPC commands: {missing}")

    def test_md_pipeline_tab_modularized(self):
        tab = REPO_ROOT / "src" / "tabs" / "MdPipelineTab.tsx"
        text = tab.read_text(encoding="utf-8")
        line_count = len(text.splitlines())
        self.assertLessEqual(
            line_count,
            400,
            f"MdPipelineTab.tsx must be a slim orchestrator (got {line_count} lines)",
        )
        self.assertLessEqual(
            text.count("useState("),
            10,
            f"MdPipelineTab.tsx must use <= 10 useState calls (got {text.count('useState(')})",
        )
        for module in ("state.ts", "commandBuilders.ts"):
            self.assertTrue(
                (REPO_ROOT / "src" / "tabs" / "mdPipeline" / module).is_file(),
                f"Missing modularized MdPipeline module: {module}",
            )

    def test_molecule_viewport_3d_modularized(self):
        vp = REPO_ROOT / "src" / "panels" / "MoleculeViewport3D.tsx"
        vp_lines = len(vp.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            vp_lines,
            450,
            f"MoleculeViewport3D.tsx must stay a slim orchestrator (got {vp_lines} lines)",
        )

        viewport_dir = REPO_ROOT / "src" / "panels" / "viewport3d"
        required = [
            viewport_dir / "types.ts",
            viewport_dir / "viewportMath.ts",
            viewport_dir / "bfactorColoring.ts",
            viewport_dir / "useBfactorOverlay.ts",
            viewport_dir / "geometryMeasure.ts",
            viewport_dir / "ViewportToolbar.tsx",
            viewport_dir / "TrajectoryPlayerBar.tsx",
            viewport_dir / "ViewportOverlayHud.tsx",
            viewport_dir / "__tests__" / "viewportMath.test.ts",
            viewport_dir / "__tests__" / "bfactorColoring.test.ts",
            viewport_dir / "__tests__" / "geometryMeasure.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized viewport module: {module.name}")

        for module in viewport_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                380,
                f"Viewport production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_app_tsx_modularized(self):
        app_path = REPO_ROOT / "src" / "App.tsx"
        app_lines = len(app_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            app_lines,
            420,
            f"src/App.tsx must stay a slim orchestrator (got {app_lines} lines)",
        )

        layout_dir = REPO_ROOT / "src" / "layout"
        required = [
            layout_dir / "studioContext.ts",
            layout_dir / "GroupHeaderActions.tsx",
            layout_dir / "panelRegistry.tsx",
            layout_dir / "StudioHeader.tsx",
            layout_dir / "useStudioJobs.ts",
            layout_dir / "__tests__" / "studioContext.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized layout module: {module.name}")

        for module in layout_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                380,
                f"Layout production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_server_channel_modal_modularized(self):
        modal_path = REPO_ROOT / "src" / "components" / "ServerChannelModal.tsx"
        modal_lines = len(modal_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            modal_lines,
            420,
            f"src/components/ServerChannelModal.tsx must stay a slim orchestrator (got {modal_lines} lines)",
        )

        sc_dir = REPO_ROOT / "src" / "components" / "serverChannel"
        required = [
            sc_dir / "serverChannelHelpers.ts",
            sc_dir / "LocalWslSection.tsx",
            sc_dir / "SshProfileSection.tsx",
            sc_dir / "SshClusterToolsSection.tsx",
            sc_dir / "__tests__" / "serverChannelHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized serverChannel module: {module.name}")

        for module in sc_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                380,
                f"ServerChannel production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_xvg_analyzer_panel_modularized(self):
        panel_path = REPO_ROOT / "src" / "panels" / "XvgAnalyzerPanel.tsx"
        panel_text = panel_path.read_text(encoding="utf-8")
        panel_lines = len(panel_text.splitlines())
        self.assertLessEqual(
            panel_lines,
            380,
            f"src/panels/XvgAnalyzerPanel.tsx must stay a slim orchestrator (got {panel_lines} lines)",
        )
        self.assertNotIn("Math.min(...", panel_text)
        self.assertNotIn("Math.max(...", panel_text)

        xvg_dir = REPO_ROOT / "src" / "panels" / "xvgAnalyzer"
        required = [
            xvg_dir / "xvgPlotHelpers.ts",
            xvg_dir / "xvgSignalMath.ts",
            xvg_dir / "xvgEnsembleMath.ts",
            xvg_dir / "xvgContactMath.ts",
            xvg_dir / "xvgFelMath.ts",
            xvg_dir / "XvgToolbar.tsx",
            xvg_dir / "XvgStatsAndControls.tsx",
            xvg_dir / "XvgContactOccupancyBar.tsx",
            xvg_dir / "XvgFelModalCard.tsx",
            xvg_dir / "__tests__" / "xvgPlotHelpers.test.ts",
            xvg_dir / "__tests__" / "xvgSignalMath.test.ts",
            xvg_dir / "__tests__" / "xvgEnsembleMath.test.ts",
            xvg_dir / "__tests__" / "xvgContactMath.test.ts",
            xvg_dir / "__tests__" / "xvgFelMath.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized xvgAnalyzer module: {module.name}")

        for module in xvg_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            text = module.read_text(encoding="utf-8")
            cnt = len(text.splitlines())
            self.assertLessEqual(
                cnt,
                380,
                f"XvgAnalyzer production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )
            self.assertNotIn("Math.min(...", text)
            self.assertNotIn("Math.max(...", text)

    def test_mcp_studio_tab_modularized(self):
        tab_path = REPO_ROOT / "src" / "tabs" / "McpStudioTab.tsx"
        tab_lines = len(tab_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            tab_lines,
            380,
            f"src/tabs/McpStudioTab.tsx must stay a slim orchestrator (got {tab_lines} lines)",
        )

        mcp_dir = REPO_ROOT / "src" / "tabs" / "mcpStudio"
        required = [
            mcp_dir / "mcpStudioHelpers.ts",
            mcp_dir / "McpStudioHeader.tsx",
            mcp_dir / "PendingApprovalsSection.tsx",
            mcp_dir / "PromptHandoffSection.tsx",
            mcp_dir / "CliBridgeSection.tsx",
            mcp_dir / "McpToolsSection.tsx",
            mcp_dir / "__tests__" / "mcpStudioHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized mcpStudio module: {module.name}")

        for module in mcp_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                380,
                f"McpStudio production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_dual_engine_ecosystem_panel_modularized(self):
        panel_path = REPO_ROOT / "src" / "panels" / "DualEngineEcosystemPanel.tsx"
        panel_lines = len(panel_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            panel_lines,
            380,
            f"src/panels/DualEngineEcosystemPanel.tsx must stay a slim orchestrator (got {panel_lines} lines)",
        )

        de_dir = REPO_ROOT / "src" / "panels" / "dualEngine"
        required = [
            de_dir / "dualEngineHelpers.ts",
            de_dir / "DualEngineAdapterSection.tsx",
            de_dir / "WorkflowGateSection.tsx",
            de_dir / "MolnovaHandoffSection.tsx",
            de_dir / "__tests__" / "dualEngineHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized dualEngine module: {module.name}")

        for module in de_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                380,
                f"DualEngine production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_live_monitor_panel_modularized(self):
        panel_path = REPO_ROOT / "src" / "panels" / "LiveMonitorPanel.tsx"
        panel_lines = len(panel_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            panel_lines,
            280,
            f"src/panels/LiveMonitorPanel.tsx must stay a slim orchestrator (got {panel_lines} lines)",
        )

        lm_dir = REPO_ROOT / "src" / "panels" / "liveMonitor"
        required = [
            lm_dir / "liveMonitorHelpers.ts",
            lm_dir / "LiveMonitorToolbar.tsx",
            lm_dir / "LiveMonitorAlertsAndKpis.tsx",
            lm_dir / "ResumeCommandCard.tsx",
            lm_dir / "equilibrationQc.ts",
            lm_dir / "EquilibrationQcCard.tsx",
            lm_dir / "__tests__" / "liveMonitorHelpers.test.ts",
            lm_dir / "__tests__" / "equilibrationQc.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized liveMonitor module: {module.name}")

        for module in lm_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                380,
                f"LiveMonitor production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_hardware_tuner_panel_modularized(self):
        panel_path = REPO_ROOT / "src" / "panels" / "HardwareTunerPanel.tsx"
        panel_lines = len(panel_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            panel_lines,
            260,
            f"src/panels/HardwareTunerPanel.tsx must stay a slim orchestrator (got {panel_lines} lines)",
        )

        ht_dir = REPO_ROOT / "src" / "panels" / "hardwareTuner"
        required = [
            ht_dir / "hardwareTunerHelpers.ts",
            ht_dir / "HardwareAuditSection.tsx",
            ht_dir / "MdpDoctorSection.tsx",
            ht_dir / "BenchmarkAndConcurrencySection.tsx",
            ht_dir / "WindowsGuardrailsSection.tsx",
            ht_dir / "__tests__" / "hardwareTunerHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized hardwareTuner module: {module.name}")

        for module in ht_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                260,
                f"HardwareTuner production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_structure_tab_modularized(self):
        tab_path = REPO_ROOT / "src" / "tabs" / "StructureTab.tsx"
        tab_lines = len(tab_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            tab_lines,
            240,
            f"src/tabs/StructureTab.tsx must stay a slim orchestrator (got {tab_lines} lines)",
        )

        st_dir = REPO_ROOT / "src" / "tabs" / "structure"
        required = [
            st_dir / "structureHelpers.ts",
            st_dir / "complexPrepHelpers.ts",
            st_dir / "StructureToolboxSection.tsx",
            st_dir / "ComplexPrepSection.tsx",
            st_dir / "ItpMergerSection.tsx",
            st_dir / "TopologyAuditSection.tsx",
            st_dir / "LogValidationSection.tsx",
            st_dir / "__tests__" / "structureHelpers.test.ts",
            st_dir / "__tests__" / "complexPrepHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized structure module: {module.name}")

        for module in st_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                220,
                f"StructureTab production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_mmpbsa_tab_modularized(self):
        tab_path = REPO_ROOT / "src" / "tabs" / "MmpbsaTab.tsx"
        tab_lines = len(tab_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            tab_lines,
            240,
            f"src/tabs/MmpbsaTab.tsx must stay a slim orchestrator (got {tab_lines} lines)",
        )

        mp_dir = REPO_ROOT / "src" / "tabs" / "mmpbsa"
        required = [
            mp_dir / "mmpbsaHelpers.ts",
            mp_dir / "mmpbsaDecompHelpers.ts",
            mp_dir / "MmpbsaConfigForm.tsx",
            mp_dir / "MmpbsaResultsPanel.tsx",
            mp_dir / "MmpbsaDecompPanel.tsx",
            mp_dir / "__tests__" / "mmpbsaHelpers.test.ts",
            mp_dir / "__tests__" / "mmpbsaDecompHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized mmpbsa module: {module.name}")

        for module in mp_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                260,
                f"MmpbsaTab production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_gmx_omni_command_panel_modularized(self):
        panel_path = REPO_ROOT / "src" / "panels" / "GmxOmniCommandPanel.tsx"
        panel_lines = len(panel_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            panel_lines,
            180,
            f"src/panels/GmxOmniCommandPanel.tsx must stay a slim orchestrator (got {panel_lines} lines)",
        )

        omni_dir = REPO_ROOT / "src" / "panels" / "omniCommand"
        required = [
            omni_dir / "gmxCommandCatalog.ts",
            omni_dir / "omniCommandHelpers.ts",
            omni_dir / "OmniCatalogSidebar.tsx",
            omni_dir / "OmniCommandRunner.tsx",
            omni_dir / "__tests__" / "omniCommandHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized omniCommand module: {module.name}")

        for module in omni_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                180,
                f"GmxOmniCommandPanel production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_advanced_sampling_tab_modularized(self):
        tab_path = REPO_ROOT / "src" / "tabs" / "AdvancedSamplingTab.tsx"
        tab_lines = len(tab_path.read_text(encoding="utf-8").splitlines())
        self.assertLessEqual(
            tab_lines,
            230,
            f"src/tabs/AdvancedSamplingTab.tsx must stay a slim orchestrator (got {tab_lines} lines)",
        )

        as_dir = REPO_ROOT / "src" / "tabs" / "advancedSampling"
        required = [
            as_dir / "umbrellaHelpers.ts",
            as_dir / "fepHelpers.ts",
            as_dir / "PlumedSamplingSection.tsx",
            as_dir / "UmbrellaPmfSection.tsx",
            as_dir / "FepAlchemicalSection.tsx",
            as_dir / "__tests__" / "umbrellaHelpers.test.ts",
            as_dir / "__tests__" / "fepHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized advancedSampling module: {module.name}")

        for module in as_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                260,
                f"AdvancedSamplingTab production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )

    def test_terminal_jobs_panel_modularized(self):
        panel_path = REPO_ROOT / "src" / "panels" / "TerminalJobsPanel.tsx"
        panel_text = panel_path.read_text(encoding="utf-8")
        panel_lines = len(panel_text.splitlines())
        self.assertLessEqual(
            panel_lines,
            245,
            f"src/panels/TerminalJobsPanel.tsx must stay a slim orchestrator (got {panel_lines} lines)",
        )
        self.assertEqual(
            panel_text.count("<LiveMonitorPanel"),
            1,
            "TerminalJobsPanel.tsx must mount LiveMonitorPanel exactly once (no duplicate telemetry mount)",
        )

        tj_dir = REPO_ROOT / "src" / "panels" / "terminalJobs"
        required = [
            tj_dir / "terminalJobsHelpers.ts",
            tj_dir / "TerminalToolbar.tsx",
            tj_dir / "JobsAndManifestViews.tsx",
            tj_dir / "__tests__" / "terminalJobsHelpers.test.ts",
        ]
        for module in required:
            self.assertTrue(module.is_file(), f"Missing modularized terminalJobs module: {module.name}")

        for module in tj_dir.rglob("*.ts*"):
            if "__tests__" in module.parts:
                continue
            cnt = len(module.read_text(encoding="utf-8").splitlines())
            self.assertLessEqual(
                cnt,
                250,
                f"TerminalJobsPanel production module too large: {module.relative_to(REPO_ROOT)} ({cnt} lines)",
            )


if __name__ == "__main__":
    unittest.main()
