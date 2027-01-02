# 文字 PDF 与期刊论文：转换工具比较

本次核对的是官方仓库的接口、依赖和实现，不是同一批论文上的准确率、安装体积或内存实测。工具更新很快，安装前核对所用版本；文末保留了本次读取的提交链接。

| 工具 | 本地负担与处理方式 | 适合什么 | 局限与建议 |
| --- | --- | --- | --- |
| **pdfmd** | 必需依赖仅 PyMuPDF；原生文本提取无需视觉模型。Tesseract/OCRmyPDF 是可选项 | 干净的文字 PDF、正文为主、少量简单表格的文章；这四者中最轻的起点 | 标题、表格、公式依赖字体、位置与规则，不能把数学符号替换当成可靠公式重建。双栏、跨栏图表须检查阅读顺序；不提供本插件需要的完整定位适配器 |
| **Marker** | 当前提供 CPU `no_ocr`（文字层＋布局）与 `fast`（含 OCR）；不必启动 GPU 服务。完整安装仍含 Surya/Indra 等较多依赖 | 有文字层的双栏 journal：先试 `no_ocr`；文字层差或扫描件再试 `fast` | 轻量 CPU 模式也有模型与安装成本，不能把单个 ONNX 权重大小当作整个环境大小。复杂公式可能需要更重的模式；结构化 JSON 仍需映射到 Markdown |
| **Docling** | 可本地 CPU 运行；统一文档结构、阅读顺序、表格，OCR/公式可选。环境通常比基础提取更复杂 | 希望保留统一结构、页码和内容块来源信息的期刊精读；已有配套脚本 | 首次可能下载模型；关闭 OCR 不代表完全无模型。实际耗时与效果须看论文类型；不是所有公式与表格都能准确还原 |
| **MarkPDFdown** | 通过 LiteLLM 调用多模态模型；远程推理时本机推理负担较小 | 接受模型服务、愿意逐页核对的复杂页面 | 使用远程模型会传输页面内容，产生费用并依赖网络；本地模型服务则把资源负担转移到本机。可能漏字或改写，不作为“文件不上传”的默认路径 |

建议保留两档流程：**普通文字 PDF 用 pdfmd；双栏期刊先对照 Marker CPU 与 Docling**。SMN 已有 Docling 脚本，可先用同一篇带双栏、跨栏图和公式的论文试转换，校对后再决定是否增加 Marker/pdfmd 适配器。当前未安装或打包任何大模型，也未把这些引擎放进插件设置。

## 命令示例

分别建立虚拟环境，避免四套依赖混装；可先用 `pip index versions` 检查版本并在验证后固定版本。这里展示上游 CLI，不表示本机已安装并跑过它们：

```powershell
# pdfmd：原生文字路径，OCR 默认关闭；可选导出图片
python -m pip install pdfmd
pdfmd ".\paper.pdf" -o ".\paper.md" --export-images

# Marker：单文件、本地 CPU、使用已有文字层
python -m pip install marker-pdf
marker_single ".\paper.pdf" --mode no_ocr --output_dir ".\marker-output"
# 需要 OCR 时改用 --mode fast
```

Docling 的安装、OCR/公式开关及保存图片／来源 JSON，见 [现有转换教程](document-conversion.md)。不同工具的 JSON 不是通用标准；本阶段不实现跨工具坐标适配、原页跳转或全新 PDF 搜索库。转换后的 Markdown 已能进入 VocabLab 的 Vault 例句索引。

## PDF → EPUB

可靠的工作流是 **PDF → Markdown/HTML → 校正 → EPUB**。先确认段落顺序、标题层级、图注、页眉页脚、参考文献、连字符和公式，再在含 Markdown 与图片目录的位置运行：

```powershell
pandoc ".\document.md" -o ".\article.epub" --resource-path="." --metadata title="Article title" --toc
```

Pandoc 需另装；图片须是有效的相对引用。EPUB 是重排文本，不保留原 PDF 固定页码；如需原页定位，继续保存原 PDF 和来源映射。Markdown 中的公式在不同 EPUB 阅读器上支持程度不同。Marker/Docling 列出的 EPUB 支持主要是**输入格式**，不能据此认定能直接导出 EPUB。Calibre 可直接转换 PDF，但它的官方文档也提醒 PDF 特别是复杂版面不容易良好转换；不推荐把它作为双栏论文的默认流程。

这个 Pandoc 命令适合校正后的正文，不识别 SMN 数据库录音、批注显示设置、Obsidian 双链或社区插件语法。带 SMN 批注的已导入书籍应使用 SMN 书籍导出流程；独立论文 Markdown 目前不会自动注册为资料库书籍。

## 核对来源

- [pdfmd README](https://github.com/M1ck4/pdfmd/blob/17b2cff1a952a3d6ae52820059eb09d662de71b0/README.md)、[依赖](https://github.com/M1ck4/pdfmd/blob/17b2cff1a952a3d6ae52820059eb09d662de71b0/pyproject.toml)。
- [Marker README](https://github.com/datalab-to/marker/blob/7695e4c5827a796ce0debc10663ad2df0f409e3f/README.md)、[依赖](https://github.com/datalab-to/marker/blob/7695e4c5827a796ce0debc10663ad2df0f409e3f/pyproject.toml)。代码 Apache-2.0，模型许可另行核对。
- [Docling README](https://github.com/docling-project/docling/blob/1cc07d76297dd89c56924fa713b48bf61fbb10fe/README.md)。代码 MIT，模型许可另行核对。
- [MarkPDFdown README](https://github.com/MarkPDFdown/markpdfdown/blob/716aa0dfe4f376d17039804e1a6c4b7bbd3d7ffd/README.md)。
- [Pandoc EPUB 教程](https://pandoc.org/epub.html)、[Calibre PDF 转换说明](https://manual.calibre-ebook.com/conversion.html#pdfconversion)。
