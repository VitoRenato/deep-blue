/* 《听见深蓝》离线 Web Audio 合成与统一音频调度引擎 */
(function () {
  "use strict";

  var SAMPLE_RATE = 44100;
  var TRACK_DURATION = 6.4;
  var DEFAULT_MASTER_GAIN = 0.42;

  function createPrng(seed) {
    var a = seed >>> 0;
    return function () {
      a |= 0;
      a = (a + 0x6d2b79f5) | 0;
      var t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function applyEdgeFade(samples, fadeSec) {
    var fadeN = Math.min(Math.floor(fadeSec * SAMPLE_RATE), Math.floor(samples.length / 4));
    for (var i = 0; i < fadeN; i++) {
      var w = 0.5 - 0.5 * Math.cos((Math.PI * i) / fadeN);
      samples[i] *= w;
      samples[samples.length - 1 - i] *= w;
    }
  }

  function normalizePeak(samples, targetPeak) {
    var peak = 0;
    for (var i = 0; i < samples.length; i++) {
      var v = Math.abs(samples[i]);
      if (v > peak) peak = v;
    }
    if (peak < 1e-6) return samples;
    var scale = targetPeak / peak;
    for (var j = 0; j < samples.length; j++) {
      samples[j] *= scale;
    }
    return samples;
  }

  /* 1. 鲸声：三段起伏长音 + 柔和泛音 + 极轻深海背景（程序合成示意） */
  function generateWhaleSignal() {
    var n = Math.floor(SAMPLE_RATE * TRACK_DURATION);
    var out = new Float32Array(n);
    var rand = createPrng(195301);

    var calls = [
      { start: 0.28, dur: 1.85, f0: 175, f1: 345, f2: 205, amp: 1.0 },
      { start: 2.48, dur: 1.62, f0: 148, f1: 245, f2: 158, amp: 0.86 },
      { start: 4.46, dur: 1.56, f0: 192, f1: 315, f2: 168, amp: 0.92 }
    ];

    for (var c = 0; c < calls.length; c++) {
      var call = calls[c];
      var iStart = Math.floor(call.start * SAMPLE_RATE);
      var iDur = Math.floor(call.dur * SAMPLE_RATE);
      var phase = 0;

      for (var k = 0; k < iDur; k++) {
        var idx = iStart + k;
        if (idx >= n) break;
        var u = k / iDur;
        // 平滑拱形音高轮廓：先扬后落
        var pitchEnv = Math.sin(Math.PI * Math.pow(u, 0.82));
        var freqBase = call.f0 + (call.f2 - call.f0) * u;
        var freq = freqBase + (call.f1 - freqBase) * pitchEnv;
        // 轻微自然颤音
        freq *= 1 + 0.012 * Math.sin(2 * Math.PI * 4.3 * (k / SAMPLE_RATE));

        phase += (2 * Math.PI * freq) / SAMPLE_RATE;

        // 柔和的起音和收尾包络
        var attack = Math.min(1, u / 0.14);
        var release = Math.min(1, (1 - u) / 0.22);
        var env = Math.sin((Math.PI * 0.5) * attack) * Math.sin((Math.PI * 0.5) * release);
        env *= 0.82 + 0.18 * Math.sin(Math.PI * u);

        var harmonic =
          1.0 * Math.sin(phase) +
          0.36 * Math.sin(2 * phase + 0.3) +
          0.14 * Math.sin(3 * phase + 0.7) +
          0.05 * Math.sin(4 * phase);

        out[idx] += call.amp * env * harmonic;
      }
    }

    // 极轻柔的低通海洋流动本底（不掩盖鲸声，增加自然听感）
    var lp = 0;
    for (var i = 0; i < n; i++) {
      var white = rand() * 2 - 1;
      lp = lp * 0.96 + white * 0.04;
      out[i] += lp * 0.03;
    }

    applyEdgeFade(out, 0.12);
    return normalizePeak(out, 0.40);
  }

  /* 2. 雨落海面：密集不规则短脉冲与微气泡衰减（程序合成示意） */
  function generateRainSignal() {
    var n = Math.floor(SAMPLE_RATE * TRACK_DURATION);
    var out = new Float32Array(n);
    var rand = createPrng(195302);

    // 约 1600 个随机分布的雨滴气泡短脉冲
    var dropCount = 1600;
    for (var d = 0; d < dropCount; d++) {
      var pos = Math.floor(rand() * (n - 900));
      var durSamples = Math.floor((0.004 + rand() * 0.014) * SAMPLE_RATE);
      var fStart = 950 + rand() * 2900;
      var amp = (0.14 + Math.pow(rand(), 2.2) * 0.86);
      var decay = 3.5 + rand() * 3.0;
      var phase = rand() * Math.PI * 2;

      for (var k = 0; k < durSamples; k++) {
        var idx = pos + k;
        if (idx >= n) break;
        var u = k / durSamples;
        // 真实水下气泡破裂带轻微向上频率微漂移
        var f = fStart * (1 + 0.16 * u);
        phase += (2 * Math.PI * f) / SAMPLE_RATE;
        var env = Math.exp(-decay * u) * Math.min(1, k / 18);
        out[idx] += amp * env * Math.sin(phase);
      }
    }

    // 轻微高频细雨丝本底（一阶高通白噪）
    var prev = 0;
    for (var i = 0; i < n; i++) {
      var w = rand() * 2 - 1;
      var hp = w - prev * 0.82;
      prev = w;
      out[i] += hp * 0.065;
    }

    applyEdgeFade(out, 0.10);
    return normalizePeak(out, 0.38);
  }

  /* 3. 船声：螺旋桨低频节律 + 带通宽带空化噪声（程序合成示意） */
  function generateShipSignal() {
    var n = Math.floor(SAMPLE_RATE * TRACK_DURATION);
    var out = new Float32Array(n);
    var rand = createPrng(195303);

    // 简单稳定的双阶低通与一阶高通，把噪声塑形到 140~1400 Hz 水下船噪主频带
    var lp1 = 0;
    var lp2 = 0;
    var hpPrev = 0;

    for (var i = 0; i < n; i++) {
      var t = i / SAMPLE_RATE;
      // 3.125 Hz 刚好在 6.4 s 内完成整数 20 个周期，保证无缝循环不跳拍
      var bladeMod = 0.56 + 0.44 * Math.sin(2 * Math.PI * 3.125 * t);
      var slowSwell = 0.88 + 0.12 * Math.sin(2 * Math.PI * (1 / TRACK_DURATION) * t);

      // 螺旋桨低频线谱（周期对齐 6.4 s）
      var f0 = 46.875; // 300 cycles / 6.4s
      var tonal =
        0.55 * Math.sin(2 * Math.PI * f0 * t) +
        0.38 * Math.sin(2 * Math.PI * (f0 * 2) * t + 0.4) +
        0.22 * Math.sin(2 * Math.PI * (f0 * 3) * t + 1.1) +
        0.12 * Math.sin(2 * Math.PI * (f0 * 4) * t + 1.9);

      var white = rand() * 2 - 1;
      lp1 += 0.19 * (white - lp1);
      lp2 += 0.19 * (lp1 - lp2);
      var bandNoise = lp2 - hpPrev * 0.92;
      hpPrev = lp2;

      out[i] = slowSwell * (bladeMod * tonal * 0.46 + (0.62 + 0.38 * bladeMod) * bandNoise * 1.65);
    }

    applyEdgeFade(out, 0.08);
    return normalizePeak(out, 0.46);
  }

  /* 预先算好三份真实采样数组，确保视觉波形与 Web Audio 100% 同源 */
  var SIGNALS = {
    whale: generateWhaleSignal(),
    rain: generateRainSignal(),
    ship: generateShipSignal()
  };

  function AudioEngine() {
    this.ctx = null;
    this.masterGain = null;
    this.compressor = null;
    this.buffers = {};
    this.muted = false;
    this.unlocked = false;

    this.sessionToken = 0;
    this.activeSources = [];
    this.activeTimers = [];

    // 当前连续播放状态（供 01 单轨与 04 混音查询播放指针）
    this.playback = {
      mode: null, // 'track' | 'mix' | null
      playing: false,
      startPerfMs: 0,
      offsetSec: 0,
      whaleGainNode: null,
      shipGainNode: null
    };
  }

  AudioEngine.prototype.getSignal = function (key) {
    return SIGNALS[key];
  };

  AudioEngine.prototype.getDuration = function () {
    return TRACK_DURATION;
  };

  AudioEngine.prototype.getSampleRate = function () {
    return SAMPLE_RATE;
  };

  AudioEngine.prototype.ensureContext = function () {
    if (!this.ctx) {
      var AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return null;
      this.ctx = new AudioCtx();

      this.masterGain = this.ctx.createGain();
      this.masterGain.gain.value = this.muted ? 0 : DEFAULT_MASTER_GAIN;

      this.compressor = this.ctx.createDynamicsCompressor();
      this.compressor.threshold.value = -12;
      this.compressor.knee.value = 18;
      this.compressor.ratio.value = 4;
      this.compressor.attack.value = 0.004;
      this.compressor.release.value = 0.12;

      this.masterGain.connect(this.compressor);
      this.compressor.connect(this.ctx.destination);

      // 将预生成的 Float32Array 装入 AudioBuffer
      var keys = ["whale", "rain", "ship"];
      for (var i = 0; i < keys.length; i++) {
        var k = keys[i];
        var arr = SIGNALS[k];
        var buf = this.ctx.createBuffer(1, arr.length, SAMPLE_RATE);
        buf.getChannelData(0).set(arr);
        this.buffers[k] = buf;
      }
    }

    if (this.ctx.state === "suspended") {
      this.ctx.resume().catch(function () {});
    }
    this.unlocked = true;
    return this.ctx;
  };

  AudioEngine.prototype.setMuted = function (muted) {
    this.muted = Boolean(muted);
    if (this.ctx && this.masterGain) {
      var now = this.ctx.currentTime;
      this.masterGain.gain.cancelScheduledValues(now);
      this.masterGain.gain.setTargetAtTime(this.muted ? 0 : DEFAULT_MASTER_GAIN, now, 0.015);
    }
  };

  AudioEngine.prototype.isMuted = function () {
    return this.muted;
  };

  AudioEngine.prototype.schedule = function (fn, delayMs) {
    var token = this.sessionToken;
    var self = this;
    var id = window.setTimeout(function () {
      if (self.sessionToken !== token) return;
      fn();
    }, delayMs);
    this.activeTimers.push(id);
    return id;
  };

  /* 彻底停掉一切旧音源与挂起回声定时器，确保零叠音 */
  AudioEngine.prototype.stopAll = function () {
    this.sessionToken += 1;

    for (var i = 0; i < this.activeTimers.length; i++) {
      window.clearTimeout(this.activeTimers[i]);
    }
    this.activeTimers = [];

    for (var j = 0; j < this.activeSources.length; j++) {
      var node = this.activeSources[j];
      try {
        node.stop();
      } catch (e) {
        // 节点已自然结束
      }
      try {
        node.disconnect();
      } catch (e2) {}
    }
    this.activeSources = [];

    this.playback.playing = false;
    this.playback.mode = null;
    this.playback.whaleGainNode = null;
    this.playback.shipGainNode = null;
  };

  AudioEngine.prototype.getPlaybackTime = function () {
    if (!this.playback.playing) {
      return this.playback.offsetSec % TRACK_DURATION;
    }
    var elapsed = (performance.now() - this.playback.startPerfMs) / 1000;
    return (this.playback.offsetSec + elapsed) % TRACK_DURATION;
  };

  /* 01 段：播放单种示例声音（无缝循环，不叠音） */
  AudioEngine.prototype.playTrack = function (soundKey, offsetSec) {
    this.stopAll();
    var startOffset = ((offsetSec || 0) % TRACK_DURATION + TRACK_DURATION) % TRACK_DURATION;
    var ctx = this.ensureContext();

    this.playback.mode = "track";
    this.playback.playing = true;
    this.playback.offsetSec = startOffset;
    this.playback.startPerfMs = performance.now();

    if (!ctx || !this.buffers[soundKey]) return;

    var src = ctx.createBufferSource();
    src.buffer = this.buffers[soundKey];
    src.loop = true;

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.001, ctx.currentTime);
    gain.gain.linearRampToValueAtTime(1.0, ctx.currentTime + 0.025);

    src.connect(gain);
    gain.connect(this.masterGain);
    src.start(ctx.currentTime, startOffset);

    this.activeSources.push(src);
  };

  /* 04 段：鲸声与船噪双轨同步循环，切换「只听鲸声」时播放位置完全连续 */
  AudioEngine.prototype.playMix = function (offsetSec, shipRatio, soloWhale) {
    this.stopAll();
    var startOffset = ((offsetSec || 0) % TRACK_DURATION + TRACK_DURATION) % TRACK_DURATION;
    var ctx = this.ensureContext();

    this.playback.mode = "mix";
    this.playback.playing = true;
    this.playback.offsetSec = startOffset;
    this.playback.startPerfMs = performance.now();

    if (!ctx || !this.buffers.whale || !this.buffers.ship) return;

    var now = ctx.currentTime;

    var whaleSrc = ctx.createBufferSource();
    whaleSrc.buffer = this.buffers.whale;
    whaleSrc.loop = true;

    var shipSrc = ctx.createBufferSource();
    shipSrc.buffer = this.buffers.ship;
    shipSrc.loop = true;

    var whaleGain = ctx.createGain();
    whaleGain.gain.setValueAtTime(0.001, now);
    whaleGain.gain.linearRampToValueAtTime(1.0, now + 0.025);

    var shipGain = ctx.createGain();
    var targetShip = soloWhale ? 0 : shipRatio;
    shipGain.gain.setValueAtTime(targetShip, now);

    whaleSrc.connect(whaleGain);
    whaleGain.connect(this.masterGain);

    shipSrc.connect(shipGain);
    shipGain.connect(this.masterGain);

    // 双轨同刻同偏置起播，严格锁定相位
    whaleSrc.start(now, startOffset);
    shipSrc.start(now, startOffset);

    this.activeSources.push(whaleSrc, shipSrc);
    this.playback.whaleGainNode = whaleGain;
    this.playback.shipGainNode = shipGain;
  };

  AudioEngine.prototype.updateMixShipLevel = function (shipRatio, soloWhale) {
    if (!this.ctx || !this.playback.shipGainNode) return;
    var now = this.ctx.currentTime;
    var target = soloWhale ? 0 : shipRatio;
    this.playback.shipGainNode.gain.cancelScheduledValues(now);
    this.playback.shipGainNode.gain.setTargetAtTime(target, now, 0.015);
  };

  /* 内部短音合成器（用于 02 到达提示音与 03 声呐脉冲/回声） */
  AudioEngine.prototype._playTone = function (freq, durationSec, peakGain, secondFreq) {
    var ctx = this.ensureContext();
    if (!ctx) return;
    var now = ctx.currentTime;

    var osc = ctx.createOscillator();
    osc.type = "sine";
    osc.frequency.setValueAtTime(freq, now);

    var gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.linearRampToValueAtTime(peakGain, now + 0.005);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);

    osc.connect(gain);
    gain.connect(this.masterGain);
    osc.start(now);
    osc.stop(now + durationSec + 0.02);
    this.activeSources.push(osc);

    if (secondFreq) {
      var osc2 = ctx.createOscillator();
      osc2.type = "sine";
      osc2.frequency.setValueAtTime(secondFreq, now);
      var gain2 = ctx.createGain();
      gain2.gain.setValueAtTime(0.0001, now);
      gain2.gain.linearRampToValueAtTime(peakGain * 0.25, now + 0.005);
      gain2.gain.exponentialRampToValueAtTime(0.0001, now + durationSec * 0.75);
      osc2.connect(gain2);
      gain2.connect(this.masterGain);
      osc2.start(now);
      osc2.stop(now + durationSec + 0.02);
      this.activeSources.push(osc2);
    }
  };

  AudioEngine.prototype.playRaceSound = function (kind) {
    if (kind === "start") {
      this._playTone(540, 0.04, 0.14);
    } else if (kind === "water") {
      // 水中先到：清亮水滴感双音
      this._playTone(1240, 0.11, 0.34, 1860);
    } else if (kind === "air") {
      // 空气后到：温润低一些的短音
      this._playTone(620, 0.13, 0.32, 930);
    }
  };

  /* 03 段：发射短脉冲 + 精确延迟后的较轻回声 */
  AudioEngine.prototype.playSonarPing = function (depthMeters) {
    this._playTone(1680, 0.055, 0.38, 2520);
  };

  AudioEngine.prototype.playSonarEcho = function (depthMeters) {
    // 较轻但清晰可辨，深度越大略轻一点（下限 0.13 保证 615 m 依然听得清）
    var atten = Math.max(0.13, 0.22 - (depthMeters - 300) * 0.00024);
    this._playTone(1580, 0.075, atten);
  };

  window.DeepBlueAudio = new AudioEngine();
})();
