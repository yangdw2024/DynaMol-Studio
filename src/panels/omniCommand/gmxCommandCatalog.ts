export interface GmxCommandInfo {
  name: string;
  category: string;
  brief: string;
  sampleArgs: string;
}

export const OFFICIAL_GROMACS_COMMANDS: GmxCommandInfo[] = [
  // 1. 结构与拓扑准备
  { name: "pdb2gmx", category: "拓扑与结构准备", brief: "将原始 PDB 转换为力场拓扑文件 (.top) 与坐标 (.gro)", sampleArgs: "-f protein.pdb -o processed.gro -p topol.top -i posre.itp -ff amber99sb-ildn -water tip3p -ignh" },
  { name: "editconf", category: "拓扑与结构准备", brief: "定义或修改模拟盒子尺寸、形状几何，进行平移或居中", sampleArgs: "-f processed.gro -o newbox.gro -bt cubic -d 1.0 -c" },
  { name: "solvate", category: "拓扑与结构准备", brief: "向模拟盒子中填充水分子或有机溶剂并同步更新拓扑", sampleArgs: "-cp newbox.gro -cs spc216.gro -o solv.gro -p topol.top" },
  { name: "genion", category: "拓扑与结构准备", brief: "向溶剂化体系添加阴阳抗衡离子以达到目标盐浓度或中和净电荷", sampleArgs: "-s ions.tpr -o ions.gro -p topol.top -pname NA -nname CL -conc 0.15 -neutral" },
  { name: "insert-molecules", category: "拓扑与结构准备", brief: "在现有模拟盒子的空隙中插入指定数量的客体小分子/配体", sampleArgs: "-f box.gro -ci ligand.gro -nmol 20 -o inserted.gro" },
  { name: "genconf", category: "拓扑与结构准备", brief: "沿晶轴方向按阵列复制单元晶胞构建超晶胞结构", sampleArgs: "-f unit.gro -o supercell.gro -nbox 2 2 2" },
  { name: "genrestr", category: "拓扑与结构准备", brief: "为指定索引组生成位置限制或距离限制参数文件 (.itp)", sampleArgs: "-f em.gro -o posre_lig.itp -fc 1000 1000 1000" },
  { name: "make_ndx", category: "拓扑与结构准备", brief: "交互式构建自定义原子、残基与分子索引组 (.ndx)", sampleArgs: "-f em.gro -o index.ndx" },
  { name: "select", category: "拓扑与结构准备", brief: "基于几何位置、残基范围或动态语法计算并导出索引选区", sampleArgs: "-s md.tpr -on sel.ndx -select 'resname SOL and z > 3.0'" },
  { name: "x2top", category: "拓扑与结构准备", brief: "根据原子几何坐标和键长截断生成原始拓扑模板", sampleArgs: "-f mol.gro -o out.top -ff oplsaa" },

  // 2. 预处理与模拟计算引擎
  { name: "grompp", category: "模拟计算引擎", brief: "预处理打包 MDP 参数、GRO 结构与 TOP 拓扑生成运行文件 (.tpr)", sampleArgs: "-f em.mdp -c ions.gro -p topol.top -o em.tpr -maxwarn 0" },
  { name: "mdrun", category: "模拟计算引擎", brief: "执行分子动力学模拟、能量最小化或重启动任务", sampleArgs: "-v -s md.tpr -deffnm md -ntmpi 1 -ntomp 8 -nb gpu -pme gpu" },
  { name: "convert-tpr", category: "模拟计算引擎", brief: "延长模拟时间步数、修改运行参数或生成子体系 TPR", sampleArgs: "-s md.tpr -extend 10000 -o md_extended.tpr" },
  { name: "tune_pme", category: "模拟计算引擎", brief: "测试并优化 PME 并行进程分配以达到最高计算吞吐", sampleArgs: "-s md.tpr -launch" },
  { name: "check", category: "模拟计算引擎", brief: "检查结构、轨迹或能量文件的完整性与头文件信息", sampleArgs: "-f md.xtc" },
  { name: "dump", category: "模拟计算引擎", brief: "将 TPR、XTC 或 EDR 二进制底层记录反编译为可读文本", sampleArgs: "-s em.tpr" },
  { name: "nonbonded-benchmark", category: "模拟计算引擎", brief: "对非键相互作用内核硬件性能进行基准测试", sampleArgs: "-s benchmark.tpr" },

  // 3. 轨迹与周期性边界预处理
  { name: "trjconv", category: "轨迹与周期性边界", brief: "修复周期性边界 (PBC)、去除跳跃、提取子集与重采样", sampleArgs: "-s md.tpr -f md.xtc -o md_center.xtc -center -pbc mol -ur compact" },
  { name: "trjcat", category: "轨迹与周期性边界", brief: "按时间顺序拼接合并多个连续的分段轨迹文件", sampleArgs: "-f part1.xtc part2.xtc -o combined.xtc" },
  { name: "convert-trj", category: "轨迹与周期性边界", brief: "在不同轨迹格式间转换（TRR, XTC, TNG, PDB）", sampleArgs: "-f traj.trr -o traj.xtc" },
  { name: "trjorder", category: "轨迹与周期性边界", brief: "按分子与特定参考组的距离对轨迹中的分子进行重排序", sampleArgs: "-s md.tpr -f md.xtc -o ordered.xtc" },
  { name: "extract-cluster", category: "轨迹与周期性边界", brief: "从聚类分析结果中提取代表性构象轨迹帧", sampleArgs: "-f md.xtc -s md.tpr -clusters cluster.ndx" },
  { name: "filter", category: "轨迹与周期性边界", brief: "对轨迹进行低通滤波平滑以消除高频热震荡用于动画制作", sampleArgs: "-s md.tpr -f md.xtc -ol filtered.xtc -fit" },
  { name: "eneconv", category: "轨迹与周期性边界", brief: "拼接合并或转换多个能量输出文件 (.edr)", sampleArgs: "-f part1.edr part2.edr -o combined.edr" },

  // 4. 结构与构象统计分析
  { name: "rms", category: "结构与构象分析", brief: "计算骨架或重原子的均方根偏差 (RMSD) 及其二维矩阵", sampleArgs: "-s em.tpr -f md.xtc -o rmsd.xvg" },
  { name: "rmsf", category: "结构与构象分析", brief: "计算各个残基或原子的均方根波动 (RMSF/B-Factor)", sampleArgs: "-s em.tpr -f md.xtc -o rmsf.xvg -res" },
  { name: "gyrate", category: "结构与构象分析", brief: "计算分子的回转半径 (Rg) 及其沿 X/Y/Z 主惯性轴分量", sampleArgs: "-s md.tpr -f md.xtc -o gyrate.xvg" },
  { name: "confrms", category: "结构与构象分析", brief: "将两个三维结构最佳刚体重叠并计算静态 RMSD", sampleArgs: "-f1 struct1.gro -f2 struct2.gro -o fit.pdb" },
  { name: "cluster", category: "结构与构象分析", brief: "对轨迹构象按 RMSD 相似度进行聚类分析（如 gromos 算法）", sampleArgs: "-s md.tpr -f md.xtc -cl cluster.pdb -cutoff 0.2 -method gromos" },
  { name: "dssp", category: "结构与构象分析", brief: "使用 DSSP 算法计算蛋白质随时间演化的二级结构含量", sampleArgs: "-s md.tpr -f md.xtc -o dssp.xvg -sc scount.xvg" },
  { name: "rama", category: "结构与构象分析", brief: "绘制蛋白质主链二面角拉氏图 (Ramachandran Plot)", sampleArgs: "-s md.tpr -f md.xtc -o rama.xvg" },
  { name: "chi", category: "结构与构象分析", brief: "计算氨基酸侧链二面角 chi1/chi2 分布与异构体状态", sampleArgs: "-s md.tpr -f md.xtc -o dih.xvg" },
  { name: "helix", category: "结构与构象分析", brief: "分析 α 螺旋的螺距、螺旋半径与主轴倾角", sampleArgs: "-s md.tpr -f md.xtc -o helix.xvg" },
  { name: "helixorient", category: "结构与构象分析", brief: "计算螺旋内部各残基的局域指向与弯曲取向", sampleArgs: "-s md.tpr -f md.xtc -o orient.xvg" },
  { name: "polystat", category: "结构与构象分析", brief: "计算聚合物分子的链端距、持续长度与静态结构因子", sampleArgs: "-s md.tpr -f md.xtc -o polystat.xvg" },
  { name: "bundle", category: "结构与构象分析", brief: "分析多螺旋束的主轴夹角、交叉间距与相对扭角", sampleArgs: "-s md.tpr -f md.xtc -oa bundle.xvg" },
  { name: "principal", category: "结构与构象分析", brief: "计算选区分子随时间演化的主惯性轴与转动惯量", sampleArgs: "-s md.tpr -f md.xtc -a prin.xvg" },
  { name: "mdmat", category: "结构与构象分析", brief: "计算残基间最小距离接触矩阵图 (Contact Map)", sampleArgs: "-s md.tpr -f md.xtc -mean contact_mean.xpm" },

  // 5. 距离、相互作用与自由能
  { name: "distance", category: "相互作用与自由能", brief: "计算两个或多个原子组随时间演化的质心距离或几何间距", sampleArgs: "-s md.tpr -f md.xtc -oall dist.xvg -select 'com of group 1 plus com of group 2'" },
  { name: "pairdist", category: "相互作用与自由能", brief: "计算两个几何选区之间所有原子对的距离分布", sampleArgs: "-s md.tpr -f md.xtc -o pair.xvg" },
  { name: "mindist", category: "相互作用与自由能", brief: "计算两个分子组之间的最近原子间距及接触原子数目", sampleArgs: "-s md.tpr -f md.xtc -od mindist.xvg -on numcontact.xvg" },
  { name: "hbond", category: "相互作用与自由能", brief: "统计供体-受体氢键数量、几何分布与存在寿命", sampleArgs: "-s md.tpr -f md.xtc -num hb_num.xvg -dist hb_dist.xvg" },
  { name: "saltbr", category: "相互作用与自由能", brief: "计算带相反电荷氨基酸残基之间的盐桥网络与寿命", sampleArgs: "-s md.tpr -f md.xtc -t 0.35" },
  { name: "sasa", category: "相互作用与自由能", brief: "基于球形探针滚动算法计算溶剂可及表面积 (SASA)", sampleArgs: "-s md.tpr -f md.xtc -o sasa.xvg -or res_sasa.xvg" },
  { name: "bar", category: "相互作用与自由能", brief: "利用 Bennett 接受比算法从自由能微扰模拟中估算自由能差", sampleArgs: "-f lambda*.edr -o bar.xvg" },
  { name: "wham", category: "相互作用与自由能", brief: "对伞样采样 (Umbrella Sampling) 模拟进行加权直方图分析生成 PMF", sampleArgs: "-ix pullx_files.dat -it tpr_files.dat -o profile.xvg -hist histo.xvg" },
  { name: "lie", category: "相互作用与自由能", brief: "利用线性相互作用能 (LIE) 近似计算受体-配体结合自由能", sampleArgs: "-f lie.edr -Elj -Eel" },
  { name: "awh", category: "相互作用与自由能", brief: "提取加速权重直方图 (AWH) 增强采样自由能分布数据", sampleArgs: "-s awh.tpr -f awh.edr -o awh.xvg" },

  // 6. 动力学、热力学与输运性质
  { name: "energy", category: "动力学与热力学", brief: "提取 EDR 能量文件中的势能、动能、温度、压力并计算平均值", sampleArgs: "-f md.edr -o energy.xvg" },
  { name: "msd", category: "动力学与热力学", brief: "计算均方位移 (MSD) 并基于爱因斯坦关系拟合自扩散系数 D", sampleArgs: "-s md.tpr -f md.xtc -o msd.xvg" },
  { name: "rdf", category: "动力学与热力学", brief: "计算原子对之间的径向分布函数 (Radial Distribution Function)", sampleArgs: "-s md.tpr -f md.xtc -o rdf.xvg" },
  { name: "density", category: "动力学与热力学", brief: "沿特定晶轴 (X/Y/Z) 计算体系的数密度、质量密度或电荷密度分布", sampleArgs: "-s md.tpr -f md.xtc -o density.xvg -d Z" },
  { name: "densmap", category: "动力学与热力学", brief: "计算二维平面或轴向-径向二维密度分布热图", sampleArgs: "-s md.tpr -f md.xtc -o densmap.xpm" },
  { name: "densorder", category: "动力学与热力学", brief: "计算双分子层界面流动性与表面起伏波动参数", sampleArgs: "-s md.tpr -f md.xtc -order order.xvg" },
  { name: "dipoles", category: "动力学与热力学", brief: "计算总偶极矩波动与介电常数常数", sampleArgs: "-s md.tpr -f md.xtc -o dipoles.xvg -eps dielectric.xvg" },
  { name: "current", category: "动力学与热力学", brief: "计算离子电流自相关函数与频率相关的介电谱", sampleArgs: "-s md.tpr -f md.xtc -o current.xvg" },
  { name: "dielectric", category: "动力学与热力学", brief: "由偶极自相关函数计算频率依赖的复介电常数", sampleArgs: "-f dip.xvg -o freq_eps.xvg" },
  { name: "dos", category: "动力学与热力学", brief: "由速度自相关函数计算声子态密度 (Density of States) 与热容", sampleArgs: "-s md.tpr -f md.trr -dos dos.xvg" },
  { name: "velacc", category: "动力学与热力学", brief: "计算原子的速度自相关函数 (VACF)", sampleArgs: "-s md.tpr -f md.trr -o vacf.xvg" },
  { name: "rotacf", category: "动力学与热力学", brief: "计算分子转动自相关函数以评估转动弛豫时间", sampleArgs: "-s md.tpr -f md.xtc -o rotacf.xvg" },
  { name: "tcaf", category: "动力学与热力学", brief: "计算横向电流自相关函数以估算流体剪切粘度 (Viscosity)", sampleArgs: "-f md.trr -s md.tpr -o tcaf.xvg" },
  { name: "order", category: "动力学与热力学", brief: "计算脂双层烃链碳原子的重氢序参量 (Scd)", sampleArgs: "-s md.tpr -f md.xtc -o order.xvg" },
  { name: "spatial", category: "动力学与热力学", brief: "计算溶质周围溶剂的三维空间分布函数 (SDF)", sampleArgs: "-s md.tpr -f md.xtc -nab 60" },

  // 7. 特殊动力学、主成分与模式
  { name: "covar", category: "模式与主成分分析", brief: "计算原子坐标协方差矩阵并对角化提取本征向量 (PCA)", sampleArgs: "-s md.tpr -f md.xtc -o eigenvalues.xvg -v eigenvectors.trr" },
  { name: "anaeig", category: "模式与主成分分析", brief: "将轨迹投影到本征向量上分析大尺度协同运动构象", sampleArgs: "-v eigenvectors.trr -s md.tpr -f md.xtc -proj proj.xvg" },
  { name: "nmeig", category: "模式与主成分分析", brief: "对 Hessian 矩阵对角化进行正则模式分析 (Normal Mode Analysis)", sampleArgs: "-s em.tpr -v nmeig.trr" },
  { name: "nmens", category: "模式与主成分分析", brief: "根据正则模式热涨落生成热系综构象集合", sampleArgs: "-v nmeig.trr -s em.tpr -o ensemble.pdb" },
  { name: "make_edi", category: "模式与主成分分析", brief: "为本征动力学 (Essential Dynamics) 采样生成输入文件", sampleArgs: "-f md.xtc -s md.tpr -o sam.edi" },
  { name: "sham", category: "模式与主成分分析", brief: "根据二维主成分直方图构建自由能景观图 (Free Energy Landscape)", sampleArgs: "-f 2dproj.xvg -ls fel.xpm" },
];
