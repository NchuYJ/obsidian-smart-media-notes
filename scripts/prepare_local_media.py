"""Merge existing local video/audio into one MP4 for Smart Media Notes.

No network requests or downloads. Requires the ffmpeg executable.
"""
from __future__ import annotations

import argparse
import os
from pathlib import Path
import shutil
import subprocess
import tempfile


def local_file(value: str) -> Path:
    if "://" in value:
        raise argparse.ArgumentTypeError("Use an existing local file, not a URL.")
    path = Path(value).expanduser().resolve()
    if not path.is_file():
        raise argparse.ArgumentTypeError(f"Local file not found: {path}")
    return path


def media_command(video: Path, audio: Path | None, output: Path, ffmpeg: str, transcode: bool) -> list[str]:
    command = [ffmpeg, "-nostdin", "-hide_banner", "-loglevel", "error", "-n", "-i", str(video)]
    if audio:
        command += ["-i", str(audio)]
    command += ["-map", "0:v:0", "-map", "1:a:0" if audio else "0:a:0?"]
    command += ["-c:v", "libx264", "-preset", "medium", "-crf", "20", "-c:a", "aac"] if transcode else ["-c", "copy"]
    return command + ["-movflags", "+faststart", str(output)]


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("video", type=local_file)
    parser.add_argument("output", type=Path, help="New .mp4 path, optionally inside your vault")
    parser.add_argument("--audio", type=local_file, help="Separate local audio track")
    parser.add_argument("--ffmpeg", default="ffmpeg", help="Executable name or full path")
    parser.add_argument("--transcode", action="store_true", help="Convert to H.264/AAC instead of fast lossless remuxing")
    args = parser.parse_args()
    output = args.output.expanduser().resolve()
    if output.suffix.lower() != ".mp4":
        parser.error("The destination must end in .mp4.")
    if output.exists():
        parser.error("Destination already exists; choose a new name.")
    if not output.parent.is_dir():
        parser.error("Create the destination folder first.")
    executable = shutil.which(args.ffmpeg)
    if not executable:
        parser.error("ffmpeg was not found. Install its executable or pass --ffmpeg.")
    with tempfile.TemporaryDirectory(prefix="smn-media-", dir=output.parent) as directory:
        staged = Path(directory) / "merged.mp4"
        result = subprocess.run(media_command(args.video, args.audio, staged, executable, args.transcode), check=False)
        if result.returncode:
            parser.exit(1, "ffmpeg failed; no output was published. Try --transcode if the codecs do not fit MP4.\n")
        # Publish the finished file atomically without overwriting a newly created destination.
        try:
            os.link(staged, output)
        except FileExistsError:
            parser.exit(1, "Destination appeared during conversion; it was kept. Choose a new name.\n")
        except OSError as error:
            parser.exit(1, f"Could not publish the finished MP4 (filesystem must support hard links): {error}\n")
    print(f"Created: {output}")
    print("Link this local MP4 in the media note and reopen it from Smart Media Library.")


if __name__ == "__main__":
    main()
