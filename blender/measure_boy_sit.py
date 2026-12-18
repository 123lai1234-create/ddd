"""Measure the sitting chibi boy reference (astro/public/img/chibi-styles/style-01.webp).

Prints image size, dominant colours, per-row silhouette and class bounding boxes so the
build script's numbers come from pixels instead of eyeballing.  Re-runnable:

    python blender/measure_boy_sit.py [path-to-reference]

Coordinates are printed in pixels AND in model units where the figure (hair top ->
lowest foot) is 2.0 tall with the ground at z=0.
"""
import sys

import numpy as np
from PIL import Image

REF = sys.argv[1] if len(sys.argv) > 1 else r"astro/public/img/chibi-styles/style-01.webp"
FIG_H = 2.0

im = Image.open(REF).convert("RGB")
a = np.asarray(im).astype(int)
H, W = a.shape[:2]
r, g, b = a[..., 0], a[..., 1], a[..., 2]
print("SIZE", W, H)

# ---- dominant colours (32-level bins) -------------------------------------
q = (a // 32) * 32
flat = q.reshape(-1, 3)
keys, counts = np.unique(flat, axis=0, return_counts=True)
order = np.argsort(-counts)[:14]
print("TOP COLOURS (bin rgb, count)")
for i in order:
    print("  %3d %3d %3d  %6d" % (keys[i][0], keys[i][1], keys[i][2], counts[i]))

# ---- masks -----------------------------------------------------------------
TOP_SKIP = int(H * 0.13)          # skip the style banner at the top
light = np.minimum(np.minimum(r, g), b) > 205
char = ~light
char[:TOP_SKIP] = False

hair = (np.maximum(np.maximum(r, g), b) < 85)
skin = (r > 185) & (g > 120) & (g < 215) & (b > 95) & (b < 195) & (r - b > 35)
shirt = (b - r > 30) & (b > 120) & (g > 75) & (r < 160)
navy = (b - r > 12) & (b < 125) & (r < 85) & (g < 95)


def bbox(mask, name):
    ys, xs = np.where(mask)
    if len(ys) == 0:
        print("%-6s (none)" % name)
        return None
    print("%-6s x %4d..%4d (w %4d)   y %4d..%4d (h %4d)   n=%d"
          % (name, xs.min(), xs.max(), xs.max() - xs.min() + 1,
             ys.min(), ys.max(), ys.max() - ys.min() + 1, len(ys)))
    return xs.min(), xs.max(), ys.min(), ys.max()


print("BBOX px")
bb_char = bbox(char, "char")
bbox(hair, "hair")
bbox(skin, "skin")
bbox(shirt, "shirt")
bbox(navy, "navy")

# ---- figure extents + unit scale ------------------------------------------
ys, xs = np.where(char)
y_top, y_bot = ys.min(), ys.max()
px_per_unit = (y_bot - y_top) / FIG_H
print("FIGURE y %d..%d  (h %d px)  px/unit = %.2f" % (y_top, y_bot, y_bot - y_top, px_per_unit))
print("FIGURE x %d..%d  (w %d px = %.3f units)" % (xs.min(), xs.max(), xs.max() - xs.min() + 1,
                                                  (xs.max() - xs.min() + 1) / px_per_unit))


def to_unit(x, y):
    """pixel -> (x_units, z_units) with x centred on the figure, z=0 at the lowest pixel."""
    cx = (xs.min() + xs.max()) / 2.0
    return (x - cx) / px_per_unit, (y_bot - y) / px_per_unit


# ---- silhouette table ------------------------------------------------------
print("SILHOUETTE  y_px  z_unit  x_min  x_max  half_w_unit")
for y in range(y_top, y_bot + 1, max(1, (y_bot - y_top) // 24)):
    row = np.where(char[y])[0]
    if len(row) == 0:
        continue
    xl, xr = row.min(), row.max()
    _, z = to_unit(0, y)
    print("  %4d  %.3f  %4d  %4d  %.3f" % (y, z, xl, xr, (xr - xl) / 2.0 / px_per_unit))

# ---- face features: dark blobs inside the head (hair excluded by position) --
hys, hxs = np.where(hair)
if len(hys):
    hy0, hy1 = hys.min(), hys.max()
    hx0, hx1 = hxs.min(), hxs.max()
    print("HAIR px x %d..%d y %d..%d -> units half_w %.3f  z %.3f..%.3f"
          % (hx0, hx1, hy0, hy1, (hx1 - hx0) / 2.0 / px_per_unit,
             to_unit(0, hy1)[1], to_unit(0, hy0)[1]))

    # eyes: dark pixels in the middle of the head, below the fringe
    face = hair.copy()
    face[: hy0 + int((hy1 - hy0) * 0.42)] = False
    face[:, : hx0 + int((hx1 - hx0) * 0.12)] = False
    face[:, hx1 - int((hx1 - hx0) * 0.12):] = False
    fys, fxs = np.where(face)
    if len(fys):
        mid = (hx0 + hx1) / 2.0
        for label, sel in (("eyeL", fxs < mid), ("eyeR", fxs >= mid)):
            if sel.any():
                ex, ey = fxs[sel], fys[sel]
                ux, uz = to_unit(ex.mean(), ey.mean())
                print("%s px x %d..%d y %d..%d  centre_unit (%.3f, %.3f)  size_unit %.3f x %.3f"
                      % (label, ex.min(), ex.max(), ey.min(), ey.max(), ux, uz,
                         (ex.max() - ex.min()) / px_per_unit, (ey.max() - ey.min()) / px_per_unit))

# ---- colour samples (linear-ish sRGB values for materials) -----------------
def sample(mask, name):
    if mask.sum() == 0:
        print("SAMPLE %-6s (none)" % name)
        return
    px = a[mask]
    print("SAMPLE %-6s sRGB mean %3d %3d %3d" % (name, px[:, 0].mean(), px[:, 1].mean(), px[:, 2].mean()))


sample(hair, "hair")
sample(skin, "skin")
sample(shirt, "shirt")
sample(navy, "navy")
