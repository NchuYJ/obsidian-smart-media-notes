# Smart Media Notes 1.5 使用手册

## 用 TED 链接建立第一篇视频笔记

新建一篇 Markdown 笔记，将下面的代码块完整粘贴进去。切换到阅读视图，点击 **TED 练习**。如果没有自动播放，点一下播放器上的播放键。

````markdown
```timestamp-url
TED 练习 | https://hls.ted.com/project_masters/12125/manifest.m3u8
```
````

也可以在编辑模式下选中完整链接，在命令面板搜索 **Open media player**。SMN 会用一个可再次打开的媒体块替换选中的链接。直接播放 `.m3u8` 无需安装 yt-dlp 或 FFmpeg。

1. 播放到想记录的位置，在笔记新的一行执行 **Insert timestamp based on videos current play time**，然后在下方写下问题或心得。
2. 用 **Open media library sidebar** 打开媒体库。以后回看时，先打开对应的媒体，再点时间戳跳转。
3. 需要整段字幕时，用 **Import subtitle file for current media** 加载 SRT 或 VTT。点击字幕行可以跳转。**Insert current subtitle with timestamp** 会将当前句和时间一起插入笔记。
4. 想把全文留在笔记里，用 **Insert subtitle transcript**。阅读视图里的句子可以点击，**Layout** 能编辑文字和段落。用空行分段，保留时间标记和来源。
5. 打开 **Toggle dictation mode** 练习听写。在 **Subtitles & dictation** 设置循环次数和间隔。选中自己的答案，执行 **Reveal dictation answer** 对照原文。

## 选对播放来源

| 使用场景 | 操作 |
| --- | --- |
| TED 或其他 HLS 点播 | 优先保存主清单。主清单包含清晰度和音轨的对应关系，单独复制视频子清单可能没有声音。 |
| 普通网页 | 先试 **Original**。部分网页播放器无法向插件提供播放时间。 |
| Bilibili | 在 **Video & audio** 选择原网页、Cookie 或 yt-dlp。媒体库的 **Source** 可以覆盖单个条目的默认方式。 |
| 已通过 yt-dlp 解析 | 在桌面端 **Resolve**，从 **Format** 选择格式。若音视频分离，再选 **Audio**，通过 **Tracks** 决定同时播放或只播放其中一轨。重新打开后生效。 |
| 手机离线复习 | 将有权使用的媒体放入库中，使用 **Open media from vault**，同步笔记、媒体文件和字幕。网页链接需要网络。 |

HLS 播放器会依次读取主清单、子清单和分片。桌面和支持 MediaSource 的 Android 环境优先使用 hls.js，iOS 支持原生 HLS 时优先使用系统播放器。点播可拖动进度，直播可以回看的范围由服务端决定。关闭播放器会结束本次播放会话，系统仍可能保留网络缓存。

| 遇到的问题 | 排查顺序 |
| --- | --- |
| `manifestLoadError` | 检查链接是否过期、是否返回登录网页、主清单能否访问。 |
| `levelLoadError`、`audioTrackLoadError`、`fragLoadError` | 分别检查视频子清单、音频子清单和媒体分片。它们可能来自不同域名，跨域权限需要分别满足。 |
| HTTP 403 | 检查授权、地址有效期和网络环境。已保存的直链可在桌面端刷新。 |
| 有画面没声音 | 检查静音和输出设备，再确认使用的是主清单，且没有选择纯视频。 |
| 有画面但没有字幕列表 | 流媒体内置字幕不会自动生成 SMN 笔记。需要可编辑的字幕时，单独导入 SRT 或 VTT。 |

## 书籍、录音与同步

桌面端用 **Import book** 导入 EPUB。PDF 可以先按[转换指南](document-conversion.md)处理。打开媒体库 **Books**，从目录进入章节。在手机上同步整本书的文件夹，包含图片和 `annotation/`，即可继续阅读和批注。导入和导出书籍在桌面完成。

在编辑器里运行 **Start voice recording**，回到同一篇笔记运行 **Stop voice recording and save note**。`voice-bar` 保存的是引用，音频保存在 `smn-voice.db`，书籍批注可能有各自的数据库。请同步引用和数据库，避免两台设备同时改动同一个数据库。默认设置下删掉最后一处引用会触发录音清理，压缩数据库前先备份。

手机分屏时可打开 **Toggle mobile timestamp rail**，在时间戳栏快速跳转。**Storage** 里修改文件夹只影响后续保存。同步后若媒体或字幕缺失，先检查相对路径，再执行 **Reconcile saved media collection** 或 **Reconcile synced subtitle index**。Cookie、签名直链、插件设置和直链映射文件应保密。

参阅[英文手册](user-guide.md)、[录音和批注](native-reading-notes.md)、[书籍管理](reading-books.md)及[网站解析建议](../README.md#site-preferences)。
