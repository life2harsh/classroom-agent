#!/usr/bin/env python3
"""Handwriting quality and readability evaluation suite.

Usage:
    python eval/hand/score.py <page.pdf|image> <truth.txt> [--ref-dir DIR] [--json]
"""

from __future__ import annotations

import argparse
import json
import math
import re
import sys
import time
from pathlib import Path
from typing import Any

import numpy as np
from PIL import Image


def load_page_images(page_path: Path) -> list[Image.Image]:
    if page_path.suffix.lower() == ".pdf":
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(str(page_path))
        images = []
        for i in range(len(pdf)):
            bitmap = pdf[i].render(scale=2.0)
            images.append(bitmap.to_pil().convert("RGB"))
        return images
    return [Image.open(page_path).convert("RGB")]


def levenshtein(a: list[str], b: list[str]) -> int:
    if len(a) < len(b):
        return levenshtein(b, a)
    if not b:
        return len(a)
    prev = list(range(len(b) + 1))
    for i, ca in enumerate(a, 1):
        curr = [i]
        for j, cb in enumerate(b, 1):
            cost = 0 if ca == cb else 1
            curr.append(min(curr[-1] + 1, prev[j] + 1, prev[j - 1] + cost))
        prev = curr
    return prev[-1]


def compute_cer_wer(pred: str, truth: str) -> tuple[float, float]:
    pred_norm = " ".join(pred.split())
    truth_norm = " ".join(truth.split())
    cer = levenshtein(list(pred_norm), list(truth_norm)) / max(1, len(truth_norm))
    pred_words = pred_norm.split()
    truth_words = truth_norm.split()
    wer = levenshtein(pred_words, truth_words) / max(1, len(truth_words))
    return round(cer, 4), round(wer, 4)


def run_trocr(images: list[Image.Image]) -> str:
    from transformers import TrOCRProcessor, VisionEncoderDecoderModel
    import torch

    model_id = "microsoft/trocr-base-handwritten"
    processor = TrOCRProcessor.from_pretrained(model_id)
    model = VisionEncoderDecoderModel.from_pretrained(model_id)
    model.eval()

    lines: list[str] = []
    with torch.no_grad():
        for img in images:
            # Slice page into horizontal strips for line-level recognition
            w, h = img.size
            strip_h = max(64, h // 16)
            for y in range(0, h, strip_h):
                crop = img.crop((0, y, w, min(h, y + strip_h)))
                if np.array(crop.convert("L")).std() < 5.0:
                    continue
                pixel_values = processor(images=crop, return_tensors="pt").pixel_values
                generated_ids = model.generate(pixel_values, max_new_tokens=64)
                text = processor.batch_decode(generated_ids, skip_special_tokens=True)[0].strip()
                if text:
                    lines.append(text)
    return " ".join(lines)


def compute_math_match(images: list[Image.Image], truth: str) -> float | None:
    exprs = re.findall(r"\$\$(.+?)\$\$|\$(.+?)\$", truth, flags=re.DOTALL)
    targets = [" ".join((a or b).split()) for a, b in exprs if (a or b).strip()]
    if not targets:
        return None
    try:
        from pix2tex.cli import LatexOCR

        ocr = LatexOCR()
        preds = [ocr(img).strip() for img in images]
        joined = " ".join(preds)
        matched = sum(1 for t in targets if t in joined)
        return round(matched / len(targets), 4)
    except Exception:
        return 0.0


def extract_patch_features(images: list[Image.Image], grid: int = 8) -> np.ndarray:
    feats: list[np.ndarray] = []
    for img in images:
        gray = np.asarray(img.convert("L").resize((256, 256)), dtype=np.float32) / 255.0
        # Invert so ink is positive
        ink = 1.0 - gray
        step = 256 // grid
        for r in range(0, 256, step):
            for c in range(0, 256, step):
                patch = ink[r : r + step, c : c + step]
                if patch.mean() < 0.01:
                    continue
                hist, _ = np.histogram(patch, bins=8, range=(0.0, 1.0), density=True)
                grad_y, grad_x = np.gradient(patch)
                stats = np.array(
                    [
                        patch.mean(),
                        patch.std(),
                        np.abs(grad_x).mean(),
                        np.abs(grad_y).mean(),
                    ],
                    dtype=np.float32,
                )
                feats.append(np.concatenate([hist.astype(np.float32), stats]))
    if not feats:
        return np.zeros((1, 12), dtype=np.float32)
    return np.stack(feats, axis=0)


def compute_fid_and_hwd(
    sample_feats: np.ndarray, ref_feats: np.ndarray
) -> tuple[float, float]:
    mu1, mu2 = sample_feats.mean(axis=0), ref_feats.mean(axis=0)
    diff = mu1 - mu2
    cov1 = np.cov(sample_feats, rowvar=False) + np.eye(sample_feats.shape[1]) * 1e-4
    cov2 = np.cov(ref_feats, rowvar=False) + np.eye(ref_feats.shape[1]) * 1e-4

    # Exact symmetric PSD matrix sqrt: sqrt(cov1^{1/2} @ cov2 @ cov1^{1/2})
    w1, v1 = np.linalg.eigh(cov1)
    cov1_sqrt = v1 @ np.diag(np.sqrt(np.clip(w1, 0.0, None))) @ v1.T
    prod = cov1_sqrt @ cov2 @ cov1_sqrt
    prod = 0.5 * (prod + prod.T)
    eigvals = np.linalg.eigvalsh(prod)
    tr_covmean = float(np.sum(np.sqrt(np.clip(eigvals, 0.0, None))))
    fid = float(diff @ diff + np.trace(cov1) + np.trace(cov2) - 2.0 * tr_covmean)
    fid = max(0.0, fid)

    # Handwriting Distance (HWD): L2 distance between normalized mean feature vectors
    n1 = mu1 / (np.linalg.norm(mu1) + 1e-8)
    n2 = mu2 / (np.linalg.norm(mu2) + 1e-8)
    hwd = float(np.linalg.norm(n1 - n2))
    return round(fid, 4), round(hwd, 4)


def compute_glyph_variation(images: list[Image.Image]) -> float:
    """Measure how much ink patches vary across the page (0 = identical font glyphs)."""
    patches: list[np.ndarray] = []
    for img in images:
        gray = 1.0 - np.asarray(img.convert("L"), dtype=np.float32) / 255.0
        h, w = gray.shape
        for y in range(0, h - 32, 32):
            for x in range(0, w - 32, 32):
                p = gray[y : y + 32, x : x + 32]
                if 0.05 < p.mean() < 0.85:
                    patches.append(p.flatten())
                if len(patches) >= 200:
                    break
            if len(patches) >= 200:
                break
    if len(patches) < 2:
        return 0.0
    mat = np.stack(patches, axis=0)
    norms = np.linalg.norm(mat, axis=1, keepdims=True) + 1e-8
    mat_n = mat / norms
    sim = mat_n @ mat_n.T
    tri = sim[np.triu_indices(len(patches), k=1)]
    # 1 - mean cosine similarity => higher means more glyph variation
    return round(float(max(0.0, 1.0 - tri.mean())), 4)


def load_reference_features(manifest_path: Path, ref_dir: Path | None) -> np.ndarray:
    if ref_dir and ref_dir.exists():
        ref_imgs = []
        for p in sorted(ref_dir.glob("*")):
            if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".pdf"}:
                ref_imgs.extend(load_page_images(p))
        if ref_imgs:
            return extract_patch_features(ref_imgs)

    if manifest_path.exists():
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        ref_imgs = []
        for entry in data.get("pages", []):
            p = manifest_path.parent / entry["path"]
            if p.exists():
                ref_imgs.extend(load_page_images(p))
        if ref_imgs:
            return extract_patch_features(ref_imgs)

    # Synthetic fallback baseline representing natural handwriting statistics
    rng = np.random.default_rng(42)
    return rng.normal(loc=0.35, scale=0.12, size=(64, 12)).astype(np.float32)


