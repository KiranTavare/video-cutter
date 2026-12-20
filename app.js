/* Video Cutter - the page itself.
   Everything is labelled and every change is spoken through a live region. */
"use strict";

var $ = function (id) { return document.getElementById(id); };
var Core = window.CutterCore;

var ENGINE_BASE = "https://cdn.jsdelivr.net/npm/@ffmpeg/core@0.12.10/dist/umd";

var state = {
  file: null,
  fileURL: null,
  duration: 0,
  segments: [],       // {start, end} in seconds, in the order they were added
  touched: { start: false, end: false },  // has he changed this end of the part yet?
  mode: "remove",
  quality: "same",
  resultURLs: [],
  busy: false,
  ff: null,
  ffPromise: null,
  abort: null,
  playStopAt: null,
  stopTimer: null
};

/* ---------------- speaking ---------------- */

function announce(el, text) {
  el.textContent = "";
  window.setTimeout(function () { el.textContent = text; }, 80);
}
var announceTimers = {};
function say(text) {
  /* a fresh message replaces anything a typed boundary was about to say */
  window.clearTimeout(announceTimers.start);
  window.clearTimeout(announceTimers.end);
  announce($("status"), text);
}
/* The marks get their own live region, right beside the big buttons, so the
   time is read out where the finger is. */
function sayMark(text) {
  window.clearTimeout(announceTimers.start);
  window.clearTimeout(announceTimers.end);
  announce($("mark-echo"), text);
}
function sayProgress(text) {
  var el = $("progress");
  el.hidden = false;
  announce(el, text);
}

/* ---------------- undo ---------------- */

/* One step back: the parts list and the two marks as they were just before the last change. */
var undoState = null;

function snapshot(label) {
  undoState = {
    label: label,
    segments: state.segments.map(function (s) { return { start: s.start, end: s.end }; }),
    start: readBoundary("start"),
    end: readBoundary("end"),
    touched: { start: state.touched.start, end: state.touched.end }
  };
}

function undoLast() {
  if (!undoState) { say("There is nothing to undo."); return; }
  var u = undoState;
  undoState = null;
  state.segments = u.segments;
  writeBoundary("start", u.start);
  writeBoundary("end", u.end);
  echoBoundary("start");
  echoBoundary("end");
  state.touched.start = u.touched.start;
  state.touched.end = u.touched.end;
  renderSegments();
  updateQuick();
  say("Undone: " + u.label + ". The parts and the marks are back as they were.");
}

$("btn-undo").addEventListener("click", undoLast);

/* ---------------- small helpers ---------------- */

function num(el) {
  var v = parseFloat(el.value);
  return isFinite(v) ? v : NaN;
}
function spokenPart(i) { return "part " + (i + 1); }

/* ---------------- time fields ---------------- */

function readBoundary(prefix) {
  var m = num($(prefix + "-min"));
  var s = num($(prefix + "-sec"));
  var ms = num($(prefix + "-ms"));
  return Core.joinTime(isFinite(m) ? m : 0, isFinite(s) ? s : 0, isFinite(ms) ? ms : 0);
}

function writeBoundary(prefix, seconds) {
  var t = Core.splitTime(seconds);
  $(prefix + "-min").value = String(t.minutes);
  $(prefix + "-sec").value = String(t.seconds);
  $(prefix + "-ms").value = String(t.milliseconds);
}

function echoBoundary(prefix) {
  var v = readBoundary(prefix);
  $(prefix + "-echo").textContent = (prefix === "start" ? "Start: " : "End: ") +
    Core.spoken(v) + ".";
}

/* Has every box of this end of the part been left empty? */
function blankBoundary(prefix) {
  return ["-min", "-sec", "-ms"].every(function (suffix) {
    return String($(prefix + suffix).value).trim() === "";
  });
}

/* The time a part starts or ends at.
   An end he has not touched keeps the value the video gave it: the start is the
   beginning of the video and the end is the end of it, so leaving one of them
   alone always works. */
function boundaryValue(prefix) {
  var fallback = prefix === "start" ? 0 : (state.duration || 0);
  if (!state.touched[prefix] || blankBoundary(prefix)) return fallback;
  return readBoundary(prefix);
}

/* Put both ends back to the whole video, ready for the next part. */
function resetBounds() {
  writeBoundary("start", 0);
  writeBoundary("end", state.duration || 0);
  echoBoundary("start");
  echoBoundary("end");
  state.touched.start = false;
  state.touched.end = false;
  updateQuick();
}

/* Nothing may sit outside the video: a value past the end stops at the end,
   a value below zero stops at zero, and both are said out loud. */
function clampToVideo(value) {
  var d = state.duration;
  if (!d) return { value: Math.max(0, value), clamped: null };
  if (value > d + 0.0005) return { value: d, clamped: "high" };
  if (value < 0) return { value: 0, clamped: "low" };
  return { value: value, clamped: null };
}

function clampMessage(which, clamped) {
  if (clamped === "high") {
    return "This video is " + Core.spokenLength(state.duration) + " long, so the " + which + " stops here.";
  }
  if (clamped === "low") return "The " + which + " cannot be before zero.";
  return "";
}

/* Put a typed value back into whole minutes, seconds and milliseconds. */
function normaliseBoundary(prefix) {
  var c = clampToVideo(readBoundary(prefix));
  writeBoundary(prefix, c.value);
  echoBoundary(prefix);
  return c;
}

function announceBoundarySoon(prefix) {
  window.clearTimeout(announceTimers[prefix]);
  announceTimers[prefix] = window.setTimeout(function () {
    say((prefix === "start" ? "Start of the part: " : "End of the part: ") +
      Core.spoken(readBoundary(prefix)) + ".");
  }, 450);
}

