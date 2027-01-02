# Documents and PDF adapter contract

Smart Media Notes imports study material; VocabLab searches Markdown sentences independently. No shared runtime, index database or plugin installation requirement connects them.

## Current document output

- `Contents.md`: `smn-role: index`; navigation only, excluded from VocabLab examples.
- Chapter notes in `Chapters/`: `smn-role: body`, `smn-document-id`, `smn-title`, `smn-source`, `smn-language`, `smn-chapter`, `smn-order`, `author`. Reuse matching publisher headings rather than generating a second chapter title.
- Paragraphs: stable `^smn-…` block IDs derived from source XHTML, paragraph order and text. Publisher IDs retain internal links. These IDs survive choosing a different output folder or importing the same content again; editing/reordering source content can change generated IDs on a fresh import. Reimport always makes a copy.
- Navigation is wrapped in `%%smn-navigation%%` / `%%/smn-navigation%%` boundaries. Preserve these to keep navigation out of examples.
- `%%smn-page:label%%` records actual EPUB publisher page labels. They are not estimated screen pages. A label remains in effect until the next marker.
- Images live in `_resources/assets/`. External originals are not copied by default; opt in to keep one in `_resources/source/`. An empty `smn-source` is valid. Existing vault originals retain their path. EPUB parsing stays local. Other ebook formats are converted externally before import.
- Reading notes use standalone `%%smn-note:start%%` / `%%smn-note:end%%` comments separated from surrounding blocks by blank lines. Everything between them is ordinary Markdown, edited with Obsidian and community plugins. Complete, balanced regions are hidden in original-only Reading view and excluded from VocabLab/original-only exports. Unclosed regions stay visible; fenced marker examples are literal. Legacy `> [!smn-note]` callouts remain supported.
- Linked annotations use optional `%%smn-note:meta {JSON}%%` immediately after the start marker to store a stable `id` and `anchor` (`quote`, context, existing block ID and line hint). New standalone annotations omit it. Legacy titles/tags/folding metadata remains readable. A CodeMirror state decoration condenses the automatic comment in Live Preview without rewriting the document; Source mode keeps it visible. Comment delimiters inside JSON are escaped. Each region has one Reading-view header controlling its native sections; renderer ownership and community widgets are preserved. `#Key idea` uses the shared timestamp subhead syntax; optional tag lines follow it. No numbered reference buttons are injected into original text. Only linked annotations add a return-to-source control; matching verifies text and existing blocks and supports unmounted source-line navigation. Preliminary visibility markers have no card styling, preventing nested borders. EPUB emits one readable title/tag header; ZIP preserves native source metadata.
- Voice references use a `voice-bar` fence containing `smn-db:<URI-encoded vault database path>#<UUID>`. Recordings live together in a versioned append journal (`smn-voice.db`), independent of VocabLab. Updates keep IDs. Removing the last Markdown reference automatically writes a recoverable tombstone; undo reactivates it until compaction. Explicit manager deletion affects all references and does not auto-restore. Explicit migration retains originals. Export materializes referenced audio, never the whole voice database. See [native notes and storage](native-reading-notes.md).
- Note regions and attachment commands apply to every Markdown note. Ordinary notes use the shared vault folder with images/audio/files subfolders; general recordings have a configurable database folder. Inside an imported book's complete note region, new attachments use `<book>/annotation/{images,audio,files}/` and recordings use `<book>/annotation/voice/smn-voice.db`. Book catalogs resolve the nearest containing contents-note folder with the same document ID; independent copied imports may share IDs without merging. A chapter moved outside book folders is resolved only if its ID has one unique index. Attachment routing, library annotation counts and export share this rule. The relative annotation folder and policy are configurable; ambiguous roots fail safely.
- Metadata/editor events automatically collect community-plugin attachment links and voice players inside book note regions. This copies resources and updates the native Markdown, retaining shared originals and stable recording IDs. Stale cache entries are skipped; changed editors prevent rewriting and roll back new file copies. No whole-vault attachment sweep is performed. Explicit collection commands remain available. Configuration databases are excluded; VocabLab retains its private storage. Publisher assets stay in `_resources/assets/`.
- **Storage** manages folders, book annotation attachments, automatic recording cleanup and the voice database. Folder changes affect future saves. Existing files stay in place.
- Media Library uses a shared section renderer for Books, Saved Media, Subtitles, RSS and Folders. Books show compact title/count/export rows; expanding a row reveals previews, chapter counts and recording/image totals, with jumps to each chapter's first annotation. Import stays in commands/settings/file menus. Refreshes preserve expansion and reserve section order before async reads. Summaries use live editor text or cached reads keyed by file state. Unreadable chapters mark totals incomplete.
- EPUB export packages edited Markdown, local images and stable block links with an EPUB 3 navigation document. Contents links determine legacy chapter order; `smn-order` and paths provide fallbacks. ZIP preserves Markdown syntax and vault-relative resource paths. Neither export requires an original book or another plugin.

