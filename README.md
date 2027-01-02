# Smart Media Notes

[User guide](docs/user-guide.md) · [Guide in Chinese](docs/guide-zh.md) · [HLS playback and troubleshooting](docs/user-guide.md#playing-an-hls-link) · [Release 1.5.1](releases/1.5.1.md)

Open a video, mark the moments you want to revisit and turn subtitles into a searchable reading note. The same library organizes audio, books and annotations. For a direct `.m3u8` link, use **Open media player** or a `timestamp-url` block. The player handles the playlist and its audio tracks.

## Import EPUB books and read journal PDFs as Markdown

Run **Import book**, use **Settings → Books → Import book**, or right-click an EPUB in the vault. Book import runs on desktop with the built-in EPUB parser. Convert MOBI/AZW3 to EPUB externally first. Converter installation, executable paths and detection are no longer part of plugin settings.

For journal PDFs, use the optional [local conversion guide](docs/document-conversion.md): Docling exports editable Markdown, figures and structured JSON; the included [Python script](scripts/pdf_to_markdown.py) keeps them together. Open the resulting Markdown directly in Obsidian to annotate it and search its sentences with VocabLab. No PDF engine is bundled, and automatic PDF page jumps are reserved for a future adapter. The guide also covers Calibre commands for other ebook formats.

1. Choose a book from the vault or this computer.
2. Review its title, author, language and chapter tree. Select the whole book or individual chapters.
3. Choose one Markdown file or split at a table-of-contents depth. Optionally mirror chapter hierarchy with folders. Real publisher page labels are offered only when the book contains them.
4. Select **Preview import**, inspect output paths, Markdown, assets and warnings, then **Confirm import**. Cancel closes the import; no vault files are created before confirmation.

The default output is `Books/Book title/`, with `Contents.md`, numbered notes inside `Chapters/`, and images inside `_resources/assets/`. External originals are **not copied by default**; optionally retain one in `_resources/source/`. Books already in the vault are referenced in place. Repeated imports create `Book title (2)` and leave existing annotations intact. A conflict requires a new preview. Failed or cancelled writes remove only files created by that attempt whose content has not changed.

Imported text is ordinary editable Markdown, including chapter navigation, source metadata and stable paragraph block identifiers. Footnote text and its internal/back links are retained when the relevant chapters are selected. Links to omitted sections appear as warnings. Complex tables and MathML remain HTML; SVG resources are linked attachments. Book layout, fonts, scripting and embedded multimedia are not reproduced. Import limits: 64 MiB source, 128 MiB expanded EPUB, 32 MiB per archive entry and 10,000 archive entries.

The **Books** section in Media Library uses compact rows with a title, note count and export icon. Click the title to open the contents; expand a row to see chapter previews and recording/image counts. Chapter links jump to their first note, and refreshes preserve expansion. Unreadable chapters mark counts incomplete. Import books from the command palette, file menu or settings. Sync the book folder, including `annotation/`, to read and play its notes on mobile; no Calibre installation or original ebook is needed there. VocabLab's **Vault examples** can search these chapters, alongside ordinary notes and `smn-transcript` blocks. Neither plugin requires the other.

Run **Insert standalone Markdown annotation** for an independent note, or **Insert annotation linked to cursor or selection** to record an original passage. Write directly in Obsidian's native editor between `%%smn-note:start%%` and `%%smn-note:end%%`. Ordinary Markdown and community plugins remain available. **Mark selected Markdown as an annotation** marks existing notes without linking them. **Toggle original / annotated reading** hides complete note regions in Reading view; editing always shows their contents. Legacy `> [!smn-note]` callouts still work. VocabLab excludes marked notes from source examples; its double-click lookup remains enabled by default.

Each marked region is one foldable group containing its paragraphs, images and voice players. Use `#Key idea` as its optional first line, just like a video timestamp subhead. Add a following `#vocabulary #reading` line for tags, or use `tags: #vocabulary` for tags without a title. Older Markdown headings still work. The single header row folds the content; titles and tags have no separate button frames. Without a title or tags, the collapsed group shows only its expand arrow. Linked and standalone annotations share this layout; linked notes add **↖** in the expanded header to return to the original. No numbered buttons are added beside passages. **Markdown notes → Highlight annotated passages**, enabled by default, independently controls original highlighting. New standalone annotations need no metadata. Linked position data appears as a compact hint in Live Preview; Source mode retains its portable JSON for synchronization and recovery. Changed or ambiguous passages are not assigned stale lines; unmounted originals use source-line navigation. Original-only reading hides annotations and highlights. EPUB export includes the title/tags once; Markdown ZIP retains native syntax and metadata.

**Markdown notes → Collapsed annotation style** selects **Block** (the existing default) or a compact **Horizontal line**. Both retain the expand arrow, optional title/tags and keyboard control. Expanded content stays in the native Markdown flow, without an added card or border. **Annotation font size** accepts 10–32 px, or 0 to follow the note font; **Annotation line height** defaults to 1.5 and **Annotation paragraph spacing** to 0.35 em. **Annotation background color** accepts a hex color; leave it blank for a transparent expanded region. These settings apply only to annotations and update mounted notes without resetting folds or reloading voice widgets. Folded and expanded headers keep the same typography. Hidden title/tag lines leave no extra line breaks; new annotations reuse existing paragraph separators rather than inserting duplicate blank lines. Existing Markdown whitespace is never rewritten by appearance settings. Anchors use bounded quoted text, context, existing block IDs and a line hint; inserted lines generally do not break navigation. See the [anchor size and relocation guide](docs/native-reading-notes.md) for limits and repeated-text caveats.

These commands work in **all Markdown notes**, including ordinary personal notes. Settings are grouped into **Markdown notes**, **Video & audio**, **Subtitles & dictation**, **Books**, and **Storage**. Storage centralizes folder settings, including subtitle files/indexes, general recordings, imported books and exports. Open **Manage recordings** to check the database path. **Apply shared layout** sets future general recordings/subtitles/exports beneath the shared folder; it does not move existing files.

New pasted/dropped files and **Insert files into this Markdown note** normally use the shared attachment folder, split into images/audio/files. Inside a book's complete `smn-note` region, attachments go into `Book title/annotation/`, with recordings in `annotation/voice/smn-voice.db`. Community-plugin attachment links and existing voice players inserted in those regions are automatically copied there and updated after editing; shared originals remain available. **Organize this note’s book annotation attachments** retries this operation manually. The per-book policy and relative subfolder are configurable. **Copy this note’s linked attachments into the managed folder** explicitly collects other linked assets. Disable general paste/drop handling when using another attachment plugin; the separate book annotation routing switch controls subsequent link organization. VocabLab text results can be edited inside note regions; its private databases remain under VocabLab's control.

Voice players use the DOM structure and CSS of the [upstream voice bar](https://github.com/NchuYJ/obsidian-smart-media-notes/tree/cdc7443b714946f6e9271f622aa9235c18198f3f): direct play icon, 14 waveform bars, duration/countdown and **×**, with the whole bar toggling playback. There are no native buttons adding theme chrome. Database audio loads when a player becomes visible or is clicked. Removing a player or deleting its database reference in the Markdown editor automatically removes unshared database audio after a short delay; audio referenced elsewhere is retained. Undo restores automatically removed recordings until compaction. This default-on behavior has a switch under **Storage**. Startup builds a conservative reference inventory through Vault APIs, followed by incremental updates. An unreadable note pauses cleanup. Database deletion writes a tombstone; **Compact + back up** reclaims active-file space. Legacy audio-file players use Obsidian trash when explicitly deleted and no possible Markdown reference remains; raw deletion of legacy file paths does not trash files.

`^smn-…` is an Obsidian block identifier used for source navigation, rather than book text. Source mode displays it and Reading view normally hides it. Imports keep the identifiers outside bold/italic formatting and omit empty unreferenced paragraphs' identifiers. Existing imported Markdown is not rewritten automatically.

**Start voice recording** and **Stop voice recording and save note** store audio in `smn-voice.db` under the configured general recordings folder, or the book-local annotation folder when recording inside a book note region. A `voice-bar` block holds the database path and recording ID. **Manage voice database** and **Storage → Manage recordings** open the database referenced by a voice block under the editor cursor, otherwise the current note region's destination. Management lists, plays, renames, replaces, reinserts and deletes recordings; compaction keeps a backup. **Move this note’s legacy voice recordings into database** converts existing references while retaining original audio files. Sync the databases with the notes for mobile playback; neither VocabLab nor an external database engine is required. See [native notes and voice storage](docs/native-reading-notes.md).

Each book has its own annotation folder and voice database: `Books/Book A/annotation/voice/smn-voice.db` and `Books/Book B/annotation/voice/smn-voice.db`. Chapters share their own book's database. Copied books with matching document IDs are resolved by the nearest containing contents-note folder, so attachment routing, annotation counts and exports remain separate. A moved chapter with no containing index is resolved only if its document ID has one unique contents note.

Run **Export book as EPUB or Markdown archive**, or right-click a book note and choose **Export book**. Include notes or export original text only. Exports use edited Markdown, local images and referenced voice recordings, without Calibre or a retained original. ZIP materializes database recordings as ordinary audio attachments; EPUB packages audio with playback support depending on reader and format. Excluding notes also excludes their recordings. Other plugin blocks, inline SVG and LaTeX do not become interactive/typeset content. Review missing-resource warnings before saving. The default destination is configured in **Storage**, initially `Exports/Books/`; repeated exports get a new filename.

Book import and export are **desktop only**. Select **Save to → Outside vault…**, then **Browse…** to choose a destination using the system save dialog. You may also enter a full file path; a blank path opens the save dialog after conversion. Both EPUB and Markdown ZIP support external destinations. Existing files are never overwritten: choose another filename if it already exists. Cancelling the save dialog writes nothing. Mobile can read, annotate and play synced book notes, but has no book import/export commands or buttons. External conversion tools are not required for export.

For direct playback with **yt-dlp**, the plugin first prefers a combined video/audio URL. If none is available, it can pair compatible HTTP video-only and audio-only URLs and synchronize playback, seeks, speed and volume using the native player. Both URLs are saved. Each can play on its own until it expires. Refresh expired URLs on desktop. No media download, muxing process or ffmpeg installation is needed for this playback path. Unsupported manifests, DRM formats or failed media playback fall back to the existing original-page player (external YouTube playback on mobile). A URL can still fail because of authorization, browser codec support or network restrictions; synchronized playback is not a guarantee that every YouTube link works. Browser autoplay restrictions may require pressing Play.

Keep [yt-dlp](https://github.com/yt-dlp/yt-dlp#installation) current. Its official documentation recommends [yt-dlp-ejs and a supported JavaScript runtime](https://github.com/yt-dlp/yt-dlp/wiki/EJS) for full YouTube extraction. Run `yt-dlp --version` and follow the installation-specific update instructions; standalone binaries support `yt-dlp -U`. These tools are installed by the user, not managed by the plugin. See [format selection](https://github.com/yt-dlp/yt-dlp#format-selection) for the distinction between combined formats and separate streams.

For earlier imports, **Organize imported book folders** previews moves into the new structure and preserves text, annotations and block IDs. Enable Obsidian's **Automatically update internal links** first so references in other notes follow the moves. **Remove retained book original** offers only the copy inside this book's `_source/` or `_resources/source/`, shows its size, and moves it to Obsidian trash on confirmation. It never offers an original elsewhere in the vault. Neither operation runs automatically. See the [close-reading guide](docs/reading-books.md).

See [document format and PDF roadmap](docs/documents.md) and [validation notes](docs/document-validation.md). PDF parsing is reserved for a later adapter; this version does not install or run a PDF engine.

Smart Media Notes is an [Obsidian](https://obsidian.md) plugin for serious video and audio note-taking.

It turns Obsidian into a media study workspace where you can:

- open video and audio beside your notes
- bind notes to a media source with `timestamp-url`
- insert clickable `timestamp` blocks while you study
- import subtitles and jump by subtitle line
- manage saved media, subtitles, RSS feeds, and media folders in one library
- keep working on mobile instead of breaking your flow

This project builds on [ObsidianTimestampNotes](https://github.com/juliang22/ObsidianTimestampNotes) by [@juliang22](https://github.com/juliang22), then expands it into a full media-notes workflow for language learning, research, lectures, interviews, podcasts, and long-form video study.

## Media notes

Use one Markdown note for playback, timestamps and review on desktop and mobile.

The newest workflow highlights:

- Better support for `.m3u8` / HLS playback
- Better support for Bilibili links
- Subtitle overlay plus subtitle browser
- Smart Media Library for saved media and subtitle management
- Mobile timestamp rail for quick timestamp jumping while the player is open
- Optional `yt-dlp` direct URL resolution for supported sites

That last point is especially important.

For some sites, especially YouTube and other page-based video sources, Smart Media Notes can use `yt-dlp` on desktop to resolve a direct playable stream URL, save that mapping into your vault, and let mobile Obsidian reuse it later.

That means your workflow can become:

1. Resolve the direct URL once on desktop
2. Sync the vault
3. Open the same video note on mobile
4. Watch inside Obsidian and keep taking notes without jumping out to another app

## Core Workflow

### 1. Bind a note to a media source

Use a `timestamp-url` block:

````markdown
```timestamp-url
Amy-Mashed potato and rice noodles | https://www.youtube.com/watch?v=example
```
````

This creates a reopenable media button in reading mode and gives Smart Media Notes a source to associate with timestamps and subtitles.

### 2. Watch and take notes

While the media is open, run:

`Insert timestamp based on videos current play time`

This inserts:

````markdown
```timestamp
00:42
```
````

You can also add a subhead:

````markdown
```timestamp
#Key idea
00:42
```
````

### 3. Import subtitles

Run:

`Import subtitle file for current media`

Then you can:

- show the current subtitle as an overlay
- browse all subtitle lines below the player
- click a subtitle line to jump playback
- insert the current subtitle into your note

### 4. Reopen later from the library

Open:

`Open media library sidebar`

The library keeps your saved media entries, timestamps, subtitles, RSS subscriptions, vault media folders, and desktop media folders together in one place.

### Insert a full subtitle transcript into a note

1. Add a `timestamp-url` block to the note, select a media URL/path, or open the media player.
2. Place the cursor where the transcript should go and run `Insert subtitle transcript`.
3. Click `Choose from vault` to search `.srt` / `.vtt` files by path, including subfolders, or use `Choose from device`.
4. Switch to reading mode and click any subtitle sentence to open its media and jump to the corresponding time.

Subtitles are inserted into a dedicated `smn-transcript` code block. In reading mode and Live Preview, it becomes a compact subtitle reader card. Newly imported cues flow into **one continuous paragraph**, independent of the theme's paragraph spacing. English text retains word spacing; Chinese cues join without extra spaces. The previous Markdown insertion setting has been removed; existing Markdown subtitle links still work.

- Use the arrow beside the title to collapse or expand the card.
- While the matching media plays in Smart Media Notes, the current sentence is highlighted automatically. Highlighting clears during subtitle gaps and when another media source is opened. This also works without importing subtitles into the player's subtitle browser. Synchronization requires playback-time feedback: external players and iframe players without time feedback (including Bilibili iframe mode) cannot synchronize highlighting.
- Click a sentence, or focus it and press Enter/Space, to seek to its timestamp.
- Click **Layout** to edit text and paragraph breaks. Insert a **blank line** to start a new paragraph; a single newline continues the current paragraph. You can also split one cue into multiple paragraphs while retaining its timestamp. Keep the source and time markers when editing.
- Use the toolbar to change text size or copy the transcript, preserving your paragraph breaks.
- In **reading mode**, VocabLab can mark saved words in the transcript and show their word-note popups. Word interactions remain available during playback and do not trigger sentence seeking. VocabLab's reader currently excludes Live Preview.

The block stores the media source once and keeps each timestamp next to editable text:

````markdown
```smn-transcript
source: "Videos/lesson.mp4"
title: "Lesson transcript"

[00:01.250 --> 00:04.000] The first sentence.
[00:04.500 --> 00:08.000] The next sentence continues in the same paragraph.

[00:09.000 --> 00:12.000] A blank line starts a new paragraph.
```
````

New imports store both start and end times so highlighting respects subtitle gaps. Older `[timestamp]` markers remain supported: they stay active until the next cue starts, and the last cue stays active until the player closes or changes source. Millisecond timestamps are retained; playback precision depends on the player. You can also edit the block directly in source mode. If the block changes while the layout editor is open, saving is rejected to protect newer edits; reopen **Layout** to retry.

To use the reader card with a previously inserted Markdown transcript, wrap its subtitle links in a `smn-transcript` code fence; this legacy format still ignores its old blank lines. Each such block must refer to one media source and contain only subtitle links, so unrelated note text is never discarded. Reimporting a subtitle file creates the current block format with paragraph support.

The media source is saved in the code block or each Markdown sentence link. Selecting another video in the player does not change existing transcript links. Source selection prefers the selected URL/path, then the nearest preceding `timestamp-url` block (or the first block if the cursor is above all of them), then the active media. Vault paths are stored independently of temporary resource URLs, so links can reopen media after restarting Obsidian. Keep the media at the same path; local desktop paths require access to that file on the device.

This command converts subtitle text directly into the note. Use `Import subtitle file for current media` separately when you also want the player overlay and subtitle browser; that dialog also supports `Choose from vault`.

## What It Can Do

- Open media from web URLs, vault files, and desktop file paths
- Play many direct video and audio URLs inside Obsidian
- Play HLS streams from `.m3u8` when the stream allows browser/WebView playback
- Open Bilibili video links and try direct playback when available
- Resolve supported page links to direct streams with `yt-dlp`
- Sync resolved direct URL mappings through the vault
- Insert clickable `timestamp` and `timestamp-url` code blocks
- Convert selected time text into timestamp blocks
- Show subtitle overlay and subtitle browser
- Manage subtitles inside the Smart Media Library
- Record voice notes into the vault
- Browse podcast RSS feeds
- Browse vault media folders
- Browse local desktop media folders
- Use dictation mode for language learning
- Use mobile timestamp rail while the player is open

## Install

### Release Install

1. Download `manifest.json`, `main.js`, and `styles.css` from the latest release.
2. Create this folder in your vault if it does not exist:

```text
.obsidian/plugins/smart-media-notes
```

3. Copy the three files into that folder.
4. Restart Obsidian or reload community plugins.
5. Enable `Smart Media Notes` in `Settings -> Community plugins`.

### Manual Build

```bash
git clone https://github.com/NchuYJ/obsidian-smart-media-notes.git
cd obsidian-smart-media-notes
npm install
npm run build
```

Then copy:

- `main.js`
- `manifest.json`
- `styles.css`

into:

```text
{your-vault}/.obsidian/plugins/smart-media-notes/
```

## Direct Playback

### Bilibili playback

Choose the default for pasted links under **Settings → Smart Media Notes → Video & audio → Bilibili playback**. In **Smart Media Library → Saved Media**, use **Source** to override it for one item. **Default** follows the setting. Reopen the item after changing its source.

| Source | How to use it |
| --- | --- |
| **Original page** | Paste a Bilibili page link to open the embedded player. This is the default for new installations. |
| **Cookie** | Enter your **Bilibili cookie** in Video & audio. SMN requests a stream from Bilibili when you open the item. Existing installations with built-in direct playback enabled keep this mode. |
| **yt-dlp** | Choose this source to show the resolver and format controls. Resolve the page on desktop, then open the saved item. |

The Cookie setting is a sensitive login credential stored in plugin data. Keep that data private. Only the built-in resolver uses this setting. Short links expand without credentials. A missing or failed stream falls back to the original player. A saved yt-dlp link cannot override a Cookie or Original page selection.

### yt-dlp resolver

1. Install `yt-dlp` on desktop. Set **yt-dlp executable path** in **Video & audio** if needed. **Use cached direct URLs** controls ordinary page links. Bilibili has its own source setting above.
2. In **Smart Media Library → Saved Media**, choose **Source → yt-dlp** for Bilibili. Click **Resolve** or **Refresh**. You can also select a page link in a note and run **Resolve direct URL with yt-dlp**.
3. Choose **Format**. **Combined** carries picture and sound in one stream and cannot be split here. **Separate tracks** lets you choose a video format and a matching **Audio** track. Labels include the available resolution, container, codec, language, bitrate and format ID. If the site provides only one type of stream, the format is labelled **Video only** or **Audio only**.
4. For a pair, set **Tracks** to **Video + audio**, **Video only** or **Audio only**. The player requests only the selected tracks. Both links stay saved so you can switch again after syncing to a phone. If one track fails, try the other by itself.
5. Open the item again to apply your choice. For sites other than Bilibili, set the item to **Direct**. Changing format preserves your source choice.

The selected URL or pair, track mode and format details are saved in the vault. Other formats stay in memory for up to 40 recently resolved pages. After a restart, **Tracks** still works for a saved pair. **Refresh** on desktop restores the full format menu and reuses saved format IDs when available.

Paired playback needs both links to be valid. Single-track playback checks the selected link's expiry independently. SMN allows a five-minute margin for `expire` and `deadline` timestamps and caches undated links for six hours. A site can still reject an unexpired link with HTTP 403, especially on a different network or device.

### Site preferences

Open **Video & audio → yt-dlp site settings** and choose a website. Expand **Default and recommended arguments** to compare both selectors and see which is active. The shared arguments are `--dump-single-json --skip-download --no-playlist`. A numeric **Direct URL quality** caps video height in the menu and the selectors. If the requested format is unavailable, SMN retries once without `-f`.

The default favors combined MP4 and WebM. Enable a site's recommendation to adjust the automatic choice. Refresh to update the choices for an existing item.

| Site | Recommended order |
| --- | --- |
| YouTube | HTTPS MP4, H.264 with M4A, WebM |
| Bilibili | H.264 with M4A, HTTPS MP4, WebM |
| Vimeo | MP4, HLS, WebM |
| TED | MP4, HLS |
| Dailymotion | HLS, MP4, WebM |
| Twitch | HLS, MP4 |
| X, Twitter, Instagram | MP4, WebM |
| Other sites | MP4, WebM, HLS, best available |

### How sync works

The file `smart-media-notes-direct-url-map.json` lives under **Storage → Subtitle storage folder**. It can sync with the vault and may contain signed URLs. Avoid sharing it publicly. Mobile can try a synced selection while it remains valid. Resolving and refreshing require desktop.

### Important limitations

- Some sites return direct links that expire and need refresh
- Some sites require headers, cookies, or blocked cross-origin requests
- Some sites only expose streams that Obsidian cannot play directly
- YouTube direct playback is best-effort and depends on what `yt-dlp` can resolve into a browser-playable stream

If direct playback fails, you can switch a saved item back to `Original` mode in the Smart Media Library.

### YouTube still fails: choose a playback route

1. **Online viewing:** choose **Original** in Smart Media Library to use the source page player on desktop. Mobile can open the original page externally with its timestamp. Embedding and access remain subject to the site's restrictions.
2. **Reliable local study:** use a local MP4 that you are authorized to use. Link the MP4 in your note and open it with SMN. Keep the original page link as a separate source reference. H.264 video with AAC audio is the preferred compatibility target.
3. **Experimental direct streaming:** check the installed `yt-dlp` and its documented `yt-dlp-ejs` / JavaScript runtime dependencies. An extraction failure is different from browser network or decoding errors. More format retries cannot guarantee that a site will accept the resulting media requests.

The official [yt-dlp dependencies](https://github.com/yt-dlp/yt-dlp#dependencies) explain that ffmpeg merges separate video and audio **files**. `--get-url` and SMN's `--dump-single-json --skip-download` extraction do not run that merge or create a stable combined URL. No local proxy, cookie collection or automatic media downloader is started by this plugin.

If you already have separate **local** video and audio files, the included helper produces one MP4:

```powershell
python scripts/prepare_local_media.py "C:\Media\lecture-video.mp4" "C:\Media\lecture.mp4" --audio "C:\Media\lecture-audio.m4a"
```

This requires the ffmpeg executable on PATH (or pass `--ffmpeg "C:\tools\ffmpeg.exe"`). It remuxes without re-encoding by default. If the original codecs cannot play in Obsidian, add `--transcode` to convert to H.264/AAC. It accepts local files only, never overwrites an existing output, and does not download anything. Store the result inside the vault if it should sync; local playback does not depend on expiring remote URLs.

## Mobile Workflow

Sync vault-relative files and their attachments before opening a note on a phone.

### Mobile video notes

With a synced direct URL map, supported links can open in Obsidian's own player on mobile instead of always jumping to another app.

### Mobile timestamp rail

When the player squeezes the note area, Smart Media Notes can replace that narrow note pane with a timestamp rail so you can:

- jump through timestamps quickly
- preview nearby note content
- optionally enter edit mode through a command

### Why this matters

It makes mobile note review feel closer to desktop:

- player stays visible
- timestamps stay reachable
- notes stay connected to the media instead of being hidden behind app switches

## Subtitles and Sync

Imported subtitle files are stored in your vault subtitle folder, `Subtitles` by default.

Smart Media Notes also writes a sync index:

```text
Subtitles/smart-media-notes-subtitles.json
```

That lets other devices reconnect media links to subtitle files even when plugin `data.json` is not synced.

Useful maintenance commands:

- `Reconcile synced subtitle index`
- `Reconcile saved media collection`

Use them after deleting or renaming:

- subtitle files
- media links
- video notes
- saved media entries

## Main Features

### Smart Media Player

- supports video and audio
- supports vault files and many direct media URLs
- supports page-link workflows through `yt-dlp`
- supports fallback behavior when embedding is blocked

### Subtitle Tools

- import `.srt` and `.vtt`
- show current subtitle as overlay
- browse subtitle rows below the player
- click subtitle lines to jump
- insert subtitle text into notes
- manage subtitle mappings from the library

### Smart Media Library

The library can manage:

- saved media entries
- timestamps linked to those entries
- subtitle mappings and unused subtitle files
- podcast RSS subscriptions
- vault media folders
- local desktop media folders

### Voice Notes

Run the recording commands to store audio in the voice database and insert an inline player. References use this format (the ID below is illustrative):

````markdown
```voice-bar
smn-db:Attachments%2Fvoice-notes%2Fsmn-voice.db#aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa
```
````

Existing blocks containing an audio-file path still play. Use **Manage voice database** for recordings and **Move this note’s legacy voice recordings into database** to migrate an edited note without deleting its originals. See [native notes and storage](docs/native-reading-notes.md).

### Dictation Mode

Dictation mode is useful for language learning:

- loop the current subtitle segment
- move to previous or next segment
- hide subtitle text while keeping timing anchors
- reveal and compare typed text against the original subtitle

## Commands

Main commands include:

- `Open media player (copy url or path and use hotkey)`
- `Insert timestamp based on videos current play time`
- `Convert selected time text to timestamp block`
- `Open media library sidebar`
- `Import subtitle file for current media`
- `Insert subtitle transcript`
- `Insert current subtitle with timestamp`
- `Resolve direct URL with yt-dlp`
- `Reconcile saved media collection`
- `Reconcile synced subtitle index`
- `Toggle mobile timestamp rail`
- `Toggle mobile timestamp rail edit mode`
- `Toggle dictation mode`
- `Reveal dictation answer (compare with selected text)`
- `Start voice recording`
- `Stop voice recording and save note`

## Settings

- **Markdown notes** controls reading-mode annotations. Editing shows the full Markdown. Disabling passage highlights keeps the navigation links. The horizontal folded style keeps the title, tags and expand control. A blank background uses the theme's folded style and a transparent expanded region.
- **Storage → Recordings** includes **Manage recordings**. By default, deleting the final reference to a recording removes the unshared audio. Undo can restore automatic removals until database compaction. Compaction keeps a `.bak` snapshot.
- **Video & audio** accepts one media folder or RSS subscription per line. Use a vault folder or Windows folder path, and `Title | URL` or a bare feed URL. **Auto insert library note** adds a `timestamp-url` block and source line to the active editor. On mobile the timestamp rail can expand to show nearby note text.
- **Subtitles & dictation** controls the active line, scrollable list and repeat gap. **Infinite** repeats a sentence until you change it. Use `{time}` and `{text}` in the subtitle templates. **Include subtitle with timestamp** appends the formatted line below the timestamp block.
- **Storage** changes future saves. Existing files stay in place. **Apply shared layout** uses `voice/`, `subtitles/` and `exports/books/` under the shared folder. Each book can keep its own annotation folder with `images/`, `audio/`, `files/` and `voice/smn-voice.db`. Chapters share the book database. Book illustrations stay in `_resources/assets/`. Book exports include only the recordings referenced by the exported annotations. VocabLab manages its own vocabulary and pronunciation databases.

## Best Use Cases

Smart Media Notes is especially good for:

- language learning from subtitled video
- lecture and course notes
- interview review
- documentary study
- podcast study notes
- research workflows that need timestamped evidence

## Tutorial

For a guided walkthrough, see [TUTORIAL.md](./TUTORIAL.md).

## Development

```bash
npm install
npm run dev
npm run check:english
npm run build
npm test
```

Project structure:

```text
src/
  main.ts
  settings.ts
  utils.ts
  media/
    bilibiliResolver.ts
  view/
    VideoContainer.tsx
    VideoView.tsx
```

## Acknowledgments

Derived from [ObsidianTimestampNotes](https://github.com/juliang22/ObsidianTimestampNotes) by [juliang22](https://github.com/juliang22).

## License

MIT