["start", "end"].forEach(function (prefix) {
  ["-min", "-sec", "-ms"].forEach(function (suffix) {
    var el = $(prefix + suffix);
    el.addEventListener("change", function () {
      state.touched[prefix] = true;
      var c = normaliseBoundary(prefix);
      updateQuick();
      if (c.clamped) { say(clampMessage(prefix === "start" ? "start" : "end", c.clamped)); return; }
      announceBoundarySoon(prefix);
    });
  });
});

/* What the part looks like right now, said after a mark or a step. */
function partSoFar() {
  var s = boundaryValue("start");
  var e = boundaryValue("end");
  if (!(e > s)) return "";
  return " The part is " + Core.spoken(e - s) + " long, from " + Core.spoken(s) +
    " to " + Core.spoken(e) + ".";
}

function stepBoundary(prefix, delta) {
  var which = prefix === "start" ? "start" : "end";
  snapshot("stepping the " + which);
  state.touched[prefix] = true;
  var c = clampToVideo(readBoundary(prefix) + delta);
  writeBoundary(prefix, c.value);
  echoBoundary(prefix);
  if (c.clamped) { sayMark(clampMessage(which, c.clamped)); updateQuick(); return; }
  sayMark((which === "start" ? "Start" : "End") + " now at " + Core.spoken(c.value) + "." +
    partSoFar());
  updateQuick();
}

/* Only the marking shortcut keys speak, and only the two short words: "Start mark added",
   "End mark added". A button pressed by touch leaves it to the screen reader to read its own
   label, so nothing else is said and no time is read out. */
function boundaryFromPlayer(prefix, fromKey) {
  if (!state.file) { say("Open a video first."); return; }
  state.touched[prefix] = true;
  var c = clampToVideo($("player").currentTime);
  writeBoundary(prefix, c.value);
  echoBoundary(prefix);
  if (fromKey) {
    sayMark(prefix === "start" ? "Start mark added" : "End mark added");
  } else {
    sayMark((prefix === "start" ? "Start marked at " : "End marked at ") +
      Core.spoken(c.value) + "." + partSoFar());
  }
  updateQuick();
}

/* ---------------- the one button that is always in reach ----------------
   On a phone the screen reader keeps the reader's own gestures, and a web page
   cannot hear the phone's volume keys. So one large button sits at the bottom of
   the screen and never moves. Its name says what the next press will do: mark the
   start, then mark the end, then add the part. */

function nextQuickStep() {
  if (!state.touched.start) return "start";
  if (!state.touched.end) return "end";
  return "add";
}

function updateQuick() {
  var bar = $("quickbar");
  if (!bar) return;
  bar.hidden = !state.file;
  var step = nextQuickStep();
  $("btn-quick-mark").textContent = step === "start" ? "Mark start here"
    : step === "end" ? "Mark end here" : "Add this part";
}

$("btn-quick-mark").addEventListener("click", function () {
  if (!state.file) { say("Open a video first."); return; }
  var step = nextQuickStep();
  var pos = clampToVideo($("player").currentTime).value;

  if (step === "start") {
    /* a new part begins: the end goes back to the end of the video */
    state.touched.start = true;
    state.touched.end = false;
    writeBoundary("start", pos);
    writeBoundary("end", state.duration || 0);
    echoBoundary("start");
    echoBoundary("end");
    sayMark("Start mark added");
  } else if (step === "end") {
    var s = boundaryValue("start");
    if (pos <= s + 0.01) {
      sayMark("The end has to be later than the start. Play on a little, then press again.");
      updateQuick();
      return;
    }
    state.touched.end = true;
    writeBoundary("end", pos);
    echoBoundary("end");
    sayMark("End mark added");
  } else {
    addSegment();
  }
  updateQuick();
});

$("btn-start-minus1").addEventListener("click", function () { stepBoundary("start", -1); });
$("btn-start-plus1").addEventListener("click", function () { stepBoundary("start", 1); });
$("btn-start-minus01").addEventListener("click", function () { stepBoundary("start", -0.1); });
$("btn-start-plus01").addEventListener("click", function () { stepBoundary("start", 0.1); });
$("btn-end-minus1").addEventListener("click", function () { stepBoundary("end", -1); });
$("btn-end-plus1").addEventListener("click", function () { stepBoundary("end", 1); });
$("btn-end-minus01").addEventListener("click", function () { stepBoundary("end", -0.1); });
$("btn-end-plus01").addEventListener("click", function () { stepBoundary("end", 0.1); });
$("btn-start-here").addEventListener("click", function () {
  boundaryFromPlayer("start", false);
});
$("btn-end-here").addEventListener("click", function () {
  boundaryFromPlayer("end", false);
});

/* ---------------- opening a video ---------------- */

$("file").addEventListener("change", function () {
  var f = $("file").files && $("file").files[0];
  if (f) openFile(f);
});

function openFile(file) {
  clearResult();
  state.file = file;
  state.segments = [];
  renderSegments();
  state.duration = 0;
  updateQuick();

  if (state.fileURL) URL.revokeObjectURL(state.fileURL);
  state.fileURL = URL.createObjectURL(file);

  var player = $("player");
  player.src = state.fileURL;
  $("listen-hint").hidden = true;
  $("listen-body").hidden = false;
  $("video-info").textContent = "Reading the length of " + file.name + "...";
  say("Opening " + file.name + ". Reading its length.");

  var settled = false;
  var timer = window.setTimeout(function () {
    if (!settled) { settled = true; readLengthWithEngine(); }
  }, 7000);

  player.onloadedmetadata = function () {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    var d = player.duration;
    if (!isFinite(d) || d <= 0) { readLengthWithEngine(); return; }
    afterLength(file, d);
  };
  player.onerror = function () {
    if (settled) return;
    settled = true;
    window.clearTimeout(timer);
    readLengthWithEngine();
  };
}

