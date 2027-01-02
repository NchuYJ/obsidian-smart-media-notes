# Smart Media Notes 1.5 user guide

[中文使用手册](guide-zh.md) · [Installation](../README.md#install) · [Release notes](../releases/1.5.0.md)

## Your first media note

1. Enable Smart Media Notes in Obsidian 1.7.2 or later. For manual updates, replace `main.js`, `manifest.json` and `styles.css` in the existing plugin folder and reload the plugin. Keep your settings and vault files.
2. Open a Markdown note in editing mode. Select one media URL or path. Search the command palette for **Open media player**. The command opens the source and turns your selection into a reusable `timestamp-url` block. Alternatively, paste the example below into a blank note and open it in Reading view.
3. Start playback. At an interesting moment, place the cursor on a new line and run **Insert timestamp based on videos current play time**. Write a question or summary below the marker. Assign a hotkey if you do this often.
4. Reopen the source button before using a timestamp. The media player must expose its position for accurate navigation. The **Pause player**, **Seek Forward** and **Seek Backward** commands work with the built-in player.
5. Run **Open media library sidebar** to revisit saved sources. **Auto insert library note** adds a source block to the active editor when opening a library item. Leave it off when reviewing material without editing the note.

## Playing an HLS link

This example uses a public TED master playlist. Availability depends on the provider. Copy the whole fenced block into Markdown.

````markdown
```timestamp-url
TED lesson | https://hls.ted.com/project_masters/12125/manifest.m3u8
```
````

Choose the master playlist when the provider offers one. It describes the available resolutions, audio groups and optional subtitles. A single child playlist can contain only the picture or sound. SMN recognizes `.m3u8` links with query parameters and HLS entries explicitly identified by its desktop resolver. Keep signed parameters intact and private.

The player loads the master, selects a rendition, requests its media playlist and buffers successive segments. Separate HLS audio renditions are handled by the streaming engine. The **Tracks** menu for paired HTTP files has a different purpose. A direct HLS link works without an external resolver, a local server or a conversion step.

On desktop and compatible Android WebViews SMN prefers hls.js with MediaSource. On iOS it tries native inline HLS first when available. A compatible second engine can be tried once during startup. If automatic playback is blocked, tap Play. Closing the player stops the session and releases the media element. Ordinary WebView caching may still apply.

Seeking in a recording requests segments near the selected position. The timeline of a live stream may only cover a moving window. For repeatable study, use an on-demand recording with a stable address.

| Symptom | Check |
| --- | --- |
| `manifestLoadError` | Open the current master address. A login page, expired URL or inaccessible server cannot supply a usable playlist. |
| `levelLoadError`, `audioTrackLoadError` or `fragLoadError` | A child playlist or segment may use a different CDN. Each resource fetched by hls.js needs browser access from Obsidian. |
| HTTP 401 or 403 | Confirm that you have permission and a current address. Refresh a saved direct link on desktop or use the original provider page. |
| `media error 3` or `4` | Check codec support and source accessibility. A local H.264/AAC MP4 can help isolate a streaming problem. |
| Picture without sound | Check mute, system output and whether you selected a video-only child URL. Reopen the master. |
| No SMN subtitle rows | Import an SRT or VTT for the active source. Built-in HLS captions do not automatically create an editable SMN transcript. |

## Choosing a source

| Source | What to do |
| --- | --- |
| Vault file | Run **Open media from vault**. Sync both the note and media file to use the same path on another device. |
| Desktop file | Run **Open local media file**. An absolute path is device-specific. |
| Web page | Try **Original** first. An embedded player may restrict time reporting. YouTube can open externally on mobile. |
| Bilibili | Choose **Original page**, **Cookie** or **yt-dlp** in **Video & audio**. The library **Source** overrides the setting for one item. Protect any login cookie stored in plugin settings. |
| Desktop resolver | Install yt-dlp if needed. In **Saved Media**, resolve the page, choose **Format**, select **Audio** for a separate pair and reopen the item. **Tracks** can play either component alone. |

Only the chosen link or pair is saved in the direct URL map. Temporary URLs may expire or be restricted to one device or network. Refresh on desktop. See [site preferences](../README.md#site-preferences) and [direct playback limitations](../README.md#important-limitations).

## Subtitles, transcripts and listening

Use **Import subtitle file for current media** for playback navigation. Enable **Subtitle overlay** and **Subtitle browser** independently. Select a row to seek. **Insert current subtitle with timestamp** quotes one cue. Set the template under **Subtitles & dictation** with `{time}` and `{text}`.

Use **Insert subtitle transcript** to keep a readable copy in a note. Choose an SRT or VTT from the vault or device. In Reading view, click a sentence to seek, select text to copy, or choose **Layout** to change paragraphs. Blank lines start new paragraphs. Retain the source and timestamp markers. If another edit changes the block, reopen Layout before saving.

For dictation, load timed subtitles, choose a repeat count and gap, then run **Toggle dictation mode**. Listen, type an answer and select it before **Reveal dictation answer**. Move between segments with **Dictation: Previous segment** and **Dictation: Next segment**. Infinite repetition continues until you change the segment.

## Books, notes and recordings

On desktop, run **Import book** for an EPUB. Verify the proposed chapters, images and destination. For a PDF, follow the [local conversion guide](document-conversion.md) before importing. The library's **Books** section opens contents and chapter notes. The [book guide](reading-books.md) covers organization. Use **Export book as EPUB or Markdown archive** to create a separate copy.

Use **Start voice recording** in an editable note and **Stop voice recording and save note** in the same editor. A `voice-bar` block refers to a recording in `smn-voice.db`. A book annotation may use its own database. Keep the database with its references. Review the [recording and cleanup rules](native-reading-notes.md) before deleting the last reference or compacting a database.

## Mobile and storage checklist

- Set **Storage** before capturing a large collection. Changing a folder affects future saves. Back up the vault before reorganizing existing files.
- Sync notes, referenced media, subtitles, book annotation folders and recording databases. Avoid concurrent edits to the same database. A desktop absolute path cannot identify a file on a phone.
- Use **Toggle mobile timestamp rail** when a split pane leaves little room for the note. **Toggle mobile timestamp rail edit mode** enables changes to nearby notes.
- Run **Reconcile saved media collection** or **Reconcile synced subtitle index** after sync if entries appear missing. Check the vault paths first.
- Keep `data.json`, signed links and `smart-media-notes-direct-url-map.json` out of public repositories. A link inside a shared Markdown note is visible to its readers.

## How the modules fit together

`src/media/hls.ts` manages engine selection, buffering events, error recovery and teardown. `src/view/players/HlsPlayer.tsx` connects that session to React. `VideoContainer` coordinates timestamps, subtitles and dictation. The `media`, `library`, `subtitles`, `documents`, `notes`, `storage` and `voice` directories separate playback, indexing and file operations. Run `npm ci`, `npm run check:english`, `npm test` and `npm run build` to reproduce the local checks.
