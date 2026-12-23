#!/usr/bin/env python3
"""Build the zoomable Abell 3128 Roman viewer's files from A3128_roman_detframe_kit.

  python3 scripts/build_roman_tiles.py /path/to/A3128_roman_detframe_kit [--scale 2]

Writes
  roman_tiles/a3128.dzi and roman_tiles/a3128_files/   Deep Zoom tile pyramid (OpenSeadragon reads it directly)
  assets/roman/a3128/                                  mass glow, contour SVGs, labels and viewer.json (sizes + WCS)

--scale is the reduction from the native 61328 x 41168 image (0.055 arcsec/pixel):
  2  (default)  30664 px wide, 0.11 arcsec/pixel (Roman's detector pixel): 3329 tiles, 78 MB
  4             15332 px wide, 0.22 arcsec/pixel: 869 tiles, 20 MB
  1             native; needs ~8 GB of memory and several times the space of scale 2
The JPEG is decoded directly at the reduced size, so scales 2 to 8 need little memory.
GitHub Pages sites are limited to 1 GB in total, so mind the size before going to scale 1.
"""

import argparse
import json
import math
import shutil
from pathlib import Path

from PIL import Image

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parent.parent
TILES = ROOT / "roman_tiles"
ASSETS = ROOT / "assets" / "roman" / "a3128"
TILE = 512
QUALITY = 85


def build_pyramid(native, scale):
    im = Image.open(native)
    full_w, full_h = im.size
    if scale > 1:
        im.draft("RGB", (full_w // scale, full_h // scale))
    im = im.convert("RGB")
    w, h = im.size
    print(f"native {full_w}x{full_h} -> base level {w}x{h}")

    out = TILES / "a3128_files"
    if out.exists():
        shutil.rmtree(out)
    max_level = math.ceil(math.log2(max(w, h)))
    n_tiles = total = 0
    level_im = im
    for level in range(max_level, -1, -1):
        lw = math.ceil(w / 2 ** (max_level - level))
        lh = math.ceil(h / 2 ** (max_level - level))
        if level < max_level:
            level_im = level_im.resize((lw, lh), Image.LANCZOS)
        folder = out / str(level)
        folder.mkdir(parents=True)
        for col in range(math.ceil(lw / TILE)):
            for row in range(math.ceil(lh / TILE)):
                box = (col * TILE, row * TILE, min((col + 1) * TILE, lw), min((row + 1) * TILE, lh))
                path = folder / f"{col}_{row}.jpg"
                level_im.crop(box).save(path, quality=QUALITY, optimize=True)
                n_tiles += 1
                total += path.stat().st_size
    (TILES / "a3128.dzi").write_text(
        '<?xml version="1.0" encoding="UTF-8"?>\n'
        f'<Image xmlns="http://schemas.microsoft.com/deepzoom/2008" Format="jpg" Overlap="0" TileSize="{TILE}">'
        f'<Size Width="{w}" Height="{h}"/></Image>\n'
    )
    print(f"{n_tiles} tiles, {total / 1e6:.0f} MB, levels 0-{max_level}")
    return full_w, full_h, w, h


def copy_overlays(kit, full_w, full_h, w, h):
    from astropy.io import fits

    ASSETS.mkdir(parents=True, exist_ok=True)
    for name in ["overlay_glow_screen.png", "contours_light.svg", "contours_all_levels.svg", "labels.json"]:
        shutil.copy2(kit / "overlays" / name, ASSETS / name)
    hdr = fits.getheader(kit / "A3128_roman_color_detframe_native_wcs.fits")
    viewer = {
        "native": {"width": full_w, "height": full_h, "arcsec_per_pixel": 0.055},
        "tiles": {"width": w, "height": h},
        # TAN projection for the native image. FITS pixels: x from the left, y from the BOTTOM row, 1-based.
        "wcs": {k: hdr[k] for k in ["CRVAL1", "CRVAL2", "CRPIX1", "CRPIX2", "CDELT1", "CDELT2",
                                    "PC1_1", "PC1_2", "PC2_1", "PC2_2"]},
    }
    (ASSETS / "viewer.json").write_text(json.dumps(viewer, indent=2) + "\n")
    print(f"overlays and viewer.json -> {ASSETS.relative_to(ROOT)}")


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("kit", type=Path, help="unpacked A3128_roman_detframe_kit folder")
    parser.add_argument("--scale", type=int, default=2, choices=[1, 2, 4, 8])
    args = parser.parse_args()
    TILES.mkdir(exist_ok=True)
    sizes = build_pyramid(args.kit / "A3128_roman_color_detframe_native.jpg", args.scale)
    copy_overlays(args.kit, *sizes)


if __name__ == "__main__":
    main()