function afterLength(file, duration) {
  state.duration = Math.round(duration * 1000) / 1000;
  var mb = Math.round(file.size / 1048576 * 10) / 10;
  $("video-info").textContent = file.name + ", " + mb + " megabytes, " +
    Core.spokenLength(state.duration) + " long.";
  if (file.size > 250 * 1048576) {
    $("video-info").textContent += " This is a very large file, so cutting may fail on a phone;" +
      " choose the smaller picture size if it does.";
  }
  writeBoundary("start", 0);
  writeBoundary("end", state.duration);
  echoBoundary("start");
  echoBoundary("end");
  state.touched.start = false;
  state.touched.end = false;
  updatePlan();
  say("Video opened. " + file.name + " is " + Core.spokenLength(state.duration) +
    " long. Mark the start and the end of the first part, in minutes, seconds and milliseconds.");
  $("start-min").focus();
}

async function readLengthWithEngine() {
  say("This file cannot be played here, so I am reading its details with the cutting engine. The engine is about 30 megabytes and is downloaded once.");
  try {
    var ff = await loadEngine();
    var inName = "input" + extOf(state.file.name);
    await ff.writeFile(inName, new Uint8Array(await state.file.arrayBuffer()));
    var info = await probe(ff, inName);
    try { await ff.deleteFile(inName); } catch (e) {}
    if (!info.duration) throw new Error("the length could not be read");
    afterLength(state.file, info.duration);
  } catch (err) {
    say("Sorry, this file could not be opened. " + (err && err.message ? err.message : "") +
      " Try another video file.");
  }
}

function extOf(name) {
  var m = /(\.[a-z0-9]{1,5})$/i.exec(name || "");
  return m ? m[1].toLowerCase() : ".mp4";
}

/* ---------------- playing ---------------- */

/* Playing is silent: nothing is said when the sound starts, because a voice over the audio
   disturbs him while he listens. What he does hear is the pause announcements. */
$("btn-play").addEventListener("click", function () {
  if (!state.file) { say("Open a video first."); return; }
  setPlayingKey(null);
  $("player").play();
});
$("btn-pause").addEventListener("click", function () {
  stopPlayback();
});
$("btn-restart").addEventListener("click", function () {
  if (!state.file) { say("Open a video first."); return; }
  stopPlayback();
  $("player").currentTime = 0;
  $("player").play();
});
$("btn-back").addEventListener("click", function () { jump(-JUMP_SECONDS); });
$("btn-forward").addEventListener("click", function () { jump(JUMP_SECONDS); });
/* Ten seconds, exactly, and the position is read back after the seek has landed:
   reading it straight away can report the old time, which sounds like the button did nothing. */
var JUMP_SECONDS = 10;
function jump(by) {
  var p = $("player");
  var max = state.duration || p.duration || 0;
  var target = Math.max(0, Math.min(max, p.currentTime + by));
  var said = false;
  function landed() {
    if (said) return;
    said = true;
    p.removeEventListener("seeked", landed);
    say("Now at " + Core.spoken(p.currentTime) + ".");
  }
  p.addEventListener("seeked", landed);
  p.currentTime = target;
  window.setTimeout(landed, 500);
}
$("btn-where").addEventListener("click", function () {
  var p = $("player");
  say("At " + Core.spoken(p.currentTime) + (p.paused ? ", paused." : ", playing."));
});

/* Play one stretch of the video, so both of its edges can be checked by ear. */
function stopPlayback() {
  preview.on = false;
  preview.paused = false;
  if (preview.timer) { window.clearInterval(preview.timer); preview.timer = null; }
  paintPreviewButtons();
  $("player").pause();
  state.playStopAt = null;
  window.clearTimeout(state.stopTimer);
  state.stopTimer = null;
  setPlayingKey(null);
}

function playRange(start, end) {
  var p = $("player");
  stopPlayback();
  state.playStopAt = end;
  p.currentTime = start;
  p.play();
  state.stopTimer = window.setTimeout(function () {
    if (state.playStopAt != null) stopPlayback();
  }, Math.max(0, (end - start) * 1000) + 60);
}
function playPart(i) {
  var seg = state.segments[i];
  if (!seg) return;
  playRange(seg.start, seg.end);
  setPlayingKey("part-" + i);
}

/* A button that plays a marked stretch is a toggle: while the stretch plays the
   button says "Pause ...", and pressing it again pauses where it has reached.
   The button's own name always says what the next press will do. */
var playingKey = null;   /* null, "marked", or "part-0", "part-1", ... */

function isPlayingStretch(key) {
  return playingKey === key && state.playStopAt != null;
}
function setPlayingKey(key) {
  playingKey = key;
  paintPlayButtons();
}
/* A button that plays something keeps ONE name, "Play or pause ...", and never changes it.
   A button whose name changes while it has focus is read out again, and that voice lands on top
   of the sound he is listening to. The button still toggles; only its name stays put. */
function paintPlayButtons() {
  var marked = $("btn-preview-part");
  if (marked) marked.textContent = "Play or pause the part you are marking";
  state.segments.forEach(function (seg, i) {
    var b = document.querySelector('#segment-list button[data-play-part="' + i + '"]');
    if (b) b.textContent = "Play or pause part " + (i + 1);
  });
  var result = $("btn-preview-result");
  if (result) result.textContent = "Play or pause the finished video";
}
/* The same button again, while the stretch plays: pause it and say where. */
function pauseStretch() {
  stopPlayback();
}
function togglePart(i) {
  if (isPlayingStretch("part-" + i)) { pauseStretch(); return; }
  playPart(i);
}
$("player").addEventListener("timeupdate", function () {
  if (state.playStopAt == null || $("player").currentTime < state.playStopAt - 0.03) return;
  if (preview.on) { previewCheck(); return; }
  stopPlayback();
});

