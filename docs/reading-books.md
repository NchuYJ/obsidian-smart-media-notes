# 书籍精读与导出

## 导入与空间

新书默认结构如下；没有图片时不会创建空资源文件夹：

```text
Books/书名/
  Contents.md
  Chapters/
    001 第一章.md
    002 第二章.md
  _resources/
    assets/
```

默认不复制外部 EPUB/MOBI。导入窗口可以单次开启 **Keep a copy of the original book**，设置中的 **Keep original book by default** 决定以后窗口的默认值。保留时原书进入 `_resources/source/`。Vault 中已有的原书只引用其位置，不复制也不自动删除。省下的是磁盘和同步空间。

旧书可执行 **Organize imported book folders**，预览后整理章节和资源；不重新转换正文，不改动已有标注或块 ID。先开启 Obsidian「文件与链接 → 自动更新内部链接」，以便其他笔记中的引用跟随移动。整理还会处理导入生成的导航、图片、HTML 表格图片链接和原书来源字段。已有的普通 Markdown 笔记不会被当作章节搬走。发生错误时尝试撤销移动；无法撤销的路径会明确提示，保留文件。

**Remove retained book original** 显示当前书籍复制的原书路径和大小，确认后移到 Obsidian 回收站，并清理这本书的来源字段。不会提供书籍目录以外的原件供删除。正文、图片和精读标注保留；未导入的章节和原出版社版式只能从原书恢复。回收站是否继续占用空间取决于 Obsidian 的回收站设置。

## 做笔记

运行 **Insert standalone Markdown annotation** 插入独立笔记；针对光标所在段落或所选原文，使用 **Insert annotation linked to cursor or selection** 记录位置。直接在原生编辑器的 `%%smn-note:start%%` / `%%smn-note:end%%` 标记之间编辑普通 Markdown。开头可写 `### 标题 #标签`，阅读模式会将它显示为唯一的折叠标题栏；没有标题／标签时只显示展开箭头。选中已有笔记可运行 **Mark selected Markdown as an annotation**。原生功能、社区插件与语音笔记均可在区域内使用；没有独立标注输入框或属性弹窗。原文高亮由 Markdown notes 设置中的 **Highlight annotated passages** 控制。完整用法、语音数据库迁移与导出见 [原生 Markdown 笔记指南](native-reading-notes.md)。下面的 callout 示例只说明旧版兼容格式，新笔记无需这样写。

也可直接手写：

```markdown
原文段落。 ^smn-example

> [!smn-note] Reading note
> **Passage:** 需要讨论的原文片段。
>
> 我的理解、疑问、翻译和链接。
> - 可以使用列表、加粗和普通 Markdown 链接。
```

旧版 callout 继续兼容。新笔记使用成对注释标记，区域内无需 `>` 前缀；未标记的正文改动无法自动判断为笔记。

**Toggle original / annotated reading** 在所有 Markdown 阅读视图中切换原文／原文加标注；设置中的 **Show reading annotations** 控制同一选项。切换不修改文件，编辑模式始终显示标注。禁用插件后，标注仍是可读的普通 callout。

VocabLab 的 **Lookup → Double-click lookup in reading mode** 默认开启。阅读视图中双击选词即可查词，并保留来源，编辑、链接、按钮和代码区域不触发。使用当前查词语言。手机仍可选择文字后用查词命令，不依赖双击手势。`smn-note` 标注不进入原文例句索引，普通个人笔记仍按原有规则检索。

## 导出

打开任一书籍章节或目录，运行 **Export book as EPUB or Markdown archive**；也可右键书籍笔记或在资料库点击 **Export**。未打开书时会提供书籍选择器。

- **EPUB**：当前 Markdown 正文、表格、本地 PNG/JPEG/GIF/WebP 图片、章节目录和书内块链接。无需 Calibre 或原 EPUB/MOBI。缺失图片、无法解析的链接等会先显示警告，再由用户选择保存。
- **Markdown + resources (ZIP)**：保存可继续编辑的 Markdown、块 ID、图片等资源，保留 Vault 相对目录，便于解压到另一个 Vault。普通笔记中的其他 Vault 笔记链接不自动展开为书籍正文。
- **Include reading annotations**：开启时包含精读 callout；关闭时只移除 `smn-note`。直接写进正文的修改会保留。

默认输出到 `Exports/Books/`，同名导出自动加序号。导出不覆盖阅读材料。普通 Markdown 渲染受 EPUB 格式限制：插件代码块、内联 SVG、LaTeX 公式不会变成插件交互或排版公式；需要完整保留编辑语法时选择 ZIP。EPUB 图片限总计 128 MiB，正文限 32 Mi 字符及 2,000 个章节；ZIP 限约 128 MiB 未压缩内容。

## 验证范围

自动测试覆盖 EPUB 2/3 导入、紧凑布局与标题去重、旧书链接映射、标注插入及未保存编辑保护、标注检索排除、EPUB 导出后重新解析、图表／书内链接、资源警告、导出取消和 ZIP。真实 Obsidian 桌面窗口、手机手势、文件同步并发和真实电子书阅读器的视觉效果仍需人工验证。旧书整理保留正文，因此不会顺带删除旧版已经生成的重复标题；去重修复作用于后续新导入。
