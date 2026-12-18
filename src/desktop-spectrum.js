/* ===== 桌面频谱窗口逻辑（纯 Canvas 渲染，设置由外部控制面板管理）===== */
const els = {
  container: document.getElementById('spectrumContainer'),
  canvas: document.getElementById('spectrumCanvas')
};

const ctx = els.canvas.getContext('2d', { alpha: true });

/* ===== 状态 ===== */
let style = 'bars', colorScheme = 'blue-purple', opacity = 100;
let mirror = false, bgTransparent = false, locked = false, isPlaying = false;

/* ===== 频谱数据 ===== */
let freqData = null, timeData = null, dataSize = 256;
let smoothFreq = null;

/* ===== 配色 ===== */
const SCHEME_COLORS = {
  'blue-purple':  { c1: '#4a90ff', c2: '#b08cff', c3: '#ff6b9d', c4: '#ffd97a' },
  'orange-red':   { c1: '#FFD700', c2: '#FF8C00', c3: '#FF4444', c4: '#FF6b9d' },
  'green-cyan':   { c1: '#00FF88', c2: '#00CED1', c3: '#4a90ff', c4: '#b08cff' },
  'pink-purple':  { c1: '#FF69B4', c2: '#9370DB', c3: '#4a90ff', c4: '#00CED1' },
  'rainbow':      { c1: '#ff4444', c2: '#ffd700', c3: '#00ff88', c4: '#4a90ff' }
};

/* ===== Canvas 尺寸管理 ===== */
let cssW = 0, cssH = 0, dpr = 1;
let barGrad = null, waveGrad = null, mirrorGrad = null;
let gradW = 0, gradH = 0, gradScheme = '';

function syncSize() {
  const rect = els.canvas.getBoundingClientRect();
  dpr = window.devicePixelRatio || 1;
  cssW = Math.max(1, Math.round(rect.width));
  cssH = Math.max(1, Math.round(rect.height));
  const targetW = Math.max(1, Math.round(cssW * dpr));
  const targetH = Math.max(1, Math.round(cssH * dpr));
  if (els.canvas.width !== targetW || els.canvas.height !== targetH) {
    els.canvas.width = targetW;
    els.canvas.height = targetH;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }
  if (cssW !== gradW || cssH !== gradH || colorScheme !== gradScheme) {
    rebuildGradients();
    gradW = cssW; gradH = cssH; gradScheme = colorScheme;
  }
}

function rebuildGradients() {
  const c = SCHEME_COLORS[colorScheme] || SCHEME_COLORS['blue-purple'];
  barGrad = ctx.createLinearGradient(0, cssH, 0, 0);
  barGrad.addColorStop(0, c.c1); barGrad.addColorStop(0.45, c.c2);
  barGrad.addColorStop(0.75, c.c3); barGrad.addColorStop(1, c.c4);
  waveGrad = ctx.createLinearGradient(0, 0, cssW, 0);
  waveGrad.addColorStop(0, c.c1); waveGrad.addColorStop(0.5, c.c2);
  waveGrad.addColorStop(1, c.c3);
  mirrorGrad = ctx.createLinearGradient(0, 0, 0, cssH);
  mirrorGrad.addColorStop(0, c.c1); mirrorGrad.addColorStop(0.5, c.c2);
  mirrorGrad.addColorStop(1, c.c1);
}

syncSize();
if (typeof ResizeObserver !== 'undefined') {
  const ro = new ResizeObserver(() => syncSize());
  ro.observe(els.canvas); ro.observe(els.container);
} else {
  window.addEventListener('resize', syncSize);
}