/* ---------------- marking a part ---------------- */

$("btn-add").addEventListener("click", addSegment);
$("btn-preview-part").addEventListener("click", function () {
  if (isPlayingStretch("marked")) { pauseStretch(); return; }
  previewMarkedPart();
});
$("btn-clear-marks").addEventListener("click", clearMarks);

function previewMarkedPart() {
  if (!state.file) { say("Open a video first."); return; }
  var s = boundaryValue("start"), e = boundaryValue("end");
  var err = Core.checkSegment(s, e, state.duration);
  if (err) { say(err); return; }
  playRange(s, e);
  setPlayingKey("marked");
}

function addSegment() {
  if (!state.file) { say("Open a video first."); return; }
  var s = boundaryValue("start"), e = boundaryValue("end");
  var err = Core.checkSegment(s, e, state.duration);
  if (err) { say(err); return; }
  snapshot("adding part " + (state.segments.length + 1));
  state.segments.push({ start: s, end: e });
  renderSegments();
  var n = state.segments.length;
  say("Part " + n + " added: from " + Core.spoken(s) + " to " + Core.spoken(e) + ", " +
    Core.spoken(e - s) + " long. " + planText() +
    " The next part starts at the beginning and ends at the end of the video.");
  resetBounds();
}

/* ---------------- the list of marked parts ---------------- */

function boundaryGroup(i, which, seconds) {
  var wrap = document.createElement("div");
  var row = document.createElement("div");
  row.className = "row";
  [["min", "minutes", 0, 999, 1], ["sec", "seconds", 0, 59, 1], ["ms", "milliseconds", 0, 999, 10]]
    .forEach(function (spec) {
      var box = document.createElement("div");
      var label = document.createElement("label");
      var id = "seg-" + i + "-" + which + "-" + spec[0];
      label.setAttribute("for", id);
      label.textContent = "Part " + (i + 1) + " " + which + ": " + spec[1];
      var input = document.createElement("input");
      input.type = "number";
      input.id = id;
      input.inputMode = "numeric";
      input.min = String(spec[2]);
      input.max = String(spec[3]);
      input.step = String(spec[4]);
      var t = Core.splitTime(seconds);
      input.value = String(spec[0] === "min" ? t.minutes : spec[0] === "sec" ? t.seconds : t.milliseconds);
      box.appendChild(label);
      box.appendChild(input);
      row.appendChild(box);
    });
  wrap.appendChild(row);
  return wrap;
}

function renderSegments() {
  var list = $("segment-list");
  list.innerHTML = "";
  $("segments-empty").hidden = state.segments.length > 0;
  state.segments.forEach(function (seg, i) {
    var li = document.createElement("li");

    var sum = document.createElement("p");
    sum.className = "seg-summary";
    sum.id = "seg-summary-" + i;
    sum.textContent = "Part " + (i + 1) + ": from " + Core.spoken(seg.start) +
      " to " + Core.spoken(seg.end) + ", " + Core.spoken(seg.end - seg.start) + " long.";
    li.appendChild(sum);

    li.appendChild(boundaryGroup(i, "start", seg.start));
    li.appendChild(boundaryGroup(i, "end", seg.end));

    var btns = document.createElement("div");
    btns.className = "btns";
    var playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.textContent = "Play or pause part " + (i + 1);
    playBtn.setAttribute("data-play-part", String(i));
    playBtn.addEventListener("click", function () { togglePart(i); });
    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.textContent = "Remove part " + (i + 1);
    delBtn.addEventListener("click", function () { removeSegment(i); });
    btns.appendChild(playBtn);
    btns.appendChild(delBtn);
    li.appendChild(btns);
    list.appendChild(li);

    function changed() {
      var cs = clampToVideo(Core.joinTime(numOr0("seg-" + i + "-start-min"), numOr0("seg-" + i + "-start-sec"), numOr0("seg-" + i + "-start-ms")));
      var ce = clampToVideo(Core.joinTime(numOr0("seg-" + i + "-end-min"), numOr0("seg-" + i + "-end-sec"), numOr0("seg-" + i + "-end-ms")));
      var s = cs.value, e = ce.value;
      if (cs.clamped || ce.clamped) {
        writeBoundary("seg-" + i + "-start", s);
        writeBoundary("seg-" + i + "-end", e);
        var which = cs.clamped ? "start" : "end";
        say("Part " + (i + 1) + ": " + clampMessage(which, cs.clamped || ce.clamped));
      }
      var err = Core.checkSegment(s, e, state.duration);
      if (err) { say("Part " + (i + 1) + ": " + err); return; }
      state.segments[i] = { start: s, end: e };
      writeBoundary("seg-" + i + "-start", s);
      writeBoundary("seg-" + i + "-end", e);
      sum.textContent = "Part " + (i + 1) + ": from " + Core.spoken(s) +
        " to " + Core.spoken(e) + ", " + Core.spoken(e - s) + " long.";
      updatePlan();
      say("Part " + (i + 1) + " is now from " + Core.spoken(s) + " to " +
        Core.spoken(e) + ", " + Core.spoken(e - s) + " long.");
    }
    ["start", "end"].forEach(function (which) {
      ["min", "sec", "ms"].forEach(function (unit) {
        $(("seg-" + i + "-" + which + "-" + unit)).addEventListener("change", changed);
      });
    });
  });
  paintPlayButtons();
  updatePlan();
}

function numOr0(id) {
  var v = num($(id));
  return isFinite(v) ? v : 0;
}

function removeSegment(i) {
  snapshot("removing part " + (i + 1));
  var gone = state.segments[i];
  state.segments.splice(i, 1);
  renderSegments();
  say("Removed part " + (i + 1) + ", the one from " + Core.spoken(gone.start) + " to " +
    Core.spoken(gone.end) + ". " + planText());
}

