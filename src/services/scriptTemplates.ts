export type ScriptType = "PowerShell (.ps1)" | "Batch (.bat)" | "Shell 命令";

export interface TemplateMeta {
  key: string;
  nameZh: string;
  nameEn: string;
  category: "basic" | "analysis" | "advanced";
}

export const TEMPLATE_LIST: TemplateMeta[] = [
  { key: "em", nameZh: "能量最小化", nameEn: "Energy Minimization", category: "basic" },
  { key: "full_md", nameZh: "完整MD流程", nameEn: "Full MD Pipeline", category: "basic" },
  { key: "nvt", nameZh: "NVT 平衡", nameEn: "NVT Equilibration", category: "basic" },
  { key: "npt", nameZh: "NPT 平衡", nameEn: "NPT Equilibration", category: "basic" },
  { key: "md", nameZh: "生产 MD", nameEn: "Production MD", category: "basic" },

  { key: "rmsd", nameZh: "RMSD分析", nameEn: "RMSD Analysis", category: "analysis" },
  { key: "rdf", nameZh: "RDF分析", nameEn: "RDF Analysis", category: "analysis" },
  { key: "hbond", nameZh: "氢键分析", nameEn: "H-Bond Analysis", category: "analysis" },
  { key: "sasa", nameZh: "SASA分析", nameEn: "SASA Analysis", category: "analysis" },
  { key: "pca", nameZh: "PCA分析", nameEn: "PCA Analysis", category: "analysis" },

  { key: "clffcl_em_npt", nameZh: "ClFFCl EM+NPT", nameEn: "ClFFCl EM+NPT", category: "advanced" },
  { key: "clffcl_sa", nameZh: "ClFFCl SA蒸发", nameEn: "ClFFCl SA Evaporation", category: "advanced" },
  { key: "clffcl_md1", nameZh: "ClFFCl MD-1", nameEn: "ClFFCl MD-1", category: "advanced" },
  { key: "clffcl_evapdio", nameZh: "ClFFCl evapDIO", nameEn: "ClFFCl evapDIO", category: "advanced" },
];

