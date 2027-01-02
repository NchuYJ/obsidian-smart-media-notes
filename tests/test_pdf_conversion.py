"""Adapter contract tests only; these do not measure PDF recognition quality."""
from contextlib import redirect_stderr
from importlib.util import module_from_spec, spec_from_file_location
import io
import json
from pathlib import Path
import sys
import tempfile
from types import ModuleType, SimpleNamespace
import unittest
from unittest.mock import patch

spec = spec_from_file_location("pdf_to_markdown", Path(__file__).parents[1] / "scripts" / "pdf_to_markdown.py")
adapter = module_from_spec(spec)
spec.loader.exec_module(adapter)


class ConversionTests(unittest.TestCase):
    def engine(self, *, fail=False, status="success"):
        observed = {}
        class Document:
            def save_as_markdown(self, path, **kwargs):
                if fail:
                    raise RuntimeError("Engine export failed")
                if kwargs["artifacts_dir"].is_absolute():
                    raise AssertionError("Image references must remain relative")
                assets = path.parent / kwargs["artifacts_dir"]
                assets.mkdir(exist_ok=True)
                (assets / "figure.png").write_bytes(b"fixture")
                path.write_text("# Paper\n\n![Figure](assets/figure.png)\n", encoding="utf-8")
            def save_as_json(self, path, **kwargs):
                path.write_text('{"texts":[{"prov":[{"page_no":2}]}]}', encoding="utf-8")
        class Options:
            def __init__(self, **kwargs):
                observed.update(kwargs)
        class Converter:
            def __init__(self, **kwargs):
                pass
            def convert(self, source):
                return SimpleNamespace(status=status, document=Document())
        modules = {}
        for name, fields in {
            "docling.datamodel.base_models": {"InputFormat": SimpleNamespace(PDF="pdf"), "ConversionStatus": SimpleNamespace(SUCCESS="success")},
            "docling.datamodel.pipeline_options": {"PdfPipelineOptions": Options},
            "docling.document_converter": {"DocumentConverter": Converter, "PdfFormatOption": lambda **kwargs: kwargs},
            "docling_core.types.doc": {"ImageRefMode": SimpleNamespace(REFERENCED="referenced")},
        }.items():
            module = ModuleType(name)
            module.__dict__.update(fields)
            modules[name] = module
        return modules, observed

    def test_exports_portable_assets_structure_and_provenance_without_copying_source(self):
        modules, observed = self.engine()
        with tempfile.TemporaryDirectory() as temporary, patch.dict(sys.modules, modules):
            root = Path(temporary)
            source = root / "论文.pdf"
            source.write_bytes(b"PDF fixture")
            output = root / "paper"
            result = adapter.convert(source, output, ocr=True, formulas=True)
            self.assertTrue(result.is_file())
            self.assertTrue((output / "assets/figure.png").is_file())
            self.assertIn("page_no", (output / "document.docling.json").read_text())
            meta = json.loads((output / "conversion.json").read_text(encoding="utf-8"))
            self.assertEqual(meta["source"], str(source.resolve()))
            self.assertEqual(len(meta["sha256"]), 64)
            self.assertTrue(observed["do_ocr"] and observed["do_formula_enrichment"])
            self.assertEqual(source.read_bytes(), b"PDF fixture")
            self.assertEqual(list(output.glob("*.pdf")), [])
            with self.assertRaises(FileExistsError):
                adapter.convert(source, output)

    def test_failed_and_partial_conversions_publish_nothing_and_clean_only_staging(self):
        for options in ({"fail": True}, {"status": "partial"}):
            modules, _ = self.engine(**options)
            with tempfile.TemporaryDirectory() as temporary, patch.dict(sys.modules, modules):
                root = Path(temporary)
                source = root / "paper.pdf"
                source.write_bytes(b"source")
                with self.assertRaises(RuntimeError):
                    adapter.convert(source, root / "output")
                self.assertEqual(list(root.iterdir()), [source])

    def test_invalid_paths_fail_before_loading_engine(self):
        with tempfile.TemporaryDirectory() as temporary:
            root = Path(temporary)
            source = root / "book.mobi"
            source.write_bytes(b"source")
            with self.assertRaises(ValueError):
                adapter.convert(source, root / "output")
            error = io.StringIO()
            with redirect_stderr(error):
                self.assertEqual(adapter.main([str(root / "missing.pdf"), str(root / "out")]), 1)
            self.assertIn("Conversion failed", error.getvalue())


if __name__ == "__main__":
    unittest.main()
