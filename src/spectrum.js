/* ===== 音频频谱可视化（Web Audio API + Canvas） =====
 * 5 种风格：竖条 / 波形 / 镜像 / 圆形 / 粒子
 * 性能优化：预缓存渐变、ResizeObserver 替代每帧 getBoundingClientRect
 */
(function () {
  const audio = document.getElementById('audioPlayer');
  const canvas = document.getElementById('spectrumCanvas');
  if (!audio || !canvas) return;
  const ctx = canvas.getContext('2d', { alpha: true });
  const toggleBtn = document.getElementById('btnSpectrum');
  const styleBtn = document.getElementById('btnSpectrumStyle');

  let audioCtx = null;
  let analyser = null;
  let source = null;
  let freqData = null;
  let timeData = null;
  let enabled = false;
  let style = 'bars';
  let rafId = null;
  let particles = [];

  // 缓存的渐变对象 + canvas 尺寸追踪
  let cssW = 0, cssH = 0, dpr = 1;
  let barGrad = null;       // 竖条渐变（全高，每条只截取可见部分）
  let waveGrad = null;     // 波形渐变（水平）
  let mirrorGrad = null;   // 镜像渐变
  let gradW = 0, gradH = 0; // 记录渐变创建时的尺寸
  let gradTheme = 'dark';  // 记录渐变创建时的主题

  const STYLES = ['bars', 'wave', 'mirror', 'radial', 'particles'];
  const STYLE_LABELS = {
    bars: '竖条', wave: '波形', mirror: '镜像', radial: '圆形', particles: '粒子'
  };

  /* ===== 初始化 Web Audio ===== */
  /* 复用音效模块（audio-graph.js）的 AudioContext 与 Analyser：
     对同一个 <audio> 调用两次 createMediaElementSource 会抛 InvalidStateError，
     而且音效链路已经在分析器之前串联，频谱数据天然就是"音效后"的信号。 */
  function initAudio() {
    if (audioCtx) return true;
    try {
      if (window.audioGraph && typeof window.audioGraph.ensure === 'function') {
        const an = window.audioGraph.getAnalyser();
        if (an) {
          audioCtx = window.audioGraph.getContext();
          analyser = an;
          freqData = new Uint8Array(analyser.frequencyBinCount);
          timeData = new Uint8Array(analyser.fftSize);
          console.log('[Spectrum] 复用音效模块的 Analyser, state=' + audioCtx.state);
          return true;
        }
      }

      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) { console.error('[Spectrum] 浏览器不支持 Web Audio API'); return false; }
      audioCtx = new AC();
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.82;
      freqData = new Uint8Array(analyser.frequencyBinCount);
      timeData = new Uint8Array(analyser.fftSize);
      source = audioCtx.createMediaElementSource(audio);
      source.connect(analyser);
      analyser.connect(audioCtx.destination);
      console.log('[Spectrum] Web Audio 初始化成功, state=' + audioCtx.state);
      return true;
    } catch (e) {
      console.error('[Spectrum] Web Audio 初始化失败:', e);
      return false;
    }
  }

  /* ===== 用 ResizeObserver 替代每帧 getBoundingClientRect ===== */
  function syncSize() {
    const rect = canvas.getBoundingClientRect();
    dpr = window.devicePixelRatio || 1;
    cssW = Math.max(1, Math.round(rect.width));
    cssH = Math.max(1, Math.round(rect.height));
    const targetW = Math.max(1, Math.round(cssW * dpr));
    const targetH = Math.max(1, Math.round(cssH * dpr));
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    }
    // 仅在尺寸变化或主题变化时重建渐变（避免每帧创建对象）
    const curTheme = document.body.classList.contains('light-theme') ? 'light' : 'dark';
    if (cssW !== gradW || cssH !== gradH || curTheme !== gradTheme) {
      rebuildGradients();
      gradW = cssW;
      gradH = cssH;
      gradTheme = curTheme;
    }
  }

  // 初始化 + 监听尺寸变化
  syncSize();
  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => syncSize());
    ro.observe(canvas);
    ro.observe(canvas.parentElement);
  } else {
    window.addEventListener('resize', syncSize);
  }

  /* ===== 预构建渐变（仅在尺寸变化或主题变化时重建）===== */
  function rebuildGradients() {
    const isLight = document.body.classList.contains('light-theme');
    const c1 = isLight ? '#3a8bff' : '#4a90ff';
    const c2 = isLight ? '#7c5cff' : '#b08cff';
    const c3 = isLight ? '#e0568b' : '#ff6b9d';
    const c4 = isLight ? '#c4a030' : '#ffd97a';
    // 竖条：全高渐变（底→顶：蓝→紫→粉），每条 bar 只是截取其中一段
    barGrad = ctx.createLinearGradient(0, cssH, 0, 0);
    barGrad.addColorStop(0, c1);
    barGrad.addColorStop(0.45, c2);
    barGrad.addColorStop(0.75, c3);
    barGrad.addColorStop(1, c4);

    // 波形：水平渐变
    waveGrad = ctx.createLinearGradient(0, 0, cssW, 0);
    waveGrad.addColorStop(0, c1);
    waveGrad.addColorStop(0.5, c2);
    waveGrad.addColorStop(1, c3);

    // 镜像：从中线向两侧渐变
    mirrorGrad = ctx.createLinearGradient(0, 0, 0, cssH);
    mirrorGrad.addColorStop(0, c1);
    mirrorGrad.addColorStop(0.5, c2);
    mirrorGrad.addColorStop(1, c1);
  }

  /* ===== 启用/禁用 ===== */
  function setEnabled(on) {
    enabled = on;
    const wrap = document.getElementById('spectrumWrap');
    if (wrap) wrap.classList.toggle('show', on);
    if (toggleBtn) toggleBtn.classList.toggle('active', on);
    if (on) {
      syncSize();
      const ok = initAudio();
      if (ok && audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().then(() => {
          console.log('[Spectrum] AudioContext resumed');
        }).catch(e => console.warn('[Spectrum] resume 失败:', e));
      }
      if (!rafId) rafId = requestAnimationFrame(render);
    } else {
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      ctx.clearRect(0, 0, cssW, cssH);
    }
  }

  /* ===== 切换风格 ===== */
  function setStyle(s) {
    style = s;
    if (styleBtn) styleBtn.title = '频谱风格：' + STYLE_LABELS[s];
  }

  function cycleStyle() {
    const idx = STYLES.indexOf(style);
    const next = STYLES[(idx + 1) % STYLES.length];
    setStyle(next);
    return next;
  }

  /* ===== 主渲染循环 ===== */
  function render() {
    if (!enabled) {
      rafId = requestAnimationFrame(render);
      return;
    }
    if (cssW === 0 || cssH === 0) {
      syncSize();
      rafId = requestAnimationFrame(render);
      return;
    }
    if (!analyser) {
      ctx.clearRect(0, 0, cssW, cssH);
      const isLight = document.body.classList.contains('light-theme');
      ctx.fillStyle = isLight ? 'rgba(58,139,255,0.15)' : 'rgba(107,166,255,0.15)';
      ctx.fillRect(0, cssH * 0.45, cssW, 2);
      rafId = requestAnimationFrame(render);
      return;
    }
    ctx.clearRect(0, 0, cssW, cssH);
    analyser.getByteFrequencyData(freqData);
    analyser.getByteTimeDomainData(timeData);

    switch (style) {
      case 'bars': renderBars(); break;
      case 'wave': renderWave(); break;
      case 'mirror': renderMirror(); break;
      case 'radial': renderRadial(); break;
      case 'particles': renderParticles(); break;
    }
    rafId = requestAnimationFrame(render);
  }

  /* ===== 风格1：竖条（预缓存渐变，无每帧对象创建）===== */
  function renderBars() {
    const w = cssW, h = cssH;
    const barCount = 48;  // 减少数量提升性能
    // 只取前 3/4 的频率数据（高频通常为 0，跳过以获得更好的视觉效果）
    const usableLen = Math.floor(freqData.length * 0.75);
    const step = Math.max(1, Math.floor(usableLen / barCount));
    const barWidth = w / barCount;
    const gap = Math.max(1, barWidth * 0.18);
    const bw = barWidth - gap;

    ctx.fillStyle = barGrad;  // 复用同一个渐变对象
    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += freqData[i * step + j];
      const v = (sum / step) / 255;
      const barH = Math.max(2, v * h * 0.92);
      const x = i * barWidth + gap * 0.5;
      // 用 fillRect 替代 roundRect（更快），顶部圆角通过单独绘制实现
      ctx.fillRect(x, h - barH, bw, barH);
    }
    // 顶部高亮线（增强视觉效果）
    const isLight = document.body.classList.contains('light-theme');
    ctx.fillStyle = isLight ? 'rgba(0,0,0,0.15)' : 'rgba(255,255,255,0.25)';
    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += freqData[i * step + j];
      const v = (sum / step) / 255;
      const barH = Math.max(2, v * h * 0.92);
      const x = i * barWidth + gap * 0.5;
      ctx.fillRect(x, h - barH - 1, bw, 2);
    }
  }

  /* ===== 风格2：波形 ===== */
  function renderWave() {
    const w = cssW, h = cssH;
    ctx.lineWidth = 2;
    ctx.strokeStyle = waveGrad;
    ctx.beginPath();
    const slice = w / timeData.length;
    for (let i = 0; i < timeData.length; i++) {
      const v = (timeData[i] - 128) / 128;
      const y = h / 2 + v * h * 0.4;
      if (i === 0) ctx.moveTo(0, y);
      else ctx.lineTo(i * slice, y);
    }
    ctx.stroke();
    // 镜像淡线
    ctx.globalAlpha = 0.3;
    ctx.beginPath();
    for (let i = 0; i < timeData.length; i++) {
      const v = (timeData[i] - 128) / 128;
      const y = h / 2 - v * h * 0.4;
      if (i === 0) ctx.moveTo(0, y);
      else ctx.lineTo(i * slice, y);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  }

  /* ===== 风格3：镜像 ===== */
  function renderMirror() {
    const w = cssW, h = cssH;
    const barCount = 40;
    const usableLen = Math.floor(freqData.length * 0.75);
    const step = Math.max(1, Math.floor(usableLen / barCount));
    const barWidth = w / barCount;
    const gap = Math.max(1, barWidth * 0.15);
    const bw = barWidth - gap;
    const midY = h / 2;

    ctx.fillStyle = mirrorGrad;
    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += freqData[i * step + j];
      const v = (sum / step) / 255;
      const barH = Math.max(2, v * h * 0.45);
      const x = i * barWidth + gap * 0.5;
      ctx.fillRect(x, midY - barH, bw, barH * 2);
    }
  }

  /* ===== 风格4：圆形 ===== */
  function renderRadial() {
    const w = cssW, h = cssH;
    const cx = w / 2;
    const cy = h / 2;
    const radius = Math.max(4, Math.min(w, h) * 0.18);
    const barCount = 64;
    const step = Math.max(1, Math.floor(freqData.length / barCount));
    const lineW = Math.max(1, (Math.PI * 2 * radius) / barCount * 0.6);
    ctx.lineWidth = lineW;
    ctx.lineCap = 'round';
    for (let i = 0; i < barCount; i++) {
      let sum = 0;
      for (let j = 0; j < step; j++) sum += freqData[i * step + j];
      const v = (sum / step) / 255;
      const barH = v * radius * 1.8;
      const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
      const x1 = cx + Math.cos(angle) * radius;
      const y1 = cy + Math.sin(angle) * radius;
      const x2 = cx + Math.cos(angle) * (radius + barH);
      const y2 = cy + Math.sin(angle) * (radius + barH);
      ctx.strokeStyle = `hsl(${(i / barCount) * 280}, 80%, 65%)`;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();
    }
    // 中心脉冲圆
    let avg = 0;
    for (let i = 0; i < 32; i++) avg += freqData[i];
    avg = avg / 32 / 255;
    ctx.beginPath();
    ctx.arc(cx, cy, Math.max(2, radius * (0.5 + avg * 0.4)), 0, Math.PI * 2);
    const isLight = document.body.classList.contains('light-theme');
    ctx.fillStyle = isLight ? 'rgba(58,139,255,' + (0.15 + avg * 0.25) + ')' : 'rgba(107,166,255,' + (0.15 + avg * 0.25) + ')';
    ctx.fill();
  }

  /* ===== 风格5：粒子 ===== */
  function renderParticles() {
    const w = cssW, h = cssH;
    const isLight = document.body.classList.contains('light-theme');
    const bass = (freqData[2] + freqData[3] + freqData[4]) / 3 / 255;
    const spawn = Math.floor(bass * 3);
    const targetCount = 60;
    for (let i = 0; i < spawn && particles.length < targetCount; i++) {
      particles.push({
        x: w / 2 + (Math.random() - 0.5) * w * 0.4,
        y: h / 2 + (Math.random() - 0.5) * h * 0.4,
        vx: (Math.random() - 0.5) * 2,
        vy: (Math.random() - 0.5) * 2 - 0.5,
        life: 1,
        size: 2 + Math.random() * 3,
        hue: 200 + Math.random() * 80
      });
    }
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.02;
      p.life -= 0.012;
      if (p.life <= 0 || p.x < 0 || p.x > w || p.y < 0 || p.y > h) {
        particles.splice(i, 1);
        continue;
      }
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size * p.life, 0, Math.PI * 2);
      ctx.fillStyle = `hsla(${p.hue}, 80%, 65%, ${p.life})`;
      ctx.fill();
    }
    // 连线（限制距离检查以优化 O(n²) 性能）
    ctx.lineWidth = 0.5;
    const maxDist = 50;
    const maxDistSq = maxDist * maxDist;
    for (let i = 0; i < particles.length; i++) {
      for (let j = i + 1; j < particles.length; j++) {
        const dx = particles[i].x - particles[j].x;
        const dy = particles[i].y - particles[j].y;
        const distSq = dx * dx + dy * dy;
        if (distSq < maxDistSq) {
          const dist = Math.sqrt(distSq);
          ctx.strokeStyle = isLight
            ? `rgba(58,139,255,${(1 - dist / maxDist) * 0.3 * particles[i].life})`
            : `rgba(176,140,255,${(1 - dist / maxDist) * 0.3 * particles[i].life})`;
          ctx.beginPath();
          ctx.moveTo(particles[i].x, particles[i].y);
          ctx.lineTo(particles[j].x, particles[j].y);
          ctx.stroke();
        }
      }
    }
  }

  /* ===== 事件绑定 ===== */
  if (toggleBtn) {
    toggleBtn.onclick = () => setEnabled(!enabled);
  }
  if (styleBtn) {
    styleBtn.onclick = () => {
      if (!enabled) setEnabled(true);
      const next = cycleStyle();
      const toast = document.createElement('div');
      toast.className = 'toast';
      toast.textContent = '频谱风格：' + STYLE_LABELS[next];
      document.body.appendChild(toast);
      setTimeout(() => toast.remove(), 1800);
    };
  }

  // 暴露给外部
  window.spectrumAPI = {
    setEnabled, setStyle, cycleStyle, initAudio,
    resume: () => {
      if (audioCtx && audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
    },
    isEnabled: () => enabled,
    // 确保分析器已初始化（不启用渲染循环，供桌面频谱使用）
    ensureAnalyser: () => {
      if (!audioCtx) return initAudio();
      if (audioCtx.state === 'suspended') {
        audioCtx.resume().catch(() => {});
      }
      return !!analyser;
    },
    // 获取当前频谱数据（供桌面频谱窗口使用）
    getFreqData: () => {
      if (!analyser) return null;
      analyser.getByteFrequencyData(freqData);
      analyser.getByteTimeDomainData(timeData);
      return { freq: freqData, time: timeData };
    }
  };
})();