/* ===== 渲染 ===== */
let rafId = null;
function render() {
  if (cssW === 0 || cssH === 0) { syncSize(); }
  ctx.clearRect(0, 0, cssW, cssH);
  if (!freqData) {
    ctx.fillStyle = 'rgba(107,166,255,0.12)';
    ctx.fillRect(0, cssH * 0.5, cssW, 2);
    rafId = requestAnimationFrame(render);
    return;
  }
  if (!smoothFreq || smoothFreq.length !== freqData.length) {
    smoothFreq = new Float32Array(freqData.length);
    for (let i = 0; i < freqData.length; i++) smoothFreq[i] = freqData[i];
  } else {
    for (let i = 0; i < freqData.length; i++) smoothFreq[i] += (freqData[i] - smoothFreq[i]) * 0.35;
  }
  switch (style) {
    case 'bars': renderBars(); break;
    case 'mirror': renderMirror(); break;
    case 'wave': renderWave(); break;
    case 'radial': renderRadial(); break;
  }
  rafId = requestAnimationFrame(render);
}

function renderBars() {
  const w = cssW, h = cssH;
  const barCount = Math.min(64, Math.max(24, Math.floor(w / 10)));
  const usableLen = Math.floor(smoothFreq.length * 0.75);
  const step = Math.max(1, Math.floor(usableLen / barCount));
  const barWidth = w / barCount, gap = Math.max(1, barWidth * 0.18), bw = barWidth - gap;
  ctx.fillStyle = barGrad;
  for (let i = 0; i < barCount; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += smoothFreq[i * step + j] || 0;
    const v = (sum / step) / 255, barH = Math.max(2, v * h * 0.92);
    const x = i * barWidth + gap * 0.5;
    if (mirror) { ctx.fillRect(x, h / 2 - barH * 0.5, bw, barH); }
    else { ctx.fillRect(x, h - barH, bw, barH); }
  }
  ctx.fillStyle = 'rgba(255,255,255,0.25)';
  for (let i = 0; i < barCount; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += smoothFreq[i * step + j] || 0;
    const v = (sum / step) / 255, barH = Math.max(2, v * h * 0.92);
    const x = i * barWidth + gap * 0.5;
    ctx.fillRect(x, (mirror ? h / 2 - barH * 0.5 : h - barH) - 1, bw, 2);
  }
}

function renderMirror() {
  const w = cssW, h = cssH;
  const barCount = Math.min(48, Math.max(20, Math.floor(w / 12)));
  const usableLen = Math.floor(smoothFreq.length * 0.75);
  const step = Math.max(1, Math.floor(usableLen / barCount));
  const barWidth = w / barCount, gap = Math.max(1, barWidth * 0.15), bw = barWidth - gap;
  const midY = h / 2;
  ctx.fillStyle = mirrorGrad;
  for (let i = 0; i < barCount; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += smoothFreq[i * step + j] || 0;
    const v = (sum / step) / 255, barH = Math.max(2, v * h * 0.45);
    ctx.fillRect(i * barWidth + gap * 0.5, midY - barH, bw, barH * 2);
  }
}

