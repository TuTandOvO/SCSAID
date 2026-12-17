# MultiSAID 表观组元数据整理报告

2026-12-17 · 基线 `01f30cd18f1d57e0b341db67b9d3e3944fe87759` · ATAC V8 与 Histone ChIP/CUT v1.0.0

**390 条浏览记录中，Condition 全部有实验语境，Tissue 有 388 条可确认。** 这里的 Condition 可以表示发育期、干预、供体状态或细胞状态。没有诊断证据时，独立的 Disease status 仍为空。标为 HOLD 的数据保持原状。本次结果用于元数据展示与核对。

## 统计口径

使用官网完整分页、每条详情和归档目录确定分母。ATAC 共 14 个研究、66 个矩阵。ChIP/CUT 共 45 个研究、324 个实验、349 个 GSM，包括 305 个单文库实验、13 个双文库实验和 6 个三文库实验。实验和文库两种统计不能相加。ATAC 历史输入清单中的 7 个额外对象不属于 V8 公开目录。

| 浏览或样本层级 | Condition 缺失，修改前 → 后 | Tissue 缺失，修改前 → 后 |
|---|---:|---:|
| ATAC 矩阵 66 | 30 (45.45%) → 0 | 10 (15.15%) → 0 |
| Histone 实验 324 | 107 (33.02%) → 0 | 183 (56.48%) → 2 (0.62%) |
| Histone 文库 349 | 120 (34.38%) → 0 | 190 (54.44%) → 2 (0.57%) |

[全部字段的前后计数与比例](completeness.tsv)以旧版独立展示字段为基准。旧页面把 14 个 GSE312129 配对样本的条件放在 `atac-sources.js`，已算入修改前的有效值。Disease、Treatment、Genotype、Stage、Site、Composition 在旧目录没有独立列，因此基线显示为 100% 未单列。原始 Characteristics 可能早已包含这些信息。

| 修改后仍缺失的独立字段 | ATAC 矩阵 | Histone 实验 | Histone 文库 |
|---|---:|---:|---:|
| Disease status | 26 | 253 | 278 |
| Treatment | 34 | 194 | 215 |
| Genotype | 56 | 149 | 170 |
| Developmental stage | 52 | 175 | 195 |
| Anatomical site | 18 | 129 | 142 |
| Composition | 25 | 295 | 320 |
| Assay / Sample identity | 0 / 0 | 0 / 0 | 0 / 0 |
| 可独立确认的组蛋白标记 | 不适用 | 5 | 5 |

## 字段追溯和证据来源

[逐数据集、GSE、GSM 和字段的审计表](field-audit.tsv)有 4,499 行，覆盖 66 个矩阵的 10 项和 349 个文库的 11 项。用 `dataset`、`study`、`gsm` 定位，按 `action` 选择新增、修订、暂缓或未改动。表中保留原显示值、标准化值、原字段或证据定位、来源链接、分类、状态。复合标签可能同时使用多个字段，每个输出字段只计一次。论文参与生成的复合标签归在论文列。metadata-supported 表示支持该注释，不能用作分析结果通过验证的凭据。

| 原来为空的字段 | 原特征键未识别 1 | 其他现有字段映射 2 | 样本标题、来源、设计或论文 3 | 信息不足或冲突 4 |
|---|---:|---:|---:|---:|
| ATAC | 39 | 66 | 120 | 211 |
| Histone 文库 | 297 | 453 | 332 | 1,322 |

共补入 **1,307** 个字段。其中 1,245 个来自既有 HPC 数据与历史 GEO 缓存，ATAC 为 203 个，Histone 为 1,042 个。原论文及补充材料另支持 62 个字段，分别为 22 和 40 个。新查 GEO 或 BioSample 单独新增 0 个，重复核实不重复计数。原有非空字段另有 ATAC 51 个和 Histone 359 个规范化修订。5 个标记因证据冲突由可见归档标签改为独立确认值空缺。

