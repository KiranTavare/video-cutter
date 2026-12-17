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
  mode: "remove",
  quality: "same",
  resultURL: null,
  busy: false,
  ff: null,
  ffPromise: null,
  abort: null,
  playStopAt: null
};

/* ---------------- speaking ---------------- */

function announce(el, text) {
  el.textContent = "";
  window.setTimeout(function () { el.textContent = text; }, 80);
}
function say(text) { announce($("status"), text); }
function sayProgress(text) {
  var el = $("progress");
  el.hidden = false;
  announce(el, text);
}

/* ---------------- small helpers ---------------- */

function num(el) {
  var v = parseFloat(el.value);
  return isFinite(v) ? v : NaN;
}
function setNum(el, v) {
  el.value = String(Math.max(0, Math.round(v * 10) / 10));
}
function spokenPart(i) { return "part " + (i + 1); }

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
    Core.spoken(state.duration) + " long.";
  if (file.size > 250 * 1048576) {
    $("video-info").textContent += " This is a very large file, so cutting may fail on a phone;" +
      " choose the smaller picture size if it does.";
  }
  $("start").max = String(Math.floor(state.duration));
  $("end").max = String(Math.floor(state.duration));
  $("end").value = String(Math.floor(state.duration));
  echoMark();
  updatePlan();
  say("Video opened. " + file.name + " is " + Core.spoken(state.duration) +
    " long. Now type the start and the end of the first part you want to mark, in seconds.");
  $("start").focus();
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

$("btn-play").addEventListener("click", function () {
  if (!state.file) { say("Open a video first."); return; }
  $("player").play();
  say("Playing.");
});
$("btn-pause").addEventListener("click", function () {
  $("player").pause();
  say("Paused at " + Core.spoken($("player").currentTime) + ".");
});
$("btn-back").addEventListener("click", function () {
  jump(-10);
});
$("btn-forward").addEventListener("click", function () {
  jump(10);
});
function jump(by) {
  var p = $("player");
  p.currentTime = Math.max(0, Math.min(state.duration || p.duration || 0, p.currentTime + by));
  say("Now at " + Core.spoken(p.currentTime) + ".");
}
$("btn-where").addEventListener("click", function () {
  var p = $("player");
  var at = Core.spoken(p.currentTime);
  say("At " + at + (p.paused ? ", paused." : ", playing."));
});

/* Play just one marked part, so its two edges can be checked by ear. */
function playPart(i) {
  var seg = state.segments[i];
  if (!seg) return;
  var p = $("player");
  state.playStopAt = seg.end;
  p.currentTime = seg.start;
  p.play();
  say("Playing " + spokenPart(i) + ", from " + Core.spoken(seg.start) + " to " +
    Core.spoken(seg.end) + ".");
}
$("player").addEventListener("timeupdate", function () {
  if (state.playStopAt != null && $("player").currentTime >= state.playStopAt - 0.06) {
    $("player").pause();
    state.playStopAt = null;
    say("End of the part.");
  }
});

/* ---------------- marking a part ---------------- */

function echoMark() {
  var s = num($("start")), e = num($("end"));
  var bits = [];
  if (isFinite(s)) bits.push("Start " + Core.spoken(s));
  if (isFinite(e)) bits.push("end " + Core.spoken(e));
  if (isFinite(s) && isFinite(e) && e > s) bits.push("length " + Core.spoken(e - s));
  $("mark-echo").textContent = bits.length ? bits.join(", ") + "." : "";
}
["start", "end"].forEach(function (id) {
  $(id).addEventListener("input", echoMark);
  $(id).addEventListener("change", echoMark);
});

function step(id, by) {
  var el = $(id);
  var v = num(el);
  if (!isFinite(v)) v = 0;
  setNum(el, Math.max(0, v + by));
  echoMark();
  say((id === "start" ? "Start " : "End ") + Core.spoken(num(el)) + ".");
}
$("btn-start-minus").addEventListener("click", function () { step("start", -1); });
$("btn-start-plus").addEventListener("click", function () { step("start", 1); });
$("btn-end-minus").addEventListener("click", function () { step("end", -1); });
$("btn-end-plus").addEventListener("click", function () { step("end", 1); });
$("btn-start-here").addEventListener("click", function () {
  setNum($("start"), $("player").currentTime);
  echoMark();
  say("Start set to " + Core.spoken(num($("start"))) + ".");
});
$("btn-end-here").addEventListener("click", function () {
  setNum($("end"), $("player").currentTime);
  echoMark();
  say("End set to " + Core.spoken(num($("end"))) + ".");
});

$("btn-add").addEventListener("click", addSegment);

function addSegment() {
  if (!state.file) { say("Open a video first."); return; }
  var s = num($("start")), e = num($("end"));
  var err = Core.checkSegment(s, e, state.duration, state.segments);
  if (err) { say(err); return; }
  state.segments.push({ start: s, end: e });
  renderSegments();
  var n = state.segments.length;
  say("Part " + n + " added: from " + Core.spoken(s) + " to " + Core.spoken(e) + ", " +
    Core.spoken(e - s) + " long. " + planText());
  var next = Math.min(e + 1, Math.floor(state.duration));
  setNum($("start"), next);
  setNum($("end"), Math.min(next + 30, Math.floor(state.duration)));
  echoMark();
}

