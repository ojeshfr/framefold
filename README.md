# Framefold

A local-first photo and motion studio. Reframe footage, turn clips into reversible loops, and tune photographs directly in your browser.

**[Open Framefold](https://ojeshfr.github.io/framefold/)**

## Features

Open a file, make the basic edits, and export. Advanced controls stay out of the way until needed.

- Video: trim and scrub, play forward or reverse, bounce, vary speed and turnaround, select repeats, frame rate and export size, rotate and mirror.
- Photo: crop, contain or stretch to common social aspect ratios, rotate and mirror, adjust light and color, apply presets, and compare with the original.
- Export: PNG, JPEG and WebP for photos; GIF and browser-supported MP4/WebM for video, with progress and cancellation.
- Video quality: Original, High (up to 1080p), Balanced (up to 720p) and Small (up to 480p), or a custom resolution, bitrate and frame rate. Footage is never enlarged, and the long edge is limited to 1920 px, including for Original. Size estimates are approximate because browser encoders treat the bitrate as a target; GIF has no bitrate setting. On 1080p or smaller footage, Original and High share a frame size and differ only in target bitrate, so simple footage can save at the same size with either. Where video recording is unavailable, GIF is preselected at Small.
- Local import and original generated demo media. No uploads, account, backend or external CDN. Video input size is limited to 500 MiB (mobile, iPadOS or unrecognized device) or 2 GiB (recognized desktop platform). The editor opens local Blob URLs with a metadata-first preload hint. This is an input limit, not a promise that every codec, long clip or device can decode a large video; motion export remains independently limited to short loops and bounded frame memory. Media is decoded and rendered in your browser; the static website itself is served from GitHub Pages.

## Run locally

From the repository root, run `python -m http.server 8000 --bind 127.0.0.1` and open `http://127.0.0.1:8000/`. The ES modules and GIF worker require an HTTP(S) origin. No build step or package install is needed. Light and dark appearance follows the device by default and can be switched with a remembered preference. Run `node --test tests/*.test.mjs` for offline engine regression checks.

## Compatibility

The editor checks available browser encoders at runtime; not every browser can produce MP4, WebM or all photo formats. Motion exports are silent. Video recording uses real-time canvas capture and browser-dependent timing; GIF exports are limited to 30 fps and bounded size. Keep the tab visible during export. Large inputs can exhaust browser memory, so the editor enforces conservative frame/pixel limits. Safari/iOS support is not certified; try a small clip or photo first.

## Acknowledgement

Workflow inspiration: [Flipstudio](https://github.com/ansh1ndia/flipreel) by ansh1ndia. Framefold is an independently written implementation with its own interface, assets, logo, photo pipeline and motion encoder; no upstream code or media was copied.

- Photo import keeps the 100 MiB limit on mobile, iPadOS and unrecognized devices, and for non-PNG formats. On recognized desktop devices only, verified static PNG files may be opened up to 200 MiB (maximum 26 megapixels, 8192 pixels on each side, bounded metadata scan). Animated PNG, unsupported or compressed metadata, malformed containers, or unusually slow preflight require a smaller file. Existing photo output dimensions and memory guards are unchanged. These are device-dependent import safeguards, not universal performance guarantees.

- One-tap VHS tape effect for both photos and videos, independently reversible per workspace. The effect uses an original, bounded analog-signal canvas for soft luma detail, broader shifted chroma, subtle noise, interlaced row fluctuations and a narrow head-switching band. Photos are deterministic and video noise follows source time; Original comparison removes the effect. Preview and all existing export formats use the same local render path. No external media or new dependencies. Factual references: [Canadian Conservation Institute: Digitization of VHS Video Tapes](https://www.canada.ca/en/conservation-institute/services/conservation-preservation-publications/technical-bulletins/digitization-vhs-video-tapes.html) and [AV Artifact Atlas: Head Switching Noise](https://www.avartifactatlas.com/artifacts/head_switching_noise.html).
