"""Builds the Webflow embed snippets in dist/. Run after committing and pushing: python3 build.py

dist/shell.html        loads the green split hero CSS from jsDelivr (goes in .gcc-shell__in)
dist/calculator.html   loads the calculator CSS + JS from jsDelivr (goes after #gain-calc)
dist/hub-<name>.html   hub tile picker: Claim Check card CSS + icon sprite + tiles that open calculators in place.
                       Built inline because the brand icons aren't cleared for a public repo.

The CDN snippets load the latest v1.x.y tag (see README "Releasing"). jsDelivr serves the .min files
automatically.
"""
import pathlib, re

HERE = pathlib.Path(__file__).parent
ICONS = HERE.parent / 'gain-free-claim-check/gain-assets-icons-branding/icons/SVG'
REPO = 'Vikasjawla/gain-calculator-frontend'
MAJOR = '1'  # bump only for a breaking change, then re-paste dist/calculator.html and dist/shell.html
DIST = HERE / 'dist'
# Same pinned stylesheet the published Free Claim Check hub loads for its card.
GCC_CSS = 'https://cdn.jsdelivr.net/gh/joel-letmecheck/gain-free-claim-check@bdd4a287cdfb3a8f907f4d9c5110f1d8de9cf815/gain-claim-check.css'
EMBED_LIMIT = 50000  # Webflow HTML Embed character limit

HUBS = {
    'pi': {
        'q': 'What do you want to estimate?',
        'groups': [
            ('By claim', [
                ('personal-injury', 'Whole claim (all damages)', 'compensation'),
                ('pain-and-suffering', 'Pain and suffering', 'pain-suffering'),
                ('ctp', 'Car accident (CTP)', 'ctp-insurance'),
                ('medical-negligence', 'Medical negligence', 'medical'),
                ('future-economic-loss', 'Future loss of earnings', 'earning-capacity'),
            ]),
            ('By injury', [
                ('psychological-injury', 'Psychological injury', 'psychological'),
                ('brain-injury', 'Brain injury', 'brain-head'),
                ('neck', 'Neck and whiplash', 'spinal'),
                ('shoulder', 'Shoulder', 'shoulder'),
                ('wrist', 'Wrist', 'hand'),
                ('finger', 'Finger', 'finger'),
                ('knee', 'Knee', 'knee'),
                ('ankle', 'Ankle', 'ankle'),
                ('eye', 'Eye', 'eye'),
                ('nerve-damage', 'Nerve damage', 'nerve-damage'),
            ]),
        ],
        'note': 'General estimates based on 2026-27 Queensland figures.<br>No contact details needed.',
    },
    'wc': {
        'q': 'What do you want to work out?',
        'groups': [
            (None, [
                ('weekly-payments', 'Weekly WorkCover payments', 'weekly-payments'),
                ('work-injury-damages', 'Common law damages', 'court'),
                ('permanent-impairment', 'Permanent impairment lump sum', 'doctor-assessment'),
                ('hearing-loss', 'Hearing loss', 'industrial-deafness'),
            ]),
        ],
        'note': 'General estimates based on 2026-27 Queensland figures.<br>No contact details needed.',
    },
}


def minify_path(d):
    # Whole numbers on a 96-unit icon drawn at 28px is <0.15px error; keeps the 14-icon hub under the embed limit.
    d = re.sub(r'-?\d+\.\d+', lambda m: str(round(float(m.group()))), d)
    d = re.sub(r'\s*([MCLZHVSQAmclzhvsqa])\s*', r'\1', d)
    return re.sub(r'\s+(?=-)', '', d)


def symbol(name):
    svg = (ICONS / f'{name}.svg').read_text()
    svg = re.sub(r'd="([^"]+)"', lambda m: f'd="{minify_path(m.group(1))}"', svg)
    inner = re.search(r'<svg[^>]*>(.*)</svg>', svg, re.S).group(1).strip()
    return f'<symbol id="gch-i-{name}" viewBox="0 0 96 96" fill="currentColor" fill-rule="evenodd">{inner}</symbol>'


def hub(cfg):
    icons, tiles = [], []
    for label, items in cfg['groups']:
        if label:
            tiles.append(f'<p class="gcc-pk-group">{label}</p>')
        tiles.append('<div class="gcc-pk-opts">')
        for slug, text, icon in items:
            icons.append(icon)
            # Buttons, not links: gain-calc-pages.js opens the calculator in this card without changing the URL.
            tiles.append(f'<button type="button" class="gcc-pk-opt" data-open="{slug}"><span class="gcc-pk-ico"><svg viewBox="0 0 96 96" aria-hidden="true">'
                         f'<use href="#gch-i-{icon}"></use></svg></span><span class="gcc-pk-l">{text}</span></button>')
        tiles.append('</div>')
    sprite = ('<svg xmlns="http://www.w3.org/2000/svg" width="0" height="0" style="position:absolute" aria-hidden="true" focusable="false">'
              + ''.join(symbol(i) for i in dict.fromkeys(icons)) + '</svg>')
    return (f'<link rel="stylesheet" href="{GCC_CSS}">\n{sprite}\n'
            f'<nav class="gain-claim-check" id="gch-picker" aria-labelledby="gch-q">'
            f'<h2 class="gcc-pk-q" id="gch-q">{cfg["q"]}</h2>' + ''.join(tiles) +
            f'<p class="gcc-pk-note">{cfg["note"]}</p></nav>')


def write(name, text):
    assert len(text) <= EMBED_LIMIT, f'{name} is {len(text)} chars, over the Webflow embed limit'
    (DIST / name).write_text(text)
    print(f'{name:22} {len(text):6} chars')


def cdn(file):
    # "@1" = latest v1.x.y tag, so releasing a v1 tag updates every page without touching Webflow.
    return f'https://cdn.jsdelivr.net/gh/{REPO}@{MAJOR}/{file.replace(".", ".min.", 1)}'


DIST.mkdir(exist_ok=True)
write('shell.html', f'<link rel="stylesheet" href="{cdn("gain-shell.css")}">')
write('calculator.html', f'<link rel="stylesheet" href="{cdn("gain-calc-pages.css")}">\n<script src="{cdn("gain-calc-pages.js")}"></script>')
for name, cfg in HUBS.items():
    write(f'hub-{name}.html', hub(cfg))
