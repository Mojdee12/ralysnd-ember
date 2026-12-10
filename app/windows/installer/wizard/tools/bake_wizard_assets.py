#!/usr/bin/env python3
"""Bake the wizard's image assets (BUILD 2059 Phase 5, Route F).

Outputs (all checked in as build inputs; re-run to regenerate):
  1. wizard/web/map_backdrop_home.png — THE MOBILE MAP itself, for the
     unique wizard's background. Decoded from
     src2/app/assets/backdrop/map_backdrop_home.webp (3200x1600, the
     single source of truth since build 2148), NEVER re-drawn.
     The wizard stage is 800x560 (10:7); the asset is 2:1. The mobile
     MapViewTransform renders it cover-fit: at 800x560, cover 3.111,
     offset (-160, 0) — i.e. the displayed map is the asset centre-
     cropped to 10:7 (source x 457..2743, full height) and scaled to
     the stage. This script performs exactly that crop up front
     (same pixels the browser's `center/cover` would show), resizes
     to 1600x1120 (2x the stage, crisp at 200% DPI), then applies
     the mobile faint scrim (map_widgets.dart, R1/R2: vertical
     gradient of #050607 at alphas 0x7A/0x90/0xC2/0xE6, stops
     0/0.32/0.64/1). The arc endpoints projected through
     MapViewTransform — Tehran (569,200), Frankfurt (432,128) at
     800x560 — land on the same dots in this PNG.
  2. Fallback-wizard art for the stock Inno 6.7.4 dark wizard
     (app/windows/installer/): the banner shield at the 7 DPI sizes
     the Inno help lists for WizardImageFile (100% 164x314, 125%
     192x386, 150% 246x459, 175% 273x556, 200% 328x604, 225%
     355x700, 250% 410x797); the small shield at 58x58 (the 6.6.0
     standard-DPI small-image area) with its white corners
     flood-filled to #050607 (firsthand defect, best spec §4);
     the back map master copied as-is (near-black corners need
     no fix).
  3. Nothing else. The stand-in ember-wizard-back-2026-12-09.png is
     NOT used by the unique wizard (only as the fallback's
     background art, where it is the approved fallback art).

Run: python3 tools/bake_wizard_assets.py   (from anywhere; paths are
resolved relative to this file).
Requires: Pillow.
"""
import os
import sys

from PIL import Image, ImageDraw

HERE = os.path.dirname(os.path.abspath(__file__))
WIZARD_DIR = os.path.dirname(HERE)          # .../installer/wizard
INSTALLER_DIR = os.path.dirname(WIZARD_DIR)  # .../installer
EMBER_APP = os.path.dirname(os.path.dirname(os.path.dirname(
    os.path.dirname(INSTALLER_DIR))))
PARITY_INSTALLER = os.path.join(EMBER_APP, "windows-parity", "installer")

SRC_WEBP = os.path.join(EMBER_APP, "src2", "app", "assets", "backdrop",
                        "map_backdrop_home.webp")
BANNER_MASTER = os.path.join(PARITY_INSTALLER,
                             "ember-wizard-banner-shield-2026-12-09.png")
SMALL_MASTER = os.path.join(PARITY_INSTALLER,
                            "ember-wizard-small-shield-2026-12-09.png")
BACK_MASTER = os.path.join(PARITY_INSTALLER,
                           "ember-wizard-back-2026-12-09.png")

OUT_MAP = os.path.join(WIZARD_DIR, "web", "map_backdrop_home.png")

# WizardImageFile DPI sizes, Inno Setup help topic (verified 2026-12-10).
BANNER_SIZES = [(164, 314), (192, 386), (246, 459), (273, 556),
                (328, 604), (355, 700), (410, 797)]

GROUND = (5, 6, 7)  # #050607, mobile MapUi.baseBottom
# Mobile faint scrim (map_widgets.dart): (stop, alpha).
FAINT_SCRIM = [(0.0, 0x7A), (0.32, 0x90), (0.64, 0xC2), (1.0, 0xE6)]


def scrim_alpha(y_frac):
    """Linear-interpolated scrim alpha at a vertical fraction 0..1."""
    stops = FAINT_SCRIM
    if y_frac <= stops[0][0]:
        return stops[0][1]
    for (s0, a0), (s1, a1) in zip(stops, stops[1:]):
        if y_frac <= s1:
            t = (y_frac - s0) / (s1 - s0)
            return round(a0 + (a1 - a0) * t)
    return stops[-1][1]


