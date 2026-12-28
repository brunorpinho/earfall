#!/usr/bin/env python3
"""Makes the pictures in site/pictures/ from the app's repository, so that the website shows the game and the book as they are now.

    python pictures.py ../earfall-app            the screens, the castle, the cover, the small parts; ten seconds
    python pictures.py ../earfall-app --book     the two open pages as well; it draws the whole book first, two minutes

It needs the Python packages of the book (its .venv has them) and a checkout of the app that is up to date.
Nothing is drawn here: it cuts, scales and joins what is in art/, store/ and www/. The troll and the counter are the exception. They were cut by hand
out of the largest copy of the castle picture on 27 December 2026 and are in site/pictures/ only."""
import json
import os
import shutil
import sys
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

import numpy as np
from PIL import Image

OUT = Path(__file__).resolve().parent / "site" / "pictures"
APP = Path(sys.argv[1]).resolve()
SCREENS = dict(kingdom="android-1-map", hedge="android-2-forest", moustache="android-3-city", fog="android-5-marsh", egg="android-6-caves")


def save(im, name, width=None, quality=82):
    if width and im.width != width:
        im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
    im.save(OUT / name, quality=quality, method=6)
    print(f"{name:22} {im.width} x {im.height}  {(OUT / name).stat().st_size // 1024} KB")


def screens():
    for name, file in SCREENS.items():
        save(Image.open(APP / f"store/pictures/{file}.png").convert("RGB"), f"screen-{name}.webp", 640, 80)
    save(Image.open(APP / "store/pictures/tv/4-isles.png").convert("RGB"), "screen-tv.webp", 1440, 80)


def parts():
    """The paper, the frames, the red sign and the name, as the app uses them. And the three rules, which are drawings in its data."""
    for name in ("title-name", "title-sign", "paper", "paper-torn"):
        shutil.copy(APP / f"www/pictures/{name}.webp", OUT / f"{name}.webp")
    for i, (svg, *_) in enumerate(json.loads((APP / "www/data/game.json").read_text())["how"][:3], 1):
        (OUT / f"rule-{i}.svg").write_text(svg.replace("<svg ", '<svg xmlns="http://www.w3.org/2000/svg" ', 1).replace("'Alegreya Sans'", "'Alegreya Sans',sans-serif"))
    # the frame without its second line, which is a sketch on paper but a stray thread in front of a river
    frame = np.array(Image.open(APP / "www/pictures/title-frame.webp").convert("RGBA"))
    frame[347:, 36:570, 3] = 0
    save(Image.fromarray(frame, "RGBA"), "frame.webp", quality=90)
    # the night goes on for ever: the sky and its mirror image below it
    sky = Image.open(APP / "www/pictures/title-sky.webp").convert("RGB")
    night = Image.new("RGB", (sky.width, 2 * sky.height))
    night.paste(sky, (0, 0))
    night.paste(sky.transpose(Image.Transpose.FLIP_TOP_BOTTOM), (0, sky.height))
    save(night, "night.webp", quality=70)


def castle():
    """The castle in three sizes, and the wood that goes on beside it on a wide screen."""
    im = Image.open(APP / "www/pictures/title-castle.webp").convert("RGBA")
    # `right` is the last bit of the picture, wood and meadow, and with its mirror image it makes a tile without end.
    # Beside the left end of the picture comes a piece that leads from the tile to the picture.
    a = np.asarray(im).astype(float)[800:]                       # from the tops of the firs downwards
    a[..., :3] *= a[..., 3:] / 255
    right, left = a[:, 1965:], a[:, :286]
    tile = np.concatenate([right, right[:, ::-1]], 1)
    lead = sew(bend(right, 220, (273, 315), (273, 322)), left[:, ::-1], 150)       # the rows of the river's banks where `right` ends, and where they are to be
    # Where a mirror image begins, a fir stands in front of the line: the small one at the end of the picture, made whole.
    half = a[112:252, 2402:2448]
    fir = np.concatenate([half[:, ::-1], half], 1)
    ends = a.copy()
    plant(fir, .8, [(tile, right.shape[1]), (ends, im.width)], 262)
    plant(fir, 1.16, [(lead, lead.shape[1]), (ends, 0)], 250)
    for name, x in ("wood", tile), ("wood-left", lead):
        save(whole(x), f"{name}.webp", round(x.shape[1] * .75), 78)
        print(f"{'':22} {x.shape[1] / im.width * 100:.3f} cqw wide, for style.css")
    for box in (0, 800, 80, im.height), (im.width - 80, 800, im.width, im.height):
        im.paste(whole(ends).crop((box[0], 0, box[2], im.height - 800)), box[:2])
    for width in (1200, 1800, im.width):
        save(im, f"castle-{width}.webp", width, 78)


def whole(a):
    """Back from colours that were multiplied by how solid they are."""
    with np.errstate(invalid="ignore", divide="ignore"):
        rgb = np.where(a[..., 3:] > 0, a[..., :3] * 255 / a[..., 3:], 0)
    return Image.fromarray(np.dstack([rgb, a[..., 3]]).round().clip(0, 255).astype("uint8"), "RGBA")