function renderWave() {
  const w = cssW, h = cssH;
  if (!timeData) return;
  const slice = w / timeData.length;
  ctx.lineWidth = 2;
  ctx.strokeStyle = waveGrad;
  ctx.beginPath();
  for (let i = 0; i < timeData.length; i++) {
    const y = h / 2 + ((timeData[i] - 128) / 128) * h * 0.4;
    i === 0 ? ctx.moveTo(0, y) : ctx.lineTo(i * slice, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 0.3;
  ctx.beginPath();
  for (let i = 0; i < timeData.length; i++) {
    const y = h / 2 - ((timeData[i] - 128) / 128) * h * 0.4;
    i === 0 ? ctx.moveTo(0, y) : ctx.lineTo(i * slice, y);
  }
  ctx.stroke();
  ctx.globalAlpha = 1;
}

function renderRadial() {
  const w = cssW, h = cssH, cx = w / 2, cy = h / 2;
  const radius = Math.max(4, Math.min(w, h) * 0.18);
  const barCount = 64;
  const step = Math.max(1, Math.floor(smoothFreq.length / barCount));
  const lineW = Math.max(1, (Math.PI * 2 * radius) / barCount * 0.6);
  ctx.lineWidth = lineW;
  ctx.lineCap = 'round';
  for (let i = 0; i < barCount; i++) {
    let sum = 0;
    for (let j = 0; j < step; j++) sum += smoothFreq[i * step + j] || 0;
    const v = (sum / step) / 255, barH = v * radius * 1.8;
    const angle = (i / barCount) * Math.PI * 2 - Math.PI / 2;
    ctx.strokeStyle = `hsl(${(i / barCount) * 280}, 80%, 65%)`;
    ctx.beginPath();
    ctx.moveTo(cx + Math.cos(angle) * radius, cy + Math.sin(angle) * radius);
    ctx.lineTo(cx + Math.cos(angle) * (radius + barH), cy + Math.sin(angle) * (radius + barH));
    ctx.stroke();
  }
  let avg = 0;
  for (let i = 0; i < 32; i++) avg += smoothFreq[i] || 0;
  avg = avg / 32 / 255;
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(2, radius * (0.5 + avg * 0.4)), 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(107,166,255,' + (0.15 + avg * 0.25) + ')';
  ctx.fill();
}

/* ===== 接收频谱数据 ===== */
window.api.onSpectrumData((data) => {
  if (!data) return;
  if (data.freq) { freqData = data.freq; dataSize = freqData.length; }
  if (data.time) { timeData = data.time; }
  if (data.isPlaying !== undefined) {
    isPlaying = data.isPlaying;
    window.api.spectrumPlayState(isPlaying);
  }
});

/* ===== 鼠标悬停：通知主进程 ===== */
els.container.addEventListener('mouseenter', () => window.api.spectrumContentHover(true));
els.container.addEventListener('mouseleave', () => window.api.spectrumContentHover(false));

/* ===== 接收控制面板设置更新 ===== */
window.api.onSpectrumApplySettings((settings) => {
  if (settings.style !== undefined) style = settings.style;
  if (settings.colorScheme !== undefined) { colorScheme = settings.colorScheme; gradScheme = ''; syncSize(); }
  if (settings.opacity !== undefined) { opacity = settings.opacity; document.body.style.setProperty('--opacity', opacity / 100); }
  if (settings.mirror !== undefined) mirror = settings.mirror;
  if (settings.bgTransparent !== undefined) { bgTransparent = settings.bgTransparent; document.body.classList.toggle('bg-transparent', bgTransparent); }
  saveSettings(settings);
});

/* ===== 接收初始设置 ===== */
window.api.onSpectrumSettings((settings) => {
  if (settings.style) style = settings.style;
  if (settings.colorScheme) { colorScheme = settings.colorScheme; syncSize(); }
  if (settings.opacity !== undefined) { opacity = settings.opacity; document.body.style.setProperty('--opacity', opacity / 100); }
  if (settings.mirror !== undefined) mirror = settings.mirror;
  if (settings.bgTransparent !== undefined) { bgTransparent = settings.bgTransparent; document.body.classList.toggle('bg-transparent', bgTransparent); }
  if (settings.locked) { locked = true; document.body.classList.add('locked'); }
});

/* ===== 接收锁定状态变化 ===== */
window.api.onSpectrumLockChanged((newLocked) => {
  locked = newLocked;
  document.body.classList.toggle('locked', locked);
});

/* ===== 持久化 ===== */
function saveSettings(settings) {
  window.api.spectrumSaveSettings(settings || { style, colorScheme, opacity, mirror, bgTransparent });
}

/* ===== 初始化 ===== */
document.body.style.setProperty('--opacity', opacity / 100);
render();

/* ===== 主动加载保存的设置（作为事件丢失的 fallback）===== */
(async () => {
  try {
    const saved = await window.api.spectrumLoadSettings();
    if (saved.style) style = saved.style;
    if (saved.colorScheme) { colorScheme = saved.colorScheme; syncSize(); }
    if (saved.opacity !== undefined) { opacity = saved.opacity; document.body.style.setProperty('--opacity', opacity / 100); }
    if (saved.mirror !== undefined) mirror = saved.mirror;
    if (saved.bgTransparent !== undefined) { bgTransparent = saved.bgTransparent; document.body.classList.toggle('bg-transparent', bgTransparent); }
    if (saved.locked) { locked = true; document.body.classList.add('locked'); }
  } catch (e) { console.warn('加载桌面频谱设置失败:', e); }
})();