/* ---------------- the list of marked parts ---------------- */

function renderSegments() {
  var list = $("segment-list");
  list.innerHTML = "";
  $("segments-empty").hidden = state.segments.length > 0;
  state.segments.forEach(function (seg, i) {
    var li = document.createElement("li");
    li.setAttribute("data-index", String(i));

    var sum = document.createElement("p");
    sum.className = "seg-summary";
    sum.id = "seg-summary-" + i;
    sum.textContent = "Part " + (i + 1) + ": from " + Core.spoken(seg.start) +
      " to " + Core.spoken(seg.end) + ", " + Core.spoken(seg.end - seg.start) + " long.";
    li.appendChild(sum);

    var row = document.createElement("div");
    row.className = "row";

    var startWrap = document.createElement("div");
    var startLabel = document.createElement("label");
    startLabel.setAttribute("for", "seg-" + i + "-start");
    startLabel.textContent = "Start of part " + (i + 1) + ", in seconds";
    var startInput = document.createElement("input");
    startInput.type = "number";
    startInput.id = "seg-" + i + "-start";
    startInput.inputMode = "numeric";
    startInput.min = "0";
    startInput.step = "1";
    startInput.value = String(Core.round3(seg.start));
    startInput.setAttribute("aria-describedby", "seg-summary-" + i);
    startWrap.appendChild(startLabel);
    startWrap.appendChild(startInput);

    var endWrap = document.createElement("div");
    var endLabel = document.createElement("label");
    endLabel.setAttribute("for", "seg-" + i + "-end");
    endLabel.textContent = "End of part " + (i + 1) + ", in seconds";
    var endInput = document.createElement("input");
    endInput.type = "number";
    endInput.id = "seg-" + i + "-end";
    endInput.inputMode = "numeric";
    endInput.min = "0";
    endInput.step = "1";
    endInput.value = String(Core.round3(seg.end));
    endInput.setAttribute("aria-describedby", "seg-summary-" + i);
    endWrap.appendChild(endLabel);
    endWrap.appendChild(endInput);

    var playBtn = document.createElement("button");
    playBtn.type = "button";
    playBtn.textContent = "Play part " + (i + 1);
    playBtn.addEventListener("click", function () { playPart(i); });

    var delBtn = document.createElement("button");
    delBtn.type = "button";
    delBtn.textContent = "Remove part " + (i + 1);
    delBtn.addEventListener("click", function () { removeSegment(i); });

    row.appendChild(startWrap);
    row.appendChild(endWrap);
    row.appendChild(playBtn);
    row.appendChild(delBtn);
    li.appendChild(row);
    list.appendChild(li);

    function changed() {
      var s = parseFloat(startInput.value), e = parseFloat(endInput.value);
      var others = state.segments.filter(function (_, k) { return k !== i; });
      var err = Core.checkSegment(s, e, state.duration, others);
      if (err) {
        say(err);
        return;
      }
      state.segments[i] = { start: s, end: e };
      sum.textContent = "Part " + (i + 1) + ": from " + Core.spoken(s) +
        " to " + Core.spoken(e) + ", " + Core.spoken(e - s) + " long.";
      updatePlan();
      say("Part " + (i + 1) + " is now from " + Core.spoken(s) + " to " +
        Core.spoken(e) + ", " + Core.spoken(e - s) + " long.");
    }
    startInput.addEventListener("change", changed);
    endInput.addEventListener("change", changed);
  });
  updatePlan();
}

function removeSegment(i) {
  var gone = state.segments[i];
  state.segments.splice(i, 1);
  renderSegments();
  say("Removed part " + (i + 1) + ", the one from " + Core.spoken(gone.start) + " to " +
    Core.spoken(gone.end) + ". " + planText());
}

function planText() {
  if (!state.segments.length) return "No parts marked yet.";
  var p = Core.plan(state.segments, state.duration, state.mode);
  return p.error ? p.error : p.text;
}

function updatePlan() {
  $("plan").textContent = state.segments.length ? planText() : "";
}

