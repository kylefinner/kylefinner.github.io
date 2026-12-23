#!/usr/bin/env python3
"""Make the web-sized images the homepage uses (images/web/) from the full-size originals.

  python3 scripts/build_site_images.py
  python3 scripts/build_site_images.py --roman-native /path/to/A3128_roman_color_detframe_native.jpg

The second form also rebuilds the headline image (roman_hero.jpg) from the native
61328 x 41168 Roman colour image of Abell 3128, which is too large to keep in the repo
(it comes from A3128_roman_detframe_kit.zip). The two Roman slider images,
a3128_roman_field.jpg and a3128_roman_mass.jpg, are the kit's ready-made 2400-pixel
figures (figures/*_web.jpg), copied in unchanged.
"""
import argparse
from pathlib import Path

from PIL import Image, ImageChops

Image.MAX_IMAGE_PIXELS = None
ROOT = Path(__file__).resolve().parent.parent
OUT = ROOT / "images" / "web"

# (source, output name, max width, JPEG quality)
JOBS = [
    ("images/bullet_jwst.jpg", "bullet_card.jpg", 1200, 80),
    ("images/kyle.jpg", "kyle.jpg", 640, 85),
    ("assets/jwst_xlssc.png", "xlssc122_jwst.jpg", 1000, 85),
    ("assets/hst_xlssc.png", "xlssc122_hst.jpg", 1000, 85),
]


# Headline crop of the Roman image, as fractions of its width and height: an interior
# region with no mosaic edges, around the centre of Abell 3128.
ROMAN_CROP = (0.25, 0.14, 0.87, 0.717)


def build_roman_hero(native_path):
    im = Image.open(native_path)
    full_w, full_h = im.size
    im.draft("RGB", (full_w // 8, full_h // 8))  # decode the JPEG at 1/8 scale; the full image needs ~7.5 GB
    w, h = im.size
    x0, y0, x1, y1 = ROMAN_CROP
    im = im.crop((round(x0 * w), round(y0 * h), round(x1 * w), round(y1 * h))).convert("RGB")
    im = im.resize((2400, round(im.height * 2400 / im.width)), Image.LANCZOS)
    im.save(OUT / "roman_hero.jpg", quality=80, optimize=True, progressive=True)
    print(f"roman_hero.jpg: {im.size[0]}x{im.size[1]}, {(OUT / 'roman_hero.jpg').stat().st_size / 1e3:.0f} KB")


# Preview crops for the "Explore the data" tiles: (source, output, crop box in source pixels, output width).
TILES = [
    ("images/golovich2019.png", "explore_mc2_collab.jpg", (260, 100, 940, 466), 800),
    ("images/web/xlssc122_jwst.jpg", "explore_xlssc122.jpg", (100, 250, 900, 750), 800),
]


def build_explore_tiles():
    for src, name, box, width in TILES:
        im = Image.open(ROOT / src).convert("RGB").crop(box)
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        im.save(OUT / name, quality=82, optimize=True, progressive=True)
        print(f"{name}: {im.size[0]}x{im.size[1]}, {(OUT / name).stat().st_size / 1e3:.0f} KB")
    # Roman viewer: the plain Roman image with the mass glow screen-blended over it (no labels).
    # The 2400-px figure is the 3833 x 2573 overlay grid plus a 14-px border, so the glow is fitted inside it.
    field = Image.open(OUT / "a3128_roman_field.jpg").convert("RGB")
    k = field.width / (3833 + 28)
    glow = Image.open(ROOT / "assets/roman/a3128/overlay_glow_screen.png").convert("RGB")
    layer = Image.new("RGB", field.size)
    layer.paste(glow.resize((round(3833 * k), round(2573 * k)), Image.LANCZOS), (round(14 * k), round(14 * k)))
    roman = ImageChops.screen(field, layer).crop((860, 660, 2000, 1360))
    roman = roman.resize((1100, round(roman.height * 1100 / roman.width)), Image.LANCZOS)
    roman.save(OUT / "explore_roman.jpg", quality=82, optimize=True, progressive=True)
    print(f"explore_roman.jpg: {roman.size[0]}x{roman.size[1]}")
    # MC2 image archive: the middle of Abell 746, stitched from four of its zoom tiles
    tiles = ROOT / "mc2_tiles" / "abell746" / "2"
    mosaic = Image.new("RGB", (1024, 1024))
    for cx in (1, 2):
        for cy in (1, 2):
            mosaic.paste(Image.open(tiles / str(cx) / f"{cy}.jpg"), ((cx - 1) * 512, (cy - 1) * 512))
    mosaic = mosaic.crop((0, 190, 1024, 830))
    mosaic.save(OUT / "explore_mc2_archive.jpg", quality=82, optimize=True, progressive=True)
    print(f"explore_mc2_archive.jpg: {mosaic.size[0]}x{mosaic.size[1]}")
    # explore_cluster_explorer.jpg is a cropped screenshot of cluster_dashboard/ (dark theme, 1400 px wide,
    # 2x pixel density): the "Sky distribution" map. Retake it by hand if the Explorer's look changes.


def main():
    parser = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    parser.add_argument("--roman-native", help="path to A3128_roman_color_detframe_native.jpg")
    args = parser.parse_args()
    OUT.mkdir(parents=True, exist_ok=True)
    if args.roman_native:
        build_roman_hero(args.roman_native)
    build_explore_tiles()
    for src, name, width, quality in JOBS:
        im = Image.open(ROOT / src).convert("RGB")
        if im.width > width:
            im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        im.save(OUT / name, quality=quality, optimize=True, progressive=True)
        print(f"{name}: {im.size[0]}x{im.size[1]}, {(OUT / name).stat().st_size / 1e3:.0f} KB")


if __name__ == "__main__":
    main()
