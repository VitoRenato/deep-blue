/* 《听见深蓝》四章交互与 Canvas 视觉引擎 */
(function () {
  "use strict";

  var audio = window.DeepBlueAudio;

  var C_WATER = 1500;
  var C_AIR = 340;
  var WAVE_FULL_SCALE = 0.92; // 01 与 04 统一纵轴满量程，保证幅度可比

  var SURVEY_DEPTHS = [450, 540, 615, 510, 345, 300, 390, 480, 570];
  var MAX_PLOT_DEPTH = 700;

  var SOUND_META = {
    whale: {
      name: "鲸声",
      desc: "缓慢起伏的柔和长音，分三段滑升又回落，宽阔而有呼吸感。",
      color: "#64d2ff"
    },
    rain: {
      name: "雨落海面",
      desc: "细碎的高频沙沙声夹杂清脆微爆点，像雨滴落海激起的微小气泡。",
      color: "#9be4ff"
    },
    ship: {
      name: "船声",
      desc: "持续的低频轰鸣叠加规律脉动，像螺旋桨在水中不停搅动。",
      color: "#8eb8d9"
    }
  };

  var ENDING_FEEDBACK = {
    A: {
      ok: false,
      text: "不对。这是合成演示，不是现场实录，鲸声也没有停止。"
    },
    B: {
      ok: false,
      text: "不对。两条声轨都是合成演示，不是野外水听器实录。"
    },
    C: {
      ok: true,
      text: "准确。交代了声音是合成演示，也说明了噪声遮蔽现象。"
    },
    D: {
      ok: false,
      text: "不对。滑杆只代表混音比例，不能推断声压级或安全阈值。"
    }
  };

  var state = {
    chapter: 1,
    inCover: true,
    menuOpen: false,
    reducedMotion: window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches,

    c1: {
      sound: "whale",
      playing: false,
      offsetSec: 0,
      rafId: null
    },

    c2: {
      distance: 510,
      guess: null,
      running: false,
      runId: 0,
      startMs: 0,
      waterArrived: false,
      airArrived: false,
      rafId: null
    },

    c3: {
      measuredCount: 0,
      firstPingDone: false,
      quizAnswered: false,
      quizChoice: null,
      scanning: false,
      scanRunId: 0,
      selectedIndex: -1,
      shipIndexFloat: 0,
      pulse: null,
      rafId: null,
      pointCoords: []
    },

    c4: {
      shipPct: 70,
      playing: false,
      offsetSec: 0,
      soloToggle: false,
      soloHold: false,
      rafId: null
    }
  };

  function $(id) {
    return document.getElementById(id);
  }

  /* ==================== HiDPI Canvas 工具 ==================== */
  function prepareCanvas(canvas) {
    var rect = canvas.getBoundingClientRect();
    var cssW = Math.max(220, Math.round(rect.width || 280));
    var cssH = Math.max(70, Math.round(rect.height || 180));
    var dpr = Math.min(window.devicePixelRatio || 1, 2);
    var targetW = Math.round(cssW * dpr);
    var targetH = Math.round(cssH * dpr);

    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }

    var ctx = canvas.getContext("2d");
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, cssW, cssH);
    return { ctx: ctx, w: cssW, h: cssH };
  }

  function computeWaveformBars(samples, numBars) {
    var mins = new Float32Array(numBars);
    var maxs = new Float32Array(numBars);
    var step = samples.length / numBars;
    for (var b = 0; b < numBars; b++) {
      var start = Math.floor(b * step);
      var end = Math.min(samples.length, Math.floor((b + 1) * step));
      var mn = 0;
      var mx = 0;
      for (var i = start; i < end; i++) {
        var v = samples[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      mins[b] = mn;
      maxs[b] = mx;
    }
    return { mins: mins, maxs: maxs };
  }

  function drawRoundedBar(ctx, x, yTop, yBot, width) {
    var h = Math.max(2.2, yBot - yTop);
    var top = yBot - yTop < 2.2 ? (yTop + yBot) / 2 - 1.1 : yTop;
    var r = Math.min(width / 2, h / 2);
    ctx.beginPath();
    ctx.moveTo(x + r, top);
    ctx.lineTo(x + width - r, top);
    ctx.quadraticCurveTo(x + width, top, x + width, top + r);
    ctx.lineTo(x + width, top + h - r);
    ctx.quadraticCurveTo(x + width, top + h, x + width - r, top + h);
    ctx.lineTo(x + r, top + h);
    ctx.quadraticCurveTo(x, top + h, x, top + h - r);
    ctx.lineTo(x, top + r);
    ctx.quadraticCurveTo(x, top, x + r, top);
    ctx.closePath();
    ctx.fill();
  }

  /* ==================== 顶栏滚动感知与菜单 ==================== */
  function syncNavHighlight() {
    var tabs = document.querySelectorAll(".nav-tab, .menu-chapter-btn");
    for (var i = 0; i < tabs.length; i++) {
      var active = !state.inCover && Number(tabs[i].getAttribute("data-chapter")) === state.chapter;
      tabs[i].classList.toggle("is-active", active);
      if (active) {
        tabs[i].setAttribute("aria-current", "step");
      } else {
        tabs[i].removeAttribute("aria-current");
      }
    }
  }

  function updateHeaderScroll() {
    var cover = $("cover");
    var header = $("site-header");
    if (!cover || !header) return;

    var headerH = header.offsetHeight || 52;
    var coverRect = cover.getBoundingClientRect();
    var scrolled = window.scrollY > 40;
    var leftCover = coverRect.bottom <= headerH + 64;
    var nextInCover = !leftCover;

    header.classList.toggle("is-scrolled", scrolled);
    if (state.inCover !== nextInCover) {
      state.inCover = nextInCover;
      syncNavHighlight();
    }
  }

  function setMenuOpen(open) {
    state.menuOpen = Boolean(open);
    var menu = $("header-menu");
    var btn = $("btn-menu");
    if (!menu || !btn) return;
    menu.hidden = !state.menuOpen;
    btn.setAttribute("aria-expanded", String(state.menuOpen));
  }

  /* ==================== 全局停止与章节切换 ==================== */
  function syncPlayButtons() {
    var c1Btn = $("c1-play-btn");
    c1Btn.classList.toggle("is-playing", state.c1.playing);
    $("c1-play-label").textContent = state.c1.playing ? "暂停" : "播放";

    var c4Btn = $("c4-play-btn");
    c4Btn.classList.toggle("is-playing", state.c4.playing);
    $("c4-play-label").textContent = state.c4.playing ? "暂停" : "播放";
  }

  function stopAllChapters() {
    audio.stopAll();

    if (state.c1.rafId) {
      cancelAnimationFrame(state.c1.rafId);
      state.c1.rafId = null;
    }
    if (state.c1.playing) {
      state.c1.playing = false;
      $("c1-live-status").textContent = "已暂停";
    }

    state.c2.runId += 1;
    var c2WasRunning = state.c2.running;
    state.c2.running = false;
    if (state.c2.rafId) {
      cancelAnimationFrame(state.c2.rafId);
      state.c2.rafId = null;
    }
    if (c2WasRunning) {
      state.c2.waterArrived = false;
      state.c2.airArrived = false;
      updateC2StaticText();
      $("c2-live-status").textContent = "点击「同时出发」，波前抵达右侧接收端时发声。";
    }

    state.c3.scanRunId += 1;
    var c3WasScanning = state.c3.scanning;
    var c3PrevPulse = state.c3.pulse;
    var c3HadPendingPulse = Boolean(c3PrevPulse && !c3PrevPulse.echoFired);
    state.c3.scanning = false;
    state.c3.pulse = null;
    if (state.c3.rafId) {
      cancelAnimationFrame(state.c3.rafId);
      state.c3.rafId = null;
    }
    if (c3WasScanning || c3HadPendingPulse) {
      if (state.c3.measuredCount === 0) {
        state.c3.selectedIndex = -1;
        state.c3.shipIndexFloat = 0;
        $("c3-quiz-box").hidden = true;
        $("c3-echo-label").textContent = "准备测绘第 1 个点";
        $("c3-formula-readout").textContent = "d = c × t ÷ 2";
        $("c3-live-status").textContent = "先测第 1 个点，听发声与回声之间的停顿。";
      } else {
        var safeIdx =
          state.c3.selectedIndex >= 0 && state.c3.selectedIndex < state.c3.measuredCount
            ? state.c3.selectedIndex
            : state.c3.measuredCount - 1;
        var safeDepth = SURVEY_DEPTHS[safeIdx];
        var safeRt = getRoundTripSec(safeDepth);
        state.c3.selectedIndex = safeIdx;
        state.c3.shipIndexFloat = safeIdx;
        $("c3-echo-label").textContent =
          "第 " + (safeIdx + 1) + " 点 · " + safeDepth + " m（" + safeRt.toFixed(2) + " s）";
        $("c3-formula-readout").textContent =
          "1500 × " + safeRt.toFixed(2) + " ÷ 2 = " + safeDepth + " m";
        $("c3-live-status").textContent =
          c3WasScanning && state.c3.measuredCount < SURVEY_DEPTHS.length
            ? "已暂停，已测 " + state.c3.measuredCount + " / " + SURVEY_DEPTHS.length + " 点，可继续扫完或重听。"
            : "已测 " + state.c3.measuredCount + " / " + SURVEY_DEPTHS.length + " 点，点击测点可重听。";
      }
      syncC3Controls();
    }

    if (state.c4.rafId) {
      cancelAnimationFrame(state.c4.rafId);
      state.c4.rafId = null;
    }
    if (state.c4.playing) {
      state.c4.playing = false;
    }

    syncPlayButtons();
  }

  function switchChapter(chapterNum, scrollIntoView) {
    var num = Number(chapterNum);
    if (num < 1 || num > 4) return;

    stopAllChapters();
    state.chapter = num;

    var panels = document.querySelectorAll(".chapter-panel");
    var activePanel = null;
    for (var i = 0; i < panels.length; i++) {
      var isMatch = Number(panels[i].getAttribute("data-chapter")) === num;
      panels[i].hidden = !isMatch;
      panels[i].classList.toggle("is-active", isMatch);
      if (isMatch) activePanel = panels[i];
    }

    if (scrollIntoView) {
      state.inCover = false;
    }
    syncNavHighlight();
    redrawActiveChapter();

    if (scrollIntoView && activePanel) {
      var headerH = $("site-header") ? $("site-header").offsetHeight : 52;
      var y = activePanel.getBoundingClientRect().top + window.scrollY - headerH - 20;
      window.scrollTo({
        top: Math.max(0, y),
        behavior: state.reducedMotion ? "auto" : "smooth"
      });
      requestAnimationFrame(updateHeaderScroll);
    }
  }

  function redrawActiveChapter() {
    if (state.chapter === 1) drawC1Wave();
    if (state.chapter === 2) drawC2Race(0);
    if (state.chapter === 3) {
      drawC3Profile();
      drawC3EchoStrip();
    }
    if (state.chapter === 4) drawC4Mix();
  }

  /* ==================== 全局静音与减少动态 ==================== */
  function syncGlobalToggles() {
    var muted = audio.isMuted();
    var muteBtn = $("btn-mute");
    muteBtn.setAttribute("aria-pressed", String(muted));
    muteBtn.setAttribute("aria-label", muted ? "已静音，点击取消静音" : "声音已开，点击静音");
    muteBtn.title = muted ? "取消静音" : "静音";

    document.body.classList.toggle("reduced-motion", state.reducedMotion);
    var motionBtn = $("btn-motion");
    motionBtn.setAttribute("aria-pressed", String(state.reducedMotion));
    $("motion-label").textContent = state.reducedMotion ? "开" : "关";
  }

  /* ==================== 01 听海 ==================== */
  function selectC1Sound(soundKey) {
    if (!SOUND_META[soundKey]) return;
    var wasPlaying = state.c1.playing;
    stopAllChapters();

    state.c1.sound = soundKey;
    state.c1.offsetSec = 0;

    var meta = SOUND_META[soundKey];
    $("c1-desc-text").textContent = meta.desc;
    $("c1-time-readout").textContent = "0.00 / " + audio.getDuration().toFixed(2) + " s";

    var btns = document.querySelectorAll("#panel-1 .seg-btn");
    for (var i = 0; i < btns.length; i++) {
      var sel = btns[i].getAttribute("data-sound") === soundKey;
      btns[i].classList.toggle("is-selected", sel);
      btns[i].setAttribute("aria-selected", String(sel));
    }

    drawC1Wave();

    if (wasPlaying) {
      startC1Play(0);
    } else {
      $("c1-live-status").textContent = "已选" + meta.name;
    }
  }

  function startC1Play(offsetSec) {
    stopAllChapters();
    var meta = SOUND_META[state.c1.sound];
    state.c1.offsetSec = offsetSec;
    state.c1.playing = true;
    audio.playTrack(state.c1.sound, offsetSec);
    syncPlayButtons();

    $("c1-live-status").textContent = audio.isMuted()
      ? "静音状态下演示" + meta.name
      : "正在播放" + meta.name;

    function tick() {
      if (!state.c1.playing || state.chapter !== 1) return;
      state.c1.offsetSec = audio.getPlaybackTime();
      $("c1-time-readout").textContent =
        state.c1.offsetSec.toFixed(2) + " / " + audio.getDuration().toFixed(2) + " s";
      drawC1Wave();
      state.c1.rafId = requestAnimationFrame(tick);
    }
    state.c1.rafId = requestAnimationFrame(tick);
  }

  function toggleC1Play() {
    if (state.c1.playing) {
      state.c1.offsetSec = audio.getPlaybackTime();
      stopAllChapters();
      drawC1Wave();
    } else {
      startC1Play(state.c1.offsetSec);
    }
  }

  function drawC1Wave() {
    var canvas = $("c1-wave-canvas");
    if (!canvas || $("panel-1").hidden) return;
    var info = prepareCanvas(canvas);
    var ctx = info.ctx;
    var w = info.w;
    var h = info.h;

    var padX = w < 480 ? 6 : 10;
    var padT = 14;
    var padB = 26;
    var plotW = w - padX * 2;
    var plotH = h - padT - padB;
    var midY = padT + plotH / 2;

    // 极淡中轴基线
    ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padX, midY);
    ctx.lineTo(padX + plotW, midY);
    ctx.stroke();

    // 真实采样细致竖条
    var signal = audio.getSignal(state.c1.sound);
    var barPitch = w < 480 ? 4.2 : 4.8;
    var barW = w < 480 ? 2.1 : 2.3;
    var numBars = Math.max(48, Math.floor(plotW / barPitch));
    var env = computeWaveformBars(signal, numBars);
    var dur = audio.getDuration();
    var progressX = padX + (state.c1.offsetSec / dur) * plotW;
    var activeColor = SOUND_META[state.c1.sound].color;

    for (var b = 0; b < numBars; b++) {
      var x = padX + (b + 0.5) * (plotW / numBars) - barW / 2;
      var yTop = midY - (env.maxs[b] / WAVE_FULL_SCALE) * (plotH * 0.48);
      var yBot = midY - (env.mins[b] / WAVE_FULL_SCALE) * (plotH * 0.48);
      var passed = x + barW / 2 <= progressX;
      ctx.fillStyle = passed ? activeColor : "rgba(245, 245, 247, 0.38)";
      drawRoundedBar(ctx, x, yTop, yBot, barW);
    }

    // 底部极简秒标
    ctx.font = "11px ui-monospace, Consolas, monospace";
    ctx.fillStyle = "rgba(245, 245, 247, 0.68)";
    ctx.textBaseline = "top";
    var secTicks = w < 420 ? [0, 3, 6] : [0, 2, 4, 6];
    for (var t = 0; t < secTicks.length; t++) {
      var sec = secTicks[t];
      var tx = padX + (sec / dur) * plotW;
      ctx.textAlign = sec === 0 ? "left" : "center";
      ctx.fillText(sec + "s", tx, padT + plotH + 8);
    }

    // 播放游标
    if (state.c1.playing || state.c1.offsetSec > 0.01) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(progressX, padT - 2);
      ctx.lineTo(progressX, padT + plotH + 2);
      ctx.stroke();
    }
  }

  /* ==================== 02 声速 ==================== */
  function getRaceTimes(distance) {
    return {
      water: distance / C_WATER,
      air: distance / C_AIR
    };
  }

  function updateC2StaticText() {
    var d = state.c2.distance;
    $("c2-distance-value").textContent = d + " 米";
    $("c2-distance-sub").textContent = "当前 " + d + " 米";
    $("c2-water-time").textContent = "—";
    $("c2-water-sub").textContent = "待出发";
    $("c2-air-time").textContent = "—";
    $("c2-air-sub").textContent = "待出发";
    $("c2-clock-readout").textContent = "0.00 s";
    $("c2-takeaway").textContent = "";

    var chips = document.querySelectorAll("#panel-2 [data-dist]");
    for (var i = 0; i < chips.length; i++) {
      chips[i].classList.toggle("is-selected", Number(chips[i].getAttribute("data-dist")) === d);
    }
  }

  function resetC2Race(distanceChanged) {
    audio.stopAll();
    state.c2.runId += 1;
    state.c2.running = false;
    state.c2.waterArrived = false;
    state.c2.airArrived = false;
    if (state.c2.rafId) {
      cancelAnimationFrame(state.c2.rafId);
      state.c2.rafId = null;
    }

    updateC2StaticText();
    $("c2-live-status").textContent = distanceChanged
      ? "距离已调至 " + state.c2.distance + " 米，点击「同时出发」开始计时。"
      : "点击「同时出发」，波前抵达右侧接收端时发声。";
    drawC2Race(0);
  }

  function startC2Race() {
    stopAllChapters();
    state.c2.runId += 1;
    var myRunId = state.c2.runId;
    var d = state.c2.distance;
    var times = getRaceTimes(d);

    state.c2.running = true;
    state.c2.waterArrived = false;
    state.c2.airArrived = false;
    state.c2.startMs = performance.now();

    $("c2-water-time").textContent = "…";
    $("c2-water-sub").textContent = "传播中";
    $("c2-air-time").textContent = "…";
    $("c2-air-sub").textContent = "传播中";
    $("c2-live-status").textContent = "两路声波同时从起点出发…";

    audio.playRaceSound("start");

    audio.schedule(function () {
      if (state.c2.runId !== myRunId) return;
      state.c2.waterArrived = true;
      audio.playRaceSound("water");
      $("c2-water-time").textContent = times.water.toFixed(2) + " s";
      $("c2-water-sub").textContent = "率先抵达";
      $("c2-live-status").textContent = "水中声波已在 " + times.water.toFixed(2) + " 秒抵达，空气中仍在路上…";
      if (state.reducedMotion) drawC2Race(times.water);
    }, Math.round(times.water * 1000));

    audio.schedule(function () {
      if (state.c2.runId !== myRunId) return;
      state.c2.airArrived = true;
      state.c2.running = false;
      audio.playRaceSound("air");
      $("c2-air-time").textContent = times.air.toFixed(2) + " s";
      $("c2-air-sub").textContent = "已抵达";
      $("c2-clock-readout").textContent = times.air.toFixed(2) + " s";

      var ratio = (C_WATER / C_AIR).toFixed(1);
      var prefix = "";
      if (state.c2.guess === "water") prefix = "猜对了。";
      else if (state.c2.guess === "air") prefix = "水中先到。";

      $("c2-takeaway").textContent = "海水中的声速约为空气中的 " + ratio + " 倍。";
      $("c2-live-status").textContent =
        prefix + "水中 " + times.water.toFixed(2) + " 秒到达，空气中 " + times.air.toFixed(2) + " 秒到达。";

      if (state.c2.rafId) {
        cancelAnimationFrame(state.c2.rafId);
        state.c2.rafId = null;
      }
      drawC2Race(times.air);
    }, Math.round(times.air * 1000));

    if (state.reducedMotion) {
      drawC2Race(0.01);
      return;
    }

    function tick() {
      if (!state.c2.running || state.c2.runId !== myRunId) return;
      var elapsed = (performance.now() - state.c2.startMs) / 1000;
      $("c2-clock-readout").textContent = Math.min(elapsed, times.air).toFixed(2) + " s";
      drawC2Race(elapsed);
      state.c2.rafId = requestAnimationFrame(tick);
    }
    state.c2.rafId = requestAnimationFrame(tick);
  }

  function drawC2Race(elapsedSec) {
    var canvas = $("c2-race-canvas");
    if (!canvas || $("panel-2").hidden) return;
    var info = prepareCanvas(canvas);
    var ctx = info.ctx;
    var w = info.w;
    var h = info.h;

    var d = state.c2.distance;
    var times = getRaceTimes(d);
    var waterProg = state.c2.waterArrived ? 1 : Math.min(1, Math.max(0, elapsedSec / times.water));
    var airProg = state.c2.airArrived ? 1 : Math.min(1, Math.max(0, elapsedSec / times.air));

    var compact = w < 480;
    var padL = compact ? 14 : 84;
    var padR = compact ? 16 : 70;
    var trackW = Math.max(120, w - padL - padR);
    var yWater = Math.round(h * (compact ? 0.38 : 0.36));
    var yAir = Math.round(h * (compact ? 0.78 : 0.74));

    // 起终点淡竖线
    ctx.strokeStyle = "rgba(255, 255, 255, 0.22)";
    ctx.lineWidth = 1;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.moveTo(padL, 22);
    ctx.lineTo(padL, h - 14);
    ctx.moveTo(padL + trackW, 22);
    ctx.lineTo(padL + trackW, h - 14);
    ctx.stroke();
    ctx.setLineDash([]);

    ctx.font = "11px ui-monospace, Consolas, monospace";
    ctx.fillStyle = "rgba(245, 245, 247, 0.7)";
    ctx.textBaseline = "top";
    ctx.textAlign = "left";
    ctx.fillText("0 m", padL, 4);
    ctx.textAlign = "right";
    ctx.fillText(d + " m", padL + trackW, 4);

    function drawLane(y, label, progress, arrived, color, targetSec) {
      if (compact) {
        ctx.textAlign = "left";
        ctx.textBaseline = "bottom";
        ctx.font = "500 12px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = "rgba(245, 245, 247, 0.88)";
        ctx.fillText(label, padL, y - 10);

        ctx.textAlign = "right";
        ctx.font = "11px ui-monospace, Consolas, monospace";
        ctx.fillStyle = arrived ? color : "rgba(245, 245, 247, 0.65)";
        ctx.fillText(arrived ? targetSec.toFixed(2) + " s" : (progress > 0 ? "…" : "—"), padL + trackW, y - 10);
      } else {
        ctx.textAlign = "right";
        ctx.textBaseline = "middle";
        ctx.font = "500 13px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
        ctx.fillStyle = "rgba(245, 245, 247, 0.9)";
        ctx.fillText(label, padL - 16, y);

        ctx.textAlign = "left";
        ctx.font = "12px ui-monospace, Consolas, monospace";
        ctx.fillStyle = arrived ? color : "rgba(245, 245, 247, 0.65)";
        ctx.fillText(arrived ? targetSec.toFixed(2) + " s" : (progress > 0 ? "…" : "—"), padL + trackW + 14, y);
      }

      // 底轨
      ctx.lineCap = "round";
      ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
      ctx.lineWidth = 4;
      ctx.beginPath();
      ctx.moveTo(padL, y);
      ctx.lineTo(padL + trackW, y);
      ctx.stroke();

      // 已走路径
      var headX = padL + progress * trackW;
      if (progress > 0.002) {
        ctx.strokeStyle = color;
        ctx.lineWidth = 4;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(headX, y);
        ctx.stroke();
      }
      ctx.lineCap = "butt";

      // 接收端圆点
      if (arrived) {
        ctx.beginPath();
        ctx.arc(padL + trackW, y, 10, 0, Math.PI * 2);
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.28;
        ctx.lineWidth = 1.5;
        ctx.stroke();
        ctx.globalAlpha = 1;
      }
      ctx.beginPath();
      ctx.arc(padL + trackW, y, arrived ? 5.5 : 4, 0, Math.PI * 2);
      ctx.fillStyle = arrived ? color : "#03060a";
      ctx.fill();
      ctx.strokeStyle = arrived ? color : "rgba(255, 255, 255, 0.35)";
      ctx.lineWidth = 1.6;
      ctx.stroke();

      // 波前声弧
      if (progress > 0 && !arrived && !state.reducedMotion) {
        for (var r = 0; r < 3; r++) {
          ctx.beginPath();
          ctx.arc(headX - r * 5, y, 7 + r * 4, -0.78, 0.78);
          ctx.strokeStyle = color;
          ctx.globalAlpha = 0.85 - r * 0.26;
          ctx.lineWidth = 1.8;
          ctx.stroke();
        }
        ctx.globalAlpha = 1;
      }
    }

    drawLane(yWater, "海水中", waterProg, state.c2.waterArrived, "#64d2ff", times.water);
    drawLane(yAir, "空气中", airProg, state.c2.airArrived, "#f5c26b", times.air);
  }

  /* ==================== 03 测深 ==================== */
  function getRoundTripSec(depthMeters) {
    return (2 * depthMeters) / C_WATER;
  }

  function buildC3StationButtons() {
    var list = $("c3-station-list");
    list.innerHTML = "";
    for (var i = 0; i < SURVEY_DEPTHS.length; i++) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "station-btn";
      btn.setAttribute("data-station", String(i));
      btn.disabled = true;
      btn.textContent = (i + 1) + "号点";
      btn.addEventListener("click", (function (idx) {
        return function () {
          if (idx < state.c3.measuredCount) {
            replayC3Station(idx);
          }
        };
      })(i));
      list.appendChild(btn);
    }
  }

  function syncC3Controls() {
    var c3 = state.c3;
    $("c3-progress-readout").textContent = c3.measuredCount + " / " + SURVEY_DEPTHS.length;

    $("c3-ping-first-btn").disabled = c3.scanning;
    $("c3-ping-first-btn").textContent = c3.measuredCount > 0 ? "重听第 1 点" : "测第 1 个点";

    $("c3-scan-btn").disabled = c3.scanning || (!c3.quizAnswered && c3.measuredCount === 0);
    $("c3-scan-btn").textContent = c3.measuredCount >= SURVEY_DEPTHS.length ? "再扫一遍" : "扫完测线";

    $("c3-history-note").hidden = c3.measuredCount < SURVEY_DEPTHS.length;
    $("c3-station-bar").hidden = c3.measuredCount === 0;

    var btns = document.querySelectorAll("#c3-station-list .station-btn");
    for (var i = 0; i < btns.length; i++) {
      var measured = i < c3.measuredCount;
      btns[i].disabled = !measured;
      var d = SURVEY_DEPTHS[i];
      btns[i].textContent = measured ? (i + 1) + "号点 · " + d + " m" : (i + 1) + "号点";
      btns[i].classList.toggle("is-current", i === c3.selectedIndex);
      btns[i].classList.toggle("is-shallow", measured && d === 300);
    }
  }

  function fireC3Pulse(index, opts) {
    var c3 = state.c3;
    var depth = SURVEY_DEPTHS[index];
    var rtSec = getRoundTripSec(depth);
    var myRunId = c3.scanRunId;

    c3.shipIndexFloat = index;
    c3.selectedIndex = index;
    c3.pulse = {
      index: index,
      depth: depth,
      roundTripSec: rtSec,
      startMs: performance.now(),
      echoFired: false,
      revealOnEcho: Boolean(opts.revealOnEcho),
      hideDepthUntilQuiz: Boolean(opts.hideDepthUntilQuiz)
    };

    audio.playSonarPing(depth);

    $("c3-echo-label").textContent = "第 " + (index + 1) + " 点发出脉冲…";
    $("c3-formula-readout").textContent = opts.hideDepthUntilQuiz
      ? "等待回声…"
      : "t = " + rtSec.toFixed(2) + " s";

    audio.schedule(function () {
      if (state.c3.scanRunId !== myRunId) return;
      if (c3.pulse) c3.pulse.echoFired = true;
      audio.playSonarEcho(depth);

      if (opts.revealOnEcho && c3.measuredCount < index + 1) {
        c3.measuredCount = index + 1;
      }

      if (opts.hideDepthUntilQuiz) {
        $("c3-echo-label").textContent = "第 1 点回声返回 · 间隔 0.60 s";
        $("c3-formula-readout").textContent = "水深 = ? m";
      } else {
        $("c3-echo-label").textContent = "第 " + (index + 1) + " 点回声 · " + rtSec.toFixed(2) + " s";
        $("c3-formula-readout").textContent =
          "1500 × " + rtSec.toFixed(2) + " ÷ 2 = " + depth + " m";
      }

      syncC3Controls();
      drawC3Profile();
      drawC3EchoStrip();

      if (typeof opts.onEcho === "function") {
        opts.onEcho();
      }
    }, Math.round(rtSec * 1000));

    if (!c3.rafId) {
      runC3Loop(myRunId);
    }
  }

  function runC3Loop(runId) {
    function tick() {
      var c3 = state.c3;
      if (c3.scanRunId !== runId || state.chapter !== 3) {
        c3.rafId = null;
        return;
      }
      drawC3Profile();
      drawC3EchoStrip();

      if (c3.pulse) {
        var elapsed = (performance.now() - c3.pulse.startMs) / 1000;
        if (elapsed > c3.pulse.roundTripSec + 0.32 && !c3.scanning) {
          c3.pulse = null;
          drawC3Profile();
          drawC3EchoStrip();
          c3.rafId = null;
          return;
        }
      } else if (!c3.scanning) {
        c3.rafId = null;
        return;
      }
      c3.rafId = requestAnimationFrame(tick);
    }
    state.c3.rafId = requestAnimationFrame(tick);
  }

  function pingFirstStation() {
    var c3 = state.c3;
    if (c3.measuredCount > 0) {
      replayC3Station(0);
      return;
    }

    stopAllChapters();
    c3.scanRunId += 1;
    var myRunId = c3.scanRunId;
    c3.firstPingDone = false;

    $("c3-live-status").textContent = "第 1 点已发声，听 0.60 秒后返回的回声…";

    fireC3Pulse(0, {
      revealOnEcho: false,
      hideDepthUntilQuiz: true,
      onEcho: function () {
        if (state.c3.scanRunId !== myRunId) return;
        c3.firstPingDone = true;
        $("c3-quiz-box").hidden = false;
        $("c3-live-status").textContent = "回声在 0.60 秒后返回。猜猜这里有多深？";
      }
    });
  }

  function answerC3Quiz(guessMeters) {
    var c3 = state.c3;
    var num = Number(guessMeters);
    c3.quizAnswered = true;
    c3.quizChoice = num;
    if (c3.measuredCount < 1) {
      c3.measuredCount = 1;
    }
    c3.selectedIndex = 0;

    var btns = document.querySelectorAll("#c3-quiz-box [data-depth-guess]");
    for (var i = 0; i < btns.length; i++) {
      var val = Number(btns[i].getAttribute("data-depth-guess"));
      btns[i].classList.remove("is-correct", "is-wrong");
      if (val === 450) {
        btns[i].classList.add("is-correct");
      } else if (val === num && num !== 450) {
        btns[i].classList.add("is-wrong");
      }
    }

    $("c3-quiz-box").hidden = true;
    $("c3-echo-label").textContent = "第 1 点 · 450 m（0.60 s）";
    $("c3-formula-readout").textContent = "1500 × 0.60 ÷ 2 = 450 m";
    $("c3-live-status").textContent = num === 450
      ? "答对了。往返 900 米，水深 450 米。"
      : "往返 900 米，水深 450 米。";

    syncC3Controls();
    drawC3Profile();
    drawC3EchoStrip();
  }

  function scanFullLine() {
    var c3 = state.c3;
    stopAllChapters();
    $("c3-quiz-box").hidden = true;
    c3.scanRunId += 1;
    var myRunId = c3.scanRunId;

    var startIdx = c3.measuredCount >= SURVEY_DEPTHS.length ? 0 : c3.measuredCount;
    if (startIdx === 0) {
      c3.measuredCount = 0;
    }

    c3.scanning = true;
    syncC3Controls();

    function stepNext(idx) {
      if (state.c3.scanRunId !== myRunId || state.chapter !== 3) return;
      if (idx >= SURVEY_DEPTHS.length) {
        c3.scanning = false;
        syncC3Controls();
        $("c3-live-status").textContent =
          "9 点测绘完成：第 6 点最浅（300 米，0.40 秒），第 3 点最深（615 米，0.82 秒）。点任意测点可重听。";
        drawC3Profile();
        drawC3EchoStrip();
        return;
      }

      var rt = getRoundTripSec(SURVEY_DEPTHS[idx]);
      $("c3-live-status").textContent =
        "正在测第 " + (idx + 1) + " / " + SURVEY_DEPTHS.length + " 点（" + rt.toFixed(2) + " s）…";

      fireC3Pulse(idx, {
        revealOnEcho: true,
        hideDepthUntilQuiz: false,
        onEcho: function () {
          if (state.c3.scanRunId !== myRunId) return;
          audio.schedule(function () {
            stepNext(idx + 1);
          }, state.reducedMotion ? 160 : 240);
        }
      });
    }

    stepNext(startIdx);
  }

  function skipC3Animation() {
    var c3 = state.c3;
    stopAllChapters();
    c3.scanRunId += 1;
    c3.scanning = false;
    c3.pulse = null;
    c3.firstPingDone = true;
    c3.quizAnswered = true;
    c3.measuredCount = SURVEY_DEPTHS.length;
    c3.selectedIndex = 5;
    c3.shipIndexFloat = 5;

    $("c3-quiz-box").hidden = true;
    $("c3-echo-label").textContent = "第 6 点 · 最浅 300 m（0.40 s）";
    $("c3-formula-readout").textContent = "1500 × 0.40 ÷ 2 = 300 m";
    $("c3-live-status").textContent = "已呈现全部 9 个测点，最浅处在第 6 点（300 米，0.40 秒），点击测点可重听。";

    syncC3Controls();
    drawC3Profile();
    drawC3EchoStrip();
  }

  function resetC3Survey() {
    var c3 = state.c3;
    stopAllChapters();
    c3.scanRunId += 1;
    c3.scanning = false;
    c3.pulse = null;
    c3.measuredCount = 0;
    c3.firstPingDone = false;
    c3.quizAnswered = false;
    c3.quizChoice = null;
    c3.selectedIndex = -1;
    c3.shipIndexFloat = 0;

    $("c3-quiz-box").hidden = true;
    var btns = document.querySelectorAll("#c3-quiz-box [data-depth-guess]");
    for (var i = 0; i < btns.length; i++) {
      btns[i].classList.remove("is-correct", "is-wrong");
    }

    $("c3-echo-label").textContent = "准备测绘第 1 个点";
    $("c3-formula-readout").textContent = "d = c × t ÷ 2";
    $("c3-live-status").textContent = "先测第 1 个点，听发声与回声之间的停顿。";

    syncC3Controls();
    drawC3Profile();
    drawC3EchoStrip();
  }

  function replayC3Station(idx) {
    var c3 = state.c3;
    if (idx < 0 || idx >= c3.measuredCount) return;

    stopAllChapters();
    c3.scanRunId += 1;
    var d = SURVEY_DEPTHS[idx];
    var rt = getRoundTripSec(d);
    var note = d === 300 ? "（全线最浅、回声最快）" : d === 615 ? "（全线最深、回声最慢）" : "";

    $("c3-live-status").textContent =
      "重听第 " + (idx + 1) + " 点：" + d + " 米，往返 " + rt.toFixed(2) + " 秒" + note + "。";

    fireC3Pulse(idx, {
      revealOnEcho: false,
      hideDepthUntilQuiz: false
    });
    syncC3Controls();
  }

  function drawC3Profile() {
    var canvas = $("c3-profile-canvas");
    if (!canvas || $("panel-3").hidden) return;
    var info = prepareCanvas(canvas);
    var ctx = info.ctx;
    var w = info.w;
    var h = info.h;

    var compact = w < 540;
    var padL = compact ? 40 : 54;
    var padR = compact ? 14 : 24;
    var padT = 40;
    var padB = 28;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;

    function xForStation(idx) {
      return padL + ((idx + 0.5) / SURVEY_DEPTHS.length) * plotW;
    }

    function yForDepth(depth) {
      return padT + (depth / MAX_PLOT_DEPTH) * plotH;
    }

    // 柔和深海水体渐变（顶部海面微亮，向下自然融入深黑）
    var waterGrad = ctx.createLinearGradient(0, padT, 0, h);
    waterGrad.addColorStop(0, "rgba(24, 72, 112, 0.28)");
    waterGrad.addColorStop(0.45, "rgba(10, 32, 56, 0.16)");
    waterGrad.addColorStop(1, "rgba(3, 6, 10, 0)");
    ctx.fillStyle = waterGrad;
    ctx.fillRect(0, padT, w, h - padT);

    // 细腻海面微光波纹线
    ctx.strokeStyle = "rgba(100, 210, 255, 0.56)";
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    for (var wx = padL; wx <= w - padR; wx += 6) {
      var wy = padT + Math.sin((wx - padL) * 0.032) * 1.6;
      if (wx === padL) ctx.moveTo(wx, wy);
      else ctx.lineTo(wx, wy);
    }
    ctx.stroke();

    // 深度参考线
    ctx.font = (compact ? "10px" : "11px") + " ui-monospace, Consolas, monospace";
    ctx.textAlign = "right";
    ctx.textBaseline = "middle";
    var depthTicks = [0, 200, 400, 600];
    for (var dt = 0; dt < depthTicks.length; dt++) {
      var dy = yForDepth(depthTicks[dt]);
      if (depthTicks[dt] > 0) {
        ctx.strokeStyle = "rgba(255, 255, 255, 0.14)";
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, dy);
        ctx.lineTo(w - padR, dy);
        ctx.stroke();
      }
      ctx.fillStyle = depthTicks[dt] === 0 ? "rgba(144, 224, 255, 0.92)" : "rgba(245, 245, 247, 0.68)";
      ctx.fillText(depthTicks[dt] + "m", padL - 8, dy);
    }

    // 9 个测位垂线与底部序号
    ctx.textAlign = "center";
    ctx.textBaseline = "top";
    for (var s = 0; s < SURVEY_DEPTHS.length; s++) {
      var sx = xForStation(s);
      ctx.strokeStyle = s < state.c3.measuredCount
        ? "rgba(100, 210, 255, 0.22)"
        : "rgba(255, 255, 255, 0.11)";
      ctx.lineWidth = 1;
      ctx.setLineDash([2, 5]);
      ctx.beginPath();
      ctx.moveTo(sx, padT + 4);
      ctx.lineTo(sx, padT + plotH);
      ctx.stroke();
      ctx.setLineDash([]);

      ctx.fillStyle = s < state.c3.measuredCount ? "rgba(245, 245, 247, 0.86)" : "rgba(245, 245, 247, 0.56)";
      ctx.fillText(String(s + 1), sx, padT + plotH + 8);
    }

    var c3 = state.c3;
    c3.pointCoords = [];

    // 空状态留白提示
    if (c3.measuredCount === 0 && !c3.pulse) {
      ctx.font = "13px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.fillStyle = "rgba(245, 245, 247, 0.6)";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("测线就绪 · 发出第 1 声脉冲探测海底", padL + plotW / 2, padT + plotH * 0.56);
    }

    // 已测剖面与点位
    if (c3.measuredCount > 0) {
      if (c3.measuredCount > 1) {
        ctx.beginPath();
        ctx.moveTo(xForStation(0), yForDepth(SURVEY_DEPTHS[0]));
        for (var i = 1; i < c3.measuredCount; i++) {
          ctx.lineTo(xForStation(i), yForDepth(SURVEY_DEPTHS[i]));
        }
        ctx.lineTo(xForStation(c3.measuredCount - 1), padT + plotH);
        ctx.lineTo(xForStation(0), padT + plotH);
        ctx.closePath();

        var bedGrad = ctx.createLinearGradient(0, yForDepth(300), 0, padT + plotH);
        bedGrad.addColorStop(0, "rgba(100, 210, 255, 0.16)");
        bedGrad.addColorStop(1, "rgba(100, 210, 255, 0.01)");
        ctx.fillStyle = bedGrad;
        ctx.fill();

        ctx.beginPath();
        ctx.moveTo(xForStation(0), yForDepth(SURVEY_DEPTHS[0]));
        for (var j = 1; j < c3.measuredCount; j++) {
          ctx.lineTo(xForStation(j), yForDepth(SURVEY_DEPTHS[j]));
        }
        ctx.strokeStyle = "#64d2ff";
        ctx.lineWidth = 2.2;
        ctx.lineJoin = "round";
        ctx.stroke();
      }

      for (var p = 0; p < c3.measuredCount; p++) {
        var px = xForStation(p);
        var py = yForDepth(SURVEY_DEPTHS[p]);
        c3.pointCoords.push({ index: p, x: px, y: py });

        var isSel = p === c3.selectedIndex;
        var isShallow = SURVEY_DEPTHS[p] === 300;

        if (isSel) {
          ctx.beginPath();
          ctx.arc(px, py, 10, 0, Math.PI * 2);
          ctx.strokeStyle = isShallow ? "rgba(245, 194, 107, 0.5)" : "rgba(100, 210, 255, 0.5)";
          ctx.lineWidth = 1.4;
          ctx.stroke();
        }

        ctx.beginPath();
        ctx.arc(px, py, isSel ? 4.8 : 3.6, 0, Math.PI * 2);
        ctx.fillStyle = isShallow ? "#f5c26b" : "#8ce0ff";
        ctx.fill();

        // 窄画布只留选中点的深度标签和颜色高亮，避免相邻点重叠；取消额外浮字
        var showLabel = !compact || isSel;
        if (showLabel) {
          ctx.font = (compact ? "11px" : "11px") + " ui-monospace, Consolas, monospace";
          ctx.fillStyle = isSel ? "#ffffff" : (isShallow ? "#f5c26b" : "rgba(245, 245, 247, 0.82)");
          ctx.textAlign = "center";
          ctx.textBaseline = "bottom";
          ctx.fillText(SURVEY_DEPTHS[p] + "m", px, py - 9);
        }
      }
    }

    // 声波往返动画
    if (c3.pulse) {
      var pulse = c3.pulse;
      var pulseX = xForStation(pulse.index);
      var targetY = yForDepth(pulse.depth);
      var elapsed = (performance.now() - pulse.startMs) / 1000;
      var frac = Math.min(1, Math.max(0, elapsed / pulse.roundTripSec));

      ctx.strokeStyle = "rgba(100, 210, 255, 0.22)";
      ctx.setLineDash([3, 4]);
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(pulseX, padT);
      ctx.lineTo(pulseX, targetY);
      ctx.stroke();
      ctx.setLineDash([]);

      if (!state.reducedMotion && elapsed <= pulse.roundTripSec) {
        var goingDown = frac <= 0.5;
        var legFrac = goingDown ? frac * 2 : (frac - 0.5) * 2;
        var waveY = goingDown
          ? padT + legFrac * (targetY - padT)
          : targetY - legFrac * (targetY - padT);

        ctx.beginPath();
        if (goingDown) {
          ctx.arc(pulseX, waveY, 11, 0.2 * Math.PI, 0.8 * Math.PI);
          ctx.strokeStyle = "#8ce0ff";
        } else {
          ctx.arc(pulseX, waveY, 11, 1.2 * Math.PI, 1.8 * Math.PI);
          ctx.strokeStyle = "#f5c26b";
        }
        ctx.lineWidth = 2.2;
        ctx.stroke();
      }

      if (frac >= 0.5 && pulse.hideDepthUntilQuiz) {
        ctx.beginPath();
        ctx.arc(pulseX, targetY, 4.5, 0, Math.PI * 2);
        ctx.fillStyle = "rgba(245, 194, 107, 0.9)";
        ctx.fill();
      }
    }

    // 水面极简科考船剪影
    var shipX = xForStation(c3.shipIndexFloat);
    ctx.fillStyle = "#f5f5f7";
    ctx.beginPath();
    ctx.moveTo(shipX - 14, padT - 1);
    ctx.lineTo(shipX + 16, padT - 1);
    ctx.lineTo(shipX + 11, padT - 7);
    ctx.lineTo(shipX - 11, padT - 7);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = "#64d2ff";
    ctx.fillRect(shipX - 4, padT - 12, 8, 5);
  }

  function drawC3EchoStrip() {
    var canvas = $("c3-echo-canvas");
    if (!canvas || $("panel-3").hidden) return;
    var info = prepareCanvas(canvas);
    var ctx = info.ctx;
    var w = info.w;
    var h = info.h;

    var padL = w < 480 ? 12 : 20;
    var padR = w < 480 ? 12 : 20;
    var padT = 18;
    var padB = 22;
    var plotW = w - padL - padR;
    var plotH = h - padT - padB;
    var midY = padT + plotH / 2;
    var maxTimeSec = 1.0;

    ctx.strokeStyle = "rgba(255, 255, 255, 0.2)";
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(padL, midY);
    ctx.lineTo(w - padR, midY);
    ctx.stroke();

    ctx.font = "11px ui-monospace, Consolas, monospace";
    ctx.fillStyle = "rgba(245, 245, 247, 0.68)";
    ctx.textBaseline = "top";
    var ticks = w < 420 ? [0, 0.5, 1.0] : [0, 0.2, 0.4, 0.6, 0.8, 1.0];
    for (var i = 0; i < ticks.length; i++) {
      var sec = ticks[i];
      var tx = padL + (sec / maxTimeSec) * plotW;
      ctx.textAlign = sec === 0 ? "left" : sec === 1 ? "right" : "center";
      ctx.fillText(sec.toFixed(1) + "s", tx, padT + plotH + 6);
    }

    var c3 = state.c3;
    var idx = c3.pulse ? c3.pulse.index : c3.selectedIndex;
    if (idx < 0) return;

    var rt = getRoundTripSec(SURVEY_DEPTHS[idx]);
    var showEcho = !c3.pulse || c3.pulse.echoFired;

    function drawBurst(tCenter, amp, color, caption) {
      var cx = padL + (tCenter / maxTimeSec) * plotW;
      var halfW = 12;
      ctx.strokeStyle = color;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      for (var dx = -halfW; dx <= halfW; dx += 1.2) {
        var u = dx / halfW;
        var env = Math.exp(-5 * u * u);
        var y = midY - Math.sin(u * Math.PI * 5) * env * amp * (plotH * 0.46);
        if (dx === -halfW) ctx.moveTo(cx + dx, y);
        else ctx.lineTo(cx + dx, y);
      }
      ctx.stroke();

      ctx.font = "11px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.fillStyle = color;
      ctx.textAlign = tCenter < 0.12 ? "left" : tCenter > 0.82 ? "right" : "center";
      ctx.textBaseline = "bottom";
      ctx.fillText(caption, cx, padT - 2);
    }

    drawBurst(0.02, 0.92, "#64d2ff", "发射");

    if (c3.pulse) {
      var elapsed = Math.min(rt, (performance.now() - c3.pulse.startMs) / 1000);
      var curX = padL + ((0.02 + elapsed) / maxTimeSec) * plotW;
      ctx.strokeStyle = "rgba(255, 255, 255, 0.78)";
      ctx.lineWidth = 1.2;
      ctx.beginPath();
      ctx.moveTo(curX, padT);
      ctx.lineTo(curX, padT + plotH);
      ctx.stroke();
    }

    if (showEcho) {
      var echoPos = Math.min(0.95, 0.02 + rt);
      drawBurst(echoPos, 0.5, "#f5c26b", "回声 " + rt.toFixed(2) + "s");

      var x0 = padL + (0.02 / maxTimeSec) * plotW;
      var x1 = padL + (echoPos / maxTimeSec) * plotW;
      ctx.strokeStyle = "rgba(245, 194, 107, 0.42)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(x0, padT + plotH - 2);
      ctx.lineTo(x1, padT + plotH - 2);
      ctx.stroke();
    }
  }

  /* ==================== 04 船噪 ==================== */
  function isC4Solo() {
    return state.c4.soloToggle || state.c4.soloHold;
  }

  function syncC4Status() {
    var solo = isC4Solo();
    var pct = state.c4.shipPct;
    $("c4-ship-value").textContent = pct + "%";
    $("c4-solo-toggle").setAttribute("aria-pressed", String(state.c4.soloToggle));

    if (solo) {
      $("c4-live-desc").textContent = "已关闭船噪，仅播放鲸声。";
    } else if (pct === 0) {
      $("c4-live-desc").textContent = "当前无船噪，向右拖动滑杆加入船声。";
    } else {
      $("c4-live-desc").textContent = "当前叠加 " + pct + "% 船噪，点击「只听鲸声」对比。";
    }

    if (state.c4.playing) {
      audio.updateMixShipLevel(pct / 100, solo);
    }
    drawC4Mix();
  }

  function toggleC4Play() {
    if (state.c4.playing) {
      state.c4.offsetSec = audio.getPlaybackTime();
      stopAllChapters();
      drawC4Mix();
      return;
    }

    stopAllChapters();
    state.c4.playing = true;
    audio.playMix(state.c4.offsetSec, state.c4.shipPct / 100, isC4Solo());
    syncPlayButtons();
    syncC4Status();

    function tick() {
      if (!state.c4.playing || state.chapter !== 4) return;
      state.c4.offsetSec = audio.getPlaybackTime();
      $("c4-time-readout").textContent =
        state.c4.offsetSec.toFixed(2) + " / " + audio.getDuration().toFixed(2) + " s";
      drawC4Mix();
      state.c4.rafId = requestAnimationFrame(tick);
    }
    state.c4.rafId = requestAnimationFrame(tick);
  }

  function drawC4Mix() {
    var canvas = $("c4-mix-canvas");
    if (!canvas || $("panel-4").hidden) return;
    var info = prepareCanvas(canvas);
    var ctx = info.ctx;
    var w = info.w;
    var h = info.h;

    var padX = w < 480 ? 6 : 10;
    var topStart = 24;
    var gap = 30;
    var laneH = Math.floor((h - topStart - gap - 10) / 2);
    var botStart = topStart + laneH + gap;
    var plotW = w - padX * 2;

    var whale = audio.getSignal("whale");
    var ship = audio.getSignal("ship");
    var shipGain = isC4Solo() ? 0 : state.c4.shipPct / 100;

    var barPitch = w < 480 ? 4.2 : 4.8;
    var barW = w < 480 ? 2.1 : 2.3;
    var numBars = Math.max(48, Math.floor(plotW / barPitch));

    var whaleEnv = computeWaveformBars(whale, numBars);
    var mixMins = new Float32Array(numBars);
    var mixMaxs = new Float32Array(numBars);
    var step = whale.length / numBars;

    for (var b = 0; b < numBars; b++) {
      var st = Math.floor(b * step);
      var en = Math.min(whale.length, Math.floor((b + 1) * step));
      var mn = 0;
      var mx = 0;
      for (var i = st; i < en; i++) {
        var v = whale[i] + shipGain * ship[i];
        if (v < mn) mn = v;
        if (v > mx) mx = v;
      }
      mixMins[b] = mn;
      mixMaxs[b] = mx;
    }

    var dur = audio.getDuration();
    var cursorX = padX + (state.c4.offsetSec / dur) * plotW;

    function drawLane(y0, label, mins, maxs, activeColor, dimColor) {
      var midY = y0 + laneH / 2;

      ctx.font = "12px -apple-system, 'PingFang SC', 'Microsoft YaHei', sans-serif";
      ctx.fillStyle = "rgba(245, 245, 247, 0.84)";
      ctx.textAlign = "left";
      ctx.textBaseline = "bottom";
      ctx.fillText(label, padX, y0 - 5);

      ctx.strokeStyle = "rgba(255, 255, 255, 0.16)";
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padX, midY);
      ctx.lineTo(padX + plotW, midY);
      ctx.stroke();

      for (var col = 0; col < numBars; col++) {
        var x = padX + (col + 0.5) * (plotW / numBars) - barW / 2;
        var yTop = midY - (maxs[col] / WAVE_FULL_SCALE) * (laneH * 0.46);
        var yBot = midY - (mins[col] / WAVE_FULL_SCALE) * (laneH * 0.46);
        ctx.fillStyle = x + barW / 2 <= cursorX ? activeColor : dimColor;
        drawRoundedBar(ctx, x, yTop, yBot, barW);
      }
    }

    var topLabel = isC4Solo()
      ? "当前收听 · 仅鲸声"
      : "当前收听 · 鲸声 + 船噪 " + state.c4.shipPct + "%";

    drawLane(topStart, topLabel, mixMins, mixMaxs, "#64d2ff", "rgba(100, 210, 255, 0.42)");
    drawLane(botStart, "原始鲸声 · 保持不变", whaleEnv.mins, whaleEnv.maxs, "#f5c26b", "rgba(245, 194, 107, 0.42)");

    if (state.c4.playing || state.c4.offsetSec > 0.01) {
      ctx.strokeStyle = "rgba(255, 255, 255, 0.85)";
      ctx.lineWidth = 1.4;
      ctx.beginPath();
      ctx.moveTo(cursorX, topStart - 2);
      ctx.lineTo(cursorX, botStart + laneH + 2);
      ctx.stroke();
    }
  }

  function handleEndingChoice(optKey) {
    var result = ENDING_FEEDBACK[optKey];
    if (!result) return;

    var opts = document.querySelectorAll(".ending-opt");
    for (var i = 0; i < opts.length; i++) {
      var k = opts[i].getAttribute("data-ending-opt");
      opts[i].classList.remove("is-correct", "is-wrong");
      if (k === optKey) {
        opts[i].classList.add(result.ok ? "is-correct" : "is-wrong");
      }
    }

    var fb = $("c4-ending-feedback");
    fb.hidden = false;
    fb.className = "ending-feedback " + (result.ok ? "is-ok" : "is-err");
    fb.textContent = result.text;
  }

  /* ==================== 事件绑定与初始化 ==================== */
  function bindEvents() {
    var scrollScheduled = false;
    window.addEventListener("scroll", function () {
      if (scrollScheduled) return;
      scrollScheduled = true;
      requestAnimationFrame(function () {
        scrollScheduled = false;
        updateHeaderScroll();
      });
    }, { passive: true });

    // 返回封面
    function backToCover() {
      stopAllChapters();
      setMenuOpen(false);
      window.scrollTo({ top: 0, behavior: state.reducedMotion ? "auto" : "smooth" });
    }
    $("btn-back-cover").addEventListener("click", backToCover);
    $("btn-replay-journey").addEventListener("click", backToCover);

    // 封面主入口「开始聆听」：进入 01 并自动播放鲸声
    $("btn-start").addEventListener("click", function () {
      audio.ensureContext();
      if (state.c1.sound !== "whale") {
        selectC1Sound("whale");
      }
      switchChapter(1, true);
      startC1Play(0);
    });

    // 桌面导航与手机菜单内章节跳转
    var navTabs = document.querySelectorAll(".nav-tab, .menu-chapter-btn");
    for (var i = 0; i < navTabs.length; i++) {
      navTabs[i].addEventListener("click", function () {
        setMenuOpen(false);
        switchChapter(this.getAttribute("data-chapter"), true);
      });
    }

    var gotoBtns = document.querySelectorAll("[data-goto]");
    for (var j = 0; j < gotoBtns.length; j++) {
      gotoBtns[j].addEventListener("click", function () {
        switchChapter(this.getAttribute("data-goto"), true);
      });
    }

    // 静音与更多菜单
    $("btn-mute").addEventListener("click", function () {
      audio.setMuted(!audio.isMuted());
      syncGlobalToggles();
    });

    $("btn-menu").addEventListener("click", function (ev) {
      ev.stopPropagation();
      setMenuOpen(!state.menuOpen);
    });

    $("btn-motion").addEventListener("click", function () {
      state.reducedMotion = !state.reducedMotion;
      syncGlobalToggles();
      redrawActiveChapter();
    });

    $("menu-about-link").addEventListener("click", function () {
      setMenuOpen(false);
      var details = $("about-disclosure");
      if (details) details.open = true;
    });

    document.addEventListener("click", function (ev) {
      if (!state.menuOpen) return;
      var anchor = document.querySelector(".menu-anchor");
      if (anchor && !anchor.contains(ev.target)) {
        setMenuOpen(false);
      }
    });

    document.addEventListener("keydown", function (ev) {
      if (ev.key === "Escape" && state.menuOpen) {
        setMenuOpen(false);
        $("btn-menu").focus();
      }
    });

    // ---- 01 事件 ----
    var soundBtns = document.querySelectorAll("#panel-1 .seg-btn");
    for (var s = 0; s < soundBtns.length; s++) {
      soundBtns[s].addEventListener("click", function () {
        selectC1Sound(this.getAttribute("data-sound"));
      });
    }
    $("c1-play-btn").addEventListener("click", toggleC1Play);
    $("c1-replay-btn").addEventListener("click", function () {
      startC1Play(0);
    });

    // 点击 01 波形定位播放
    $("c1-wave-canvas").addEventListener("click", function (ev) {
      var rect = this.getBoundingClientRect();
      var padX = rect.width < 480 ? 6 : 10;
      var plotW = Math.max(1, rect.width - padX * 2);
      var frac = Math.min(1, Math.max(0, (ev.clientX - rect.left - padX) / plotW));
      var targetSec = frac * audio.getDuration();
      if (state.c1.playing) {
        startC1Play(targetSec);
      } else {
        state.c1.offsetSec = targetSec;
        $("c1-time-readout").textContent =
          targetSec.toFixed(2) + " / " + audio.getDuration().toFixed(2) + " s";
        drawC1Wave();
      }
    });

    // ---- 02 事件 ----
    $("c2-distance-slider").addEventListener("input", function () {
      state.c2.distance = Number(this.value);
      resetC2Race(true);
    });

    var distChips = document.querySelectorAll("#panel-2 [data-dist]");
    for (var d = 0; d < distChips.length; d++) {
      distChips[d].addEventListener("click", function () {
        var val = Number(this.getAttribute("data-dist"));
        state.c2.distance = val;
        $("c2-distance-slider").value = String(val);
        resetC2Race(true);
      });
    }

    var guessBtns = document.querySelectorAll("[data-race-guess]");
    for (var g = 0; g < guessBtns.length; g++) {
      guessBtns[g].addEventListener("click", function () {
        state.c2.guess = this.getAttribute("data-race-guess");
        for (var k = 0; k < guessBtns.length; k++) {
          guessBtns[k].classList.toggle("is-selected", guessBtns[k] === this);
        }
        $("c2-live-status").textContent = state.c2.guess === "water"
          ? "已猜水中先到，点「同时出发」验证。"
          : "已猜空气先到，点「同时出发」看看结果。";
      });
    }

    $("c2-start-btn").addEventListener("click", startC2Race);
    $("c2-reset-btn").addEventListener("click", function () {
      resetC2Race(false);
    });

    // ---- 03 事件 ----
    $("c3-ping-first-btn").addEventListener("click", pingFirstStation);
    $("c3-scan-btn").addEventListener("click", scanFullLine);
    $("c3-skip-btn").addEventListener("click", skipC3Animation);
    $("c3-reset-btn").addEventListener("click", resetC3Survey);

    var depthChoices = document.querySelectorAll("[data-depth-guess]");
    for (var q = 0; q < depthChoices.length; q++) {
      depthChoices[q].addEventListener("click", function () {
        answerC3Quiz(this.getAttribute("data-depth-guess"));
      });
    }

    $("c3-profile-canvas").addEventListener("click", function (ev) {
      var rect = this.getBoundingClientRect();
      var x = ev.clientX - rect.left;
      var y = ev.clientY - rect.top;
      var coords = state.c3.pointCoords;
      var bestIdx = -1;
      var bestDist = 26;
      for (var p = 0; p < coords.length; p++) {
        var dist = Math.hypot(x - coords[p].x, y - coords[p].y);
        if (dist < bestDist) {
          bestDist = dist;
          bestIdx = coords[p].index;
        }
      }
      if (bestIdx >= 0) {
        replayC3Station(bestIdx);
      }
    });

    // ---- 04 事件 ----
    $("c4-ship-slider").addEventListener("input", function () {
      state.c4.shipPct = Number(this.value);
      syncC4Status();
    });

    $("c4-play-btn").addEventListener("click", toggleC4Play);

    $("c4-solo-toggle").addEventListener("click", function () {
      state.c4.soloToggle = !state.c4.soloToggle;
      syncC4Status();
    });

    var holdBtn = $("c4-solo-hold");
    function setHold(active) {
      if (state.c4.soloHold === active) return;
      state.c4.soloHold = active;
      holdBtn.classList.toggle("is-selected", active);
      syncC4Status();
    }
    holdBtn.addEventListener("pointerdown", function (ev) {
      ev.preventDefault();
      setHold(true);
    });
    window.addEventListener("pointerup", function () {
      setHold(false);
    });
    holdBtn.addEventListener("pointercancel", function () {
      setHold(false);
    });
    holdBtn.addEventListener("keydown", function (ev) {
      if (ev.key === " " || ev.key === "Enter") {
        ev.preventDefault();
        setHold(true);
      }
    });
    holdBtn.addEventListener("keyup", function (ev) {
      if (ev.key === " " || ev.key === "Enter") {
        setHold(false);
      }
    });
    holdBtn.addEventListener("blur", function () {
      setHold(false);
    });

    var endingOpts = document.querySelectorAll(".ending-opt");
    for (var e = 0; e < endingOpts.length; e++) {
      endingOpts[e].addEventListener("click", function () {
        handleEndingChoice(this.getAttribute("data-ending-opt"));
      });
    }

    window.addEventListener("resize", function () {
      updateHeaderScroll();
      redrawActiveChapter();
    });
  }

  function init() {
    syncGlobalToggles();
    buildC3StationButtons();
    updateC2StaticText();
    syncC3Controls();
    syncC4Status();
    bindEvents();
    switchChapter(1, false);
    updateHeaderScroll();
    syncNavHighlight();
  }

  if (document.readyState === "loading") {
    document.addEventListener("DOMContentLoaded", init);
  } else {
    init();
  }
})();
