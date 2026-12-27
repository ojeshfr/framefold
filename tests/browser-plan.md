# Browser verification plan: export quality and UI polish

Verified on 2026-12-27: 26 Node tests and 119 browser checks passed, including a 320px mobile viewport and actual video export sizes. Physical iOS testing remains unverified.

## Live preview (not yet run)

Serve the baseline from commit `4ff1e95` on 8001 and the checkout on 8002. Use the built-in samples and
synthetic files only. Capture each pair at 320x640, 390x844 and 1440x900, in both themes.

| Shot | Steps | Before | After |
| --- | --- | --- | --- |
| Video drag | Set Fit to Stretch, drag Stretch amount without releasing | preview frozen | preview follows the drag |
| Video scrub | Drag the playhead without releasing | frame frozen | frame follows |
| Mobile photo | Open Adjust, scroll to Vignette, set 80 | preview off screen | preview pinned above the control |
| Trim out | Drag the right handle from the first frame | first frame | frame at the new end |
| Play, edit | Play, then change Direction and Speed | playback stops | playback continues with the edit |
| Compare | Rotate a video, choose Original, then Edited | no video comparison | framing toggles |
| Blur fidelity | Open a 4000 px synthetic photo, Blur 12, export | preview far softer than file | preview matches file |

Also check: Pause then Play resumes in place; a tap on Pause always registers; switching Video and Photo
never flashes the other picture and keeps both sessions; replacing a video mid-playback shows the new one
promptly; keyboard focus is never hidden behind the pinned preview; no horizontal overflow or console errors.
Compare one Ping-pong export, with a pause and Snap easing, against the live loop.

## Offline first

    node --check app.mjs
    node --check video.mjs
    node --test tests/*.test.mjs

## Servers

Baseline is commit `9c36464`. Export it to an empty temporary folder, then serve both:

    git archive --format=zip -o <tmp>/before.zip 9c36464     # unzip into <tmp>/before
    python -m http.server 8001 --bind 127.0.0.1 --directory <tmp>/before
    python -m http.server 8002 --bind 127.0.0.1 --directory <checkout>

## Matched screenshots (headless Chrome, before on 8001, after on 8002)

Viewports 320x640, 390x844, 768x1024, 1440x900; themes light and dark (`framefold.theme` in localStorage).

States: video empty, photo empty, video loaded (sample), Adjust open, photo loaded, export sheet,
Custom open, export progress, export ready. The baseline has no export sheet, so pair it with its Advanced panel.

Check on every shot:
- `document.documentElement.scrollWidth <= innerWidth`
- visible buttons, selects and summaries are at least 44px tall (the desktop mode and segmented buttons are 38-40px by design)
- on phones the Replace/Export bar never covers the status line or the last control when scrolled to the bottom
- the sheet's Export button stays visible while the sheet scrolls
- no console errors

## Synthetic video export (headed Chrome and Edge)

Input, 4 s of 1920x1080:

    ffmpeg -f lavfi -i testsrc2=size=1920x1080:rate=30 -f lavfi -i sine -t 4 -c:v libx264 -pix_fmt yuv420p -c:a aac in.mp4

Export with Forward, speed 1, trim 0-4 for each row, then inspect with
`ffprobe -show_streams -show_format`:

| Setting | Expected frame | Expected |
| --- | --- | --- |
| Original | 1920x1080 | largest file |
| High | 1920x1080 | no larger than Original (lower target; equal on simple footage) |
| Balanced | 1280x720 | smaller than High |
| Small | 852x480 | smallest |
| Custom 360p, 1 Mbps, WebM | 640x360 | WebM container, about 0.5 MB |
| GIF + Small | 852x480 | GIF89a, at most 30 fps |
| Aspect 9:16 + High | 606x1080 | no enlargement |

For each: extension matches the container, duration within 0.3 s of 4 s, no audio stream (exports are silent),
the size shown in the app equals the file on disk, and the estimate is recorded next to the actual size.
The file plays to the end.

Repeat Small with: trim 1-3, Reverse, Ping-pong, Repeats 2. Check duration and frame order.

## Behavior

- Cancel mid-export, then export again. Press Escape twice during export; nothing keeps encoding.
- "Change settings" after success returns to the sheet with choices kept.
- Switch Video to Photo and back: each keeps its own file and edits.
- Preview stays sharp after choosing Small.
- Photo export: PNG, JPEG and WebP at Full size and 1080 px; transparent PNG stays transparent.
- Keyboard only: open the sheet, pick a quality, export, save, close. Focus moves to Cancel during
  export, then to Save file (or Change settings), and is never hidden behind a sticky or fixed bar.
- From Small, a custom 360p or 480p never shows a higher automatic bitrate than Small.
- With `MediaRecorder` removed, GIF is preselected on open and after Reset.
- Real iPhone or iPad (not covered by desktop emulation): bottom bar and safe area, sheet scrolling,
  Save file, MP4 export of a short clip.
