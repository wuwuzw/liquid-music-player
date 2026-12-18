/* ===== 歌词外部控制面板 ===== */
const els = {
  panel: document.getElementById('panel'),
  tabBasic: document.getElementById('tabBasic'),
  tabAdvanced: document.getElementById('tabAdvanced'),
  pageBasic: document.getElementById('pageBasic'),
  pageAdvanced: document.getElementById('pageAdvanced'),
  btnPrev: document.getElementById('btnPrev'),
  btnPlayPause: document.getElementById('btnPlayPause'),
  btnNext: document.getElementById('btnNext'),
  btnFontInc: document.getElementById('btnFontInc'),
  btnFontDec: document.getElementById('btnFontDec'),
  fontSizeLabel: document.getElementById('fontSizeLabel'),
  btnKaraoke: document.getElementById('btnKaraoke'),
  btnBold: document.getElementById('btnBold'),
  btnFontFamily: document.getElementById('btnFontFamily'),
  fontFamilyLabel: document.getElementById('fontFamilyLabel'),
  btnAlign: document.getElementById('btnAlign'),
  btnLineMode: document.getElementById('btnLineMode'),
  lineModeLabel: document.getElementById('lineModeLabel'),
  btnBgTransparent: document.getElementById('btnBgTransparent'),
  opacitySlider: document.getElementById('opacitySlider'),
  btnLock: document.getElementById('btnLock'),
  btnClose: document.getElementById('btnClose'),
  lockHint: document.getElementById('lockHint')
};

let currentTab = 'basic';

/* ===== 分页切换 ===== */
function switchTab(tab) {
  currentTab = tab;
  els.tabBasic.classList.toggle('active', tab === 'basic');
  els.tabAdvanced.classList.toggle('active', tab === 'advanced');
  els.pageBasic.classList.toggle('active', tab === 'basic');
  els.pageAdvanced.classList.toggle('active', tab === 'advanced');
}
els.tabBasic.onclick = () => switchTab('basic');
els.tabAdvanced.onclick = () => switchTab('advanced');

/* ===== 状态 ===== */
let fontSize = 28, colorScheme = 'white-blue', karaoke = true, bold = true;
let fontFamily = 'sans', align = 'center', opacity = 100, lineMode = 'double';
let bgTransparent = false, locked = false, isPlaying = false;

const SCHEMES = ['white-blue', 'yellow-orange', 'green-cyan', 'pink-purple', 'red-gold'];
const FONT_FAMILIES = ['sans', 'hei', 'serif', 'kai', 'fangsong', 'mono'];
const FONT_LABELS = { sans: '默认', hei: '黑体', serif: '宋体', kai: '楷体', fangsong: '仿宋', mono: '等宽' };
const ALIGNMENTS = ['left', 'center', 'right'];

/* ===== 播放控制 → 转发到主窗口 ===== */
els.btnPrev.onclick = (e) => { e.stopPropagation(); window.api.lyricsControl('prev'); };
els.btnNext.onclick = (e) => { e.stopPropagation(); window.api.lyricsControl('next'); };
els.btnPlayPause.onclick = (e) => { e.stopPropagation(); window.api.lyricsControl('play-pause'); };

function updatePlayPauseIcon() {
  const iconPlay = els.btnPlayPause.querySelector('.icon-play');
  const iconPause = els.btnPlayPause.querySelector('.icon-pause');
  if (iconPlay && iconPause) {
    iconPlay.style.display = isPlaying ? 'none' : '';
    iconPause.style.display = isPlaying ? '' : 'none';
  }
}

/* ===== 字体大小 ===== */
function setFontSize(size) {
  fontSize = Math.max(14, Math.min(56, size));
  els.fontSizeLabel.textContent = fontSize;
  applySettings();
}
els.btnFontInc.onclick = (e) => { e.stopPropagation(); setFontSize(fontSize + 2); };
els.btnFontDec.onclick = (e) => { e.stopPropagation(); setFontSize(fontSize - 2); };

/* ===== 卡拉OK ===== */
els.btnKaraoke.onclick = (e) => { e.stopPropagation(); karaoke = !karaoke; els.btnKaraoke.classList.toggle('active', karaoke); applySettings(); };

/* ===== 加粗 ===== */
els.btnBold.onclick = (e) => { e.stopPropagation(); bold = !bold; els.btnBold.classList.toggle('active', bold); applySettings(); };

/* ===== 字体家族 ===== */
els.btnFontFamily.onclick = (e) => {
  e.stopPropagation();
  const idx = FONT_FAMILIES.indexOf(fontFamily);
  fontFamily = FONT_FAMILIES[(idx + 1) % FONT_FAMILIES.length];
  els.btnFontFamily.classList.toggle('active', fontFamily !== 'sans');
  els.fontFamilyLabel.textContent = FONT_LABELS[fontFamily];
  applySettings();
  showHint('字体：' + FONT_LABELS[fontFamily]);
};