* ATAC 核对 manifest、历史 input、供体表、物种、H5AD 中的 sample_id 或 sample、obs 和 uns 键、现有 22 条 library 索引。processing/stage 是处理阶段。校验 83 份已有的 GSM SOFT，含两份仅用于核对的 RNA 伴随记录。原始对象和来源摘要保留在原发布目录。
* Histone 核对实验 ID、GSE、GSM 顺序、分组、重复数、物种、方法和原目标。逐个对照 349 条 SOFT 的标题、来源、物种和 Characteristics，113 条有 growth protocol。每个文库独立提取，实验筛选项从其成员汇总。重复编号未提交时保留缺失。
* 取材部位、发育阶段和干预都使用独立字段。禁止把术后天数当作日龄、把患者编号当作发育期、把 strain 直接当成基因型、把 IP 或抗体名称当作处理。组织可以表示供体来源或明确的解剖区室，培养细胞的详细名称保留在提交标题和来源中。

## 重点样本与仍需确认的内容

| 样本或研究 | 证据与处理 |
|---|---|
| GSM4156597、GSM5397134 | 晚生长期小鼠背部皮肤，提取方案写明 P32。伤口样本按标题区分 Inner / Outer 与 POD；原 genotype 栏中的伤口手术只记录为干预。 |
| GSE184462、GSE207335 | 正常组织与日晒分层来自 sample type 和 source。Healthy epidermis 拆为 Healthy 与 Epidermis。日晒程度不足以给出采样坐标。 |
| GSE201213、GSE233161、GSE286328 | 分开保留各胚胎期和出生后日龄，PD 统一为 P。保留同阶段混池、P0 毛囊和表皮与真皮 1∶1 输入的说明。 |
| GSE204863、GSE308361 | 分别核对小鼠 BCC 来源与 CD45+ 标题、人肿瘤类型与免疫状态。CD45+ 的两个百分号编码 ID 保持不变。 |
| GSE254758 | 同一供体的 RT− 和 RT+ 两个部位。仅关联 GSM8057288 与 GSM8057289 两个 ATAC 成员，无逐核分配。[原论文及补充表 1 第 47 行](https://pmc.ncbi.nlm.nih.gov/articles/PMC11519383/) |
| GSE301537、GSE312129 | [炎症记忆研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC13295011/)说明 D30 与 Y1 输入不同。[硬皮病研究](https://pmc.ncbi.nlm.nih.gov/articles/PMC12893110/)说明前臂取材。14 对 GEX 矩阵与 ATAC 片段按文件和供体匹配，保留 SS62 原题及 SSC6 对应依据。 |
| GSE64298、GSE98483、GSE226567 | [DK 培养来源](https://pmc.ncbi.nlm.nih.gov/articles/PMC4834057/)、[Dombi23 对照](https://doi.org/10.1016/j.celrep.2018.11.039)和 [Kdm6b 模型](https://pmc.ncbi.nlm.nih.gov/articles/PMC10548174/)仅用于有匹配证据的 13 个 GSM。 |
| GSE157340，GSM4761824、GSM4761825 | [GEO](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE157340)、[BioSample 1](https://www.ncbi.nlm.nih.gov/biosample/SAMN15967164)、[BioSample 2](https://www.ncbi.nlm.nih.gov/biosample/SAMN15967172)未解决成纤维细胞供体组织。保留 Not reported，不从培养因子或研究疾病推定。 |
| GSE226425，GSM7074762–66 | 标题及发布目标 H3K4me3 与抗体 H3K27me3 冲突。保留归档 Target 及筛选，增加冲突说明，Histone mark 仍未确认。 |
| GSM9494003；GSM3020121–23 | E16.5 与 E16.6 不一致，保留空阶段。Nutlin-3A 在不同字段有 5 μM 和 5 mM 两种剂量，只显示药名。 |

## 复现和网站接入

在 multisaid-web 目录运行。默认生成不联网。首次更新冻存输入时，先用新目录运行 `python3 metadata/verify_live.py PATH`，再依照 `python3 metadata/import_release.py --help` 指定相应原始表和只读检查输出。不得直接用新样本覆盖已经审核的关联。

```sh
python3 metadata/build.py
python3 metadata/build.py --check
python3 -B -m unittest discover -s metadata
BASE_URL=http://127.0.0.1:8789 node metadata/verify_ui.cjs
BASE_URL=http://127.0.0.1:8789 node metadata/verify_details.cjs
```

* [import_release.py](import_release.py) 校验发布身份，[release.json](release.json) 保存复现所需的公开投影和输入校验值。[atac_members.json](atac_members.json) 记录额外的配对、混样与论文证据。[accessibility.py](accessibility.py) 和 [histone.py](histone.py) 生成逐样本字段。[build.py](build.py) 负责汇总、下载表和审计表。
* 原 `atac/build_study_metadata.py` 和 `chromatin/build_web_evidence.py` 继续生成原始证据。当前网站读取新增的 [JSON 数据](../assets/epigenomics-metadata-json.txt) 和 [TSV 下载数据](../assets/epigenomics-metadata-tsv.txt)，静态传输后缀兼容预览白名单。下载为 epigenomics-metadata.tsv，含 415 行，实验关联列可还原 390 条浏览记录。未改后端矩阵、库存接口和全站搜索。
* 浏览器测试依赖 playwright-core 与 Chrome。可用 CHROME_PATH 指定浏览器。全量检查在回环预览中回放本次官方接口记录，单独屏蔽大数据分析请求。逐页校验元数据、样本链接及 HOLD，宽度轮换 1440、390、320 像素。另测分页、所有筛选项的计数、条件和组织双向排序、关键词、配对及混合成员、错配拒绝和下载内容。
* 原版 `verify_dataset_browser.cjs` 的两处导航数量断言在基线和本分支均失败。ATAC 预期 11 实际 21，Histone 预期 8 实际 10。本次只更新其中与新筛选值有关的测试，保留其他导航断言。未修改或重跑高级分析。

## 逐研究索引

下表按独立矩阵或 GSM 计数。每个字段的原值、现值、直接证据和缺失原因见[完整明细](field-audit.tsv)。

| 模块 | GSE | 记录数 | 新增 | 修订 | 暂缓 | 仍未报告 |
|---|---|---:|---:|---:|---:|---:|
| ATAC | [GSE140203](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE140203) | 1 | 4 | 0 | 0 | 4 |
| ATAC | [GSE178758](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE178758) | 5 | 20 | 0 | 0 | 15 |
| ATAC | [GSE184462](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE184462) | 6 | 18 | 0 | 0 | 30 |
| ATAC | [GSE201213](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE201213) | 3 | 12 | 3 | 0 | 9 |
| ATAC | [GSE204863](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE204863) | 2 | 12 | 0 | 0 | 4 |
| ATAC | [GSE207335](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE207335) | 2 | 6 | 2 | 0 | 8 |
| ATAC | [GSE212448](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE212448) | 8 | 16 | 16 | 0 | 32 |
| ATAC | [GSE233161](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE233161) | 2 | 8 | 0 | 0 | 6 |
| ATAC | [GSE254758](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE254758) | 1 | 5 | 0 | 0 | 3 |
| ATAC | [GSE286328](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE286328) | 8 | 32 | 0 | 0 | 24 |
| ATAC | [GSE287431](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE287431) | 2 | 8 | 4 | 0 | 4 |
| ATAC | [GSE301537](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE301537) | 4 | 16 | 4 | 0 | 8 |
| ATAC | [GSE308361](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE308361) | 8 | 16 | 8 | 0 | 32 |
| ATAC | [GSE312129](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE312129) | 14 | 52 | 14 | 0 | 32 |
| Histone | [GSE104809](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE104809) | 2 | 2 | 2 | 0 | 10 |
| Histone | [GSE111009](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE111009) | 6 | 18 | 6 | 0 | 24 |
| Histone | [GSE112457](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE112457) | 4 | 10 | 4 | 0 | 14 |
| Histone | [GSE116721](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE116721) | 18 | 54 | 36 | 0 | 54 |
| Histone | [GSE118633](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE118633) | 8 | 24 | 0 | 0 | 40 |
| Histone | [GSE133560](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE133560) | 8 | 40 | 8 | 0 | 16 |
| Histone | [GSE135145](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE135145) | 10 | 46 | 4 | 0 | 30 |
| Histone | [GSE143519](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE143519) | 4 | 20 | 4 | 0 | 8 |
| Histone | [GSE148619](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE148619) | 10 | 10 | 10 | 0 | 60 |
| Histone | [GSE157340](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE157340) | 2 | 4 | 0 | 0 | 12 |
| Histone | [GSE159765](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE159765) | 4 | 8 | 4 | 0 | 16 |
| Histone | [GSE161076](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE161076) | 12 | 24 | 12 | 0 | 60 |
| Histone | [GSE165840](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE165840) | 4 | 14 | 6 | 0 | 12 |
| Histone | [GSE171596](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE171596) | 48 | 192 | 48 | 0 | 144 |
| Histone | [GSE181394](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE181394) | 4 | 20 | 1 | 0 | 11 |
| Histone | [GSE206556](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE206556) | 4 | 12 | 4 | 0 | 16 |
| Histone | [GSE212824](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE212824) | 8 | 24 | 8 | 0 | 32 |
| Histone | [GSE214436](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE214436) | 6 | 25 | 6 | 0 | 17 |
| Histone | [GSE226425](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226425) | 15 | 15 | 30 | 5 | 80 |
| Histone | [GSE226567](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226567) | 4 | 16 | 0 | 0 | 16 |
| Histone | [GSE226578](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE226578) | 6 | 18 | 12 | 0 | 18 |
| Histone | [GSE227262](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE227262) | 4 | 16 | 0 | 0 | 16 |
| Histone | [GSE245773](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE245773) | 2 | 6 | 4 | 0 | 6 |
| Histone | [GSE261527](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE261527) | 3 | 9 | 3 | 0 | 12 |
| Histone | [GSE279014](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE279014) | 4 | 8 | 8 | 0 | 16 |
| Histone | [GSE279042](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE279042) | 18 | 63 | 36 | 0 | 45 |
| Histone | [GSE288574](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE288574) | 11 | 17 | 16 | 0 | 55 |
| Histone | [GSE294069](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE294069) | 12 | 12 | 12 | 0 | 72 |
| Histone | [GSE294850](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE294850) | 6 | 12 | 6 | 0 | 30 |
| Histone | [GSE294851](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE294851) | 5 | 10 | 5 | 0 | 25 |
| Histone | [GSE300343](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE300343) | 3 | 9 | 6 | 0 | 9 |
| Histone | [GSE302477](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE302477) | 10 | 50 | 10 | 0 | 10 |
| Histone | [GSE302483](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE302483) | 6 | 24 | 6 | 0 | 12 |
| Histone | [GSE305083](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE305083) | 6 | 12 | 6 | 0 | 30 |
| Histone | [GSE306498](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE306498) | 2 | 4 | 2 | 0 | 8 |
| Histone | [GSE31239](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE31239) | 9 | 36 | 0 | 0 | 36 |
| Histone | [GSE318406](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE318406) | 8 | 23 | 16 | 0 | 25 |
| Histone | [GSE61316](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE61316) | 5 | 20 | 4 | 0 | 16 |
| Histone | [GSE64298](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE64298) | 4 | 19 | 0 | 0 | 13 |
| Histone | [GSE65838](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE65838) | 1 | 3 | 0 | 0 | 4 |
| Histone | [GSE67382](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE67382) | 6 | 24 | 6 | 0 | 18 |
| Histone | [GSE68257](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE68257) | 3 | 9 | 0 | 0 | 15 |
| Histone | [GSE78749](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE78749) | 12 | 48 | 0 | 0 | 48 |
| Histone | [GSE84657](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE84657) | 14 | 28 | 8 | 0 | 76 |
| Histone | [GSE98483](https://www.ncbi.nlm.nih.gov/geo/query/acc.cgi?acc=GSE98483) | 8 | 24 | 0 | 0 | 40 |
