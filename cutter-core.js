/* Video Cutter - pure logic shared by the page and the tests.
   Works in the browser (window.CutterCore) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CutterCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MIN_PART = 0.05; // shortest piece worth keeping, in seconds

  function round3(n) { return Math.round(n * 1000) / 1000; }

  /* "1 minute 12 seconds", "2 minutes", "45 seconds", "1 hour 2 minutes" */
  function spoken(totalSeconds) {
    var s = Math.max(0, Math.round(totalSeconds));
    var h = Math.floor(s / 3600); s -= h * 3600;
    var m = Math.floor(s / 60); s -= m * 60;
    var parts = [];
    if (h) parts.push(h + (h === 1 ? " hour" : " hours"));
    if (m) parts.push(m + (m === 1 ? " minute" : " minutes"));
    if (s || !parts.length) parts.push(s + (s === 1 ? " second" : " seconds"));
    return parts.join(" ");
  }

  /* "1:12", "0:05", "1:02:03" - for the visible screen */
  function clock(totalSeconds) {
    var s = Math.max(0, Math.round(totalSeconds));
    var h = Math.floor(s / 3600); s -= h * 3600;
    var m = Math.floor(s / 60); s -= m * 60;
    var sec = String(s);
    if (sec.length < 2) sec = "0" + sec;
    if (h) return h + ":" + (m < 10 ? "0" + m : m) + ":" + sec;
    return m + ":" + sec;
  }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  /* Check one part before it is added. Returns an error sentence or "". */
  function checkSegment(start, end, duration, existing) {
    if (!isFinite(start) || !isFinite(end)) return "Please type a start and an end time in seconds.";
    if (start < 0) return "The start cannot be before zero seconds.";
    if (duration && start >= duration) return "The start is at or after the end of the video (" + spoken(duration) + ").";
    if (end <= start) return "The end must be later than the start.";
    if (duration && end > duration + 0.001) return "The end is later than the end of the video (" + spoken(duration) + ").";
    for (var i = 0; i < (existing || []).length; i++) {
      var o = existing[i];
      if (start < o.end && end > o.start) {
        return "This part overlaps part " + (i + 1) + ", which runs from " +
          spoken(o.start) + " to " + spoken(o.end) + ".";
      }
    }
    return "";
  }

  function sortSegments(segments) {
    return segments.slice().sort(function (a, b) { return a.start - b.start; });
  }

  function totalLength(segments) {
    return segments.reduce(function (a, s) { return a + (s.end - s.start); }, 0);
  }

  /* The pieces of the video that end up in the result.
     mode "remove": everything except the marked parts.
     mode "keep":   only the marked parts, joined in order. */
  function keepIntervals(segments, duration, mode) {
    var sorted = sortSegments(segments).map(function (s) {
      return { start: Math.max(0, s.start), end: Math.min(duration, s.end) };
    });
    var out = [];
    if (mode === "keep") {
      out = sorted;
    } else {
      var cursor = 0;
      for (var i = 0; i < sorted.length; i++) {
        if (sorted[i].start - cursor > MIN_PART) out.push({ start: cursor, end: sorted[i].start });
        cursor = Math.max(cursor, sorted[i].end);
      }
      if (duration - cursor > MIN_PART) out.push({ start: cursor, end: duration });
    }
    return out.filter(function (iv) { return iv.end - iv.start > MIN_PART; })
      .map(function (iv) { return { start: round3(iv.start), end: round3(iv.end) }; });
  }

  /* The whole plan, with the sentence a person should hear. */
  function plan(segments, duration, mode) {
    if (!segments.length) return { error: "Mark at least one part first." };
    if (!duration || !isFinite(duration)) return { error: "The length of the video is not known yet." };
    for (var i = 0; i < segments.length; i++) {
      var err = checkSegment(segments[i].start, segments[i].end, duration,
        segments.slice(0, i));
      if (err) return { error: "Part " + (i + 1) + ": " + err };
    }
    var intervals = keepIntervals(segments, duration, mode);
    if (!intervals.length) {
      return { error: mode === "remove"
        ? "The marked parts cover the whole video, so nothing would be left. Remove or shorten a part."
        : "Nothing would be left in the result." };
    }
    var kept = totalLength(intervals);
    var marked = totalLength(segments);
    var text = mode === "remove"
      ? "Removing " + plural(segments.length, "part", "parts") + ", " + spoken(marked) +
        " in total. The new video will be " + spoken(kept) + " long."
      : "Keeping " + plural(segments.length, "part", "parts") + ", " + spoken(kept) +
        " in total. The new video will be " + spoken(kept) + " long.";
    return { intervals: intervals, keptLength: kept, markedLength: marked, text: text };
  }

  /* Build the ffmpeg argument list for one pass over the file. */
  function ffmpegArgs(opts) {
    var intervals = opts.intervals;
    var hasVideo = opts.hasVideo !== false;
    var hasAudio = opts.hasAudio !== false;
    var small = opts.quality === "small";
    var input = opts.input || "input.mp4";
    var output = opts.output || "out.mp4";
    var graph = [];
    var i, iv, chain;

    for (i = 0; i < intervals.length; i++) {
      iv = intervals[i];
      if (hasVideo) {
        chain = "[0:v]trim=start=" + round3(iv.start) + ":end=" + round3(iv.end) +
          ",setpts=PTS-STARTPTS";
        if (small) chain += ",scale=-2:min(720\\,ih)";
        graph.push(chain + "[v" + i + "]");
      }
      if (hasAudio) {
        graph.push("[0:a]atrim=start=" + round3(iv.start) + ":end=" + round3(iv.end) +
          ",asetpts=PTS-STARTPTS[a" + i + "]");
      }
    }

    var maps = [];
    if (intervals.length === 1) {
      if (hasVideo) maps.push("[v0]");
      if (hasAudio) maps.push("[a0]");
    } else {
      var inLabels = [];
      for (i = 0; i < intervals.length; i++) {
        if (hasVideo) inLabels.push("[v" + i + "]");
        if (hasAudio) inLabels.push("[a" + i + "]");
      }
      var outs = (hasVideo ? "[outv]" : "") + (hasAudio ? "[outa]" : "");
      graph.push(inLabels.join("") + "concat=n=" + intervals.length +
        ":v=" + (hasVideo ? 1 : 0) + ":a=" + (hasAudio ? 1 : 0) + outs);
      if (hasVideo) maps.push("[outv]");
      if (hasAudio) maps.push("[outa]");
    }

    var args = ["-hide_banner", "-nostdin", "-i", input, "-filter_complex", graph.join(";")];
    maps.forEach(function (m) { args.push("-map", m); });
    if (hasVideo) {
      args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", small ? "26" : "23",
        "-pix_fmt", "yuv420p");
    } else {
      args.push("-vn");
    }
    if (hasAudio) args.push("-c:a", "aac", "-b:a", "128k");
    else args.push("-an");
    args.push("-movflags", "+faststart", "-max_muxing_queue_size", "1024", output);
    return args;
  }

  /* Read duration and streams out of ffmpeg's own report on the file. */
  function parseProbe(log) {
    var dur = null;
    var m = /Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)/.exec(log);
    if (m) dur = (+m[1]) * 3600 + (+m[2]) * 60 + parseFloat(m[3]);
    return {
      duration: dur,
      hasVideo: /Stream #\d+:\d+.*: Video:/.test(log),
      hasAudio: /Stream #\d+:\d+.*: Audio:/.test(log)
    };
  }

  return {
    MIN_PART: MIN_PART,
    round3: round3,
    spoken: spoken,
    clock: clock,
    plural: plural,
    checkSegment: checkSegment,
    sortSegments: sortSegments,
    totalLength: totalLength,
    keepIntervals: keepIntervals,
    plan: plan,
    ffmpegArgs: ffmpegArgs,
    parseProbe: parseProbe
  };
});