/* What the chosen mode will do, in one sentence. It is said when the page opens and whenever
   the choice changes. */
function modeSentence() {
  if (state.mode === "remove") return "The marked parts will be removed and the rest kept.";
  if (state.mode === "separate") return "Each marked part will be saved as its own video.";
  return "Only the marked parts will be kept, joined together.";
}

function planText() {
  if (!state.segments.length) return "No parts marked yet.";
  var p = Core.plan(state.segments, state.duration, state.mode);
  if (p.error) return p.error;
  return p.text + (p.note ? " " + p.note : "");
}

function updatePlan() {
  $("plan").textContent = state.segments.length ? planText() : "";
}

document.querySelectorAll('input[name="mode"]').forEach(function (r) {
  r.addEventListener("change", function () {
    state.mode = r.value;
    updatePlan();
    say(modeSentence() + " " + planText());
  });
});
$("quality").addEventListener("change", function () {
  state.quality = $("quality").value;
  say(state.quality === "small"
    ? "The result will be 720 pixels high, which is faster."
    : "The result will keep the original picture size.");
});

/* ---------------- the cutting engine ---------------- */

function fetchWithProgress(url, type) {
  return fetch(url).then(function (resp) {
    if (!resp.ok) throw new Error("the engine could not be downloaded (" + resp.status + ")");
    var total = Number(resp.headers.get("content-length")) || 0;
    var encoded = resp.headers.get("content-encoding");
    /* a compressed reply reports the compressed size, so a percentage would be wrong */
    if (!resp.body || !total || encoded) {
      return resp.blob().then(function (b) { return URL.createObjectURL(new Blob([b], { type: type })); });
    }
    var reader = resp.body.getReader();
    var chunks = [];
    var got = 0;
    var last = -1;
    function pump() {
      return reader.read().then(function (r) {
        if (r.done) {
          var blob = new Blob(chunks, { type: type });
          return URL.createObjectURL(blob);
        }
        chunks.push(r.value);
        got += r.value.length;
        var pct = Math.min(99, Math.round(got / total * 100));
        if (pct >= last + 30) {
          last = pct;
          sayProgress("Downloading the cutting engine, " + pct + " percent.");
        }
        return pump();
      });
    }
    return pump();
  });
}

function loadEngine() {
  if (state.ff) return Promise.resolve(state.ff);
  if (state.ffPromise) return state.ffPromise;
  sayProgress("Downloading the cutting engine, about 30 megabytes. This happens once.");
  state.ffPromise = Promise.all([
    fetchWithProgress(ENGINE_BASE + "/ffmpeg-core.js", "text/javascript"),
    fetchWithProgress(ENGINE_BASE + "/ffmpeg-core.wasm", "application/wasm")
  ]).then(function (urls) {
    var FFmpeg = window.FFmpegWASM.FFmpeg;
    var ff = new FFmpeg();
    ff.on("log", function (e) {
      window.__engineLog = window.__engineLog || [];
      window.__engineLog.push(e.message);
      if (window.__engineLog.length > 300) window.__engineLog.shift();
    });
    return ff.load({ coreURL: urls[0], wasmURL: urls[1] }).then(function () {
      state.ff = ff;
      sayProgress("The cutting engine is ready.");
      return ff;
    });
  }).catch(function (err) {
    state.ffPromise = null;
    throw err;
  });
  return state.ffPromise;
}

/* Read the file's length and streams from ffmpeg's own report. */
function probe(ff, name) {
  var log = "";
  var handler = function (e) { log += e.message + "\n"; };
  ff.on("log", handler);
  return ff.exec(["-hide_banner", "-i", name]).catch(function () { return 1; })
    .then(function () {
      ff.off("log", handler);
      return Core.parseProbe(log);
    });
}

/* ---------------- cutting ---------------- */

$("btn-cut").addEventListener("click", doCut);

var ALWAYS_ON = ["file", "btn-add", "btn-cut", "btn-reset", "quality",
  "btn-preview-result", "btn-preview-back", "btn-preview-next", "btn-clear-parts", "btn-undo",
  "btn-quick-mark",
  "btn-start-minus1", "btn-start-plus1", "btn-start-minus01", "btn-start-plus01",
  "btn-end-minus1", "btn-end-plus1", "btn-end-minus01", "btn-end-plus01",
  "btn-start-here", "btn-end-here", "btn-preview-part", "btn-clear-marks",
  "start-min", "start-sec", "start-ms", "end-min", "end-sec", "end-ms"];

function setBusy(busy) {
  state.busy = busy;
  ALWAYS_ON.forEach(function (id) { if ($(id)) $(id).disabled = busy; });
  $("btn-cancel").hidden = !busy;
  document.querySelectorAll('input[name="mode"]').forEach(function (r) { r.disabled = busy; });
  document.querySelectorAll("#segment-list input, #segment-list button").forEach(function (el) {
    el.disabled = busy;
  });
}

/* The screen must not go to sleep while it cuts. Where the browser has no wake lock, say so
   once, plainly, instead of failing silently. */
var wakeLock = null;
function keepScreenAwake() {
  if (!("wakeLock" in navigator) || !navigator.wakeLock) {
    sayProgress("This browser cannot keep the screen awake, so keep the screen on yourself while it cuts.");
    return;
  }
  navigator.wakeLock.request("screen").then(function (lock) {
    wakeLock = lock;
    lock.addEventListener("release", function () { wakeLock = null; });
  }).catch(function () {
    sayProgress("The screen could not be kept awake, so keep the screen on yourself while it cuts.");
  });
}
function letScreenSleep() {
  if (wakeLock) {
    try { wakeLock.release(); } catch (e) {}
    wakeLock = null;
  }
}
document.addEventListener("visibilitychange", function () {
  if (document.visibilityState === "visible" && state.busy && !wakeLock) keepScreenAwake();
});

