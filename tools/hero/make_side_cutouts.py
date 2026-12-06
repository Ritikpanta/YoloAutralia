"""Cut the front shoe out of a pair photo.
Run from the repo root:  python3 tools/hero/make_side_cutouts.py [slug ...]
Writes assets/img/products/<slug>-side.webp, then add "cutoutSide" to the product in lib/catalog.js.
Seeds (tools/hero/side_seeds.json): {slug: {"front": [[x,y],...], "back": [[[x,y],...], ...]}} in source pixels.
Watershed from those seeds on the image gradient snaps the split to the real edge
between the two shoes; the outer outline stays the original cut-out's alpha."""
import json, os, sys, numpy as np, cv2
from PIL import Image

ROOT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
SRC = os.path.join(ROOT, "assets/img/products")

def cut(name, seed):
    im = np.array(Image.open(f"{SRC}/{name}.webp").convert("RGBA"))
    a = im[..., 3]
    F = a > 40
    bgc = np.array([255, 0, 255], np.float32)  # vivid so the outline is a hard edge the back label can't flood over
    rgb = (im[..., :3].astype(np.float32) * (a[..., None] / 255) + bgc * (1 - a[..., None] / 255)).astype(np.uint8)
    markers = np.zeros(a.shape, np.int32)
    markers[~F] = 3
    cv2.fillPoly(markers, [np.array(seed["front"], np.int32)], 1)
    for poly in seed.get("front_extra", []):
        cv2.fillPoly(markers, [np.array(poly, np.int32)], 1)
    for poly in seed["back"]:
        cv2.fillPoly(markers, [np.array(poly, np.int32)], 2)
    markers[~F] = 3
    ws = cv2.watershed(cv2.bilateralFilter(rgb, 7, 40, 7), markers.copy())
    # shoe pixels the background label still reached: give them to the nearer shoe seed
    lost = F & (ws == 3)
    if lost.any():
        d1 = cv2.distanceTransform((ws != 1).astype(np.uint8), cv2.DIST_L2, 5)
        d2 = cv2.distanceTransform((ws != 2).astype(np.uint8), cv2.DIST_L2, 5)
        ws = ws.copy(); ws[lost & (d1 <= d2)] = 1; ws[lost & (d1 > d2)] = 2
    front = ws == 1
    # watershed lines (-1) next to the front count as front so the edge isn't eaten
    line = ws == -1
    front |= line & cv2.dilate(front.astype(np.uint8), np.ones((3, 3), np.uint8)).astype(bool)
    front = cv2.morphologyEx(front.astype(np.uint8), cv2.MORPH_OPEN, np.ones((5, 5), np.uint8))
    # keep the biggest piece only
    n, lab, stats, _ = cv2.connectedComponentsWithStats(front)
    front = lab == (1 + np.argmax(stats[1:, cv2.CC_STAT_AREA]))
    # drop hair-thin strands (the back shoe's anti-aliased outline): open with a 9px disc,
    # then give back the true edge within 4px of what survived
    k9 = cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))
    core = cv2.morphologyEx(front.astype(np.uint8), cv2.MORPH_OPEN, k9)
    front = front & cv2.dilate(core, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (9, 9))).astype(bool)
    # soft 1.5px edge on the cut side only; the outer edge keeps the original alpha
    soft = cv2.GaussianBlur(front.astype(np.float32), (0, 0), 0.9)
    alpha = np.minimum(a.astype(np.float32), soft * 255)
    alpha[~cv2.dilate(front.astype(np.uint8), np.ones((5, 5), np.uint8)).astype(bool)] = 0
    # final pass on what will actually show: drop anything thinner than ~11px that isn't hugging the body
    # nothing of the front shoe lies far past the toe the seed reaches
    toe_x = max(p[0] for p in seed["front"]) + 70
    alpha[:, toe_x:] = 0
    vis = (alpha > 12).astype(np.uint8)
    body = cv2.morphologyEx(vis, cv2.MORPH_OPEN, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (21, 21)))
    n, lab, stats, _ = cv2.connectedComponentsWithStats(body)
    if n > 1: body = (lab == (1 + np.argmax(stats[1:, cv2.CC_STAT_AREA]))).astype(np.uint8)
    keep = cv2.dilate(body, cv2.getStructuringElement(cv2.MORPH_ELLIPSE, (23, 23))).astype(bool)
    alpha[~keep] = 0
    out = im.copy(); out[..., 3] = alpha.astype(np.uint8)
    ys, xs = np.nonzero(out[..., 3] > 8)
    pad = 6
    box = (max(0, xs.min() - pad), max(0, ys.min() - pad), min(a.shape[1], xs.max() + pad + 1), min(a.shape[0], ys.max() + pad + 1))
    cut.box = box
    return Image.fromarray(out).crop(box), ws

def preview(name, seed, ws):
    im = np.array(Image.open(f"{SRC}/{name}.webp").convert("RGBA")).astype(np.float32)
    a = im[..., 3:4] / 255
    rgb = im[..., :3] * a + 235 * (1 - a)
    back = ws == 2
    rgb[back] = rgb[back] * 0.35 + np.array([255, 50, 50]) * 0.65
    rgb[ws == -1] = [0, 200, 0]
    img = Image.fromarray(rgb.astype(np.uint8))
    from PIL import ImageDraw
    d = ImageDraw.Draw(img)
    d.polygon([tuple(p) for p in seed["front"]], outline=(0, 120, 255))
    for p in seed["back"]: d.polygon([tuple(q) for q in p], outline=(255, 200, 0))
    return img

if __name__ == "__main__":
    seeds = json.load(open(os.path.join(os.path.dirname(__file__), "side_seeds.json")))
    names = [a for a in sys.argv[1:] if not a.startswith("--")] or list(seeds)
    for name in names:
        out, ws = cut(name, seeds[name])
        out.save(f"{SRC}/{name}-side.webp", quality=92, method=6)
        if "--preview" in sys.argv: preview(name, seeds[name], ws).save(f"/tmp/p-{name}.png")
        print(name, out.size)