The importer stages EPUB content in memory. Confirmation writes through the Vault API. Read-only previews do not modify notes or annotations. MOBI/AZW3 conversion is an external Calibre workflow documented in [the conversion guide](document-conversion.md); there is no converter process, executable setting or engine installation in the plugin.

## UI module boundaries

`src/view/VideoView.tsx` owns only the media player view. `src/library/MediaLibraryView.ts` coordinates the sidebar; books, saved media, subtitles, feeds and folders have independent renderers and share `src/library/ui.ts` for section headers and expansion state. Sidebar styles have one consolidated block in `styles.css`.

Voice recording/storage lives in `src/voice/library.ts` and `database.ts`; the compact player lives in `player.ts`, management in `manager.ts`, and command registration in `integration.ts`. The player uses the upstream DOM/CSS from commit `cdc7443b714946f6e9271f622aa9235c18198f3f` for legacy files and database recordings, retaining safe deletion and unload cleanup. A fixture preserves the upstream CSS for comparison. Markdown reference tracking and export materialization remain independent modules. `src/documents/catalog.ts` resolves book instances for attachment storage, library and export; `src/storage/paths.ts` provides the common general recording path.

`annotationGroups.ts` coordinates grouped Reading-view presentation while retaining native renderer ownership. `annotationMetadata.ts` reads title/tag declarations, parses portable anchors and resolves originals; `annotationPassage.ts` highlights text nodes without rebuilding widgets. `annotationEditor.ts` provides Live Preview metadata hints and atomic cursor ranges, with CodeMirror packages externalized to Obsidian's runtime. `notes/heading.ts` shares the subhead grammar with video timestamps. `reading.ts` provides native insertion and visibility controls. There is no annotation properties modal. Source highlighting has its own default-on preference.

`annotationCollapsedStyle` defaults to `block`; `line` gives folded notes a compact, keyboard-operable horizontal divider with inline title/tags. Card borders, backgrounds, paragraph padding and margin overrides apply only to the folded first section. Expanded sections inherit native Markdown/theme styling and retain only a compact fold/return header. Settings refresh mounted controllers while preserving folds and renderer-owned widgets; cleanup removes all style classes. This preference never rewrites source metadata or export content.

Anchors store at most 4,000 UTF-16 units of selected text (1,000 for cursor paragraphs), plus up to 100 units of context on each side. This adds bounded text to the Markdown, with additional runtime parsing/matching allocations. Live Preview hiding is visual only. Books typically supply existing stable paragraph IDs; ordinary notes are not assigned IDs automatically. Matching verifies normalized quote text inside an existing anchored block when available, then ranks context and saved-line distance. Inserted lines generally remain safe; changed/deleted quotes fail, while repeated text without stable IDs is inherently less reliable. Duplicate block IDs or tied best scores disable navigation. No full-text fallback to a stale line is used.

## PDF selection, reserved for a later phase

For a practical, standalone journal-PDF workflow, the optional `scripts/pdf_to_markdown.py` uses **Docling** to export Markdown, referenced figures and provenance JSON outside the plugin. Text PDFs default to OCR off; scans can opt in. It stages output, rejects existing destinations and refuses partial conversions. Models may download on first use. The script and its contract tests do not establish recognition accuracy on the user's papers.

The future integrated-adapter shortlist remains **MinerU**, **PaddleOCR-VL / PP-StructureV3**, and **Docling**. Compare actual samples before choosing; the external Docling tutorial does not decide the eventual integrated engine. The plugin installs no PDF engine or service and adds no vector search or question answering.

Official projects:

- [MinerU](https://github.com/opendatalab/MinerU)
- [PaddleOCR](https://github.com/PaddlePaddle/PaddleOCR)
- [Docling](https://github.com/docling-project/docling)

Before selecting an adapter, compare the same sample set: scans, two-column papers, formulas, merged-cell tables and images. Record omissions, reading order, editability, page/block navigation, runtime and hardware requirements. Check the exact engine and model licenses before integration. In particular, do not bundle MinerU or model weights on the assumption that their licensing matches this plugin. Engines are separately installed by the user or their existing output is imported.

## Future adapter boundary

An adapter should supply the same `BookDocument` chapter/asset structure to the existing selection, split, preview and Vault writer. `DocumentLocator` reserves original href, page and region fields. Define a versioned coordinate convention when implementing the actual PDF adapter; do not guess coordinates from Markdown offsets.

Store all of the following together:

1. The engine's Markdown and referenced images.
2. The original structured JSON, engine/model/version identifiers and untouched source PDF.
3. A versioned mapping from document/chapter/Markdown block ID to original PDF page index, printed page label and bounding region with its coordinate units and page dimensions.

Use existing parser preview/correction output where available. Smart Media Notes should handle archival, chapter selection, source screenshots and Obsidian links. VocabLab searches the resulting Markdown and returns its block link; Smart Media Notes can then use the position map to reopen the PDF page or region. Text search with chapter/page/paragraph navigation is the target; semantic search and AI Q&A are outside this phase.
