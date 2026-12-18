"""WCAG 2.2 contrast check for the colours in style.css.
Run:  python3 tests/contrast.py      (exit code 1 if any pair fails)
Text needs 4.5:1, large text and graphics (borders, chart lines, focus ring) need 3:1."""
import re, sys, pathlib

css = (pathlib.Path(__file__).resolve().parent / "style.css").read_text()

def block(start):
    i = css.index(start)
    return css[css.index("{", i) + 1: css.index("}", i)]

def tokens(text):
    return dict(re.findall(r"--([a-z0-9-]+):\s*(#[0-9a-fA-F]{6})", text))

light = tokens(block(":root {"))
dark = {**light, **tokens(block(':root[data-theme="dark"]'))}

def rgb(h): h = h.lstrip("#"); return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))
def lum(c):
    f = lambda v: (v / 255 / 12.92) if v / 255 <= 0.03928 else (((v / 255) + 0.055) / 1.055) ** 2.4
    r, g, b = map(f, c); return 0.2126 * r + 0.7152 * g + 0.0722 * b
def ratio(a, b):
    la, lb = sorted((lum(a), lum(b)), reverse=True); return (la + 0.05) / (lb + 0.05)
def over(fg, alpha, bg): return tuple(round(fg[i] * alpha + bg[i] * (1 - alpha)) for i in range(3))

fails = []
def check(theme, name, fg, bg, need):
    r = ratio(fg, bg)
    ok = r >= need
    if not ok: fails.append((theme, name, round(r, 2), need))
    return r

for theme, t in (("light", light), ("dark", dark)):
    T = {k: rgb(v) for k, v in t.items()}
    for surf in ("paper", "card", "wash"):
        check(theme, f"ink on {surf}", T["ink"], T[surf], 4.5)
        check(theme, f"ink-2 on {surf}", T["ink-2"], T[surf], 4.5)
        check(theme, f"accent on {surf}", T["accent"], T[surf], 4.5)
    for cat in ("all", "fx", "stk", "met", "inf"):
        for surf in ("card", "paper"):
            check(theme, f"{cat} text on {surf}", T[cat], T[surf], 4.5)
        check(theme, f"{cat} text on its tint", T[cat], T[cat + "-bg"], 4.5)
        check(theme, f"ink on {cat} tint", T["ink"], T[cat + "-bg"], 4.5)
        check(theme, f"ink-2 on {cat} tint", T["ink-2"], T[cat + "-bg"], 4.5)
    check(theme, "on-accent on accent", T["on-accent"], T["accent"], 4.5)
    check(theme, "on-accent on accent-2", T["on-accent"], T["accent-2"], 4.5)
    check(theme, "up on up-bg", T["up"], T["up-bg"], 4.5)
    check(theme, "down on down-bg", T["down"], T["down-bg"], 4.5)
    check(theme, "up on card", T["up"], T["card"], 4.5)
    check(theme, "down on card", T["down"], T["card"], 4.5)
    check(theme, "banner text", T["banner-ink"], T["banner"], 4.5)
    # graphics: 3:1
    for s in ("s1", "s2", "s3", "s4", "s5"):
        check(theme, f"chart colour {s} on card", T[s], T["card"], 3.0)
    check(theme, "input border on card", T["field"], T["card"], 3.0)
    check(theme, "input border on paper", T["field"], T["paper"], 3.0)
    check(theme, "input border on wash", T["field"], T["wash"], 3.0)
    check(theme, "focus ring on card", T["focus"], T["card"], 3.0)
    check(theme, "focus ring on paper", T["focus"], T["paper"], 3.0)
    check(theme, "accent border on card", T["accent"], T["card"], 3.0)

    # header band: white text over the darkest-to-lightest point of the gradient plus the glows
    pink, teal = (236, 72, 153), (20, 184, 166)
    worst = None
    for k in ("band-1", "band-2", "band-3"):
        base = T[k]
        for glow, a in ((None, 0), (pink, .34), (teal, .30)):
            bg = over(glow, a, base) if glow else base
            for label, fg in (("white", (255, 255, 255)), ("lede #f1f3ff", rgb("#f1f3ff"))):
                check(theme, f"{label} on {k}{' +glow' if glow else ''}", fg, bg, 4.5)
            ghost = over((255, 255, 255), .18, bg)   # hovered ghost button
            check(theme, f"white on ghost button over {k}", (255, 255, 255), ghost, 4.5)
    # example pills are white with dark text
    check(theme, "example pill text", rgb("#14193a"), rgb("#ffffff"), 4.5)
    check(theme, "example pill text hover", rgb("#14193a"), rgb("#eceeff"), 4.5)
    for dotc in ("#2a48c9", "#05714f", "#c27200", "#b3134f"):
        check(theme, f"pill dot {dotc}", rgb(dotc), rgb("#ffffff"), 3.0)

if fails:
    for f in fails: print("FAIL", *f)
    sys.exit(1)
print("contrast ok: all text pairs >= 4.5:1, all graphics >= 3:1, light and dark")
