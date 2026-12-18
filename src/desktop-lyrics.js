/* ===== 桌面歌词窗口逻辑（纯内容渲染，设置由外部控制面板管理）===== */
const els = {
  container: document.getElementById('lyricsContainer'),
  viewport: document.getElementById('lyricsViewport'),
  strip: document.getElementById('lyricsStrip'),
  lineCurrent: document.getElementById('lyricsLineCurrent'),
  lineNext: document.getElementById('lyricsLineNext'),
  sub: document.getElementById('lyricsSub')
};

/* ===== 状态 ===== */
let lyrics = [];
let currentIndex = -1;
let lastDisplayIndex = -2;
let currentTitle = '';
let currentArtist = '';
let fontSize = 28;
let colorScheme = 'white-blue';
let locked = false;
let isPlaying = false;
let karaoke = true;
let bold = true;
let fontFamily = 'sans';
let align = 'center';
let opacity = 100;
let lineMode = 'double';
let bgTransparent = false;
let lyricsSignature = '';
let lastSubText = '';
let subAnimTimer = null;

/* ===== 滚动引擎 ===== */
let scrollY = 0, scrollTarget = 0, scrollAnimId = null, scrollBusy = false;
let lineHeight = 28 * 1.4;
function updateLineHeight() { lineHeight = fontSize * 1.4; }

function scrollLoop() {
  const diff = scrollTarget - scrollY;
  if (Math.abs(diff) < 0.3) {
    scrollY = scrollTarget;
    els.strip.style.transform = `translate3d(0, ${scrollTarget}px, 0)`;
    onScrollComplete();
    scrollBusy = false;
    scrollAnimId = null;
    return;
  }
  scrollY += diff * 0.16;
  els.strip.style.transform = `translate3d(0, ${scrollY}px, 0)`;
  scrollAnimId = requestAnimationFrame(scrollLoop);
}

function onScrollComplete() {
  els.lineCurrent.textContent = els.lineNext.textContent;
  els.lineNext.textContent = '';
  scrollY = 0;
  scrollTarget = 0;
  els.strip.style.transform = 'translate3d(0, 0px, 0)';
  els.lineCurrent.classList.add('visible');
  els.lineNext.classList.remove('visible');
  if (karaoke) els.lineCurrent.classList.add('karaoke');
}

let pendingScrollTarget = null;
function startScroll() {
  if (scrollBusy) {
    pendingScrollTarget = { index: currentIndex, text: lyrics[currentIndex] ? lyrics[currentIndex].text : '' };
    return;
  }
  const line = lyrics[currentIndex];
  const newText = (line && line.text) ? line.text : '\u266a';
  els.lineNext.textContent = newText;
  els.lineNext.style.fontSize = fontSize + 'px';
  els.lineNext.style.lineHeight = '1.4';
  els.lineNext.style.fontWeight = bold ? '700' : '400';
  els.lineNext.classList.add('visible');
  if (karaoke) els.lineNext.classList.add('karaoke');
  scrollTarget = -lineHeight;
  lastDisplayIndex = currentIndex;
  scrollBusy = true;
  if (scrollAnimId) cancelAnimationFrame(scrollAnimId);
  scrollAnimId = requestAnimationFrame(scrollLoop);
}

/* ===== 卡拉OK ===== */
let lastCurrentTime = 0, lastUpdateWall = 0, rafId = null;

function getDisplayTime() {
  if (!isPlaying) return lastCurrentTime;
  const elapsed = (performance.now() - lastUpdateWall) / 1000;
  return lastCurrentTime + elapsed;
}

function updateKaraoke() {
  if (!karaoke || lyrics.length === 0 || currentIndex < 0) return;
  const cur = lyrics[currentIndex];
  if (!cur || cur.time < 0) return;
  const displayTime = getDisplayTime();
  const next = lyrics[currentIndex + 1];
  const endTime = next ? next.time : (cur.time + 4);
  let progress = 0;
  if (endTime > cur.time) progress = (displayTime - cur.time) / (endTime - cur.time);
  progress = Math.max(0, Math.min(1, progress));
  els.lineCurrent.style.setProperty('--kp', (progress * 100) + '%');
  els.lineNext.style.setProperty('--kp', (progress * 100) + '%');
}

