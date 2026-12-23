#!/usr/bin/env python3
"""Check that each MC2 colour JPG's .head WCS puts Gaia stars on top of the stars
in the JPG, before the files are published on Zenodo.

For every cluster it detects bright point sources in <cluster>_color.jpg,
queries Gaia DR3 around the header's field, and searches for the transform
    header_pixel = scale * jpg_pixel + offset
over a few scale hypotheses, with and without flipping the JPG vertically.
A correct header gives many matches at scale 1, offset ~0.

  python3 scripts/check_mc2_wcs.py                     # all clusters
  python3 scripts/check_mc2_wcs.py abell746 abell781   # just these
  python3 scripts/check_mc2_wcs.py abell746 --scales 1 1.6

Only sky coordinates are sent to the Gaia archive (ESA TAP service).
"""

import argparse
import re
import sys
from pathlib import Path

import numpy as np
from PIL import Image
from scipy import ndimage

ROOT = Path(__file__).resolve().parent.parent
FILES_DIR = ROOT / "Merging_Clusters"
Image.MAX_IMAGE_PIXELS = None

MATCH_TOL = 4.0  # header pixels


def read_wcs(head_path):
    from astropy.io import fits
    from astropy.wcs import WCS

    header = fits.Header.fromtextfile(str(head_path))
    return header, WCS(header)


def detect_stars(jpg_path, n_max=400):
    """Bright compact peaks in the JPG, as (x, y) in 1-based FITS-style pixels
    with y measured from the top row (flip handled later)."""
    img = Image.open(jpg_path).convert("L")
    w, h = img.size
    factor = 2 if w * h > 40e6 else 1
    if factor > 1:
        img = img.reduce(factor)
    a = np.asarray(img, dtype=np.float32)
    smooth = ndimage.gaussian_filter(a, 1.5)
    # Some JPGs have >0.5% saturated (255) pixels, so cap the percentile threshold below white.
    threshold = min(np.percentile(smooth, 99.5), 0.9 * smooth.max())
    peaks = (smooth == ndimage.maximum_filter(smooth, size=15)) & (smooth > threshold)
    labels, n = ndimage.label(peaks)
    if n == 0:
        return np.empty((0, 2)), (w, h)
    idx = np.arange(1, n + 1)
    centers = np.array(ndimage.center_of_mass(smooth, labels, idx))  # (row, col)
    values = ndimage.maximum(smooth, labels, idx)
    order = np.argsort(values)[::-1][:n_max]
    rows, cols = centers[order, 0], centers[order, 1]
    x = (cols + 0.5) * factor + 0.5
    y_from_top = (rows + 0.5) * factor + 0.5
    return np.column_stack([x, y_from_top]), (w, h)


def gaia_pixels(header, wcs, g_max=19.5):
    from astroquery.gaia import Gaia

    nx, ny = header["NAXIS1"], header["NAXIS2"]
    ra0, dec0 = wcs.all_pix2world([[(nx + 1) / 2, (ny + 1) / 2]], 1)[0]
    corners = wcs.all_pix2world([[1, 1], [nx, 1], [1, ny], [nx, ny]], 1)
    radius = max(
        np.hypot((c[0] - ra0) * np.cos(np.radians(dec0)), c[1] - dec0) for c in corners
    ) * 1.05
    query = (
        "SELECT ra, dec, phot_g_mean_mag FROM gaiadr3.gaia_source "
        f"WHERE 1 = CONTAINS(POINT(ra, dec), CIRCLE({ra0:.6f}, {dec0:.6f}, {radius:.5f})) "
        f"AND phot_g_mean_mag < {g_max} ORDER BY phot_g_mean_mag"
    )
    Gaia.ROW_LIMIT = -1
    table = Gaia.launch_job_async(query, verbose=False).get_results()
    xy = wcs.all_world2pix(np.column_stack([table["ra"], table["dec"]]), 1)
    inside = (xy[:, 0] > 0.5) & (xy[:, 0] < nx + 0.5) & (xy[:, 1] > 0.5) & (xy[:, 1] < ny + 0.5)
    return xy[inside][:1500]