async function doCut() {
  if (state.busy) return;
  if (!state.file) { say("Open a video first."); return; }
  var p = Core.plan(state.segments, state.duration, state.mode);
  if (p.error) { say(p.error); return; }

  setBusy(true);
  keepScreenAwake();
  clearResult();
  $("progress-text").textContent = "";
  say("Cutting started. " + p.text + " This can take a while. The progress is announced.");

  try {
    var ff = await loadEngine();
    var inName = "input" + extOf(state.file.name);
    var bytes = new Uint8Array(await state.file.arrayBuffer());
    await ff.writeFile(inName, bytes);
    bytes = null;

    var info = await probe(ff, inName);
    var duration = info.duration || state.duration;
    if (!info.hasVideo && !info.hasAudio) throw new Error("no video or sound was found in this file");

    var fresh = Core.plan(state.segments, duration, state.mode);
    if (fresh.error) throw new Error(fresh.error);

    state.abort = new AbortController();
    var signal = state.abort.signal;
    var typed = ($("result-name").value || "").trim().replace(/[\\/:*?"<>|]/g, "");
    /* A name he typed is used exactly as it is; the video's own name gets "-cut" added. */
    var base = typed || ((state.file.name.replace(/\.[^.]+$/, "") || "video") + "-cut");

    if (fresh.separate) {
      var outputs = [];
      /* keep the numbering he heard in the list, even if he marked them out of order */
      var order = state.segments.map(function (s) {
        return { start: s.start, end: s.end };
      });
      for (var i = 0; i < order.length; i++) {
        var outName = "part" + (i + 1) + ".mp4";
        sayProgress("Cutting part " + (i + 1) + " of " + order.length + ".");
        var args = Core.partArgs({
          start: order[i].start, end: order[i].end,
          hasVideo: info.hasVideo, hasAudio: info.hasAudio,
          quality: state.quality, input: inName, output: outName
        });
        window.__lastArgs = window.__lastArgs || [];
        window.__lastArgs.push(args);
        var code = await ff.exec(args, -1, { signal: signal });
        if (code !== 0) throw new Error("the cutting engine stopped with code " + code);
        var data = await ff.readFile(outName);
        try { await ff.deleteFile(outName); } catch (e) {}
        outputs.push({
          blob: new Blob([data.buffer], { type: "video/mp4" }),
          length: order[i].end - order[i].start,
          start: order[i].start,
          end: order[i].end
        });
      }
      try { await ff.deleteFile(inName); } catch (e) {}
      state.abort = null;
      showSeparateResults(base, outputs);
    } else {
      var joined = "out.mp4";
      var jargs = Core.ffmpegArgs({
        intervals: fresh.intervals,
        hasVideo: info.hasVideo,
        hasAudio: info.hasAudio,
        quality: state.quality,
        input: inName,
        output: joined
      });
      window.__lastArgs = jargs;
      var outLength = fresh.keptLength;
      var lastPct = -1;
      var progressHandler = function (e) {
        var secs = (e && e.time ? e.time : 0) / 1000000;
        var pct = Math.max(0, Math.min(99, Math.round((secs / outLength) * 100)));
        if (pct >= lastPct + 10) {
          lastPct = pct;
          $("progress-text").textContent = "Cutting: " + pct + " percent.";
          sayProgress("Cutting, " + pct + " percent.");
        }
      };
      ff.on("progress", progressHandler);
      var jcode = await ff.exec(jargs, -1, { signal: signal });
      ff.off("progress", progressHandler);
      state.abort = null;
      if (jcode !== 0) throw new Error("the cutting engine stopped with code " + jcode);
      var jdata = await ff.readFile(joined);
      try { await ff.deleteFile(joined); } catch (e) {}
      try { await ff.deleteFile(inName); } catch (e) {}
      showJoinedResult(base, new Blob([jdata.buffer], { type: "video/mp4" }), outLength, fresh);
    }
  } catch (err) {
    if (err && err.name === "AbortError") {
      say("Cutting stopped. Nothing was saved.");
    } else {
      say("Sorry, the cutting failed. " + (err && err.message ? err.message : "") +
        " Nothing was changed in your original video. Try a smaller file, or choose the smaller picture size.");
    }
    if (state.ff) { try { state.ff.terminate(); } catch (e) {} state.ff = null; state.ffPromise = null; }
  } finally {
    state.abort = null;
    letScreenSleep();
    setBusy(false);
  }
}

function sizeNote() {
  return state.quality === "small"
    ? "The picture is 720 pixels high."
    : "The picture size is the same as the original.";
}

function megabytes(blob) {
  return Math.round(blob.size / 1048576 * 10) / 10;
}

/* The browser's own share sheet, when it can take a file: on Android Chrome that is the phone's
   share sheet, so WhatsApp, Drive, Telegram and the rest appear. Where it cannot share a file,
   the button saves the video instead and says plainly that it did that. */
function shareButton(blob, fileName, what) {
  var btn = document.createElement("button");
  btn.type = "button";
  btn.textContent = "Share " + what;
  btn.addEventListener("click", function () {
    var file = null;
    try { file = new File([blob], fileName, { type: "video/mp4" }); } catch (e) { file = null; }
    if (file && navigator.share && navigator.canShare && navigator.canShare({ files: [file] })) {
      say("Sharing " + what + ". Choose where it should go.");
      navigator.share({ files: [file], title: fileName }).catch(function (err) {
        if (err && err.name === "AbortError") say("Sharing was cancelled.");
        else say("The share sheet could not be opened. The download link saves the same video.");
      });
      return;
    }
    var a = document.createElement("a");
    a.href = URL.createObjectURL(blob);
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    window.setTimeout(function () { URL.revokeObjectURL(a.href); }, 10000);
    say("This browser cannot share the file itself, so it has been saved to your downloads instead. You can share it from there.");
  });
  return btn;
}

function showJoinedResult(base, blob, outLength, plan) {
  var url = URL.createObjectURL(blob);
  state.resultURLs.push(url);
  var link = document.createElement("a");
  link.className = "download";
  link.href = url;
  link.setAttribute("download", base + ".mp4");
  link.textContent = "Download the cut video (" + Core.spokenLength(outLength) + ", " +
    megabytes(blob) + " megabytes)";
  $("results").appendChild(link);
  $("results").appendChild(shareButton(blob, base + ".mp4", "the saved video"));
  $("result-player").src = url;
  var removed = plan.mode === "remove"
    ? "You removed " + Core.plural(state.segments.length, "part", "parts") + ", " +
      Core.spoken(plan.markedLength) + " in total. "
    : "You kept " + Core.plural(state.segments.length, "part", "parts") + ". ";
  $("result-summary").textContent = "The cut video is " + Core.spokenLength(outLength) +
    " long. " + removed + sizeNote();
  $("result").hidden = false;
  $("progress-text").textContent = "Done.";
  sayProgress("Cutting finished.");
  say("Done. The cut video is " + Core.spokenLength(outLength) + " long and " +
    megabytes(blob) + " megabytes. " + removed +
    "Press the download link to save it, or play the result to check it.");
  link.focus();
}

function showSeparateResults(base, outputs) {
  var list = document.createElement("ol");
  var lengths = outputs.map(function (o) { return Core.spoken(o.length); });
  outputs.forEach(function (o, i) {
    var li = document.createElement("li");
    var p = document.createElement("p");
    p.textContent = "Part " + (i + 1) + ": from " + Core.spoken(o.start) + " to " +
      Core.spoken(o.end) + ", " + Core.spoken(o.length) + " long.";
    var url = URL.createObjectURL(o.blob);
    state.resultURLs.push(url);
    var link = document.createElement("a");
    link.className = "download";
    link.href = url;
    link.setAttribute("download", base + "-part" + (i + 1) + ".mp4");
    link.textContent = "Download part " + (i + 1) + " (" + Core.spoken(o.length) + ", " +
      megabytes(o.blob) + " megabytes)";
    var playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.textContent = "Play part " + (i + 1) + " result";
    playBtn.addEventListener("click", function () {
      $("result-player").src = url;
      $("result-player").play();
    });
    var btns = document.createElement("p");
    btns.appendChild(link);
    btns.appendChild(playBtn);
    btns.appendChild(shareButton(o.blob, base + "-part" + (i + 1) + ".mp4", "part " + (i + 1)));
    li.appendChild(p);
    li.appendChild(btns);
    list.appendChild(li);
  });
  var wrap = document.createElement("div");
  wrap.appendChild(list);
  $("results").appendChild(wrap);
  $("result-player").src = state.resultURLs[state.resultURLs.length - outputs.length];
  $("result-summary").textContent = outputs.length + " separate videos are ready. " +
    "Their lengths are " + lengths.join(", ") + ". " + sizeNote();
  $("result").hidden = false;
  $("progress-text").textContent = "Done.";
  sayProgress("Cutting finished.");
  say("Done. " + outputs.length + " separate videos are ready. " +
    outputs.map(function (o, i) { return "Part " + (i + 1) + " is " + Core.spoken(o.length) + " long"; }).join(", ") +
    ". Press each download link to save it, or play a result to check it.");
  var first = document.querySelector("#results a.download");
  if (first) first.focus();
}

/* ---------------- hearing the result before saving ----------------
   The kept stretches are played one after another, so it sounds the way the saved
   video will. */

/* The preview plays the finished video: the kept stretches, joined in order, with the parts he
   cut out left out. It is the same player, so nothing has to be saved first. The button is a
   toggle, and there is a part before and a part after to jump to. */
var preview = { intervals: [], index: 0, on: false, paused: false, timer: null };

function previewSteps(plan) {
  if (plan.separate) {
    return state.segments.map(function (s) { return { start: s.start, end: s.end }; });
  }
  return plan.intervals;
}

function previewResult() {
  if (!state.file) { say("Open a video first."); return; }
  if (state.busy) return;
  if (preview.on) { togglePreviewPlay(); return; }
  var p = Core.plan(state.segments, state.duration, state.mode);
  if (p.error) { say(p.error); return; }
  stopPlayback();
  preview.intervals = previewSteps(p);
  if (!preview.intervals.length) { say("Nothing would be left in the result."); return; }
  preview.on = true;
  preview.paused = false;
  previewStep(0, true);
  startPreviewTimer();
  paintPreviewButtons();
}

/* Every stretch starts at its own beginning, so the parts he cut out are never heard. */
function previewStep(i, quiet) {
  var list = preview.intervals;
  if (!preview.on || i < 0 || i >= list.length) { endPreview(); return; }
  preview.index = i;
  preview.paused = false;
  var iv = list[i];
  var pl = $("player");
  state.playStopAt = iv.end;
  pl.currentTime = iv.start;
  pl.play();
  paintPreviewButtons();
}

function togglePreviewPlay() {
  if (!preview.on) return;
  var pl = $("player");
  if (preview.paused) {
    preview.paused = false;
    pl.play();
  } else {
    preview.paused = true;
    pl.pause();
  }
  paintPreviewButtons();
}

function previewBack() {
  if (!preview.on) { say("Press the preview button first to play the finished video."); return; }
  previewStep(Math.max(0, preview.index - 1));
}
function previewNext() {
  if (!preview.on) { say("Press the preview button first to play the finished video."); return; }
  previewStep(preview.index + 1);
}

function endPreview() {
  preview.on = false;
  preview.paused = false;
  preview.intervals = [];
  state.playStopAt = null;
  stopPreviewTimer();
  $("player").pause();
  paintPreviewButtons();
}

/* The end of a stretch is checked on a timer as well as on timeupdate: a phone can go a long
   time between timeupdate events, and then a cut would be heard. */
function startPreviewTimer() {
  stopPreviewTimer();
  preview.timer = window.setInterval(previewCheck, 100);
}
function stopPreviewTimer() {
  window.clearInterval(preview.timer);
  preview.timer = null;
}
function previewCheck() {
  if (!preview.on || state.playStopAt == null) return;
  var pl = $("player");
  if (pl.paused || pl.currentTime < state.playStopAt - 0.06) return;
  if (preview.index + 1 < preview.intervals.length) previewStep(preview.index + 1);
  else endPreview();
}

/* The preview button also keeps one name, for the same reason. */
function paintPreviewButtons() {
  paintPlayButtons();
}

$("btn-preview-result").addEventListener("click", previewResult);
$("btn-preview-back").addEventListener("click", previewBack);
$("btn-preview-next").addEventListener("click", previewNext);

/* Clear every marked part and start the marking again, with the video still open. */
function clearParts() {
  if (state.busy) return;
  snapshot("clearing all the marked parts");
  preview.on = false;
  stopPlayback();
  state.segments = [];
  renderSegments();
  resetBounds();
  say("All the marked parts are cleared. Mark a new part, or open another video.");
}
$("btn-clear-parts").addEventListener("click", clearParts);

/* Put the two marks back to the whole video. The parts already added stay. */
function clearMarks() {
  if (state.busy) return;
  if (!state.file) { say("Open a video first."); return; }
  snapshot("clearing the marks for this part");
  resetBounds();
  say("The marks for this part are cleared. The start is back at the beginning and the end is " +
    "back at the end of the video, " + Core.spoken(state.duration) + ". The parts you have " +
    "already added are not touched.");
}
$("btn-clear-marks").addEventListener("click", clearMarks);

$("btn-cancel").addEventListener("click", function () {
  if (state.abort) state.abort.abort();
  say("Stopping the cutting.");
});

function clearResult() {
  $("result").hidden = true;
  $("result-summary").textContent = "";
  $("results").innerHTML = "";
  $("result-player").removeAttribute("src");
  $("progress-text").textContent = "";
  state.resultURLs.forEach(function (u) { URL.revokeObjectURL(u); });
  state.resultURLs = [];
}

$("btn-reset").addEventListener("click", function () {
  clearResult();
  state.file = null;
  state.segments = [];
  state.duration = 0;
  $("file").value = "";
  if (state.fileURL) { URL.revokeObjectURL(state.fileURL); state.fileURL = null; }
  $("player").removeAttribute("src");
  $("listen-body").hidden = true;
  $("listen-hint").hidden = false;
  $("video-info").textContent = "No video open yet.";
  writeBoundary("start", 0);
  writeBoundary("end", 0);
  echoBoundary("start");
  echoBoundary("end");
  state.touched.start = false;
  state.touched.end = false;
  renderSegments();
  $("plan").textContent = "";
  say("Cleared. Open a video to start again.");
  updateQuick();
  $("file").focus();
});

/* ---------------- keyboard shortcuts ---------------- */

/* Alt + Shift + a number steps one end of the part by a second or a tenth.
   Read from e.code, because Shift turns 1 into ! in e.key. */
var STEP_KEYS = {
  1: "btn-start-minus1", 2: "btn-start-plus1",
  3: "btn-end-minus1", 4: "btn-end-plus1",
  5: "btn-start-minus01", 6: "btn-start-plus01",
  7: "btn-end-minus01", 8: "btn-end-plus01"
};
function stepKey(code) {
  var m = /^(?:Digit|Numpad)([1-8])$/.exec(code || "");
  return m ? STEP_KEYS[m[1]] : "";
}

document.addEventListener("keydown", function (e) {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
  var k = (e.key || "").toLowerCase();
  var code = e.code || "";
  var handled = true;
  if (k === "o") { $("file").focus(); $("file").click(); }
  else if (k === "p") {
    if ($("player").paused) { $("player").play(); }
    else { $("player").pause(); }
  }
  else if (k === "b") { $("btn-restart").click(); }
  else if (k === "w") { $("btn-where").click(); }
  else if (code === "BracketLeft" || k === "[") {
    boundaryFromPlayer("start", true);
  }
  else if (code === "BracketRight" || k === "]") {
    boundaryFromPlayer("end", true);
  }
  else if (k === "s") { $("start-min").focus(); }
  else if (k === "e") { $("end-min").focus(); }
  else if (k === "a") { addSegment(); }
  else if (k === "m") { $("btn-quick-mark").click(); }
  else if (k === "v") { $("btn-preview-part").click(); }
  else if (k === "l") {
    var first = document.querySelector("#segment-list input, #segment-list button");
    if (first) first.focus(); else say("No parts marked yet.");
  }
  else if (k === "x") { doCut(); }
  else if (k === "r") { previewResult(); }
  else if (k === ",") { previewBack(); }
  else if (k === ".") { previewNext(); }
  else if (k === "c") { clearParts(); }
  else if (k === "z") { undoLast(); }
  else if (code === "Digit0" || code === "Numpad0") { clearMarks(); }
  else if (stepKey(code)) { $(stepKey(code)).click(); }
  else if (k === "d") {
    var link = document.querySelector("#results a.download");
    if (link) link.focus(); else say("There is no cut video yet.");
  }
  else handled = false;
  if (handled) e.preventDefault();
});

/* ---------------- offline ---------------- */

paintPlayButtons();

/* The mode choices are the first thing in the marking area, so the chosen one is said at the
   start, before he marks anything. */
say(modeSentence());

if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  });
}
