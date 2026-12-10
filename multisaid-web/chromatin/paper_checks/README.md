# ChIP/CUT 原文抽查

本轮从 45 项研究中选取 3 个独立 GSE，分别覆盖 ChIP-seq、CUT&Tag 和 CUT&RUN。每项研究匹配论文中的实验材料、靶标、文库和基因座，检查局部信号的位置或方向。三个案例均来自已收录的真实数据。下表中 CPM 是窗口内每个碱基的信号均值；所列窗口均有完整信号覆盖。

| 研究及图版 | 本次复核的观测 | 结果及适用范围 |
|---|---|---|
| GSE111009，图 3A，人皮肤成纤维细胞 ChIP-seq | 原文描述 GDNF 启动子有 H3K4me2、H3K4me3 和 H3K27ac 富集。归档中 DMSO 组的三个修饰分别有 2、8、4 个 peak 与窗口重叠，Nutlin-3A 组分别有 3、7、2 个。 | 两组均在该启动子检出了原图所列三种修饰。核查只覆盖成纤维细胞一侧；原图的 MCF10A 对比、绝对峰高及显著性未复现。[图 3A](https://pmc.ncbi.nlm.nih.gov/articles/PMC6615668/#F3) |
| GSE212824，图 6D、6E，小鼠毛母质细胞 CUT&Tag | Krt28 启动子 WT 与 Tet2/3 双敲的 H3K27ac 分别为 0.276 和 0.038 CPM，对应 1 和 0 个 peak。Krt14 两组均检出 peak。 | Krt28 的局部强弱方向与图 6D 一致。Krt14 可复现定位；峰顶与窗口均值的排序不同。每组仅 1 个收录文库，原图使用 FPKM。[原文图 6](https://pmc.ncbi.nlm.nih.gov/articles/PMC9833667/figure/F6/) · [独立核查记录](GSE212824.md) |
| GSE226425，图 7C、7D，人 CD49f-high 表皮基底细胞 CUT&RUN | 原文报告 HS 的 S100A 基因簇出现增强的调控信号。本次查看 S100A8 启动子附近的 H3K27ac，两个健康文库为 0.091、0.060 CPM，三个 HS 文库为 0.816、0.650、0.484 CPM。 | 三个 HS 文库的信号都高于两个健康文库，局部方向与原文一致。窗口取自 RefSeq 的启动子，是该基因座上的核查；并未重新定位 E3、推断染色质环或重做差异检验。[图 7C、7D](https://pmc.ncbi.nlm.nih.gov/articles/PMC10710069/#fig07) |

## 如何复查

两个人类研究使用 GRCh38 的 RefSeq Curated 转录本 NM_000514.4 和 NM_002964.5。两者均在负链，本次分别围绕转录本末端边界查询 3 kb。GDNF 使用 `chr5:37838541-37841541`，S100A8 使用 `chr1:153389573-153392573`，均为零起点、右端不含的区间。查询覆盖上述实验条件下收录的全部相应文库。轨道读数来自版本化 CPM bigWig 的原始分辨率数据；peak 来自该实验归档的最终 peak 集。[GRCh38 参考注释](https://hgdownload.soe.ucsc.edu/goldenPath/hg38/database/ncbiRefSeqCurated.txt.gz) · [版本化数据清单](https://skin-multisaid.com/data/20261125-chromatin-v1/release-manifest.json)

运行本地网页后，使用安装了 Playwright 的 Node 环境执行 `node check_human_loci.cjs http://127.0.0.1:8791`。输出包括每个 GSM、实验 ID、完整 peak 坐标、覆盖碱基数及均值。小鼠核查通过 `check_GSE212824.py` 在归档上读取原始 bigWig 和 peak 文件。[人类文库逐条结果](human-loci.json) · [小鼠逐条结果](GSE212824.json)

这三项抽查仅支持以上列明的局部观测。其余实验继续保留各自的 QC 和原有使用范围。