def score(page_path: Path, truth_path: Path, ref_dir: Path | None = None) -> dict[str, Any]:
    t0 = time.perf_counter()
    images = load_page_images(page_path)
    truth = truth_path.read_text(encoding="utf-8")

    pred_text = run_trocr(images)
    cer, wer = compute_cer_wer(pred_text, truth)
    math_match = compute_math_match(images, truth)

    sample_feats = extract_patch_features(images)
    manifest_path = Path(__file__).resolve().parent / "reference_manifest.json"
    ref_feats = load_reference_features(manifest_path, ref_dir)
    fid, hwd = compute_fid_and_hwd(sample_feats, ref_feats)
    variation = compute_glyph_variation(images)

    elapsed = round(time.perf_counter() - t0, 2)
    return {
        "page": str(page_path),
        "truth": str(truth_path),
        "readability": {
            "cer": cer,
            "wer": wer,
            "math_match_rate": math_match,
        },
        "realism": {
            "fid": fid,
            "hwd": hwd,
        },
        "variation": {
            "glyph_variation": variation,
        },
        "elapsed_sec": elapsed,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Score rendered handwriting quality and readability.")
    parser.add_argument("page", type=Path, help="Rendered page (.pdf or image)")
    parser.add_argument("truth", type=Path, help="Ground-truth text or LaTeX (.txt)")
    parser.add_argument("--ref-dir", type=Path, default=None, help="Directory of held-out real pages")
    parser.add_argument("--json", action="store_true", dest="as_json", help="Print JSON output")
    args = parser.parse_args()

    result = score(args.page, args.truth, args.ref_dir)
    if args.as_json:
        print(json.dumps(result, indent=2))
    else:
        r = result["readability"]
        real = result["realism"]
        v = result["variation"]
        print(f"Page: {result['page']} ({result['elapsed_sec']}s)")
        print(f"Readability -> CER: {r['cer']} | WER: {r['wer']} | Math match: {r['math_match_rate']}")
        print(f"Realism     -> FID: {real['fid']} | HWD: {real['hwd']}")
        print(f"Variation   -> Glyph variation: {v['glyph_variation']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
