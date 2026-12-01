# Gain Lawyers calculators: front end

Browser code for the Gain Lawyers Queensland compensation calculators on gainlawyers.com.au.
The maths runs in a separate Lambda engine; this repo is only what the Webflow pages load, served by jsDelivr.

- **Hub pages** (`/personal-injury-calculators`, `/workers-compensation-calculators`) hold every calculator.
  A tile opens its calculator in the same card without changing the URL; "← All calculators" goes back.
- **Child pages** (one per calculator, with their own content) show one calculator pre-opened.

Every page uses the green split hero from the published Free Claim Check hub
(https://gain-lawyers-2.webflow.io/free-claim-check).

| File | Purpose |
|---|---|
| `gain-calc-pages.js` / `.css` | All 19 calculators: fields, engine calls, results, Claim Check link, analytics (`dataLayer` → GTM) |
| `gain-shell.css` | Hero CSS, copied verbatim from the published Free Claim Check hub, plus calculator additions at the end |
| `build.py` | Writes the Webflow embed snippets to `dist/` (git-ignored) |
| `test.html` | Local harness using the local files: `?page=calc\|pi\|wc`, `&calc=<slug>`, `&email=1` shows the flagged-off email guide |

## Webflow snippets

`python3 build.py` writes:

- `dist/calculator.html`: loads `gain-calc-pages.min.css` and `.min.js` from `cdn.jsdelivr.net/gh/Vikasjawla/gain-calculator-frontend@1/`
- `dist/shell.html`: loads `gain-shell.min.css` the same way
- `dist/hub-pi.html`, `dist/hub-wc.html`: the hub tile pickers, built inline with brand icons from
  `../gain-free-claim-check/gain-assets-icons-branding` (not committed here: the icons aren't cleared for publishing)

## Webflow page structure

```
HtmlEmbed  Breadcrumbs            <nav class="gcc-crumbs">…</nav>
gcc-shell
  gcc-shell__in
    HtmlEmbed  dist/shell.html    (hero styles)
    gcc-hero   H1.gcc-h1, P.knee-eyebrow, P.gcc-sub, HtmlEmbed <ul class="gcc-benefits">
    gcc-stage
      hub:          HtmlEmbed dist/hub-pi.html or dist/hub-wc.html   (tile picker, id="gch-picker")
                    Block #gain-calc                                  (no data-calc)
                    HtmlEmbed dist/calculator.html
      child page:   Block #gain-calc[data-calc=<slug>]
                    HtmlEmbed dist/calculator.html
```

On hub pages the picker must come before `#gain-calc` and the calculator embed.

**New child page:** duplicate `pain-and-suffering-calculator` in the Designer, change the crumbs, H1,
intro and the mount's `data-calc`, then add the page's own content below.

## Releasing a change

Pages load the `@1` alias, which jsDelivr resolves to the latest `v1.x.y` tag, so no Webflow edits are needed:

```bash
python3 -m http.server 8765    # test at http://localhost:8765/test.html?page=pi
git commit -am "..." && git push
git tag v1.0.1 && git push --tags
curl -s https://purge.jsdelivr.net/gh/Vikasjawla/gain-calculator-frontend@1/gain-calc-pages.min.js
curl -s https://purge.jsdelivr.net/gh/Vikasjawla/gain-calculator-frontend@1/gain-calc-pages.min.css
curl -s https://purge.jsdelivr.net/gh/Vikasjawla/gain-calculator-frontend@1/gain-shell.min.css
```

Without the purge, jsDelivr picks up the new tag within about 12 hours. For a breaking change,
bump `MAJOR` in `build.py`, tag `v2.0.0` and re-paste the two CDN snippets.

## Calculator slugs (`data-calc` / `data-open`)

| Hub | Slugs |
|---|---|
| Personal injury | `personal-injury` (whole claim), `pain-and-suffering`, `ctp`, `medical-negligence`, `future-economic-loss`, `psychological-injury`, `brain-injury`, `neck`, `shoulder`, `wrist`, `finger`, `knee`, `ankle`, `eye`, `nerve-damage` |
| Workers comp | `weekly-payments`, `work-injury-damages`, `permanent-impairment`, `hearing-loss` |

## Engine field names

The spec's field names differ from what the deployed engine reads. The script keeps the spec's names
in the UI and translates them (`FIELDS[*].engine`): `nwe` → `weeklyNet`, `weeksOffWork` → `weeksOff`,
`weeklyLossOngoing` → `expectedWeeklyLoss`, and it derives `workSituation` (`reduced_capacity` when there is
an ongoing loss, otherwise `recovered`). Weekly payments sends `dpiLikelyAbove15` from the optional DPI and
works out the current phase from weeks since injury in the browser.

## Config points

- `window.GAIN_CALC_API_URL` overrides the raw API Gateway URL (swap at the DNS move).
- `window.GAIN_EMAIL_GUIDE_ENABLED = true` shows the email guide field (off at launch; needs approval).
- `window.GAIN_EMAIL_GUIDE_ENDPOINT` is where the email guide POSTs once the send path is chosen.