document.querySelectorAll('input[name="mode"]').forEach(function (r) {
  r.addEventListener("change", function () {
    state.mode = r.value;
    updatePlan();
    say((state.mode === "remove"
      ? "The marked parts will be removed. "
      : "Only the marked parts will be kept. ") + planText());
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

function setBusy(busy) {
  state.busy = busy;
  ["file", "btn-add", "btn-cut", "btn-reset", "start", "end", "quality",
    "btn-start-minus", "btn-start-plus", "btn-end-minus", "btn-end-plus",
    "btn-start-here", "btn-end-here"].forEach(function (id) { $(id).disabled = busy; });
  $("btn-cancel").hidden = !busy;
  document.querySelectorAll('input[name="mode"]').forEach(function (r) { r.disabled = busy; });
  document.querySelectorAll("#segment-list input, #segment-list button").forEach(function (el) {
    el.disabled = busy;
  });
}

async function doCut() {
  if (state.busy) return;
  if (!state.file) { say("Open a video first."); return; }
  var p = Core.plan(state.segments, state.duration, state.mode);
  if (p.error) { say(p.error); return; }

  setBusy(true);
  clearResult();
  $("progress-text").textContent = "";
  say("Cutting started. " + p.text + " This can take a while. The progress is announced.");

  try {
    var ff = await loadEngine();
    var inName = "input" + extOf(state.file.name);
    var outName = "out.mp4";
    var bytes = new Uint8Array(await state.file.arrayBuffer());
    await ff.writeFile(inName, bytes);
    bytes = null;

    var info = await probe(ff, inName);
    var duration = info.duration || state.duration;
    if (!info.hasVideo && !info.hasAudio) throw new Error("no video or sound was found in this file");

    var fresh = Core.plan(state.segments, duration, state.mode);
    if (fresh.error) throw new Error(fresh.error);

    var args = Core.ffmpegArgs({
      intervals: fresh.intervals,
      hasVideo: info.hasVideo,
      hasAudio: info.hasAudio,
      quality: state.quality,
      input: inName,
      output: outName
    });
    window.__lastArgs = args; // kept for testing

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

    state.abort = new AbortController();
    var code = await ff.exec(args, -1, { signal: state.abort.signal });
    ff.off("progress", progressHandler);
    state.abort = null;
    if (code !== 0) throw new Error("the cutting engine stopped with code " + code);

    var data = await ff.readFile(outName);
    try { await ff.deleteFile(outName); } catch (e) {}
    try { await ff.deleteFile(inName); } catch (e) {}

    var blob = new Blob([data.buffer], { type: "video/mp4" });
    var name = (state.file.name.replace(/\.[^.]+$/, "") || "video") + "-cut.mp4";
    if (state.resultURL) URL.revokeObjectURL(state.resultURL);
    state.resultURL = URL.createObjectURL(blob);

    var link = $("download");
    link.href = state.resultURL;
    link.setAttribute("download", name);
    var mb = Math.round(blob.size / 1048576 * 10) / 10;
    link.textContent = "Download the cut video (" + Core.spoken(outLength) + ", " + mb + " megabytes)";
    $("result-player").src = state.resultURL;

    var removed = state.mode === "remove"
      ? "You removed " + Core.plural(state.segments.length, "part", "parts") + ", " +
        Core.spoken(fresh.markedLength) + " in total. "
      : "You kept " + Core.plural(state.segments.length, "part", "parts") + ". ";
    var sizeNote = state.quality === "small"
      ? "The picture is 720 pixels high."
      : "The picture size is the same as the original.";
    $("result-summary").textContent = "The cut video is " + Core.spoken(outLength) +
      " long. " + removed + sizeNote;
    $("result").hidden = false;
    $("progress-text").textContent = "Done.";
    sayProgress("Cutting finished.");
    say("Done. The cut video is " + Core.spoken(outLength) + " long and " + mb +
      " megabytes. " + removed + "Press the download link to save it, or play the result to check it.");
    link.focus();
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
    setBusy(false);
  }
}

$("btn-cancel").addEventListener("click", function () {
  if (state.abort) state.abort.abort();
  say("Stopping the cutting.");
});

function clearResult() {
  $("result").hidden = true;
  $("result-summary").textContent = "";
  $("result-player").removeAttribute("src");
  $("progress-text").textContent = "";
  if (state.resultURL) { URL.revokeObjectURL(state.resultURL); state.resultURL = null; }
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
  renderSegments();
  $("plan").textContent = "";
  say("Cleared. Open a video to start again.");
  $("file").focus();
});

/* ---------------- keyboard shortcuts ---------------- */

document.addEventListener("keydown", function (e) {
  if (!e.altKey || !e.shiftKey || e.ctrlKey || e.metaKey) return;
  var k = (e.key || "").toLowerCase();
  var handled = true;
  if (k === "o") { $("file").focus(); $("file").click(); }
  else if (k === "p") {
    if ($("player").paused) { $("player").play(); say("Playing."); }
    else { $("player").pause(); say("Paused."); }
  }
  else if (k === "w") { $("btn-where").click(); }
  else if (k === "s") { $("start").focus(); }
  else if (k === "e") { $("end").focus(); }
  else if (k === "a") { addSegment(); }
  else if (k === "l") {
    var first = document.querySelector("#segment-list input, #segment-list button");
    if (first) first.focus(); else say("No parts marked yet.");
  }
  else if (k === "x") { doCut(); }
  else if (k === "d") {
    if (state.resultURL) $("download").focus();
    else say("There is no cut video yet.");
  }
  else handled = false;
  if (handled) e.preventDefault();
});

/* ---------------- offline ---------------- */

if ("serviceWorker" in navigator) {
  window.addEventListener("load", function () {
    navigator.serviceWorker.register("sw.js").catch(function () {});
  });
}