def bake_wizard_map():
    src = Image.open(SRC_WEBP).convert("RGB")
    assert src.size == (3200, 1600), f"mobile asset is {src.size}, expected 3200x1600"
    # Cover-crop to the wizard stage aspect (10:7): the browser's
    # center/cover would show exactly this window of the asset.
    crop_w = round(1600 * 800 / 560)  # 2286
    x0 = (3200 - crop_w) // 2          # 457
    cropped = src.crop((x0, 0, x0 + crop_w, 1600))
    assert cropped.size == (2286, 1600), cropped.size
    img = cropped.resize((1600, 1120), Image.LANCZOS).convert("RGB")
    # Mobile faint scrim, baked in (same gradient the Home tab paints).
    overlay = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(overlay)
    for y in range(img.size[1]):
        a = scrim_alpha(y / (img.size[1] - 1))
        draw.line([(0, y), (img.size[0], y)],
                  fill=(GROUND[0], GROUND[1], GROUND[2], a))
    img = Image.alpha_composite(img.convert("RGBA"), overlay).convert("RGB")
    os.makedirs(os.path.dirname(OUT_MAP), exist_ok=True)
    img.save(OUT_MAP, optimize=True)
    print("wrote", OUT_MAP, img.size,
          f"{os.path.getsize(OUT_MAP) // 1024} KiB")
    # Audit: the scrim deepens toward the bottom (mean brightness falls).
    px = img.load()
    top = sum(px[x, 10][0] for x in range(0, 1600, 160)) // 10
    bottom = sum(px[x, 1110][0] for x in range(0, 1600, 160)) // 10
    assert bottom < top, f"scrim not deepening: top {top} bottom {bottom}"
    print(f"  scrim audit: mean R top={top} bottom={bottom} (deepens downward)")


def bake_fallback_art():
    banner = Image.open(BANNER_MASTER).convert("RGB")
    assert banner.size == (1120, 2240), banner.size
    for (w, h) in BANNER_SIZES:
        out = os.path.join(
            INSTALLER_DIR, f"ember-wizard-banner-shield-{w}x{h}.png")
        banner.resize((w, h), Image.LANCZOS).save(out, optimize=True)
        print("wrote", out, (w, h))
    # Small shield: flood-fill the white rounded-tile corners to
    # #050607 ON THE SOURCE (the fill spreads only through pixels
    # connected to a corner and within thresh of white, so the
    # shield/ember in the middle — separated by the near-black
    # field — survives untouched).
    small = Image.open(SMALL_MASTER).convert("RGB")
    assert small.size == (1600, 1600), small.size
    corners = [small.getpixel(p) for p in
               [(0, 0), (1599, 0), (0, 1599), (1599, 1599)]]
    assert all(sum(c) > 700 for c in corners), \
        f"small master corners are not white: {corners}"
    d = ImageDraw.Draw(small)
    for (x, y) in [(0, 0), (1599, 0), (0, 1599), (1599, 1599)]:
        ImageDraw.floodfill(small, (x, y), GROUND, thresh=96)
    out_small = os.path.join(INSTALLER_DIR,
                             "ember-wizard-small-shield-58.png")
    small.resize((58, 58), Image.LANCZOS).save(out_small, optimize=True)
    print("wrote", out_small, (58, 58))
    # Audit: corners #050607; the shield/ember mark survives (bright
    # pixels exist, none of them in the corner 8x8 blocks).
    chk = Image.open(out_small).convert("RGB")
    assert chk.getpixel((0, 0)) == GROUND, chk.getpixel((0, 0))
    assert chk.getpixel((57, 57)) == GROUND, chk.getpixel((57, 57))
    bright = [(x, y) for x in range(58) for y in range(58)
              if sum(chk.getpixel((x, y))) > 400]
    assert bright, "shield mark vanished from small shield"
    assert not any((x < 8 or x >= 50) and (y < 8 or y >= 50)
                   for (x, y) in bright), \
        f"bright pixels left in corners: {bright[:5]}"
    print(f"  small-shield audit: corners #050607, mark survives "
          f"({len(bright)} bright pixels, none in corners)")
    # Back map: master as-is (corners near-black, verified firsthand).
    back = Image.open(BACK_MASTER).convert("RGB")
    assert back.size == (2240, 1120), back.size
    out_back = os.path.join(INSTALLER_DIR,
                            "ember-wizard-back-2026-12-09.png")
    back.save(out_back, optimize=True)
    print("wrote", out_back, back.size)


def main():
    for p in (SRC_WEBP, BANNER_MASTER, SMALL_MASTER, BACK_MASTER):
        if not os.path.exists(p):
            print(f"MISSING SOURCE: {p}", file=sys.stderr)
            return 1
    bake_wizard_map()
    bake_fallback_art()
    return 0


if __name__ == "__main__":
    sys.exit(main())
