/* ===== 频谱外部控制面板 ===== */
const els = {
  panel: document.getElementById('panel'),
  tabBasic: document.getElementById('tabBasic'),
  tabAdvanced: document.getElementById('tabAdvanced'),
  pageBasic: document.getElementById('pageBasic'),
  pageAdvanced: document.getElementById('pageAdvanced'),
  btnPrev: document.getElementById('btnPrev'),
  btnPlayPause: document.getElementById('btnPlayPause'),
  btnNext: document.getElementById('btnNext'),
  btnStyle: document.getElementById('btnStyle'),
  styleLabel: document.getElementById('styleLabel'),
  opacitySlider: document.getElementById('opacitySlider'),
  btnMirror: document.getElementById('btnMirror'),
  btnBgTransparent: document.getElementById('btnBgTransparent'),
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
let style = 'bars', colorScheme = 'blue-purple', opacity = 100;
let mirror = false, bgTransparent = false, locked = false, isPlaying = false;

const STYLES = ['bars', 'mirror', 'wave', 'radial'];
const STYLE_LABELS = { bars: '竖条', mirror: '镜像', wave: '波形', radial: '圆形' };
const SCHEMES = ['blue-purple', 'orange-red', 'green-cyan', 'pink-purple', 'rainbow'];

/* ===== 播放控制 ===== */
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

/* ===== 风格切换 ===== */
els.btnStyle.onclick = (e) => {
  e.stopPropagation();
  const idx = STYLES.indexOf(style);
  style = STYLES[(idx + 1) % STYLES.length];
  els.styleLabel.textContent = STYLE_LABELS[style];
  els.btnStyle.classList.toggle('active', style !== 'bars');
  applySettings();
  showHint('频谱风格：' + STYLE_LABELS[style]);
};

/* ===== 配色 ===== */
document.querySelectorAll('.color-btn').forEach(btn => {
  btn.onclick = (e) => {
    e.stopPropagation();
    colorScheme = btn.dataset.scheme;
    document.querySelectorAll('.color-btn').forEach(b => b.classList.toggle('active', b.dataset.scheme === colorScheme));
    applySettings();
  };
});

/* ===== 透明度 ===== */
els.opacitySlider.oninput = (e) => { e.stopPropagation(); opacity = parseInt(e.target.value); applySettings(); };

/* ===== 镜像 ===== */
els.btnMirror.onclick = (e) => { e.stopPropagation(); mirror = !mirror; els.btnMirror.classList.toggle('active', mirror); applySettings(); };

/* ===== 背景透明 ===== */
els.btnBgTransparent.onclick = (e) => {
  e.stopPropagation();
  bgTransparent = !bgTransparent;
  els.btnBgTransparent.classList.toggle('active', bgTransparent);
  applySettings();
  showHint(bgTransparent ? '背景已透明' : '背景已显示');
};

/* ===== 锁定/解锁 ===== */
els.btnLock.onclick = async (e) => { e.stopPropagation(); await window.api.spectrumToggleLock(); };
window.api.onSpectrumLockChanged((newLocked) => {
  locked = newLocked;
  els.btnLock.classList.toggle('active', locked);
  showHint(locked ? '已锁定·鼠标穿透' : '已解锁·可拖动调整');
});

/* ===== 关闭 ===== */
els.btnClose.onclick = (e) => { e.stopPropagation(); window.api.closeSpectrum(); };

/* ===== 提示 ===== */
let hintTimeout = null;
function showHint(text) {
  els.lockHint.textContent = text;
  els.lockHint.classList.add('show');
  if (hintTimeout) clearTimeout(hintTimeout);
  hintTimeout = setTimeout(() => els.lockHint.classList.remove('show'), 2000);
}

/* ===== 应用设置到频谱窗口 ===== */
function applySettings() {
  window.api.spectrumApplySettings({ style, colorScheme, opacity, mirror, bgTransparent });
}

/* ===== 鼠标事件 ===== */
document.addEventListener('mouseenter', () => window.api.spectrumPanelMouse(true));
document.addEventListener('mouseleave', () => window.api.spectrumPanelMouse(false));

/* ===== 播放状态同步 ===== */
window.api.onSpectrumPlayState((playing) => {
  isPlaying = playing;
  updatePlayPauseIcon();
});

/* ===== 接收初始设置 ===== */
window.api.onSpectrumSettings((settings) => {
  if (settings.style) { style = settings.style; els.styleLabel.textContent = STYLE_LABELS[style]; els.btnStyle.classList.toggle('active', style !== 'bars'); }
  if (settings.colorScheme) { colorScheme = settings.colorScheme; updateColorBtns(); }
  if (settings.opacity !== undefined) { opacity = settings.opacity; els.opacitySlider.value = opacity; }
  if (settings.mirror !== undefined) { mirror = settings.mirror; els.btnMirror.classList.toggle('active', mirror); }
  if (settings.bgTransparent !== undefined) { bgTransparent = settings.bgTransparent; els.btnBgTransparent.classList.toggle('active', bgTransparent); }
  if (settings.locked) { locked = true; els.btnLock.classList.add('active'); }
});

function updateColorBtns() {
  document.querySelectorAll('.color-btn').forEach(b => b.classList.toggle('active', b.dataset.scheme === colorScheme));
}

updatePlayPauseIcon();
updateColorBtns();
