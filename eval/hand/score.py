#!/usr/bin/env python3
"""Handwriting quality and readability evaluation suite.

Usage:
    python eval/hand/score.py <page.pdf|image> <truth.txt> [--ref-dir DIR] [--json]
"""

from __future__ import annotations

import argparse
import json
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


def segment_text_lines(img: Image.Image) -> list[Image.Image]:
    """Split a page into horizontal text-line crops using ink projection."""
    gray = np.asarray(img.convert("L"), dtype=np.float32) / 255.0
    ink = (1.0 - gray) > 0.15
    row_ink = ink.sum(axis=1)
    h, w = gray.shape
    lines: list[Image.Image] = []
    in_line = False
    start = 0
    for y in range(h):
        if row_ink[y] > 0 and not in_line:
            in_line = True
            start = max(0, y - 4)
        elif row_ink[y] == 0 and in_line:
            in_line = False
            end = min(h, y + 4)
            if end - start >= 8:
                lines.append(img.crop((0, start, w, end)))
    if in_line:
        end = h
        if end - start >= 8:
            lines.append(img.crop((0, start, w, end)))
    return lines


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
            for crop in segment_text_lines(img):
                pixel_values = processor(images=crop, return_tensors="pt").pixel_values
                generated_ids = model.generate(pixel_values, max_new_tokens=64)
                text = processor.batch_decode(generated_ids, skip_special_tokens=True)[0].strip()
                if text:
                    lines.append(text)
    return " ".join(lines)


def compute_math_match(images: list[Image.Image], truth: str) -> float | str | None:
    exprs = re.findall(r"\$\$(.+?)\$\$|\$(.+?)\$", truth, flags=re.DOTALL)
    targets = [" ".join((a or b).split()) for a, b in exprs if (a or b).strip()]
    if not targets:
        return None
    try:
        from pix2tex.cli import LatexOCR
    except ImportError:
        return "pix2tex not installed"

    ocr = LatexOCR()
    preds = [ocr(img).strip() for img in images]
    joined = " ".join(preds)
    matched = sum(1 for t in targets if t in joined)
    return round(matched / len(targets), 4)


def extract_inception_features(images: list[Image.Image]) -> np.ndarray:
    """Extract 2048-d Inception-v3 pool features from 299x299 page crops."""
    import torch
    from torchvision.models import Inception_V3_Weights, inception_v3

    weights = Inception_V3_Weights.DEFAULT
    model = inception_v3(weights=weights)
    model.fc = torch.nn.Identity()
    model.eval()
    preprocess = weights.transforms()

    crops: list[Image.Image] = []
    for img in images:
        w, h = img.size
        # Full page + 4 quadrants for stable covariance estimation
        crops.append(img)
        if w >= 64 and h >= 64:
            mw, mh = w // 2, h // 2
            crops.extend([
                img.crop((0, 0, mw, mh)),
                img.crop((mw, 0, w, mh)),
                img.crop((0, mh, mw, h)),
                img.crop((mw, mh, w, h)),
            ])

    batch = torch.stack([preprocess(c) for c in crops])
    with torch.no_grad():
        feats = model(batch).cpu().numpy()
    return feats.astype(np.float64)


def compute_fid_and_hwd(
    sample_feats: np.ndarray, ref_feats: np.ndarray
) -> tuple[float, float]:
    mu1 = sample_feats.mean(axis=0)
    mu2 = ref_feats.mean(axis=0)
    diff = mu1 - mu2

    dim = sample_feats.shape[1]
    cov1 = (
        np.cov(sample_feats, rowvar=False)
        if sample_feats.shape[0] > 1
        else np.zeros((dim, dim), dtype=np.float64)
    ) + np.eye(dim) * 1e-4
    cov2 = (
        np.cov(ref_feats, rowvar=False)
        if ref_feats.shape[0] > 1
        else np.zeros((dim, dim), dtype=np.float64)
    ) + np.eye(dim) * 1e-4

    w1, v1 = np.linalg.eigh(cov1)
    cov1_sqrt = v1 @ np.diag(np.sqrt(np.clip(w1, 0.0, None))) @ v1.T
    prod = cov1_sqrt @ cov2 @ cov1_sqrt
    prod = 0.5 * (prod + prod.T)
    eigvals = np.linalg.eigvalsh(prod)
    tr_covmean = float(np.sum(np.sqrt(np.clip(eigvals, 0.0, None))))
    fid = max(0.0, float(diff @ diff + np.trace(cov1) + np.trace(cov2) - 2.0 * tr_covmean))

    # HWD: cosine/L2 distance on normalized mean embeddings
    n1 = mu1 / (np.linalg.norm(mu1) + 1e-8)
    n2 = mu2 / (np.linalg.norm(mu2) + 1e-8)
    hwd = float(np.linalg.norm(n1 - n2))
    return round(fid, 4), round(hwd, 4)