def best_offset(src, ref, bin_size=8.0):
    """Offset d maximising matches of src + d onto ref (voting over all pairs)."""
    if len(src) == 0 or len(ref) == 0:
        return np.array([np.nan, np.nan]), 0, float("nan")
    diffs = (ref[None, :, :] - src[:, None, :]).reshape(-1, 2)
    keys = np.floor(diffs / bin_size).astype(np.int64)
    packed = keys[:, 0] * 1_000_003 + keys[:, 1]
    uniq, counts = np.unique(packed, return_counts=True)
    top = uniq[np.argmax(counts)]
    sel = packed == top
    d = np.median(diffs[sel], axis=0)
    for _ in range(3):  # refine on everything within tolerance
        near = np.all(np.abs(diffs - d) < MATCH_TOL, axis=1)
        if near.sum() == 0:
            break
        d = np.median(diffs[near], axis=0)
    # one-to-one match count and residuals at this offset
    shifted = src + d
    dist = np.sqrt(((shifted[:, None, :] - ref[None, :, :]) ** 2).sum(-1))
    nearest = dist.min(axis=1)
    good = nearest < MATCH_TOL
    rms = float(np.sqrt(np.mean(nearest[good] ** 2))) if good.any() else float("nan")
    return d, int(good.sum()), rms


def check_cluster(cluster, scales):
    jpg = FILES_DIR / f"{cluster}_color.jpg"
    head = FILES_DIR / f"{cluster}.head"
    header, wcs = read_wcs(head)
    stars, (w, h) = detect_stars(jpg)
    ref = gaia_pixels(header, wcs)
    nx, ny = header["NAXIS1"], header["NAXIS2"]
    print(f"\n{cluster}: JPG {w}x{h}, header {nx}x{ny}, {len(stars)} JPG peaks, {len(ref)} Gaia stars")

    results = []
    for flip in (True, False):
        # flip=True: JPG row 0 is the top of the sky image (FITS y = height + 1 - row)
        y = (h + 1 - stars[:, 1]) if flip else stars[:, 1]
        jpg_xy = np.column_stack([stars[:, 0], y])
        for s in scales:
            src = (jpg_xy - 0.5) * s + 0.5
            d, n, rms = best_offset(src, ref)
            results.append((n, s, flip, d, rms))
            print(f"   scale {s:<6g} {'flipped  ' if flip else 'unflipped'}  "
                  f"matches {n:4d}  offset ({d[0]:8.1f}, {d[1]:8.1f}) px  rms {rms:.2f} px")
    n, s, flip, d, rms = max(results, key=lambda r: r[0])
    ok = s == 1 and flip and np.all(np.abs(d) < 3) and n >= 15
    verdict = "OK" if ok else "CHECK"
    print(f"   best: scale {s:g}, {'flipped' if flip else 'unflipped'}, offset ({d[0]:.1f}, {d[1]:.1f}), "
          f"{n} matches -> {verdict}")
    return cluster, verdict, s, flip, d, n


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("clusters", nargs="*", help="cluster IDs (default: every *_color.jpg with a .head)")
    parser.add_argument("--scales", nargs="+", type=float, default=[1.0],
                        help="header-pixels per JPG-pixel to try (default: 1)")
    args = parser.parse_args()

    clusters = args.clusters or sorted(
        p.name[: -len("_color.jpg")] for p in FILES_DIR.glob("*_color.jpg")
        if (FILES_DIR / (p.name[: -len("_color.jpg")] + ".head")).exists()
    )
    summary = [check_cluster(c, args.scales) for c in clusters]
    print("\nSummary:")
    for cluster, verdict, s, flip, d, n in summary:
        print(f"  {cluster:12s} {verdict:5s} scale {s:g} offset ({d[0]:.1f}, {d[1]:.1f}) matches {n}")
    if any(v != "OK" for _, v, *_ in summary):
        sys.exit(1)


if __name__ == "__main__":
    main()