function rafLoop() {
  if (isPlaying && karaoke) updateKaraoke();
  rafId = requestAnimationFrame(rafLoop);
}

/* ===== 渲染 ===== */
function renderCurrentLine() {
  if (lyrics.length === 0 || currentIndex < 0) {
    els.lineCurrent.textContent = currentTitle || '\u7b49\u5f85\u64ad\u653e\u2026';
    els.lineCurrent.classList.add('visible');
    els.lineNext.textContent = '';
    els.lineNext.classList.remove('visible');
    els.sub.textContent = currentArtist || '';
    if (currentArtist) els.sub.classList.add('visible');
    else els.sub.classList.remove('visible');
    return;
  }
  const lineChanged = (currentIndex !== lastDisplayIndex);
  if (lineChanged && lastDisplayIndex >= 0) {
    startScroll();
  } else if (lineChanged) {
    const line = lyrics[currentIndex];
    els.lineCurrent.textContent = (line && line.text) ? line.text : '\u266a';
    els.lineCurrent.classList.add('visible');
    els.lineNext.textContent = '';
    els.lineNext.classList.remove('visible');
    if (karaoke) els.lineCurrent.classList.add('karaoke');
    lastDisplayIndex = currentIndex;
  }

  const nextLyric = lyrics[currentIndex + 1];
  const newSubText = (nextLyric && nextLyric.text) ? nextLyric.text : '';
  if (newSubText !== lastSubText) {
    lastSubText = newSubText;
    els.sub.textContent = newSubText || '';
    if (newSubText) {
      els.sub.classList.add('visible');
      if (lineChanged && lastDisplayIndex >= 0 && lineMode === 'double') {
        if (subAnimTimer) clearTimeout(subAnimTimer);
        els.sub.classList.remove('entering');
        void els.sub.offsetWidth;
        els.sub.classList.add('entering');
        subAnimTimer = setTimeout(() => { els.sub.classList.remove('entering'); subAnimTimer = null; }, 650);
      }
    } else {
      els.sub.classList.remove('visible');
    }
  }

  if (scrollBusy && pendingScrollTarget) {
    const pt = pendingScrollTarget;
    pendingScrollTarget = null;
    if (scrollAnimId) cancelAnimationFrame(scrollAnimId);
    scrollY = scrollTarget;
    els.strip.style.transform = `translate3d(0, ${scrollTarget}px, 0)`;
    onScrollComplete();
    startScroll();
  }
}

/* ===== 设置方法（由外部控制面板通过 IPC 调用）===== */
function setFontSize(size) {
  fontSize = Math.max(14, Math.min(56, size));
  updateLineHeight();
  els.lineCurrent.style.fontSize = fontSize + 'px';
  els.lineCurrent.style.lineHeight = '1.4';
  els.lineNext.style.fontSize = fontSize + 'px';
  els.lineNext.style.lineHeight = '1.4';
  els.sub.style.fontSize = Math.max(11, Math.round(fontSize * 0.5)) + 'px';
  els.viewport.style.height = (fontSize * 1.4) + 'px';
  fitFontSize();
  notifyMinHeight();
}

/* ===== 自动适配：字体高度超过窗口时自动缩小 ===== */
function fitFontSize() {
  const availH = window.innerHeight - 20; // 减去上下 padding 及余量
  if (availH <= 0) return;
  const LINE_HEIGHT = 1.4;
  const SUB_MARGIN = 6;
  let neededH;
  if (lineMode === 'single') {
    neededH = fontSize * LINE_HEIGHT;
  } else {
    const subSize = Math.max(11, Math.round(fontSize * 0.5));
    neededH = fontSize * LINE_HEIGHT + subSize * LINE_HEIGHT + SUB_MARGIN;
  }
  if (neededH <= availH) return;
  // 反推最大可用字号（循环验证，考虑 subSize 分段）
  let newSize = fontSize;
  while (newSize > 12) {
    newSize--;
    let h;
    if (lineMode === 'single') {
      h = newSize * LINE_HEIGHT;
    } else {
      const sub = Math.max(11, Math.round(newSize * 0.5));
      h = newSize * LINE_HEIGHT + sub * LINE_HEIGHT + SUB_MARGIN;
    }
    if (h <= availH) break;
  }
  if (newSize !== fontSize) {
    fontSize = newSize;
    updateLineHeight();
    els.lineCurrent.style.fontSize = fontSize + 'px';
    els.lineNext.style.fontSize = fontSize + 'px';
    els.sub.style.fontSize = Math.max(11, Math.round(fontSize * 0.5)) + 'px';
    els.viewport.style.height = (fontSize * 1.4) + 'px';
    // 通知控制面板更新字号显示
    try { window.api.lyricsNotifyFontSize(fontSize); } catch (e) {}
  }
}

