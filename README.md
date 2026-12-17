# Video Cutter

A small app for cutting parts out of a video, built for screen reader users.
You mark a part by its start and end time in seconds, then either remove it or
keep only it. You can mark two, three or more parts in the same video and cut
them all out in one go.

Everything happens on the device. The video is never uploaded anywhere.

## What it does

- Open a video or audio file with a normal, labelled file button (no drag and drop needed)
- Says how long the file is ("1 minute 12 seconds"), and every time you type
- Mark a part by typing a start and an end in seconds, or stepping by one second,
  or taking the time from the player; both edges can be checked by ear with
  "Play part 1"
- Remove the marked parts, or keep only them, joined in order
- Any number of parts, each listed with its times, each editable and removable
- One pass, then a download link and a playable result, with a spoken summary
  of what was cut and how long the result is
- Every control is labelled; every status change goes to a live region
- Keyboard shortcuts (Alt+Shift+letter), listed in the page

## Files

- `index.html` - the page, all of the labels and the styling
- `app.js` - the page's behaviour: file handling, playback, the segment list, cutting
- `cutter-core.js` - the time maths and the ffmpeg arguments, also usable from Node
- `ffmpeg.js`, `814.ffmpeg.js` - the ffmpeg.wasm 0.12.10 wrapper, hosted here so its worker is same-origin
- `sw.js`, `manifest.json` - offline caching and installability

## How the cutting works

`@ffmpeg/core` 0.12.10 (single-threaded, so no special server headers are needed)
is downloaded from jsDelivr the first time a video is cut (about 30 MB, then cached
by the browser and by the service worker). The file is written into the wasm
filesystem, then encoded to H.264 + AAC MP4 at the original picture size (or 720p
in the smaller mode).

- One joined result: a `trim`/`atrim` + `concat` filter graph cuts every kept
  stretch and joins it in one pass.
- Separate files: one short encode per marked part, seeking to the part first
  (`-ss` before the input), so each file starts and ends on the marked times.

A cut lands on the nearest video frame (40 ms at 25 fps) and the sound lands on
the nearest AAC frame (about 23 ms), which is as exact as a re-encode can be.

Measured on a single Xeon core in headless Chrome: a 320x240 clip runs about 15x
faster than real time, 720p about 3x, 1080p about 1x. A phone will be slower.

## How it was checked

The time maths and the ffmpeg arguments have Node checks. The app was then driven
in headless Chrome against real files (MP4 with and without sound, WebM, AVI,
and a rotated phone-style MP4), the downloaded result was checked with ffprobe
(duration, streams, picture size) and the sound in each second was identified to
prove the cut points land exactly. The same run was repeated with the network
switched off, after one online use.