def extract_glyph_crops(img: Image.Image, target_size: int = 24) -> list[np.ndarray]:
    """Extract normalized connected-component glyph crops from a page."""
    gray = 1.0 - np.asarray(img.convert("L"), dtype=np.float32) / 255.0
    mask = gray > 0.25
    h, w = mask.shape
    visited = np.zeros_like(mask, dtype=bool)
    crops: list[np.ndarray] = []

    for y in range(h):
        for x in range(w):
            if not mask[y, x] or visited[y, x]:
                continue
            stack = [(y, x)]
            visited[y, x] = True
            min_y = max_y = y
            min_x = max_x = x
            while stack:
                cy, cx = stack.pop()
                if cy < min_y:
                    min_y = cy
                if cy > max_y:
                    max_y = cy
                if cx < min_x:
                    min_x = cx
                if cx > max_x:
                    max_x = cx
                for ny, nx in ((cy - 1, cx), (cy + 1, cx), (cy, cx - 1), (cy, cx + 1)):
                    if 0 <= ny < h and 0 <= nx < w and mask[ny, nx] and not visited[ny, nx]:
                        visited[ny, nx] = True
                        stack.append((ny, nx))
            bh = max_y - min_y + 1
            bw = max_x - min_x + 1
            if 6 <= bh <= 80 and 4 <= bw <= 80:
                crop = Image.fromarray((gray[min_y : max_y + 1, min_x : max_x + 1] * 255).astype(np.uint8))
                resized = np.asarray(crop.resize((target_size, target_size)), dtype=np.float32) / 255.0
                norm = np.linalg.norm(resized)
                if norm > 1e-4:
                    crops.append(resized.flatten() / norm)
            if len(crops) >= 150:
                return crops
    return crops


def compute_glyph_variation(images: list[Image.Image]) -> float:
    """Measure pairwise dissimilarity among each glyph's nearest repeated matches."""
    crops: list[np.ndarray] = []
    for img in images:
        crops.extend(extract_glyph_crops(img))
        if len(crops) >= 150:
            break
    if len(crops) < 2:
        return 0.0

    mat = np.stack(crops[:150], axis=0)
    sim = mat @ mat.T
    np.fill_diagonal(sim, -1.0)
    # For each glyph, its closest match is a repeated occurrence of the same letter.
    # Identical font glyphs have max cosine similarity ~1.0 -> variation ~0.0.
    best_sims = sim.max(axis=1)
    return round(float(max(0.0, 1.0 - best_sims.mean())), 4)


def load_reference_features(manifest_path: Path, ref_dir: Path | None) -> np.ndarray:
    ref_imgs: list[Image.Image] = []
    if ref_dir and ref_dir.exists():
        for p in sorted(ref_dir.glob("*")):
            if p.suffix.lower() in {".png", ".jpg", ".jpeg", ".pdf"}:
                ref_imgs.extend(load_page_images(p))

    if not ref_imgs and manifest_path.exists():
        data = json.loads(manifest_path.read_text(encoding="utf-8"))
        for entry in data.get("pages", []):
            p = manifest_path.parent / entry["path"]
            if p.exists():
                ref_imgs.extend(load_page_images(p))

    if not ref_imgs:
        raise FileNotFoundError(
            "No reference handwriting pages found. Pass --ref-dir DIR or add pages under eval/hand/references/."
        )
    return extract_inception_features(ref_imgs)


def score(page_path: Path, truth_path: Path, ref_dir: Path | None = None) -> dict[str, Any]:
    t0 = time.perf_counter()
    images = load_page_images(page_path)
    truth = truth_path.read_text(encoding="utf-8")

    pred_text = run_trocr(images)
    cer, wer = compute_cer_wer(pred_text, truth)
    math_match = compute_math_match(images, truth)

    sample_feats = extract_inception_features(images)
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
