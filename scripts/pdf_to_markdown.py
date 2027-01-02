#!/usr/bin/env python3
"""Optional local Docling adapter. No Obsidian or plugin runtime dependency."""
from __future__ import annotations

import argparse
import hashlib
from importlib.metadata import PackageNotFoundError, version
import json
from pathlib import Path
import shutil
import sys
import tempfile


def convert(source: Path, output: Path, *, ocr: bool = False, formulas: bool = False) -> Path:
    source = source.expanduser().resolve(strict=True)
    output = output.expanduser().resolve()
    if not source.is_file() or source.suffix.lower() != ".pdf":
        raise ValueError("Choose a local PDF file.")
    if output.exists():
        raise FileExistsError(f"Output already exists; choose a new folder: {output}")
    if not output.parent.is_dir():
        raise ValueError("Create the output parent folder first.")

    # Import lazily: --help and path checks work without installing model packages.
    try:
        from docling.datamodel.base_models import InputFormat, ConversionStatus
        from docling.datamodel.pipeline_options import PdfPipelineOptions
        from docling.document_converter import DocumentConverter, PdfFormatOption
        from docling_core.types.doc import ImageRefMode
    except ImportError as error:
        raise RuntimeError("Install Docling in this Python environment: python -m pip install docling") from error

    options = PdfPipelineOptions(
        do_ocr=ocr,
        do_table_structure=True,
        do_formula_enrichment=formulas,
        generate_picture_images=True,
        images_scale=2.0,
    )
    converter = DocumentConverter(format_options={InputFormat.PDF: PdfFormatOption(pipeline_options=options)})
    # Keep a temporary export next to the destination so relative image links survive publishing.
    with tempfile.TemporaryDirectory(prefix="smn-pdf-", dir=output.parent) as temporary:
        stage = Path(temporary)
        result = converter.convert(source)
        if result.status != ConversionStatus.SUCCESS:
            raise RuntimeError(f"PDF conversion was incomplete ({result.status}); no output published.")
        document = result.document
        # Docling resolves a relative artifacts_dir against each export's parent.
        # An absolute directory would embed staging paths and break after moving.
        assets = Path("assets")
        document.save_as_markdown(stage / "document.md", artifacts_dir=assets, image_mode=ImageRefMode.REFERENCED)
        document.save_as_json(stage / "document.docling.json", artifacts_dir=assets, image_mode=ImageRefMode.REFERENCED)
        if not (stage / "document.md").read_text(encoding="utf-8").strip():
            raise RuntimeError("No readable Markdown was produced. Try --ocr for a scanned document.")
        versions = {}
        for package in ("docling", "docling-core"):
            try:
                versions[package] = version(package)
            except PackageNotFoundError:
                versions[package] = "unknown"
        digest = hashlib.sha256()
        with source.open("rb") as stream:
            for chunk in iter(lambda: stream.read(1024 * 1024), b""):
                digest.update(chunk)
        provenance = {
            "schema": 1, "source": str(source), "sha256": digest.hexdigest(),
            "tools": versions, "ocr": ocr, "formulas": formulas,
            "markdown": "document.md", "structure": "document.docling.json",
            "notes": "Engine provenance retained; Obsidian page-jump mapping is not implemented.",
        }
        (stage / "conversion.json").write_text(json.dumps(provenance, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        # Exclusive creation prevents accidental replacement, including a concurrent export.
        output.mkdir()
        try:
            for child in stage.iterdir():
                shutil.move(str(child), str(output / child.name))
        except OSError as error:
            # Do not delete published files: another process may already have edited them.
            raise RuntimeError(f"Could not publish every file. Partial output retained at {output}") from error
    return output / "document.md"


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Convert a local journal PDF to Markdown, images and Docling JSON. Models may download on first use.")
    parser.add_argument("source", type=Path, help="Local PDF; never overwritten or copied")
    parser.add_argument("output", type=Path, help="New output folder; parent must exist")
    parser.add_argument("--ocr", action="store_true", help="Enable OCR for scanned or mixed documents")
    parser.add_argument("--formulas", action="store_true", help="Enable optional formula enrichment (extra model/time)")
    args = parser.parse_args(argv)
    try:
        print(convert(args.source, args.output, ocr=args.ocr, formulas=args.formulas))
        return 0
    except (OSError, RuntimeError, ValueError) as error:
        print(f"Conversion failed: {error}", file=sys.stderr)
        return 1


if __name__ == "__main__":
    raise SystemExit(main())