/* ===== 对齐 ===== */
els.btnAlign.onclick = (e) => {
  e.stopPropagation();
  const idx = ALIGNMENTS.indexOf(align);
  align = ALIGNMENTS[(idx + 1) % ALIGNMENTS.length];
  els.btnAlign.classList.toggle('active', align !== 'center');
  applySettings();
  showHint('对齐：' + ({ left: '左', center: '中', right: '右' })[align]);
};

/* ===== 行模式 ===== */
els.btnLineMode.onclick = (e) => {
  e.stopPropagation();
  lineMode = lineMode === 'single' ? 'double' : 'single';
  els.lineModeLabel.textContent = lineMode === 'single' ? '单行' : '双行';
  els.btnLineMode.classList.toggle('active', lineMode === 'single');
  applySettings();
  showHint(lineMode === 'single' ? '单行显示' : '双行显示');
};

/* ===== 背景透明 ===== */
els.btnBgTransparent.onclick = (e) => {
  e.stopPropagation();
  bgTransparent = !bgTransparent;
  els.btnBgTransparent.classList.toggle('active', bgTransparent);
  applySettings();
  showHint(bgTransparent ? '背景已透明' : '背景已显示');
};

/* ===== 透明度 ===== */
els.opacitySlider.oninput = (e) => { e.stopPropagation(); opacity = parseInt(e.target.value); applySettings(); };

/* ===== 配色 ===== */
document.querySelectorAll('.color-btn').forEach(btn => {
  btn.onclick = (e) => {
    e.stopPropagation();
    colorScheme = btn.dataset.scheme;
    document.querySelectorAll('.color-btn').forEach(b => b.classList.toggle('active', b.dataset.scheme === colorScheme));
    applySettings();
  };
});

/* ===== 锁定/解锁 ===== */
els.btnLock.onclick = async (e) => { e.stopPropagation(); await window.api.lyricsToggleLock(); };
window.api.onLyricsLockChanged((newLocked) => {
  locked = newLocked;
  els.btnLock.classList.toggle('active', locked);
  showHint(locked ? '已锁定·鼠标穿透' : '已解锁·可拖动调整');
});

/* ===== 关闭 ===== */
els.btnClose.onclick = (e) => { e.stopPropagation(); window.api.closeLyrics(); };

/* ===== 提示文字 ===== */
let hintTimeout = null;
function showHint(text) {
  els.lockHint.textContent = text;
  els.lockHint.classList.add('show');
  if (hintTimeout) clearTimeout(hintTimeout);
  hintTimeout = setTimeout(() => els.lockHint.classList.remove('show'), 2000);
}

/* ===== 应用设置到歌词窗口 ===== */
function applySettings() {
  window.api.lyricsApplySettings({
    fontSize, colorScheme, karaoke, bold, fontFamily, align, opacity, lineMode, bgTransparent
  });
}

/* ===== 鼠标事件：通知主进程显示/隐藏面板 ===== */
document.addEventListener('mouseenter', () => window.api.lyricsPanelMouse(true));
document.addEventListener('mouseleave', () => window.api.lyricsPanelMouse(false));

/* ===== 接收字号变化同步（窗口自动适配后） ===== */
window.api.onLyricsFontSizeChanged((size) => {
  fontSize = size;
  els.fontSizeLabel.textContent = fontSize;
});

/* ===== 接收播放状态同步 ===== */
window.api.onLyricsPlayState((playing) => {
  isPlaying = playing;
  updatePlayPauseIcon();
});

/* ===== 接收初始设置 ===== */
window.api.onLyricsSettings((settings) => {
  if (settings.fontSize !== undefined) { fontSize = settings.fontSize; els.fontSizeLabel.textContent = fontSize; }
  if (settings.colorScheme) { colorScheme = settings.colorScheme; updateColorBtns(); }
  if (settings.karaoke !== undefined) { karaoke = settings.karaoke; els.btnKaraoke.classList.toggle('active', karaoke); }
  if (settings.bold !== undefined) { bold = settings.bold; els.btnBold.classList.toggle('active', bold); }
  if (settings.fontFamily) { fontFamily = settings.fontFamily; els.btnFontFamily.classList.toggle('active', fontFamily !== 'sans'); els.fontFamilyLabel.textContent = FONT_LABELS[fontFamily]; }
  if (settings.align) { align = settings.align; els.btnAlign.classList.toggle('active', align !== 'center'); }
  if (settings.opacity !== undefined) { opacity = settings.opacity; els.opacitySlider.value = opacity; }
  if (settings.lineMode) { lineMode = settings.lineMode; els.lineModeLabel.textContent = lineMode === 'single' ? '单行' : '双行'; els.btnLineMode.classList.toggle('active', lineMode === 'single'); }
  if (settings.bgTransparent !== undefined) { bgTransparent = settings.bgTransparent; els.btnBgTransparent.classList.toggle('active', bgTransparent); }
  if (settings.locked) { locked = true; els.btnLock.classList.add('active'); }
});

function updateColorBtns() {
  document.querySelectorAll('.color-btn').forEach(b => b.classList.toggle('active', b.dataset.scheme === colorScheme));
}

updatePlayPauseIcon();
updateColorBtns();
