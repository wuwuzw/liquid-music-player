/* ===== 音效引擎（10 段图形均衡器 + 预设 + 环绕 + 响度均衡）=====
 *
 * 音频链路：
 *   <audio> → MediaElementSource
 *     → 前级增益(pre)
 *     → 10 × peaking 滤波器（31Hz ~ 16kHz，每段 1 倍频程）
 *     → M/S 立体声矩阵（环绕声宽度）
 *     → 响度均衡(DynamicsCompressor，可关，关闭时 ratio=1 完全透明)
 *     → 软削波限幅(WaveShaper，0.97 以下严格线性，零延迟)
 *     → 主增益 → Analyser → 扬声器
 *
 * 关闭音效时：MediaElementSource 直连 Analyser，链路全部旁通（零染色）。
 * 频谱可视化复用本模块的 Analyser，避免对同一 media element 重复创建 source。
 */
(function () {
  'use strict';

  const audio = document.getElementById('audioPlayer');
  if (!audio) return;

  const FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  const BAND_Q = 1.1;          // 约 1 个倍频程带宽
  const MAX_DB = 12;           // 单段增益上下限
  const STORE_KEY = 'liquidMusicEq';

  const PRESETS = [
    { key: 'flat', label: '原声', desc: '不加修饰', gains: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
    { key: 'pop', label: '流行', desc: '人声靠前', gains: [-1, 0, 1.5, 3, 3.5, 2, 1, 0.5, 1.5, 1.5] },
    { key: 'vocal', label: '人声', desc: '突出中频', gains: [-3, -2, -1, 0.5, 3, 4, 3, 1.5, 0, -1] },
    { key: 'rock', label: '摇滚', desc: 'V 型曲线', gains: [4.5, 3.5, 1.5, -1, -2, -0.5, 1.5, 3, 4, 3.5] },
    { key: 'electronic', label: '电子', desc: '低频冲击', gains: [5.5, 4.5, 2, 0, -1.5, -0.5, 1, 2.5, 4.5, 5] },
    { key: 'bass', label: '重低音', desc: '轰头感', gains: [8, 7, 5, 2.5, 0, -1, -1.5, -0.5, 0.5, 1] },
    { key: 'classical', label: '古典', desc: '通透平直', gains: [1.5, 1, 0.5, 0, 0, 0, 0.5, 1.5, 2, 2.5] },
    { key: 'jazz', label: '爵士', desc: '温暖松弛', gains: [2.5, 2, 0.5, 1.5, -1, -1, 0, 1, 1.5, 2] },
    { key: 'night', label: '深夜', desc: '压低两端', gains: [-3, -2.5, -1, 0.5, 1.5, 1.5, 0, -1.5, -3, -4] }
  ];
  const PRESET_MAP = {};
  PRESETS.forEach(p => { PRESET_MAP[p.key] = p; });

  /* ---------- 状态 ---------- */
  const state = {
    enabled: true,
    preset: 'flat',
    gains: FREQS.map(() => 0),
    preamp: 0,        // dB, -12 ~ +12
    surround: 0,      // 0 ~ 100 %
    loudness: false
  };

  function loadState() {
    try {
      const raw = localStorage.getItem(STORE_KEY);
      if (!raw) return;
      const s = JSON.parse(raw);
      if (!s || typeof s !== 'object') return;
      if (typeof s.enabled === 'boolean') state.enabled = s.enabled;
      if (Array.isArray(s.gains) && s.gains.length === FREQS.length) {
        state.gains = s.gains.map(v => clampDb(Number(v) || 0));
      }
      if (typeof s.preamp === 'number') state.preamp = clamp(Number(s.preamp), -12, 12);
      if (typeof s.surround === 'number') state.surround = clamp(Number(s.surround), 0, 100);
      if (typeof s.loudness === 'boolean') state.loudness = s.loudness;
      if (typeof s.preset === 'string') state.preset = s.preset;
    } catch (e) {
      console.warn('[AudioFX] 读取音效设置失败:', e);
    }
  }

  let saveTimer = null;
  function saveState() {
    clearTimeout(saveTimer);
    saveTimer = setTimeout(() => {
      try { localStorage.setItem(STORE_KEY, JSON.stringify(state)); } catch (e) { /* 忽略 */ }
    }, 260);
  }

  function clamp(v, a, b) { return Math.min(b, Math.max(a, v)); }
  function clampDb(v) { return clamp(v, -MAX_DB, MAX_DB); }
  function dbToGain(db) { return Math.pow(10, db / 20); }

  /* 软削波曲线：|x| <= T 时严格线性（不染色），超出后平滑压向 1.0 */
  function buildSoftClipCurve(size, T) {
    const curve = new Float32Array(size);
    const k = Math.tanh(2.2);
    for (let i = 0; i < size; i++) {
      const x = (i / (size - 1)) * 2 - 1;
      const ax = Math.abs(x);
      let y;
      if (ax <= T) y = ax;
      else y = T + (1 - T) * (Math.tanh(((ax - T) / (1 - T)) * 2.2) / k);
      curve[i] = Math.sign(x) * Math.min(1, y);
    }
    return curve;
  }

  /* ---------- Web Audio 图 ---------- */
  let ctx = null;
  let source = null;
  let analyser = null;
  let N = null;          // 节点集合
  let built = false;
  let failure = null;

  function build() {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) throw new Error('当前内核不支持 Web Audio API');

    ctx = new AC({ latencyHint: 'playback' });
    source = ctx.createMediaElementSource(audio);

    // 前级：强制双声道，保证单声道文件也能走立体声矩阵
    const pre = ctx.createGain();
    pre.channelCount = 2;
    pre.channelCountMode = 'explicit';
    pre.channelInterpretation = 'speakers';

    // 10 段 peaking
    const bands = FREQS.map((f) => {
      const b = ctx.createBiquadFilter();
      b.type = 'peaking';
      b.frequency.value = f;
      b.Q.value = BAND_Q;
      b.gain.value = 0;
      return b;
    });

    // M/S 立体声矩阵：mid=(L+R)/2, side=L-R
    //   L' = mid + w·side ，R' = mid − w·side ；w=0.5 时与原信号完全等价
    const splitter = ctx.createChannelSplitter(2);
    const gMidL = ctx.createGain(); gMidL.gain.value = 0.5;
    const gMidR = ctx.createGain(); gMidR.gain.value = 0.5;
    const gSideL = ctx.createGain(); gSideL.gain.value = 1;
    const gSideR = ctx.createGain(); gSideR.gain.value = -1;
    const mid = ctx.createGain();
    const side = ctx.createGain();
    const outL = ctx.createGain();
    const outR = ctx.createGain();
    const sideToL = ctx.createGain(); sideToL.gain.value = 0.5;
    const sideToR = ctx.createGain(); sideToR.gain.value = -0.5;
    const merger = ctx.createChannelMerger(2);

    // 响度均衡（可旁通，ratio=1 时完全透明）
    const loud = ctx.createDynamicsCompressor();
    loud.threshold.value = 0;
    loud.knee.value = 0;
    loud.ratio.value = 1;
    loud.attack.value = 0.02;
    loud.release.value = 0.35;
    const makeup = ctx.createGain();

    // 软削波限幅：WaveShaper 线性区完全透明（实测稳态增益 1.00000、零延迟）
    // 实测 DynamicsCompressor 做限幅会把整体电平抬高 0.85dB，故不用它
    const limiter = ctx.createWaveShaper();
    limiter.curve = buildSoftClipCurve(8192, 0.97);
    limiter.oversample = 'none';

    const master = ctx.createGain();

    analyser = ctx.createAnalyser();
    analyser.fftSize = 512;
    analyser.smoothingTimeConstant = 0.82;

    /* 连线 */
    source.connect(pre);
    let prev = pre;
    bands.forEach((b) => { prev.connect(b); prev = b; });
    prev.connect(splitter);

    splitter.connect(gMidL, 0); gMidL.connect(mid);
    splitter.connect(gMidR, 1); gMidR.connect(mid);
    splitter.connect(gSideL, 0); gSideL.connect(side);
    splitter.connect(gSideR, 1); gSideR.connect(side);

    mid.connect(outL);
    mid.connect(outR);
    side.connect(sideToL); sideToL.connect(outL);
    side.connect(sideToR); sideToR.connect(outR);

    outL.connect(merger, 0, 0);
    outR.connect(merger, 0, 1);

    merger.connect(loud);
    loud.connect(makeup);
    makeup.connect(limiter);
    limiter.connect(master);
    master.connect(analyser);
    analyser.connect(ctx.destination);

    N = {
      pre, bands, splitter, mid, side, outL, outR, sideToL, sideToR, merger,
      loud, makeup, limiter, master
    };
    built = true;
  }

  function route() {
    if (!source) return;
    try { source.disconnect(); } catch (e) { /* 无连接时忽略 */ }
    if (state.enabled) source.connect(N.pre);
    else source.connect(analyser);
  }

  function applyAll(smooth) {
    if (!built || !N) return;
    const t = ctx.currentTime;
    const set = (param, v) => {
      if (!smooth) { try { param.value = v; } catch (e) { } return; }
      try { param.setTargetAtTime(v, t, 0.02); } catch (e) { param.value = v; }
    };

    state.gains.forEach((g, i) => set(N.bands[i].gain, g));
    set(N.pre.gain, dbToGain(state.preamp));

    const w = 0.5 + (state.surround / 100) * 0.5;
    set(N.sideToL.gain, w);
    set(N.sideToR.gain, -w);

    const on = state.loudness;
    set(N.loud.threshold, on ? -24 : 0);
    set(N.loud.ratio, on ? 3.2 : 1);
    set(N.loud.knee, on ? 12 : 0);
    set(N.makeup.gain, on ? 1.7 : 1);
  }

  function ensure(force) {
    if (built) { resume(); return true; }
    if (failure) return false;
    try {
      build();
      applyAll(false);
      route();
      resume();
      return true;
    } catch (e) {
      failure = e;
      console.error('[AudioFX] 初始化失败:', e);
      return false;
    }
  }

  function resume() {
    if (ctx && ctx.state === 'suspended') {
      ctx.resume().catch(() => { });
    }
  }

  /* 防止 AudioContext 被系统挂起后静音（注意：不要在 play 事件里创建音频图，
     自动恢复播放时没有用户交互，创建出的 context 会被挂起反而静音） */
  audio.addEventListener('play', () => { if (ctx) resume(); });
  document.addEventListener('pointerdown', () => { if (ctx) resume(); }, true);
  setInterval(() => {
    if (ctx && ctx.state !== 'running' && !audio.paused) resume();
  }, 1500);

  /* ---------- 对外接口（供频谱与界面调用）---------- */
  const api = {
    FREQS,
    PRESETS,
    MAX_DB,
    ensure,
    resume,
    getContext: () => ctx,
    getAnalyser: () => (ensure() ? analyser : null),
    isReady: () => built,
    getState: () => JSON.parse(JSON.stringify(state)),
    getPreset: () => state.preset,

    setEnabled(on) {
      state.enabled = !!on;
      if (ensure()) { applyAll(true); route(); }
      saveState();
      emit();
    },

    applyPreset(key) {
      const p = PRESET_MAP[key];
      if (!p) return;
      state.preset = key;
      state.gains = p.gains.slice();
      if (ensure()) applyAll(true);
      saveState();
      emit(true);
    },

    setBand(i, db) {
      if (i < 0 || i >= FREQS.length) return;
      state.gains[i] = clampDb(Math.round(Number(db) * 2) / 2);
      state.preset = 'custom';
      if (ensure()) applyAll(true);
      saveState();
      emit(true);
    },

    setPreamp(db) {
      state.preamp = clamp(Number(db) || 0, -12, 12);
      if (ensure()) applyAll(true);
      saveState();
      emit();
    },

    setSurround(pct) {
      state.surround = clamp(Number(pct) || 0, 0, 100);
      if (ensure()) applyAll(true);
      saveState();
      emit();
    },

    setLoudness(on) {
      state.loudness = !!on;
      if (ensure()) applyAll(true);
      saveState();
      emit();
    },

    reset() {
      state.preset = 'flat';
      state.gains = FREQS.map(() => 0);
      state.preamp = 0;
      state.surround = 0;
      state.loudness = false;
      if (ensure()) applyAll(true);
      saveState();
      emit(true);
    },

    /* 诊断用：读取实时音频节点上的实际参数（验证设置是否真的落到链路上） */
    debugNodes() {
      if (!built || !N) return null;
      return {
        bandGains: N.bands.map(b => Math.round(b.gain.value * 100) / 100),
        bandFreqs: N.bands.map(b => b.frequency.value),
        preampGain: Math.round(N.pre.gain.value * 1000) / 1000,
        sideToL: Math.round(N.sideToL.gain.value * 100) / 100,
        loudRatio: N.loud.ratio.value,
        ctxState: ctx.state,
        sampleRate: ctx.sampleRate
      };
    }
  };

  function emit(structural) {
    // structural=true 表示预设/增益变化，需要重画曲线
    window.dispatchEvent(new CustomEvent('audiofx:change', { detail: { state: api.getState(), structural: !!structural } }));
  }

  window.audioGraph = api;
  loadState();

  /* ================= 界面 ================= */
  let panel = null;
  let elsUI = null;
  let curveCanvas = null;
  let respFilters = null;
  let respCtx = null;

  const ICON_SLIDERS = '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"><path d="M5 4v6M5 14v6M12 4v10M12 18v2M19 4v2M19 10v10"/><circle cx="5" cy="12" r="2"/><circle cx="12" cy="16" r="2"/><circle cx="19" cy="8" r="2"/></svg>';
  const ICON_CLOSE = '<svg width="16" height="16" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';

  function fmtDb(v) {
    const n = Math.round(v * 10) / 10;
    return (n > 0 ? '+' : '') + n;
  }

  function buildPanel() {
    if (panel) return;

    panel = document.createElement('div');
    panel.className = 'fx-panel glass-panel';
    panel.id = 'fxPanel';
    panel.innerHTML = `
      <div class="fx-head">
        <div class="fx-title-wrap">
          <span class="fx-title">音效</span>
          <span class="fx-sub" id="fxSub">10 段均衡器</span>
        </div>
        <div class="fx-head-actions">
          <button class="fx-mini-btn" id="fxReset">重置</button>
          <label class="fx-switch" title="音效总开关">
            <input type="checkbox" id="fxEnabled">
            <span class="fx-switch-track"><span class="fx-switch-dot"></span></span>
          </label>
          <button class="fx-icon-btn" id="fxClose" title="关闭">${ICON_CLOSE}</button>
        </div>
      </div>

      <div class="fx-body">
        <div class="fx-presets" id="fxPresets"></div>
        <div class="fx-main">
          <canvas class="fx-curve" id="fxCurve"></canvas>
          <div class="fx-bands" id="fxBands"></div>
        </div>
      </div>

      <div class="fx-foot">
        <div class="fx-knob">
          <span class="fx-knob-label">前级</span>
          <input type="range" class="fx-range" id="fxPreamp" min="-12" max="12" step="0.5" value="0">
          <span class="fx-knob-val" id="fxPreampVal">0 dB</span>
        </div>
        <div class="fx-knob">
          <span class="fx-knob-label">环绕</span>
          <input type="range" class="fx-range" id="fxSurround" min="0" max="100" step="1" value="0">
          <span class="fx-knob-val" id="fxSurroundVal">0%</span>
        </div>
        <label class="fx-check" title="自动压缩动态，弱音变清楚（适合小声听）">
          <input type="checkbox" id="fxLoudness">
          <span class="fx-check-box"></span>
          <span>响度均衡</span>
        </label>
      </div>
    `;
    document.body.appendChild(panel);

    curveCanvas = panel.querySelector('#fxCurve');

    // 预设按钮
    const presetWrap = panel.querySelector('#fxPresets');
    PRESETS.forEach(p => {
      const b = document.createElement('button');
      b.className = 'fx-preset';
      b.dataset.key = p.key;
      b.innerHTML = `<span class="fx-preset-label">${p.label}</span><span class="fx-preset-desc">${p.desc}</span>`;
      b.onclick = () => { api.applyPreset(p.key); };
      presetWrap.appendChild(b);
    });

    // 频段滑块
    const bandsWrap = panel.querySelector('#fxBands');
    FREQS.forEach((f, i) => {
      const band = document.createElement('div');
      band.className = 'fx-band';
      band.dataset.i = String(i);
      band.innerHTML = `
        <div class="fx-band-val" data-v="${i}">0</div>
        <div class="fx-band-track" data-i="${i}" role="slider" tabindex="0"
             aria-label="${f}Hz" aria-valuemin="-12" aria-valuemax="12" aria-valuenow="0">
          <div class="fx-band-zero"></div>
          <div class="fx-band-fill"></div>
          <div class="fx-band-thumb"></div>
        </div>
        <div class="fx-band-label">${f >= 1000 ? (f / 1000) + 'k' : f}</div>
      `;
      bandsWrap.appendChild(band);
      setupBandDrag(band, i);
    });

    // 横向滑块与开关
    const preamp = panel.querySelector('#fxPreamp');
    preamp.oninput = () => api.setPreamp(Number(preamp.value));
    const surround = panel.querySelector('#fxSurround');
    surround.oninput = () => api.setSurround(Number(surround.value));

    panel.querySelector('#fxEnabled').onchange = (e) => api.setEnabled(e.target.checked);
    panel.querySelector('#fxLoudness').onchange = (e) => api.setLoudness(e.target.checked);
    panel.querySelector('#fxReset').onclick = () => api.reset();
    panel.querySelector('#fxClose').onclick = closePanel;

    // 点击面板外部关闭
    document.addEventListener('pointerdown', (ev) => {
      if (!panel.classList.contains('show')) return;
      if (panel.contains(ev.target)) return;
      if (ev.target.closest && ev.target.closest('#btnSoundFx')) return;
      closePanel();
    }, true);

    // Esc 关闭（全局 Esc 只处理向导与右键菜单，这里补上；向导优先）
    document.addEventListener('keydown', (ev) => {
      if (ev.key !== 'Escape' || !panel.classList.contains('show')) return;
      if (document.querySelector('.cover-search-overlay.show')) return;
      ev.stopPropagation();
      closePanel();
    }, true);

    window.addEventListener('resize', () => {
      if (panel.classList.contains('show')) { positionPanel(); drawCurve(); }
    });

    window.addEventListener('audiofx:change', (ev) => {
      syncUI(ev.detail && ev.detail.structural);
    });

    syncUI(true);
  }

  /* 竖向滑块拖动 / 键盘 */
  function setupBandDrag(bandEl, i) {
    const track = bandEl.querySelector('.fx-band-track');
    let dragging = false;

    const valueFromEvent = (clientY) => {
      const r = track.getBoundingClientRect();
      const pct = 1 - (clientY - r.top) / r.height;      // 0 底部 → 1 顶部
      const raw = (pct - 0.5) * 2 * MAX_DB;              // -12 ~ +12
      return clampDb(Math.round(raw * 2) / 2);
    };

    const onDown = (ev) => {
      ev.preventDefault();
      dragging = true;
      try { track.setPointerCapture(ev.pointerId); } catch (e) { }
      api.setBand(i, valueFromEvent(ev.clientY));
    };
    const onMove = (ev) => {
      if (!dragging) return;
      ev.preventDefault();
      api.setBand(i, valueFromEvent(ev.clientY));
    };
    const onUp = (ev) => {
      dragging = false;
      try { track.releasePointerCapture(ev.pointerId); } catch (e) { }
    };

    track.addEventListener('pointerdown', onDown);
    track.addEventListener('pointermove', onMove);
    track.addEventListener('pointerup', onUp);
    track.addEventListener('pointercancel', onUp);

    // 双击归零
    track.addEventListener('dblclick', (ev) => { ev.preventDefault(); api.setBand(i, 0); });

    // 键盘微调
    track.addEventListener('keydown', (ev) => {
      const cur = state.gains[i];
      let next = null;
      if (ev.key === 'ArrowUp') next = cur + 0.5;
      else if (ev.key === 'ArrowDown') next = cur - 0.5;
      else if (ev.key === 'Home') next = MAX_DB;
      else if (ev.key === 'End') next = -MAX_DB;
      else if (ev.key === '0') next = 0;
      if (next !== null) {
        ev.preventDefault();
        ev.stopPropagation();   // 避免触发全局的音量/进度快捷键
        api.setBand(i, next);
      }
    });
  }

  /* 界面同步 */
  function syncUI(structural) {
    if (!panel) return;
    const s = api.getState();

    panel.classList.toggle('fx-off', !s.enabled);
    panel.querySelector('#fxEnabled').checked = s.enabled;

    panel.querySelectorAll('.fx-preset').forEach(b => {
      b.classList.toggle('active', s.preset === b.dataset.key);
    });

    FREQS.forEach((f, i) => {
      const band = panel.querySelector(`.fx-band[data-i="${i}"]`);
      if (!band) return;
      const v = s.gains[i];
      const pct = clamp(v / MAX_DB, -1, 1);          // -1 ~ 1
      const valEl = band.querySelector('.fx-band-val');
      valEl.textContent = v === 0 ? '0' : fmtDb(v);
      valEl.classList.toggle('pos', v > 0);
      valEl.classList.toggle('neg', v < 0);

      const fill = band.querySelector('.fx-band-fill');
      const half = Math.abs(pct) * 50;              // 相对轨道高度的百分比
      fill.style.height = half + '%';
      fill.style.bottom = pct >= 0 ? '50%' : (50 - half) + '%';
      fill.classList.toggle('pos', v > 0);

      const thumb = band.querySelector('.fx-band-thumb');
      thumb.style.bottom = (50 + pct * 50) + '%';

      const track = band.querySelector('.fx-band-track');
      track.setAttribute('aria-valuenow', String(v));
    });

    const preamp = panel.querySelector('#fxPreamp');
    if (document.activeElement !== preamp) preamp.value = String(s.preamp);
    panel.querySelector('#fxPreampVal').textContent = (s.preamp > 0 ? '+' : '') + s.preamp + ' dB';

    const surround = panel.querySelector('#fxSurround');
    if (document.activeElement !== surround) surround.value = String(s.surround);
    panel.querySelector('#fxSurroundVal').textContent = Math.round(s.surround) + '%';

    panel.querySelector('#fxLoudness').checked = s.loudness;

    const sub = panel.querySelector('#fxSub');
    const preset = PRESETS.find(p => p.key === s.preset);
    sub.textContent = s.enabled
      ? (preset ? '预设 · ' + preset.label : '自定义曲线')
      : '已关闭';

    const btn = document.getElementById('btnSoundFx');
    if (btn) {
      const custom = s.preset !== 'flat' || s.preamp !== 0 || s.surround !== 0 || s.loudness;
      btn.classList.toggle('active', s.enabled && custom);
    }

    if (structural !== false) drawCurve();
  }

  /* 频响曲线 */
  function getRespFilters() {
    if (respFilters) return respFilters;
    const AC = window.OfflineAudioContext || window.webkitOfflineAudioContext;
    if (!AC) return null;
    try {
      respCtx = new AC(1, 128, 48000);
      respFilters = FREQS.map((f) => {
        const b = respCtx.createBiquadFilter();
        b.type = 'peaking';
        b.frequency.value = f;
        b.Q.value = BAND_Q;
        b.gain.value = 0;
        return b;
      });
    } catch (e) {
      respFilters = null;
    }
    return respFilters;
  }

  function drawCurve() {
    if (!panel || !curveCanvas) return;
    const filters = getRespFilters();
    const cssW = Math.max(80, Math.round(curveCanvas.clientWidth || 320));
    const cssH = Math.max(24, Math.round(curveCanvas.clientHeight || 62));
    const dpr = window.devicePixelRatio || 1;
    if (curveCanvas.width !== Math.round(cssW * dpr) || curveCanvas.height !== Math.round(cssH * dpr)) {
      curveCanvas.width = Math.round(cssW * dpr);
      curveCanvas.height = Math.round(cssH * dpr);
    }
    const c = curveCanvas.getContext('2d');
    c.setTransform(dpr, 0, 0, dpr, 0, 0);
    c.clearRect(0, 0, cssW, cssH);

    const isLight = document.body.classList.contains('light-theme');
    const accent = isLight ? '#3a8bff' : '#6ba6ff';
    const accent2 = isLight ? '#7c5cff' : '#b08cff';
    const zeroY = cssH / 2;
    const range = 12;  // ±12 dB 显示范围（与滑块量程一致）

    // 中线 + 网格
    c.strokeStyle = isLight ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.10)';
    c.lineWidth = 1;
    c.beginPath(); c.moveTo(0, zeroY + 0.5); c.lineTo(cssW, zeroY + 0.5); c.stroke();
    c.strokeStyle = isLight ? 'rgba(0,0,0,0.05)' : 'rgba(255,255,255,0.05)';
    [0.25, 0.75].forEach(p => {
      c.beginPath(); c.moveTo(0, cssH * p + 0.5); c.lineTo(cssW, cssH * p + 0.5); c.stroke();
    });

    if (!filters) return;

    const s = api.getState();
    const POINTS = 140;
    const fMin = 20, fMax = 20000;
    const freqs = new Float32Array(POINTS);
    for (let i = 0; i < POINTS; i++) freqs[i] = fMin * Math.pow(fMax / fMin, i / (POINTS - 1));

    const total = new Float32Array(POINTS).fill(1);
    const mag = new Float32Array(POINTS);
    const phase = new Float32Array(POINTS);
    filters.forEach((b, i) => {
      b.gain.value = s.gains[i];
      b.getFrequencyResponse(freqs, mag, phase);
      for (let j = 0; j < POINTS; j++) total[j] *= mag[j];
    });

    const preampGain = dbToGain(s.preamp);
    const pts = [];
    for (let j = 0; j < POINTS; j++) {
      const db = 20 * Math.log10(Math.max(1e-4, total[j] * preampGain));
      const y = zeroY - (db / range) * (cssH / 2);
      pts.push([(j / (POINTS - 1)) * cssW, clamp(y, -2, cssH + 2)]);
    }

    // 填充
    const grad = c.createLinearGradient(0, 0, 0, cssH);
    grad.addColorStop(0, isLight ? 'rgba(58,139,255,0.42)' : 'rgba(107,166,255,0.40)');
    grad.addColorStop(0.5, isLight ? 'rgba(58,139,255,0.14)' : 'rgba(107,166,255,0.12)');
    grad.addColorStop(1, isLight ? 'rgba(124,92,255,0.42)' : 'rgba(176,140,255,0.40)');
    c.beginPath();
    c.moveTo(0, zeroY);
    pts.forEach(p => c.lineTo(p[0], p[1]));
    c.lineTo(cssW, zeroY);
    c.closePath();
    c.fillStyle = grad;
    c.fill();

    // 曲线
    const lineGrad = c.createLinearGradient(0, 0, cssW, 0);
    lineGrad.addColorStop(0, accent);
    lineGrad.addColorStop(1, accent2);
    c.save();
    c.shadowColor = isLight ? 'rgba(58,139,255,0.55)' : 'rgba(107,166,255,0.65)';
    c.shadowBlur = 8;
    c.strokeStyle = lineGrad;
    c.lineWidth = 2;
    c.lineJoin = 'round';
    c.beginPath();
    pts.forEach((p, i) => { i === 0 ? c.moveTo(p[0], p[1]) : c.lineTo(p[0], p[1]); });
    c.stroke();
    c.restore();

    // 频段位置刻度点
    c.fillStyle = isLight ? 'rgba(0,0,0,0.18)' : 'rgba(255,255,255,0.22)';
    FREQS.forEach((f) => {
      const x = (Math.log(f / fMin) / Math.log(fMax / fMin)) * cssW;
      const idx = clamp(Math.round((Math.log(f / fMin) / Math.log(fMax / fMin)) * (POINTS - 1)), 0, POINTS - 1);
      const y = clamp(pts[idx][1], 3, cssH - 3);
      c.beginPath(); c.arc(x, y, 2.5, 0, Math.PI * 2); c.fill();
    });
  }

  /* 贴着底部播放控制栏定位（窗口尺寸变化时跟随） */
  function positionPanel() {
    if (!panel) return;
    const footer = document.querySelector('footer.controls');
    if (!footer) return;
    const r = footer.getBoundingClientRect();
    const gap = 10;
    panel.style.bottom = Math.round(window.innerHeight - r.top + gap) + 'px';
    panel.style.right = Math.max(16, Math.round(window.innerWidth - r.right)) + 'px';
  }

  /* 打开 / 关闭面板 */
  function openPanel() {
    buildPanel();
    ensure();
    syncUI(true);
    panel.classList.add('show');
    positionPanel();
    // 面板刚从 display:none 出来时尺寸才有值，下一帧再画
    requestAnimationFrame(() => { positionPanel(); drawCurve(); });
  }

  function closePanel() {
    if (panel) panel.classList.remove('show');
  }

  function togglePanel() {
    if (!panel || !panel.classList.contains('show')) openPanel();
    else closePanel();
  }

  /* 启动：恢复上次保存的音效设置 */
  (function boot() {
    const btn = document.getElementById('btnSoundFx');
    if (btn) {
      btn.onclick = () => togglePanel();
      // 初始状态高亮
      btn.classList.toggle('active', state.enabled && (state.preset !== 'flat' || state.preamp !== 0 || state.surround !== 0 || state.loudness));
    }
    // 首个用户交互后再创建音频图，避免空转
    const kick = () => {
      document.removeEventListener('pointerdown', kick, true);
      document.removeEventListener('keydown', kick, true);
      ensure();
    };
    document.addEventListener('pointerdown', kick, true);
    document.addEventListener('keydown', kick, true);
  })();

  api.openPanel = openPanel;
  api.closePanel = closePanel;
  api.togglePanel = togglePanel;
})();