def plant(tree, size, places, foot):
    """Puts the tree in front of what is there, its middle in column x and its foot in row `foot`. What lies outside is cut off."""
    f = Image.fromarray(tree.round().clip(0, 255).astype("uint8"), "RGBA")
    f = np.asarray(f.resize((round(f.width * size), round(f.height * size)), Image.LANCZOS)).astype(float)
    f[-6:] *= np.linspace(1, .1, 6)[:, None, None]               # the grass grows over the foot
    h, w = f.shape[:2]
    for on, x in places:
        x0 = x - w // 2
        a, b = max(0, -x0), min(w, on.shape[1] - x0)
        here = on[foot - h:foot, x0 + a:x0 + b]
        here[:] = f[:, a:b] + here * (1 - f[:, a:b, 3:] / 255)


def bend(a, width, here, there):
    """Shifts the rows of the last columns so that the river's banks move from `here` to `there` at the very end."""
    h, out = a.shape[0], a.copy()
    for i in range(width):
        t = (1 + np.cos(np.pi * i / width)) / 2                  # all of it in the last column, nothing `width` columns before
        to = [p + (q - p) * t for p, q in zip(here, there)]
        rows = np.interp(np.arange(h), [0, *to, h - 1], [0, *here, h - 1])
        low = rows.astype(int).clip(0, h - 2)
        part = (rows - low)[:, None]
        out[:, -1 - i] = a[low, -1 - i] * (1 - part) + a[low + 1, -1 - i] * part
    return out


def sew(a, b, width):
    """Lays the first columns of `b` over the last ones of `a` and cuts from top to bottom where the two differ least."""
    p, q = a[:, -width:], b[:, :width]
    cost = np.abs(p - q).sum(2) + 3
    for y in range(1, len(cost)):
        before = np.pad(cost[y - 1], 2, constant_values=np.inf)
        cost[y] += np.min([before[k:k + width] for k in range(5)], 0)
    x, cut = int(np.argmin(cost[-1, 8:-8])) + 8, np.zeros((len(cost), width))
    for y in range(len(cost) - 1, -1, -1):
        x = min(range(max(8, x - 2), min(width - 8, x + 3)), key=lambda k: cost[y, k]) if y < len(cost) - 1 else x
        cut[y] = np.clip((np.arange(width) - x) / 3 + .5, 0, 1)
    return np.concatenate([a[:, :-width], p * (1 - cut[..., None]) + q * cut[..., None], b[:, width:]], 1)


def cover():
    """The front of the book. Without the author's name, which the site does not show anywhere but in the privacy policy."""
    os.environ.setdefault("SKIN", "realm")
    sys.path.insert(0, str(APP / "book"))
    from render.book import drawn, to_picture
    from skins import load
    skin = load()
    skin.author = ""
    c, big = skin.cover, OUT / "cover.png"
    to_picture(drawn(c.front(skin), c.W, c.H), [big], c.W, c.H, 1.5)
    save(Image.open(big).convert("RGB"), "cover.webp", 900, 82)
    big.unlink()


def book():
    """Puzzles 5 and 6 as they lie open in the book. Both are free in the game, too."""
    from playwright.sync_api import sync_playwright
    sys.path.insert(0, str(APP / "book"))
    from engine.generate import LEVELS
    from make import levels
    from render.book import book_html
    from skins import load
    page = OUT / "book.html"
    page.write_text(book_html(load(), levels(), LEVELS))
    with sync_playwright() as pw:
        b = pw.chromium.launch()
        p = b.new_context(viewport=dict(width=1700, height=1100), device_scale_factor=2).new_page()
        p.set_default_timeout(120_000)
        p.goto(page.as_uri(), timeout=120_000)
        p.evaluate("document.fonts.ready")
        p.wait_for_timeout(1500)
        halves = []
        for title in ("The Hedge with a Haircut", "The Unlocked Hive"):
            i = p.evaluate("t => [...document.querySelectorAll('.page')].findIndex((q, i) => i > 19 && q.innerText.includes(t))", title)
            p.locator(".page").nth(i).screenshot(path=OUT / "half.png")
            halves.append(Image.open(OUT / "half.png").convert("RGB"))
        b.close()
    page.unlink()
    (OUT / "half.png").unlink()
    fold(halves)


def fold(halves):
    """Two flat pages become an open book: the paper gets darker towards the fold."""
    w, h = halves[0].size
    both = np.zeros((h, 2 * w, 3))
    both[:, :w], both[:, w:] = halves
    far = np.abs(np.arange(2 * w) - w + .5) / w                  # 0 in the fold, 1 at the edge
    light = 1 - .42 * np.exp(-far / .022) - .13 * np.exp(-far / .12)
    im = Image.fromarray((both * light[None, :, None]).round().clip(0, 255).astype("uint8"))
    save(im, "pages.webp", 1500, 80)
    save(im, "pages-large.webp", 2800, 80)


if __name__ == "__main__":
    OUT.mkdir(parents=True, exist_ok=True)
    with ThreadPoolExecutor() as pool:
        list(pool.map(lambda f: f(), (screens, parts, castle)))
    cover()
    if "--book" in sys.argv:
        book()
