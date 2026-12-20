/* Video Cutter - pure logic shared by the page and the tests.
   Works in the browser (window.CutterCore) and in Node (module.exports). */
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.CutterCore = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var MIN_PART = 0.05; // shortest piece worth keeping, in seconds

  function round3(n) { return Math.round(n * 1000) / 1000; }

  /* seconds -> whole minutes, seconds and milliseconds */
  function splitTime(totalSeconds) {
    var ms = Math.max(0, Math.round((totalSeconds || 0) * 1000));
    var minutes = Math.floor(ms / 60000); ms -= minutes * 60000;
    var seconds = Math.floor(ms / 1000); ms -= seconds * 1000;
    return { minutes: minutes, seconds: seconds, milliseconds: ms };
  }

  /* minutes, seconds and milliseconds -> seconds */
  function joinTime(minutes, seconds, milliseconds) {
    return (minutes || 0) * 60 + (seconds || 0) + (milliseconds || 0) / 1000;
  }

  function plural(n, one, many) { return n + " " + (n === 1 ? one : many); }

  function listWords(parts) {
    if (!parts.length) return "";
    if (parts.length === 1) return parts[0];
    if (parts.length === 2) return parts[0] + " and " + parts[1];
    return parts.slice(0, -1).join(", ") + " and " + parts[parts.length - 1];
  }

  /* "1 minute, 12 seconds and 500 milliseconds", "2 minutes", "45 seconds" */
  function spoken(totalSeconds) {
    var t = splitTime(totalSeconds);
    var parts = [];
    if (t.minutes) parts.push(plural(t.minutes, "minute", "minutes"));
    if (t.seconds) parts.push(plural(t.seconds, "second", "seconds"));
    if (t.milliseconds) parts.push(plural(t.milliseconds, "millisecond", "milliseconds"));
    if (!parts.length) return "0 seconds";
    return listWords(parts);
  }

  /* For lengths that come from the file itself rather than from what the person
     typed: short pieces keep their milliseconds, long ones are rounded to the
     nearest second, because a file's length is never exact anyway. */
  function spokenLength(totalSeconds) {
    var v = totalSeconds || 0;
    return v < 10 ? spoken(v) : spoken(Math.round(v));
  }

  /* "1:12.500" for the visible screen */
  function clock(totalSeconds) {
    var t = splitTime(totalSeconds);
    var sec = String(t.seconds);
    if (sec.length < 2) sec = "0" + sec;
    var ms = String(t.milliseconds);
    while (ms.length < 3) ms = "0" + ms;
    var head = t.minutes + ":" + sec + "." + ms;
    return head;
  }

  /* Check one part before it is added. Returns an error sentence or "".
     Parts are cut from the original video one by one, so two parts are allowed
     to share time: an overlap is never an error. */
  function checkSegment(start, end, duration) {
    if (!isFinite(start) || !isFinite(end)) return "Please fill in the minutes, seconds and milliseconds.";
    if (start < 0) return "The start cannot be before zero.";
    if (duration && start >= duration) return "The start is at or after the end of the video (" + spoken(duration) + ").";
    if (end <= start) return "The end must be later than the start.";
    if (duration && end > duration + 0.001) return "The end is later than the end of the video (" + spoken(duration) + ").";
    if (end - start < MIN_PART) return "This part is too short to cut. Make it at least a tenth of a second long.";
    return "";
  }

  function sortSegments(segments) {
    return segments.slice().sort(function (a, b) { return a.start - b.start; });
  }

  function totalLength(segments) {
    return segments.reduce(function (a, s) { return a + (s.end - s.start); }, 0);
  }

  /* How much of the video the marked parts cover once parts that share time are
     counted once. Used for "remove", where a second part inside the first one
     takes nothing extra away. */
  function coveredLength(segments, duration) {
    var sorted = sortSegments(segments);
    var total = 0;
    var from = null;
    var to = null;
    for (var i = 0; i < sorted.length; i++) {
      var s = Math.max(0, sorted[i].start);
      var e = duration ? Math.min(duration, sorted[i].end) : sorted[i].end;
      if (from === null) { from = s; to = e; }
      else if (s <= to) { if (e > to) to = e; }
      else { total += to - from; from = s; to = e; }
    }
    if (from !== null) total += to - from;
    return total;
  }

  /* Which parts share time with which, as pairs of part numbers: [[1, 2]]. */
  function overlappingPairs(segments) {
    var pairs = [];
    for (var i = 0; i < segments.length; i++) {
      for (var j = i + 1; j < segments.length; j++) {
        if (segments[i].start < segments[j].end && segments[i].end > segments[j].start) {
          pairs.push([i + 1, j + 1]);
        }
      }
    }
    return pairs;
  }

  /* "Parts 1 and 2", "Parts 1, 2 and 3" */
  function partsWords(numbers) {
    var unique = [];
    numbers.forEach(function (n) { if (unique.indexOf(n) < 0) unique.push(n); });
    unique.sort(function (a, b) { return a - b; });
    var words = unique.map(function (n) { return "part " + n; });
    if (!words.length) return "";
    var head = words.length === 1 ? words[0] : listWords(words);
    head = head.charAt(0).toUpperCase() + head.slice(1);
    return head;
  }

  /* A short sentence for parts that share time, or "". */
  function overlapNote(segments, mode) {
    var pairs = overlappingPairs(segments);
    if (!pairs.length) return "";
    var numbers = [];
    pairs.forEach(function (p) { numbers.push(p[0], p[1]); });
    var who = partsWords(numbers);
    if (mode === "remove") return who + " share some time; that stretch is removed once.";
    if (mode === "separate") return who + " share some time; that stretch will be in both videos.";
    return who + " share some time; that stretch will be in the video twice.";
  }

  /* The pieces of the video that end up in a joined result.
     mode "remove": everything except the marked parts.
     mode "keep":   only the marked parts, joined in order. */
  function keepIntervals(segments, duration, mode) {
    var sorted = sortSegments(segments).map(function (s) {
      return { start: Math.max(0, s.start), end: Math.min(duration, s.end) };
    });
    var out = [];
    if (mode === "keep" || mode === "separate") {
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
    /* Every part is held inside the video. The length read from the file can be a
       few thousandths shorter than the one the browser reported, so a part that
       reaches the end is pulled in rather than refused. */
    var parts = [];
    for (var i = 0; i < segments.length; i++) {
      var s = Math.max(0, segments[i].start);
      var e = Math.min(duration, segments[i].end);
      if (!isFinite(s) || !isFinite(e)) {
        return { error: "Part " + (i + 1) + ": Please fill in the minutes, seconds and milliseconds." };
      }
      if (s >= duration) {
        return { error: "Part " + (i + 1) + ": The start is at or after the end of the video (" + spoken(duration) + ")." };
      }
      if (e - s < MIN_PART) {
        return { error: "Part " + (i + 1) + ": The end must be later than the start." };
      }
      parts.push({ start: s, end: e });
    }
    var intervals = keepIntervals(parts, duration, mode);
    if (!intervals.length) {
      return { error: mode === "remove"
        ? "The marked parts cover the whole video, so nothing would be left. Remove or shorten a part."
        : "Nothing would be left in the result." };
    }
    var kept = totalLength(intervals);
    var marked = mode === "remove" ? coveredLength(parts, duration) : totalLength(parts);
    var note = overlapNote(parts, mode);
    var text;
    if (mode === "remove") {
      text = "Removing " + plural(segments.length, "part", "parts") + ", " + spoken(marked) +
        " in total. The new video will be " + spokenLength(kept) + " long.";
    } else if (mode === "separate") {
      text = "Saving " + plural(segments.length, "part", "parts") + " as " +
        plural(segments.length, "separate video", "separate videos") + ", " +
        spoken(kept) + " in total.";
    } else {
      text = "Keeping " + plural(segments.length, "part", "parts") + ", " + spoken(kept) +
        " in total. The new video will be " + spokenLength(kept) + " long.";
    }
    return {
      intervals: intervals,
      parts: parts,
      keptLength: kept,
      markedLength: marked,
      mode: mode,
      separate: mode === "separate",
      note: note,
      text: text
    };
  }

  function encodeArgs(hasVideo, hasAudio, small) {
    var args = [];
    if (hasVideo) {
      args.push("-c:v", "libx264", "-preset", "ultrafast", "-crf", small ? "26" : "23",
        "-pix_fmt", "yuv420p");
      if (small) args.push("-vf", "scale=-2:min(720\\,ih)");
    } else {
      args.push("-vn");
    }
    if (hasAudio) args.push("-c:a", "aac", "-b:a", "128k");
    else args.push("-an");
    args.push("-movflags", "+faststart", "-max_muxing_queue_size", "1024");
    return args;
  }

  /* One pass over the file, joining the kept intervals. */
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
    return args.concat(encodeArgs(hasVideo, hasAudio, small)).concat([output]);
  }

  /* One part on its own: seek to it and re-encode, so the edges are exact. */
  function partArgs(opts) {
    var hasVideo = opts.hasVideo !== false;
    var hasAudio = opts.hasAudio !== false;
    var small = opts.quality === "small";
    /* every argument must be a string: the engine rejects bare numbers */
    var args = ["-hide_banner", "-nostdin",
      "-ss", String(round3(opts.start)), "-i", opts.input || "input.mp4",
      "-t", String(round3(opts.end - opts.start))];
    return args.concat(encodeArgs(hasVideo, hasAudio, small))
      .concat([opts.output || "part.mp4"]);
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
    splitTime: splitTime,
    joinTime: joinTime,
    spoken: spoken,
    spokenLength: spokenLength,
    clock: clock,
    plural: plural,
    checkSegment: checkSegment,
    sortSegments: sortSegments,
    totalLength: totalLength,
    coveredLength: coveredLength,
    overlappingPairs: overlappingPairs,
    overlapNote: overlapNote,
    keepIntervals: keepIntervals,
    plan: plan,
    ffmpegArgs: ffmpegArgs,
    partArgs: partArgs,
    parseProbe: parseProbe
  };
});
