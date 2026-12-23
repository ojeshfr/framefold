# Framefold

A local-first photo and motion studio. Reframe footage, turn clips into reversible loops, and tune photographs directly in your browser.

**[Open Framefold](https://ojeshfr.github.io/framefold/)**

## Features

Open a file, make the basic edits, and export. Advanced controls stay out of the way until needed.

- Video: trim and scrub, play forward or reverse, bounce, vary speed and turnaround, select repeats, frame rate and export size, rotate and mirror.
- Photo: crop, contain or stretch to common social aspect ratios, rotate and mirror, adjust light and color, apply presets, and compare with the original. Glitchcore creates a random, seeded cybergrunge poster; Shuffle generates a new design while Export preserves the current look.
- Export: PNG, JPEG and WebP for photos; GIF and browser-supported MP4/WebM for video, with progress and cancellation.
- Local import and original generated demo media. No uploads, account, backend or external CDN. Media is decoded and rendered in your browser; the static website itself is served from GitHub Pages.

## Run locally

From the repository root, run `python -m http.server 8000 --bind 127.0.0.1` and open `http://127.0.0.1:8000/`. The ES modules and GIF worker require an HTTP(S) origin. No build step or package install is needed. Light and dark appearance follows the device by default and can be switched with a remembered preference. Run `node --test tests/engine.test.mjs` for offline engine regression checks.

## Compatibility

The editor checks available browser encoders at runtime; not every browser can produce MP4, WebM or all photo formats. Motion exports are silent. Video recording uses real-time canvas capture and browser-dependent timing; GIF exports are limited to 30 fps and bounded size. Keep the tab visible during export. Large inputs can exhaust browser memory, so the editor enforces conservative frame/pixel limits. Safari/iOS support is not certified; try a small clip or photo first.

## Acknowledgement

Workflow inspiration: [Flipstudio](https://github.com/ansh1ndia/flipreel) by ansh1ndia. Framefold is an independently written implementation with its own interface, assets, logo, photo pipeline and motion encoder; no upstream code or media was copied.