function setColorScheme(scheme) {
  colorScheme = scheme;
  SCHEMES.forEach(s => document.body.classList.remove('scheme-' + s));
  document.body.classList.add('scheme-' + scheme);
}

function setKaraoke(on) {
  karaoke = on;
  els.lineCurrent.classList.toggle('karaoke', on);
  els.lineNext.classList.toggle('karaoke', on);
}

function setBold(on) {
  bold = on;
  els.lineCurrent.style.fontWeight = on ? '700' : '400';
  els.lineNext.style.fontWeight = on ? '700' : '400';
}

function setFontFamily(family) {
  fontFamily = family;
  FONT_FAMILIES.forEach(f => document.body.classList.remove('font-' + f));
  document.body.classList.add('font-' + family);
}

function setAlign(a) {
  align = a;
  ALIGNMENTS.forEach(a => document.body.classList.remove('align-' + a));
  document.body.classList.add('align-' + a);
}

function setLineMode(mode) {
  lineMode = mode;
  document.body.classList.toggle('single-line', mode === 'single');
  notifyMinHeight();
}

function setBgTransparent(on) {
  bgTransparent = on;
  document.body.classList.toggle('bg-transparent', on);
}

function setOpacity(val) {
  opacity = val;
  document.body.style.setProperty('--opacity', opacity / 100);
}

/* ===== 最小高度 ===== */
function calcMinHeight() {
  const LINE_HEIGHT = 1.4, PADDING = 16, SUB_MARGIN = 6, MIN_SUB_SIZE = 11, EXTRA = 8;
  const mainH = fontSize * LINE_HEIGHT;
  if (lineMode === 'single') return Math.max(48, Math.round(mainH + PADDING + EXTRA));
  const subSize = Math.max(MIN_SUB_SIZE, Math.round(fontSize * 0.5));
  return Math.max(48, Math.round(mainH + subSize * LINE_HEIGHT + SUB_MARGIN + PADDING + EXTRA));
}

function notifyMinHeight() {
  try { window.api.lyricsSetMinHeight(calcMinHeight()); } catch (e) {}
}

const SCHEMES = ['white-blue', 'yellow-orange', 'green-cyan', 'pink-purple', 'red-gold'];
const FONT_FAMILIES = ['sans', 'hei', 'serif', 'kai', 'fangsong', 'mono'];
const ALIGNMENTS = ['left', 'center', 'right'];

/* ===== 鼠标悬停：通知主进程显示控制面板 ===== */
els.container.addEventListener('mouseenter', () => window.api.lyricsContentHover(true));
els.container.addEventListener('mouseleave', () => window.api.lyricsContentHover(false));

/* ===== 接收歌词更新 ===== */
window.api.onLyricsUpdate((payload) => {
  if (!payload) return;
  if (payload.lyrics !== undefined) {
    const newLyrics = payload.lyrics || [];
    const sig = newLyrics.length + ':' +
      (newLyrics[0] ? (newLyrics[0].time || 0) + '|' + (newLyrics[0].text || '') : '') + ':' +
      (newLyrics[newLyrics.length - 1] ? (newLyrics[newLyrics.length - 1].time || 0) + '|' + (newLyrics[newLyrics.length - 1].text || '') : '');
    if (sig !== lyricsSignature) {
      lyrics = newLyrics;
      lyricsSignature = sig;
      currentIndex = -1; lastDisplayIndex = -2; lastSubText = '';
      if (scrollAnimId) { cancelAnimationFrame(scrollAnimId); scrollAnimId = null; }
      scrollY = 0; scrollTarget = 0; scrollBusy = false; pendingScrollTarget = null;
      els.strip.style.transform = 'translate3d(0, 0px, 0)';
      els.lineCurrent.textContent = ''; els.lineNext.textContent = '';
      els.lineCurrent.classList.remove('visible'); els.lineNext.classList.remove('visible');
    }
  }
  if (payload.index !== undefined) currentIndex = payload.index;
  if (payload.title !== undefined) currentTitle = payload.title || '';
  if (payload.artist !== undefined) currentArtist = payload.artist || '';
  if (payload.isPlaying !== undefined) {
    isPlaying = payload.isPlaying;
    // 通知控制面板播放状态变化
    window.api.lyricsPlayState(isPlaying);
  }
  if (payload.currentTime !== undefined) {
    lastCurrentTime = payload.currentTime;
    lastUpdateWall = performance.now();
  }
  renderCurrentLine();
});