export function getScriptTemplate(scriptType: ScriptType, key: string, gmxBin = "gmx"): string {
  const isPs = scriptType.includes("PowerShell");
  const isBat = scriptType.includes("Batch");

  if (isPs) {
    const hdr = `$ErrorActionPreference = "Stop"\n$GMX = "${gmxBin}"\nif ($PSScriptRoot) { Set-Location $PSScriptRoot }\n`;
    switch (key) {
      case "em":
        return `# 能量最小化脚本模板 (PowerShell)\n${hdr}
& $GMX editconf -f protein.gro -o protein_box.gro -c -d 1.0 -bt cubic
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $GMX solvate -cp protein_box.gro -o protein_solv.gro -p topol.top
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
& $GMX grompp -f em.mdp -c protein_solv.gro -p topol.top -o em.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { Write-Error "em grompp 校验失败"; exit 1 }
& $GMX mdrun -deffnm em -v -nb gpu -pme cpu -bonded cpu -update cpu
Write-Host "能量最小化 (em) 完成!" -ForegroundColor Green
`;
      case "nvt":
        return `# NVT 恒温预平衡脚本模板 (PowerShell)\n${hdr}
& $GMX grompp -f nvt.mdp -c em.gro -r em.gro -p topol.top -o nvt.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { Write-Error "nvt grompp 校验失败"; exit 1 }
& $GMX mdrun -deffnm nvt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "NVT 恒温平衡完成!" -ForegroundColor Green
`;
      case "npt":
        return `# NPT 恒温恒压平衡脚本模板 (PowerShell)\n${hdr}
& $GMX grompp -f npt.mdp -c nvt.gro -r nvt.gro -t nvt.cpt -p topol.top -o npt.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { Write-Error "npt grompp 校验失败"; exit 1 }
& $GMX mdrun -deffnm npt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "NPT 恒压平衡完成!" -ForegroundColor Green
`;
      case "md":
        return `# 生产动力学 (Production MD) 脚本模板 (PowerShell)\n${hdr}
$env:GMX_CUDA_GRAPH = "1"
& $GMX grompp -f md.mdp -c npt.gro -t npt.cpt -p topol.top -o md.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { Write-Error "md grompp 校验失败"; exit 1 }
& $GMX mdrun -deffnm md -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "生产 MD 完成!" -ForegroundColor Green
`;
      case "full_md":
        return `# 完整 MD 流程脚本模板 (EM -> NVT -> NPT -> MD, PowerShell)\n${hdr}
$steps = @(
    @{name='EM';  mdp='em.mdp';  prev='protein_solv.gro'; cpt='';        out='em';  gpu_all=$false},
    @{name='NVT'; mdp='nvt.mdp'; prev='em.gro';           cpt='';        out='nvt'; gpu_all=$true},
    @{name='NPT'; mdp='npt.mdp'; prev='nvt.gro';          cpt='nvt.cpt'; out='npt'; gpu_all=$true},
    @{name='MD';  mdp='md.mdp';  prev='npt.gro';          cpt='npt.cpt'; out='md';  gpu_all=$true}
)
foreach ($s in $steps) {
    Write-Host "==== 运行 $($s.name) ====" -ForegroundColor Cyan
    if ($s.cpt -ne '' -and (Test-Path $s.cpt)) {
        & $GMX grompp -f $s.mdp -c $s.prev -r $s.prev -t $s.cpt -p topol.top -o "$($s.out).tpr" -maxwarn 0
    } elseif ($s.gpu_all) {
        & $GMX grompp -f $s.mdp -c $s.prev -r $s.prev -p topol.top -o "$($s.out).tpr" -maxwarn 0
    } else {
        & $GMX grompp -f $s.mdp -c $s.prev -p topol.top -o "$($s.out).tpr" -maxwarn 0
    }
    if ($LASTEXITCODE -ne 0) { Write-Error "$($s.name) grompp 失败"; exit 1 }
    if ($s.gpu_all) {
        & $GMX mdrun -deffnm $s.out -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
    } else {
        & $GMX mdrun -deffnm $s.out -v -nb gpu -pme cpu -bonded cpu -update cpu
    }
    if ($LASTEXITCODE -ne 0) { Write-Error "$($s.name) mdrun 失败"; exit 1 }
}
Write-Host "EM -> NVT -> NPT -> MD 全流程完成!" -ForegroundColor Green
`;
      case "rmsd":
        return `# 3 步标准 PBC 修复 + RMSD / RMSF 分析模板 (PowerShell)\n${hdr}
Write-Output "0" | & $GMX trjconv -s md.tpr -f md.xtc -o md_whole.xtc -pbc whole
Write-Output "0" | & $GMX trjconv -s md.tpr -f md_whole.xtc -o md_nojump.xtc -pbc nojump
Write-Output "1 0" | & $GMX trjconv -s md.tpr -f md_nojump.xtc -o md_center.xtc -center -pbc mol -ur compact
Write-Output "4 4" | & $GMX rms -s md.tpr -f md_center.xtc -o rmsd.xvg -tu ns
Write-Output "3" | & $GMX rmsf -s md.tpr -f md_center.xtc -o rmsf.xvg -res
Write-Host "RMSD / RMSF 计算完成!" -ForegroundColor Green
`;
      case "rdf":
        return `# 径向分布函数 (RDF + 配位数 CN) 分析模板 (PowerShell)\n${hdr}
& $GMX rdf -s md.tpr -f md.xtc -o rdf.xvg -cn rdf_cn.xvg -bin 0.005 -ref "group 1" -sel "group 1"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "RDF 与配位数积分曲线计算完成!" -ForegroundColor Green
`;
      case "hbond":
        return `# 氢键数量与距离分布 (H-Bond) 分析模板 (PowerShell)\n${hdr}
Write-Output "1 1" | & $GMX hbond -s md.tpr -f md.xtc -num hbond_num.xvg -dist hbond_dist.xvg
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "氢键统计完成!" -ForegroundColor Green
`;
      case "sasa":
        return `# 溶剂可及表面积 (SASA) 分析模板 (PowerShell)\n${hdr}
& $GMX sasa -s md.tpr -f md.xtc -o sasa_total.xvg -or sasa_res.xvg -surface "group 1"
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Host "SASA 计算完成!" -ForegroundColor Green
`;
      case "pca":
        return `# 主成分分析 (Covariance + PC1/PC2 Projection, PowerShell)\n${hdr}
Write-Output "4 4" | & $GMX covar -s md.tpr -f md.xtc -o eigenvalues.xvg -v eigenvectors.trr
if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
Write-Output "4 4" | & $GMX anaeig -s md.tpr -f md.xtc -v eigenvectors.trr -proj proj_pc12.xvg -2d 2dproj_pc12.xvg -first 1 -last 2
Write-Host "PCA 协方差矩阵与二维投影计算完成!" -ForegroundColor Green
`;
      case "clffcl_em_npt":
        return `# OPV ClFFCl 共混膜 EM-1 -> EM-2 -> NPT-1 -> NPT-2 模板 (PowerShell)\n${hdr}
& $GMX grompp -f ydw-em_01.mdp -c ydw-PM6-ClFFCl.pdb -p p4PM6-ClFFCl-mix.top -o ClFFCl_em1.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { exit 1 }
& $GMX mdrun -v -deffnm ClFFCl_em1 -pin on -nb gpu -pme cpu -bonded cpu -update cpu

& $GMX grompp -f ydw-em_02.mdp -c ClFFCl_em1.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_em2.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { exit 1 }
& $GMX mdrun -v -deffnm ClFFCl_em2 -pin on -nb gpu -pme cpu -bonded cpu -update cpu

& $GMX grompp -f ydw-npt_01.mdp -c ClFFCl_em2.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_npt1.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { exit 1 }
& $GMX mdrun -v -deffnm ClFFCl_npt1 -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu

& $GMX grompp -f ydw-npt_02.mdp -c ClFFCl_npt1.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_npt2.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { exit 1 }
& $GMX mdrun -v -deffnm ClFFCl_npt2 -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu
Write-Host "ClFFCl EM+NPT 平衡全部完成!" -ForegroundColor Green
`;
      case "clffcl_sa":
        return `# OPV ClFFCl 空间 Z 轴溶剂挥发成膜循环 (SA Evaporation, PowerShell)\n${hdr}
$inputGro = "ClFFCl_npt2.gro"
$topFile = "p4PM6-ClFFCl-mix.top"
$mdpFile = "ydw-npt-sa.mdp"
$prefix = "ClFFCl_sa"
$loops = 50
$deleteNum = 100

Copy-Item $inputGro "\${prefix}_work.gro" -Force
Copy-Item $topFile "\${prefix}_work.top" -Force

for ($i = 1; $i -le $loops; $i++) {
    Write-Host "==== SA 溶剂蒸发 第 $i/$loops 轮 ====" -ForegroundColor Cyan
    $newGro = "\${prefix}_new.gro"
    $newTop = "\${prefix}_new.top"
    gmx-studio-sa-delete --gro "\${prefix}_work.gro" --top "\${prefix}_work.top" --solvent CF --count $deleteNum --strategy z_top --out-gro $newGro --out-top $newTop
    if ($LASTEXITCODE -ne 0) { Write-Error "SA 第 $i 轮事务删溶剂失败"; exit 1 }
    Move-Item $newGro "\${prefix}_work.gro" -Force
    Move-Item $newTop "\${prefix}_work.top" -Force
    & $GMX grompp -f $mdpFile -c "\${prefix}_work.gro" -p "\${prefix}_work.top" -o "\${prefix}_$i.tpr" -maxwarn 0
    if ($LASTEXITCODE -ne 0) { Write-Error "SA 第 $i 轮 grompp 失败"; exit 1 }
    & $GMX mdrun -v -deffnm "\${prefix}_$i" -pin on -nb gpu -pme gpu -bonded gpu -update gpu
    if ($LASTEXITCODE -ne 0) { exit 1 }
    Copy-Item "\${prefix}_$i.gro" "\${prefix}_work.gro" -Force
}
Write-Host "SA 溶剂挥发成膜循环全部完成!" -ForegroundColor Green
`;
      case "clffcl_md1":
        return `# OPV ClFFCl 挥发后薄膜弛豫生产阶段 (ClFFCl MD-1, PowerShell)\n${hdr}
$env:GMX_CUDA_GRAPH = "1"
$inGro = "ClFFCl_sa_work.gro"
$inTop = "ClFFCl_sa_work.top"
& $GMX grompp -f ydw-md_01.mdp -c $inGro -p $inTop -o ClFFCl_md.tpr -maxwarn 0
if ($LASTEXITCODE -ne 0) { Write-Error "ClFFCl MD-1 grompp 失败"; exit 1 }
& $GMX mdrun -v -deffnm ClFFCl_md -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu
if ($LASTEXITCODE -ne 0) { exit 1 }
Write-Host "ClFFCl MD-1 成膜弛豫动力学完成!" -ForegroundColor Green
`;
      case "clffcl_evapdio":
      default:
        return `# OPV ClFFCl 添加剂抽除 + 热退火结晶模板 (evapDIO + TA, PowerShell)\n${hdr}
$inputGro = "ClFFCl_md.gro"
$inputTop = "ClFFCl_sa_work.top"
$prefix = "ClFFCl_evapDIO"

gmx-studio-sa-delete --gro $inputGro --top $inputTop --solvent DIO --strategy z_top --out-gro "\${prefix}_DA.gro" --out-top "\${prefix}.top"
if ($LASTEXITCODE -ne 0) { Write-Error "DIO 添加剂事务抽除失败"; exit 1 }

& $GMX grompp -f ydw-evapDIO.mdp -c "\${prefix}_DA.gro" -p "\${prefix}.top" -o "\${prefix}.tpr" -maxwarn 0
if ($LASTEXITCODE -ne 0) { exit 1 }
& $GMX mdrun -v -deffnm $prefix -pin on -nb gpu -pme gpu -bonded gpu -update gpu

& $GMX grompp -f ydw-ta.mdp -c "\${prefix}.gro" -p "\${prefix}.top" -o "\${prefix}_anneal.tpr" -maxwarn 0
if ($LASTEXITCODE -ne 0) { exit 1 }
& $GMX mdrun -v -deffnm "\${prefix}_anneal" -pin on -nb gpu -pme gpu -bonded gpu -update gpu
Write-Host "evapDIO + 热退火成膜全部完成!" -ForegroundColor Green
`;
    }
  }

  // Linux / WSL2 Bash scripts (all 14 genuine workflows)
  if (!isBat) {
    const shHdr = `#!/usr/bin/env bash\nset -euo pipefail\nGMX="${gmxBin}"\n`;
    switch (key) {
      case "em":
        return `${shHdr}# 能量最小化 (EM)
"\${GMX}" editconf -f protein.gro -o protein_box.gro -c -d 1.0 -bt cubic
"\${GMX}" solvate -cp protein_box.gro -o protein_solv.gro -p topol.top
"\${GMX}" grompp -f em.mdp -c protein_solv.gro -p topol.top -o em.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm em -v -nb gpu -pme cpu -bonded cpu -update cpu
echo "能量最小化 (em) 完成!"
`;
      case "nvt":
        return `${shHdr}# NVT 恒温预平衡
"\${GMX}" grompp -f nvt.mdp -c em.gro -r em.gro -p topol.top -o nvt.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm nvt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
echo "NVT 恒温平衡完成!"
`;
      case "npt":
        return `${shHdr}# NPT 恒温恒压平衡
"\${GMX}" grompp -f npt.mdp -c nvt.gro -r nvt.gro -t nvt.cpt -p topol.top -o npt.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm npt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
echo "NPT 恒压平衡完成!"
`;
      case "md":
        return `${shHdr}# 生产动力学 (Production MD)
export GMX_CUDA_GRAPH=1
"\${GMX}" grompp -f md.mdp -c npt.gro -t npt.cpt -p topol.top -o md.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm md -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
echo "生产 MD 完成!"
`;
      case "full_md":
        return `${shHdr}# 完整 MD 流程 (EM -> NVT -> NPT -> MD)
"\${GMX}" grompp -f em.mdp -c protein_solv.gro -p topol.top -o em.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm em -v -nb gpu -pme cpu -bonded cpu -update cpu

"\${GMX}" grompp -f nvt.mdp -c em.gro -r em.gro -p topol.top -o nvt.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm nvt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu

"\${GMX}" grompp -f npt.mdp -c nvt.gro -r nvt.gro -t nvt.cpt -p topol.top -o npt.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm npt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu

export GMX_CUDA_GRAPH=1
"\${GMX}" grompp -f md.mdp -c npt.gro -t npt.cpt -p topol.top -o md.tpr -maxwarn 0
"\${GMX}" mdrun -deffnm md -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu
echo "EM -> NVT -> NPT -> MD 全流程完成!"
`;
      case "rmsd":
        return `${shHdr}# 3 步标准 PBC 修复 + RMSD / RMSF 分析
printf "0\\n" | "\${GMX}" trjconv -s md.tpr -f md.xtc -o md_whole.xtc -pbc whole
printf "0\\n" | "\${GMX}" trjconv -s md.tpr -f md_whole.xtc -o md_nojump.xtc -pbc nojump
printf "1\\n0\\n" | "\${GMX}" trjconv -s md.tpr -f md_nojump.xtc -o md_center.xtc -center -pbc mol -ur compact
printf "4\\n4\\n" | "\${GMX}" rms -s md.tpr -f md_center.xtc -o rmsd.xvg -tu ns
printf "3\\n" | "\${GMX}" rmsf -s md.tpr -f md_center.xtc -o rmsf.xvg -res
echo "RMSD / RMSF 分析完成!"
`;
      case "rdf":
        return `${shHdr}# 径向分布函数 (RDF + 配位数积分 CN)
"\${GMX}" rdf -s md.tpr -f md.xtc -o rdf.xvg -cn rdf_cn.xvg -bin 0.005 -ref "group 1" -sel "group 1"
echo "RDF 计算完成!"
`;
      case "hbond":
        return `${shHdr}# 氢键数量与距离分布 (H-Bond)
printf "1\\n1\\n" | "\${GMX}" hbond -s md.tpr -f md.xtc -num hbond_num.xvg -dist hbond_dist.xvg
echo "氢键统计完成!"
`;
      case "sasa":
        return `${shHdr}# 溶剂可及表面积 (SASA)
"\${GMX}" sasa -s md.tpr -f md.xtc -o sasa_total.xvg -or sasa_res.xvg -surface "group 1"
echo "SASA 计算完成!"
`;
      case "pca":
        return `${shHdr}# 主成分分析 (Covariance + PC1/PC2)
printf "4\\n4\\n" | "\${GMX}" covar -s md.tpr -f md.xtc -o eigenvalues.xvg -v eigenvectors.trr
printf "4\\n4\\n" | "\${GMX}" anaeig -s md.tpr -f md.xtc -v eigenvectors.trr -proj proj_pc12.xvg -2d 2dproj_pc12.xvg -first 1 -last 2
echo "PCA 分析完成!"
`;
      case "clffcl_em_npt":
        return `${shHdr}# OPV ClFFCl 共混膜 EM-1 -> EM-2 -> NPT-1 -> NPT-2
"\${GMX}" grompp -f ydw-em_01.mdp -c ydw-PM6-ClFFCl.pdb -p p4PM6-ClFFCl-mix.top -o ClFFCl_em1.tpr -maxwarn 0
"\${GMX}" mdrun -v -deffnm ClFFCl_em1 -pin on -nb gpu -pme cpu -bonded cpu -update cpu
"\${GMX}" grompp -f ydw-em_02.mdp -c ClFFCl_em1.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_em2.tpr -maxwarn 0
"\${GMX}" mdrun -v -deffnm ClFFCl_em2 -pin on -nb gpu -pme cpu -bonded cpu -update cpu
"\${GMX}" grompp -f ydw-npt_01.mdp -c ClFFCl_em2.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_npt1.tpr -maxwarn 0
"\${GMX}" mdrun -v -deffnm ClFFCl_npt1 -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu
"\${GMX}" grompp -f ydw-npt_02.mdp -c ClFFCl_npt1.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_npt2.tpr -maxwarn 0
"\${GMX}" mdrun -v -deffnm ClFFCl_npt2 -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu
echo "ClFFCl EM+NPT 完成!"
`;
      case "clffcl_sa":
        return `${shHdr}# OPV ClFFCl 空间 Z 轴溶剂挥发循环 (SA Evaporation)
PREFIX="ClFFCl_sa"
cp ClFFCl_npt2.gro "\${PREFIX}_work.gro"
cp p4PM6-ClFFCl-mix.top "\${PREFIX}_work.top"
for i in $(seq 1 50); do
  echo "==== SA 溶剂蒸发 第 \${i}/50 轮 ===="
  gmx-studio-sa-delete --gro "\${PREFIX}_work.gro" --top "\${PREFIX}_work.top" --solvent CF --count 100 --strategy z_top --out-gro "\${PREFIX}_new.gro" --out-top "\${PREFIX}_new.top"
  mv "\${PREFIX}_new.gro" "\${PREFIX}_work.gro"
  mv "\${PREFIX}_new.top" "\${PREFIX}_work.top"
  "\${GMX}" grompp -f ydw-npt-sa.mdp -c "\${PREFIX}_work.gro" -p "\${PREFIX}_work.top" -o "\${PREFIX}_\${i}.tpr" -maxwarn 0
  "\${GMX}" mdrun -v -deffnm "\${PREFIX}_\${i}" -pin on -nb gpu -pme gpu -bonded gpu -update gpu
  cp "\${PREFIX}_\${i}.gro" "\${PREFIX}_work.gro"
done
echo "SA 溶剂蒸发完成!"
`;
      case "clffcl_md1":
        return `${shHdr}# OPV ClFFCl 成膜后生产弛豫 (ClFFCl MD-1)
export GMX_CUDA_GRAPH=1
"\${GMX}" grompp -f ydw-md_01.mdp -c ClFFCl_sa_work.gro -p ClFFCl_sa_work.top -o ClFFCl_md.tpr -maxwarn 0
"\${GMX}" mdrun -v -deffnm ClFFCl_md -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu
echo "ClFFCl MD-1 完成!"
`;
      case "clffcl_evapdio":
      default:
        return `${shHdr}# OPV ClFFCl 抽除 DIO 添加剂 + 热退火结晶
PREFIX="ClFFCl_evapDIO"
gmx-studio-sa-delete --gro ClFFCl_md.gro --top ClFFCl_sa_work.top --solvent DIO --strategy z_top --out-gro "\${PREFIX}_DA.gro" --out-top "\${PREFIX}.top"
"\${GMX}" grompp -f ydw-evapDIO.mdp -c "\${PREFIX}_DA.gro" -p "\${PREFIX}.top" -o "\${PREFIX}.tpr" -maxwarn 0
"\${GMX}" mdrun -v -deffnm "\${PREFIX}" -pin on -nb gpu -pme gpu -bonded gpu -update gpu
"\${GMX}" grompp -f ydw-ta.mdp -c "\${PREFIX}.gro" -p "\${PREFIX}.top" -o "\${PREFIX}_anneal.tpr" -maxwarn 0
"\${GMX}" mdrun -v -deffnm "\${PREFIX}_anneal" -pin on -nb gpu -pme gpu -bonded gpu -update gpu
echo "evapDIO + 热退火完成!"
`;
    }
  }

  // Windows Batch (.bat) scripts (all 14 genuine workflows)
  const batHdr = `@echo off\nsetlocal EnableDelayedExpansion\nset "GMX=${gmxBin}"\n`;
  switch (key) {
    case "em":
      return `${batHdr}echo ==== 运行能量最小化 (EM) ====
"%GMX%" editconf -f protein.gro -o protein_box.gro -c -d 1.0 -bt cubic || exit /b 1
"%GMX%" solvate -cp protein_box.gro -o protein_solv.gro -p topol.top || exit /b 1
"%GMX%" grompp -f em.mdp -c protein_solv.gro -p topol.top -o em.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm em -v -nb gpu -pme cpu -bonded cpu -update cpu || exit /b 1
echo 能量最小化完成!
`;
    case "nvt":
      return `${batHdr}"%GMX%" grompp -f nvt.mdp -c em.gro -r em.gro -p topol.top -o nvt.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm nvt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
echo NVT 平衡完成!
`;
    case "npt":
      return `${batHdr}"%GMX%" grompp -f npt.mdp -c nvt.gro -r nvt.gro -t nvt.cpt -p topol.top -o npt.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm npt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
echo NPT 平衡完成!
`;
    case "md":
      return `${batHdr}set "GMX_CUDA_GRAPH=1"
"%GMX%" grompp -f md.mdp -c npt.gro -t npt.cpt -p topol.top -o md.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm md -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
echo 生产 MD 完成!
`;
    case "full_md":
      return `${batHdr}"%GMX%" grompp -f em.mdp -c protein_solv.gro -p topol.top -o em.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm em -v -nb gpu -pme cpu -bonded cpu -update cpu || exit /b 1
"%GMX%" grompp -f nvt.mdp -c em.gro -r em.gro -p topol.top -o nvt.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm nvt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
"%GMX%" grompp -f npt.mdp -c nvt.gro -r nvt.gro -t nvt.cpt -p topol.top -o npt.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm npt -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
set "GMX_CUDA_GRAPH=1"
"%GMX%" grompp -f md.mdp -c npt.gro -t npt.cpt -p topol.top -o md.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -deffnm md -v -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
echo EM -^> NVT -^> NPT -^> MD 全流程完成!
`;
    case "rmsd":
      return `${batHdr}echo 0 | "%GMX%" trjconv -s md.tpr -f md.xtc -o md_whole.xtc -pbc whole || exit /b 1
echo 0 | "%GMX%" trjconv -s md.tpr -f md_whole.xtc -o md_nojump.xtc -pbc nojump || exit /b 1
(echo 1 & echo 0) | "%GMX%" trjconv -s md.tpr -f md_nojump.xtc -o md_center.xtc -center -pbc mol -ur compact || exit /b 1
(echo 4 & echo 4) | "%GMX%" rms -s md.tpr -f md_center.xtc -o rmsd.xvg -tu ns || exit /b 1
echo 3 | "%GMX%" rmsf -s md.tpr -f md_center.xtc -o rmsf.xvg -res || exit /b 1
echo RMSD / RMSF 分析完成!
`;
    case "rdf":
      return `${batHdr}"%GMX%" rdf -s md.tpr -f md.xtc -o rdf.xvg -cn rdf_cn.xvg -bin 0.005 -ref "group 1" -sel "group 1" || exit /b 1
echo RDF 计算完成!
`;
    case "hbond":
      return `${batHdr}(echo 1 & echo 1) | "%GMX%" hbond -s md.tpr -f md.xtc -num hbond_num.xvg -dist hbond_dist.xvg || exit /b 1
echo 氢键分析完成!
`;
    case "sasa":
      return `${batHdr}"%GMX%" sasa -s md.tpr -f md.xtc -o sasa_total.xvg -or sasa_res.xvg -surface "group 1" || exit /b 1
echo SASA 计算完成!
`;
    case "pca":
      return `${batHdr}(echo 4 & echo 4) | "%GMX%" covar -s md.tpr -f md.xtc -o eigenvalues.xvg -v eigenvectors.trr || exit /b 1
(echo 4 & echo 4) | "%GMX%" anaeig -s md.tpr -f md.xtc -v eigenvectors.trr -proj proj_pc12.xvg -2d 2dproj_pc12.xvg -first 1 -last 2 || exit /b 1
echo PCA 分析完成!
`;
    case "clffcl_em_npt":
      return `${batHdr}"%GMX%" grompp -f ydw-em_01.mdp -c ydw-PM6-ClFFCl.pdb -p p4PM6-ClFFCl-mix.top -o ClFFCl_em1.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -v -deffnm ClFFCl_em1 -pin on -nb gpu -pme cpu -bonded cpu -update cpu || exit /b 1
"%GMX%" grompp -f ydw-em_02.mdp -c ClFFCl_em1.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_em2.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -v -deffnm ClFFCl_em2 -pin on -nb gpu -pme cpu -bonded cpu -update cpu || exit /b 1
"%GMX%" grompp -f ydw-npt_01.mdp -c ClFFCl_em2.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_npt1.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -v -deffnm ClFFCl_npt1 -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
"%GMX%" grompp -f ydw-npt_02.mdp -c ClFFCl_npt1.gro -p p4PM6-ClFFCl-mix.top -o ClFFCl_npt2.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -v -deffnm ClFFCl_npt2 -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
echo ClFFCl EM+NPT 完成!
`;
    case "clffcl_sa":
      return `${batHdr}copy /Y ClFFCl_npt2.gro ClFFCl_sa_work.gro >nul || exit /b 1
copy /Y p4PM6-ClFFCl-mix.top ClFFCl_sa_work.top >nul || exit /b 1
for /L %%i in (1,1,50) do (
  echo ==== SA 溶剂蒸发 第 %%i/50 轮 ====
  gmx-studio-sa-delete --gro ClFFCl_sa_work.gro --top ClFFCl_sa_work.top --solvent CF --count 100 --strategy z_top --out-gro ClFFCl_sa_new.gro --out-top ClFFCl_sa_new.top || exit /b 1
  move /Y ClFFCl_sa_new.gro ClFFCl_sa_work.gro >nul
  move /Y ClFFCl_sa_new.top ClFFCl_sa_work.top >nul
  "%GMX%" grompp -f ydw-npt-sa.mdp -c ClFFCl_sa_work.gro -p ClFFCl_sa_work.top -o ClFFCl_sa_%%i.tpr -maxwarn 0 || exit /b 1
  "%GMX%" mdrun -v -deffnm ClFFCl_sa_%%i -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
  copy /Y ClFFCl_sa_%%i.gro ClFFCl_sa_work.gro >nul
)
echo SA 溶剂蒸发完成!
`;
    case "clffcl_md1":
      return `${batHdr}set "GMX_CUDA_GRAPH=1"
"%GMX%" grompp -f ydw-md_01.mdp -c ClFFCl_sa_work.gro -p ClFFCl_sa_work.top -o ClFFCl_md.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -v -deffnm ClFFCl_md -pin on -gpu_id 0 -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
echo ClFFCl MD-1 完成!
`;
    case "clffcl_evapdio":
    default:
      return `${batHdr}gmx-studio-sa-delete --gro ClFFCl_md.gro --top ClFFCl_sa_work.top --solvent DIO --strategy z_top --out-gro ClFFCl_evapDIO_DA.gro --out-top ClFFCl_evapDIO.top || exit /b 1
"%GMX%" grompp -f ydw-evapDIO.mdp -c ClFFCl_evapDIO_DA.gro -p ClFFCl_evapDIO.top -o ClFFCl_evapDIO.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -v -deffnm ClFFCl_evapDIO -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
"%GMX%" grompp -f ydw-ta.mdp -c ClFFCl_evapDIO.gro -p ClFFCl_evapDIO.top -o ClFFCl_evapDIO_anneal.tpr -maxwarn 0 || exit /b 1
"%GMX%" mdrun -v -deffnm ClFFCl_evapDIO_anneal -pin on -nb gpu -pme gpu -bonded gpu -update gpu || exit /b 1
echo evapDIO + 热退火完成!
`;
  }
}
