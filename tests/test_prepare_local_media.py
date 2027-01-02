import contextlib
import importlib.util
import io
from pathlib import Path
import tempfile
from types import SimpleNamespace
import unittest
from unittest.mock import patch

spec = importlib.util.spec_from_file_location("prepare_local_media", Path(__file__).resolve().parents[1] / "scripts" / "prepare_local_media.py")
media = importlib.util.module_from_spec(spec)
spec.loader.exec_module(media)


class LocalMediaTests(unittest.TestCase):
    def test_local_only_and_no_overwrite(self):
        with self.assertRaises(Exception):
            media.local_file("https://example.test/video")
        with tempfile.TemporaryDirectory() as directory:
            video, output = Path(directory) / "video.mp4", Path(directory) / "out.mp4"
            video.write_bytes(b"source")
            output.write_bytes(b"existing")
            with patch("sys.argv", ["prepare", str(video), str(output)]), contextlib.redirect_stderr(io.StringIO()):
                with self.assertRaises(SystemExit) as error:
                    media.main()
            self.assertEqual(error.exception.code, 2)
            self.assertEqual(output.read_bytes(), b"existing")

    def test_separate_tracks_and_transcode_flags(self):
        copied = media.media_command(Path("video.mp4"), Path("audio.m4a"), Path("out.mp4"), "ffmpeg", False)
        self.assertEqual(copied.count("-i"), 2)
        self.assertIn("1:a:0", copied)
        self.assertEqual(copied[copied.index("-c") + 1], "copy")
        transcode = media.media_command(Path("video.webm"), None, Path("out.mp4"), "ffmpeg", True)
        self.assertIn("libx264", transcode)
        self.assertIn("aac", transcode)

    def test_completed_file_is_published_and_failures_keep_destination_absent(self):
        for success in (True, False):
            with self.subTest(success=success), tempfile.TemporaryDirectory() as directory:
                video, output = Path(directory) / "video.mp4", Path(directory) / "out.mp4"
                video.write_bytes(b"source")

                def ffmpeg(command, **kwargs):
                    self.assertFalse(kwargs["check"])
                    Path(command[-1]).write_bytes(b"merged")
                    return SimpleNamespace(returncode=0 if success else 1)

                with patch("sys.argv", ["prepare", str(video), str(output)]), patch.object(media.shutil, "which", return_value="ffmpeg"), patch.object(media.subprocess, "run", side_effect=ffmpeg), contextlib.redirect_stdout(io.StringIO()), contextlib.redirect_stderr(io.StringIO()):
                    if success:
                        media.main()
                        self.assertEqual(output.read_bytes(), b"merged")
                    else:
                        with self.assertRaises(SystemExit):
                            media.main()
                        self.assertFalse(output.exists())
                self.assertEqual(sorted(path.name for path in Path(directory).iterdir()), ["out.mp4", "video.mp4"] if success else ["video.mp4"])


if __name__ == "__main__":
    unittest.main()