/* ===== 接收控制面板的设置更新 ===== */
window.api.onLyricsApplySettings((settings) => {
  if (settings.fontSize !== undefined) setFontSize(settings.fontSize);
  if (settings.colorScheme !== undefined) setColorScheme(settings.colorScheme);
  if (settings.karaoke !== undefined) setKaraoke(settings.karaoke);
  if (settings.bold !== undefined) setBold(settings.bold);
  if (settings.fontFamily !== undefined) setFontFamily(settings.fontFamily);
  if (settings.align !== undefined) setAlign(settings.align);
  if (settings.opacity !== undefined) setOpacity(settings.opacity);
  if (settings.lineMode !== undefined) setLineMode(settings.lineMode);
  if (settings.bgTransparent !== undefined) setBgTransparent(settings.bgTransparent);
  saveSettings(settings);
});

/* ===== 接收初始设置 ===== */
window.api.onLyricsSettings((settings) => {
  if (settings.fontSize) setFontSize(settings.fontSize);
  if (settings.colorScheme) setColorScheme(settings.colorScheme);
  if (settings.karaoke !== undefined) setKaraoke(settings.karaoke);
  if (settings.bold !== undefined) setBold(settings.bold);
  if (settings.fontFamily) setFontFamily(settings.fontFamily);
  if (settings.align) setAlign(settings.align);
  if (settings.opacity !== undefined) setOpacity(settings.opacity);
  if (settings.lineMode) setLineMode(settings.lineMode);
  if (settings.bgTransparent !== undefined) setBgTransparent(settings.bgTransparent);
  if (settings.locked) { locked = true; document.body.classList.add('locked'); }
});

/* ===== 接收锁定状态变化 ===== */
window.api.onLyricsLockChanged((newLocked) => {
  locked = newLocked;
  document.body.classList.toggle('locked', locked);
});

/* ===== 持久化 ===== */
function saveSettings(settings) {
  window.api.lyricsSaveSettings(settings || {
    fontSize, colorScheme, karaoke, bold, fontFamily, align, opacity, lineMode, bgTransparent
  });
}

/* ===== 窗口大小变化时自动适配字体 ===== */
window.addEventListener('resize', () => { fitFontSize(); });

/* ===== 初始化 ===== */
setFontSize(fontSize);
setColorScheme(colorScheme);
setKaraoke(karaoke);
setBold(bold);
setFontFamily(fontFamily);
setAlign(align);
setLineMode(lineMode);
setBgTransparent(bgTransparent);
setOpacity(opacity);
els.viewport.style.height = (fontSize * 1.4) + 'px';
renderCurrentLine();
rafLoop();
notifyMinHeight();

/* ===== 主动加载保存的设置（作为事件丢失的 fallback）===== */
(async () => {
  try {
    const saved = await window.api.lyricsLoadSettings();
    if (saved.fontSize) setFontSize(saved.fontSize);
    if (saved.colorScheme) setColorScheme(saved.colorScheme);
    if (saved.karaoke !== undefined) setKaraoke(saved.karaoke);
    if (saved.bold !== undefined) setBold(saved.bold);
    if (saved.fontFamily) setFontFamily(saved.fontFamily);
    if (saved.align) setAlign(saved.align);
    if (saved.opacity !== undefined) setOpacity(saved.opacity);
    if (saved.lineMode) setLineMode(saved.lineMode);
    if (saved.bgTransparent !== undefined) setBgTransparent(saved.bgTransparent);
    if (saved.locked) { locked = true; document.body.classList.add('locked'); }
  } catch (e) { console.warn('加载桌面歌词设置失败:', e); }
})();
