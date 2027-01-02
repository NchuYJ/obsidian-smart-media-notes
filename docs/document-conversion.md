# 书籍与期刊 PDF：外部转换与精读

插件直接导入 EPUB。MOBI／AZW3 先在外部转换为 EPUB；论文 PDF 建议先转 Markdown，直接放入 Vault 精读。设置页无需配置转换器。

## 如何选工具

文字型 PDF、期刊双栏论文的 pdfmd／Marker／Docling／MarkPDFdown 对比，以及 PDF → EPUB 路线，见 [PDF 工具比较](pdf-tools-comparison.md)。最轻的基础提取可先试 pdfmd，复杂期刊优先对照 Marker CPU 与 Docling；以下保留已提供的 Docling 脚本流程。

| 材料与目标 | 工具 | 输出与取舍 |
| --- | --- | --- |
| 文字型 PDF、双栏论文，保留标题、图表便于批注 | [Docling](https://github.com/docling-project/docling) | Markdown、图片及结构化 JSON；本教程脚本使用它。仍须核对阅读顺序、公式、合并单元格和遗漏。 |
| 论文的章节、作者、引文、参考文献结构 | [GROBID](https://github.com/grobidOrg/grobid) | TEI XML，可带 PDF 坐标；不是直接可用的 Markdown，需要额外转换，暂不接入插件。 |
| 复杂扫描文献，对照识别效果 | [MinerU](https://github.com/opendatalab/MinerU)、[PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR) | 可输出 Markdown／结构化结果；留作同样本对比，核对各版本与模型许可、硬件要求。 |
| MOBI／AZW3 → EPUB | [Calibre](https://calibre-ebook.com/download) | 本地 GUI 或 `ebook-convert`；输出 EPUB 再用插件按章节导入。 |

PDF 的视觉页面不等于电子书章节。Calibre 官方[转换说明](https://manual.calibre-ebook.com/conversion.html#convert-pdf-documents)也列出了复杂排版、表格及数学等限制，因此不建议直接用它转换双栏 journal PDF 作为精读正文。先导出 Markdown，校正后再按需制作 EPUB。

## MOBI／AZW3：Calibre 外部转换

安装 Calibre，用「添加书籍 → 转换书籍 → EPUB」，或在 PowerShell 执行：

```powershell
& "C:\Program Files\Calibre2\ebook-convert.exe" ".\book.mobi" ".\book.epub"
& "C:\Program Files\Calibre2\ebook-convert.exe" ".\book.azw3" ".\book.epub"
```

路径按实际安装位置调整。转换完成后，在 Smart Media Notes 执行 **Import book**，选择 EPUB。插件不会调用 Calibre，也不保存其路径。保留原文件以便重新转换。参阅 [ebook-convert 官方用法](https://manual.calibre-ebook.com/generated/en/ebook-convert.html)。

## PDF：可选 Docling Python 脚本

建议在独立 Python 虚拟环境安装；Docling 官方要求 Python 3.10 或更新版本。以下命令从插件目录执行：

```powershell
py -m venv .venv-pdf
& ".\.venv-pdf\Scripts\python.exe" -m pip install --upgrade pip
& ".\.venv-pdf\Scripts\python.exe" -m pip install docling
& ".\.venv-pdf\Scripts\python.exe" ".\scripts\pdf_to_markdown.py" "D:\Papers\article.pdf" "D:\Papers\article-reading"
```

输出目录必须尚不存在，其父目录必须存在。可直接指定 Vault 内的新目录，也可将生成的整个文件夹移动进去。不要只移动 Markdown，否则图片链接会断开。虚拟环境和模型不需要同步到 Vault；若在插件目录创建环境，也请从同步中排除它。

文字型 PDF 默认不做 OCR，保留表格结构识别。扫描件或混合文档追加 `--ocr`；需要公式识别时追加 `--formulas`，它可能增加模型下载、运行时间及内存消耗：

```powershell
& ".\.venv-pdf\Scripts\python.exe" ".\scripts\pdf_to_markdown.py" "D:\Papers\scan.pdf" "D:\Papers\scan-reading" --ocr --formulas
```

推理在本机进行，脚本只接受本地 PDF 路径，不上传文件；首次运行可能联网下载 Docling 使用的模型。离线使用前需要先准备模型。引擎和模型不随插件分发，分别遵守其许可。当前脚本依据[官方 Python API](https://docling-project.github.io/docling/usage/)及 [Markdown／JSON 导出接口](https://github.com/docling-project/docling-core/blob/main/docling_core/types/doc/document.py)编写；转换记录会保存实际安装的包版本。可用 `pip freeze` 记录已验证环境。

```text
article-reading/
  document.md
  assets/                 # 引用图片，保持相对链接
  document.docling.json    # 引擎的文档结构及其提供的页码／区域信息
  conversion.json         # 原 PDF 路径、SHA-256、版本、转换选项
```

原 PDF 不复制、不覆盖。转换完整成功才发布新目录；已有目录拒绝覆盖。引擎失败时清理本次临时目录；最后移动输出若发生系统错误，会保留部分输出并报错，避免删除可能已被编辑的文件。重试时换一个新目录。

本仓库的脚本测试验证参数、相对图片路径、输出保护、来源记录和失败清理，**没有运行真实论文识别或评估准确率**。先选一篇具有代表性的论文，核对段落顺序、图注、表格、连字符、页眉页脚和公式，再批量转换。OCR 效果还受所装引擎、语言模型和原页质量影响。

## 在 Obsidian 精读与学习写作

1. 打开 `document.md`，先校正正文与标题。保留原 PDF 供对照。
2. 选中一句话，执行 **Insert annotation linked to cursor or selection**；使用 `#Rhetorical move`、`#phrasing` 等标题／标签，写下论证结构、表达方式和自己的改写。也可插入独立 annotation。
3. 区域内保持原生 Markdown，可插入录音、图片、VocabLab 查词结果；设置中选择原文／标注阅读及折叠样式。
4. VocabLab 的 **Vault examples** 会按其范围设置索引正文；标记为 SMN annotation 的个人批注不会混入原文例句。

这是普通 Markdown 笔记工作流，**不会自动成为 Media Library 的书籍条目**。普通笔记使用通用附件目录；如果未来 PDF 适配器生成正式书籍结构，再使用每书独立的 annotation 目录。已导入 EPUB 的书籍仍可通过现有导出命令生成 EPUB／Markdown ZIP。

保留 Docling JSON 是为了未来建立「Markdown 块 → PDF 原页／区域」映射；当前没有解析或消费这份映射，修改 Markdown 后也不能靠旧坐标自动恢复准确 PDF 跳转。当前关联批注沿用文本、上下文、已有块 ID 和行号提示，不修改普通笔记来强加块 ID。

若确实需要把校正后的论文做成 EPUB，可用 [Pandoc](https://pandoc.org/MANUAL.html#creating-epubs)：

```powershell
pandoc ".\document.md" -o ".\article.epub" --resource-path="." --metadata title="Article title"
```

从包含 `assets/` 的目录执行，并检查公式、图片及生成目录。这个通用命令不理解 SMN annotation 的原文／批注开关或数据库录音，不能替代正式书籍导出器；它适合尚未批注、已校正的论文正文。Obsidian 双链、社区插件代码块也需要单独处理。
