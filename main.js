const { app, BrowserWindow, ipcMain, dialog, Tray, Menu, nativeImage, shell, screen, nativeTheme } = require('electron');
const path = require('path');
const fs = require('fs');
const os = require('os');
const ttsService = require('./src/tts-service');
const flacTags = require('./src/flac-tags');
const lyricsSearch = require('./src/lyrics-search');
const audioTags = require('./src/audio-tags');      // 统一标签/歌词/封面写入路由
const coverSearch = require('./src/cover-search');  // 专辑封面在线搜索
let nodeId3 = null;
try { nodeId3 = require('node-id3'); } catch (e) { console.warn('node-id3 未安装，MP3标签编辑不可用'); }

let win = null;
let lyricsWin = null;
let lyricsControlPanelWin = null;
let spectrumWin = null;
let spectrumControlPanelWin = null;
let tray = null;
let isQuitting = false;          // 区分"关闭"和"退出"
let ttsEngine = 'edge-tts';      // 'edge-tts' | 'web-speech'
const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural';
let currentVoice = DEFAULT_VOICE;
let appTheme = 'dark';           // 'dark' | 'light' | 'auto'

/* ---------- 用户配置持久化 ---------- */
const CONFIG_FILE = path.join(app.getPath('userData'), 'config.json');

function loadConfig() {
  try {
    if (fs.existsSync(CONFIG_FILE)) {
      return JSON.parse(fs.readFileSync(CONFIG_FILE, 'utf-8'));
    }
  } catch (e) {
    console.error('读取配置失败:', e);
  }
  return {};
}

function saveConfig(config) {
  try {
    fs.writeFileSync(CONFIG_FILE, JSON.stringify(config, null, 2), 'utf-8');
  } catch (e) {
    console.error('保存配置失败:', e);
  }
}

// 启动时恢复配置
const savedConfig = loadConfig();
if (savedConfig.voice) currentVoice = savedConfig.voice;
if (savedConfig.ttsEngine) ttsEngine = savedConfig.ttsEngine;
if (savedConfig.theme) appTheme = savedConfig.theme;

// 计算实际应用的主题（auto 模式跟随系统）
function getEffectiveTheme() {
  if (appTheme === 'auto') return nativeTheme.shouldUseDarkColors ? 'dark' : 'light';
  return appTheme;
}

// 系统主题变化时通知渲染进程（仅 auto 模式下）
nativeTheme.on('updated', () => {
  if (appTheme === 'auto') {
    const effective = getEffectiveTheme();
    if (win && !win.isDestroyed()) win.webContents.send('theme:changed', effective);
    // 主窗口背景色跟随主题
    if (win && !win.isDestroyed()) {
      win.setBackgroundColor(effective === 'dark' ? '#0d0d12' : '#f0f0f5');
    }
  }
});

/* Chromium(Electron) 内核实测可解码的音频容器（详见兼容性说明）。
   WMA / APE / WavPack / DSD(dsf,dff) / AC3 / DTS / AMR / MIDI / AIFF 内核没有解码器，
   不出现在"选择文件"对话框里；但文件夹扫描仍会收录，交给渲染进程提示"已跳过"，
   避免用户疑惑"为什么少了几个文件"。 */
const AUDIO_EXTS = [
  '.mp3', '.flac', '.wav', '.m4a', '.m4b', '.mp4', '.aac',
  '.ogg', '.oga', '.opus', '.weba', '.webm', '.mka'
];
const AUDIO_EXTS_SCAN = AUDIO_EXTS.concat([
  '.wma', '.ape', '.wv', '.dsf', '.dff', '.aif', '.aiff',
  '.ac3', '.eac3', '.dts', '.amr', '.mid', '.midi', '.tta', '.mpc'
]);

function createWindow() {
  const effective = getEffectiveTheme();
  win = new BrowserWindow({
    width: 1040,
    height: 700,
    minWidth: 820,
    minHeight: 560,
    frame: false,
    transparent: false,
    backgroundColor: effective === 'dark' ? '#0d0d12' : '#f0f0f5',
    titleBarStyle: 'hidden',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      webSecurity: false,
      backgroundThrottling: false
    }
  });

  win.loadFile(path.join(__dirname, 'src', 'index.html'));
  win.once('ready-to-show', () => {
    win.show();
    // 推送初始主题到渲染进程
    win.webContents.send('theme:changed', effective);
  });

  // 渲染进程崩溃处理：输出崩溃原因，方便排查
  win.webContents.on('render-process-gone', (event, details) => {
    console.error('[Main] 渲染进程异常退出:', details.reason, details.exitCode);
  });

  if (process.argv.includes('--dev')) {
    win.webContents.openDevTools({ mode: 'detach' });
  }

  win.on('maximize', () => win.webContents.send('window:maximized', true));
  win.on('unmaximize', () => win.webContents.send('window:maximized', false));

  // 拦截关闭事件：默认最小化到托盘（除非用户显式退出）
  win.on('close', (e) => {
    if (!isQuitting) {
      e.preventDefault();
      win.hide();
      // 首次隐藏时提示
      if (tray && !tray.__hasShownTip) {
        tray.__hasShownTip = true;
        try { tray.displayBalloon({ title: '液态音乐', content: '已最小化到系统托盘，双击图标可恢复窗口' }); } catch {}
      }
    } else {
      // 真正退出时连带关闭桌面歌词和桌面频谱
      if (lyricsWin && !lyricsWin.isDestroyed()) lyricsWin.close();
      if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) lyricsControlPanelWin.close();
      if (spectrumWin && !spectrumWin.isDestroyed()) spectrumWin.close();
      if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) spectrumControlPanelWin.close();
    }
  });
}

function createLyricsWindow() {
  if (lyricsWin && !lyricsWin.isDestroyed()) {
    lyricsWin.show();
    return lyricsWin;
  }
  // 读取保存的窗口位置和大小
  const config = loadConfig();
  const lyricsConfig = config.desktopLyrics || {};
  const winBounds = lyricsConfig.bounds || { width: 900, height: 210, x: 100, y: 40 };
  lyricsWin = new BrowserWindow({
    width: winBounds.width || 900,
    height: winBounds.height || 210,
    x: winBounds.x || 100,
    y: winBounds.y || 40,
    minWidth: 200,
    minHeight: 30,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  lyricsWin.loadFile(path.join(__dirname, 'src', 'desktop-lyrics.html'));
  lyricsWin.setIgnoreMouseEvents(false);
  lyricsWin.once('ready-to-show', () => {
    lyricsWin.show();
    lyricsWin.setAlwaysOnTop(true, 'normal');
    // 恢复锁定状态
    if (lyricsConfig.locked) {
      lyricsWin.setIgnoreMouseEvents(true, { forward: true });
    }
    // 推送保存的设置
    lyricsWin.webContents.send('lyrics:settings', {
      fontSize: lyricsConfig.fontSize || 28,
      colorScheme: lyricsConfig.colorScheme || 'white-blue',
      karaoke: lyricsConfig.karaoke !== undefined ? lyricsConfig.karaoke : true,
      bold: lyricsConfig.bold !== undefined ? lyricsConfig.bold : true,
      fontFamily: lyricsConfig.fontFamily || 'sans',
      align: lyricsConfig.align || 'center',
      opacity: lyricsConfig.opacity !== undefined ? lyricsConfig.opacity : 100,
      locked: lyricsConfig.locked || false,
      lineMode: lyricsConfig.lineMode || 'double',
      bgTransparent: lyricsConfig.bgTransparent || false
    });
    // 推送窗口位置（用于工具栏智能定位）
    setTimeout(() => sendLyricsPosition(), 200);
    // 创建设置按钮悬浮窗
    createLyricsControlPanel();
  });
  // 保存窗口位置变化
  let saveBoundsTimeout = null;
  const saveBounds = () => {
    if (saveBoundsTimeout) clearTimeout(saveBoundsTimeout);
    saveBoundsTimeout = setTimeout(() => {
      if (!lyricsWin || lyricsWin.isDestroyed()) return;
      const cfg = loadConfig();
      if (!cfg.desktopLyrics) cfg.desktopLyrics = {};
      cfg.desktopLyrics.bounds = lyricsWin.getBounds();
      saveConfig(cfg);
    }, 500);
  };
  lyricsWin.on('resize', saveBounds);
  lyricsWin.on('move', () => { saveBounds(); sendLyricsPosition(); updateLyricsControlPanelPosition(); });
  lyricsWin.on('resize', () => { sendLyricsPosition(); updateLyricsControlPanelPosition(); });
  lyricsWin.on('close', () => {
    // 强制同步保存 bounds 和设置，避免防抖丢失
    const cfg = loadConfig();
    if (!cfg.desktopLyrics) cfg.desktopLyrics = {};
    try { cfg.desktopLyrics.bounds = lyricsWin.getBounds(); } catch (e) {}
    saveConfig(cfg);
  });
  lyricsWin.on('closed', () => { lyricsWin = null; closeLyricsControlPanel(); });
  return lyricsWin;
}

// 根据字体大小和行数模式计算歌词窗口最小高度
function calcLyricsMinHeight(fontSize, lineMode) {
  const LINE_HEIGHT = 1.4;
  const PADDING = 16; // 上下各 8px
  const SUB_MARGIN = 6;
  const MIN_SUB_SIZE = 11;
  const EXTRA = 8; // 余量
  const mainH = fontSize * LINE_HEIGHT;
  if (lineMode === 'single') {
    return Math.max(48, Math.round(mainH + PADDING + EXTRA));
  }
  const subSize = Math.max(MIN_SUB_SIZE, Math.round(fontSize * 0.5));
  const subH = subSize * LINE_HEIGHT;
  return Math.max(48, Math.round(mainH + subH + SUB_MARGIN + PADDING + EXTRA));
}

/* ---------- 歌词外部控制面板 ---------- */
function createLyricsControlPanel() {
  if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) {
    lyricsControlPanelWin.show();
    lyricsControlPanelWin.setAlwaysOnTop(true, 'screen-saver');
    updateLyricsControlPanelPosition();
    return;
  }

  lyricsControlPanelWin = new BrowserWindow({
    width: 340,
    height: 110,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  lyricsControlPanelWin.loadFile(path.join(__dirname, 'src', 'lyrics-control-panel.html'));
  lyricsControlPanelWin.once('ready-to-show', () => {
    lyricsControlPanelWin.show();
    lyricsControlPanelWin.setAlwaysOnTop(true, 'screen-saver');
    updateLyricsControlPanelPosition();
  });
  lyricsControlPanelWin.on('closed', () => { lyricsControlPanelWin = null; });
}

function closeLyricsControlPanel() {
  if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) {
    lyricsControlPanelWin.close();
    lyricsControlPanelWin = null;
  }
}

function updateLyricsControlPanelPosition() {
  if (!lyricsControlPanelWin || lyricsControlPanelWin.isDestroyed()) return;
  if (!lyricsWin || lyricsWin.isDestroyed()) return;

  const lyricsBounds = lyricsWin.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: lyricsBounds.x + lyricsBounds.width / 2,
    y: lyricsBounds.y + lyricsBounds.height / 2
  });
  const workArea = display.workArea;

  const PANEL_W = 340, PANEL_H = 110;
  const GAP = 8;

  // 默认放在歌词窗口右下角外侧
  let px = lyricsBounds.x + lyricsBounds.width + GAP;
  let py = lyricsBounds.y + lyricsBounds.height - PANEL_H;

  // 右边界检测
  if (px + PANEL_W > workArea.x + workArea.width) {
    px = lyricsBounds.x - PANEL_W - GAP;
  }
  // 左边界检测
  if (px < workArea.x) {
    if (lyricsBounds.x + lyricsBounds.width + PANEL_W + GAP <= workArea.x + workArea.width) {
      px = lyricsBounds.x + lyricsBounds.width + GAP;
    } else {
      px = workArea.x + GAP;
    }
  }
  // 下/上边界检测
  py = Math.max(workArea.y, Math.min(py, workArea.y + workArea.height - PANEL_H));

  lyricsControlPanelWin.setBounds({ x: Math.round(px), y: Math.round(py), width: PANEL_W, height: PANEL_H });
}

/* ---------- 频谱外部控制面板 ---------- */
function createSpectrumControlPanel() {
  if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) {
    spectrumControlPanelWin.show();
    spectrumControlPanelWin.setAlwaysOnTop(true, 'screen-saver');
    updateSpectrumControlPanelPosition();
    return;
  }

  spectrumControlPanelWin = new BrowserWindow({
    width: 340,
    height: 110,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });
  spectrumControlPanelWin.loadFile(path.join(__dirname, 'src', 'spectrum-control-panel.html'));
  spectrumControlPanelWin.once('ready-to-show', () => {
    spectrumControlPanelWin.show();
    spectrumControlPanelWin.setAlwaysOnTop(true, 'screen-saver');
    updateSpectrumControlPanelPosition();
  });
  spectrumControlPanelWin.on('closed', () => { spectrumControlPanelWin = null; });
}

function closeSpectrumControlPanel() {
  if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) {
    spectrumControlPanelWin.close();
    spectrumControlPanelWin = null;
  }
}

function updateSpectrumControlPanelPosition() {
  if (!spectrumControlPanelWin || spectrumControlPanelWin.isDestroyed()) return;
  if (!spectrumWin || spectrumWin.isDestroyed()) return;

  const bounds = spectrumWin.getBounds();
  const display = screen.getDisplayNearestPoint({
    x: bounds.x + bounds.width / 2,
    y: bounds.y + bounds.height / 2
  });
  const workArea = display.workArea;

  const PANEL_W = 340, PANEL_H = 110;
  const GAP = 8;

  let px = bounds.x + bounds.width + GAP;
  let py = bounds.y;

  if (px + PANEL_W > workArea.x + workArea.width) {
    px = bounds.x - PANEL_W - GAP;
  }
  if (px < workArea.x) {
    if (bounds.x + bounds.width + PANEL_W + GAP <= workArea.x + workArea.width) {
      px = bounds.x + bounds.width + GAP;
    } else {
      px = workArea.x + GAP;
    }
  }
  py = Math.max(workArea.y, Math.min(py, workArea.y + workArea.height - PANEL_H));

  spectrumControlPanelWin.setBounds({ x: Math.round(px), y: Math.round(py), width: PANEL_W, height: PANEL_H });
}

// 约束桌面歌词窗口不超出屏幕边界，并支持贴边吸附
function constrainLyricsToScreen() {
  if (!lyricsWin || lyricsWin.isDestroyed()) return;
  const bounds = lyricsWin.getBounds();
  const display = screen.getDisplayNearestPoint({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  const db = display.bounds;
  const workArea = display.workArea; // 工作区（排除任务栏）
  // 确保窗口至少 80% 在屏幕工作区内
  const minVisible = Math.min(bounds.width, bounds.height) * 0.2;
  let newX = bounds.x;
  let newY = bounds.y;
  // 左边界
  if (bounds.x + bounds.width - minVisible < workArea.x) newX = workArea.x - bounds.width + minVisible;
  // 右边界
  if (bounds.x + minVisible > workArea.x + workArea.width) newX = workArea.x + workArea.width - minVisible;
  // 上边界
  if (bounds.y + bounds.height - minVisible < workArea.y) newY = workArea.y - bounds.height + minVisible;
  // 下边界
  if (bounds.y + minVisible > workArea.y + workArea.height) newY = workArea.y + workArea.height - minVisible;
  if (newX !== bounds.x || newY !== bounds.y) {
    lyricsWin.setPosition(Math.round(newX), Math.round(newY));
    return; // 边界约束优先，不再做贴边吸附
  }

  // 贴边吸附：20px 阈值
  const threshold = 20;
  if (Math.abs(bounds.x - workArea.x) <= threshold) newX = workArea.x;
  if (Math.abs(bounds.x + bounds.width - (workArea.x + workArea.width)) <= threshold) newX = workArea.x + workArea.width - bounds.width;
  if (Math.abs(bounds.y - workArea.y) <= threshold) newY = workArea.y;
  if (Math.abs(bounds.y + bounds.height - (workArea.y + workArea.height)) <= threshold) newY = workArea.y + workArea.height - bounds.height;
  if (newX !== bounds.x || newY !== bounds.y) {
    lyricsWin.setPosition(Math.round(newX), Math.round(newY));
  }
}

// 推送桌面歌词窗口在屏幕上的位置信息（用于工具栏智能定位）
function sendLyricsPosition() {
  if (!lyricsWin || lyricsWin.isDestroyed()) return;
  const winBounds = lyricsWin.getBounds();
  const display = screen.getDisplayNearestPoint({ x: winBounds.x + 50, y: winBounds.y + 50 });
  const db = display.bounds;
  lyricsWin.webContents.send('lyrics:position', {
    winX: winBounds.x,
    winY: winBounds.y,
    winWidth: winBounds.width,
    winHeight: winBounds.height,
    screenX: db.x,
    screenY: db.y,
    screenWidth: db.width,
    screenHeight: db.height
  });
}

function toggleLyricsWindow(show) {
  if (show) {
    createLyricsWindow();
  } else if (lyricsWin && !lyricsWin.isDestroyed()) {
    lyricsWin.close();
    lyricsWin = null;
    closeLyricsControlPanel();
  }
}

function sendLyricsUpdate(payload) {
  if (lyricsWin && !lyricsWin.isDestroyed()) {
    lyricsWin.webContents.send('lyrics:update', payload);
  }
}

/* ---------- 桌面频谱 ---------- */
function createSpectrumWindow() {
  if (spectrumWin && !spectrumWin.isDestroyed()) {
    spectrumWin.show();
    return spectrumWin;
  }
  const config = loadConfig();
  const spectrumConfig = config.desktopSpectrum || {};
  const winBounds = spectrumConfig.bounds || { width: 600, height: 140, x: 150, y: 200 };

  spectrumWin = new BrowserWindow({
    width: winBounds.width || 600,
    height: winBounds.height || 140,
    x: winBounds.x || 150,
    y: winBounds.y || 200,
    minWidth: 120,
    minHeight: 30,
    frame: false,
    transparent: true,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: true,
    minimizable: false,
    maximizable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false
    }
  });
  spectrumWin.loadFile(path.join(__dirname, 'src', 'desktop-spectrum.html'));
  spectrumWin.setIgnoreMouseEvents(false);
  spectrumWin.once('ready-to-show', () => {
    spectrumWin.show();
    spectrumWin.setAlwaysOnTop(true, 'normal');
    // 恢复锁定状态
    if (spectrumConfig.locked) {
      spectrumWin.setIgnoreMouseEvents(true, { forward: true });
    }
    // 推送保存的设置
    spectrumWin.webContents.send('spectrum:settings', {
      style: spectrumConfig.style || 'bars',
      colorScheme: spectrumConfig.colorScheme || 'blue-purple',
      opacity: spectrumConfig.opacity !== undefined ? spectrumConfig.opacity : 100,
      mirror: spectrumConfig.mirror || false,
      bgTransparent: spectrumConfig.bgTransparent || false,
      locked: spectrumConfig.locked || false
    });
    setTimeout(() => sendSpectrumPosition(), 200);
    // 创建频谱控制面板
    createSpectrumControlPanel();
  });
  // 保存窗口位置变化
  let saveBoundsTimeout = null;
  const saveBounds = () => {
    if (saveBoundsTimeout) clearTimeout(saveBoundsTimeout);
    saveBoundsTimeout = setTimeout(() => {
      if (!spectrumWin || spectrumWin.isDestroyed()) return;
      const cfg = loadConfig();
      if (!cfg.desktopSpectrum) cfg.desktopSpectrum = {};
      cfg.desktopSpectrum.bounds = spectrumWin.getBounds();
      saveConfig(cfg);
    }, 500);
  };
  spectrumWin.on('resize', () => { saveBounds(); sendSpectrumPosition(); updateSpectrumControlPanelPosition(); });
  spectrumWin.on('move', () => { saveBounds(); sendSpectrumPosition(); updateSpectrumControlPanelPosition(); });
  spectrumWin.on('close', () => {
    const cfg = loadConfig();
    if (!cfg.desktopSpectrum) cfg.desktopSpectrum = {};
    try { cfg.desktopSpectrum.bounds = spectrumWin.getBounds(); } catch (e) {}
    saveConfig(cfg);
  });
  spectrumWin.on('closed', () => { spectrumWin = null; closeSpectrumControlPanel(); });
  return spectrumWin;
}

function toggleSpectrumWindow(show) {
  if (show) {
    createSpectrumWindow();
  } else if (spectrumWin && !spectrumWin.isDestroyed()) {
    spectrumWin.close();
    spectrumWin = null;
    closeSpectrumControlPanel();
  }
}

// 约束桌面频谱窗口不超出屏幕边界，并支持贴边吸附
function constrainSpectrumToScreen() {
  if (!spectrumWin || spectrumWin.isDestroyed()) return;
  const bounds = spectrumWin.getBounds();
  const display = screen.getDisplayNearestPoint({ x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 });
  const workArea = display.workArea;
  const minVisible = Math.min(bounds.width, bounds.height) * 0.2;
  let newX = bounds.x;
  let newY = bounds.y;
  if (bounds.x + bounds.width - minVisible < workArea.x) newX = workArea.x - bounds.width + minVisible;
  if (bounds.x + minVisible > workArea.x + workArea.width) newX = workArea.x + workArea.width - minVisible;
  if (bounds.y + bounds.height - minVisible < workArea.y) newY = workArea.y - bounds.height + minVisible;
  if (bounds.y + minVisible > workArea.y + workArea.height) newY = workArea.y + workArea.height - minVisible;
  if (newX !== bounds.x || newY !== bounds.y) {
    spectrumWin.setPosition(Math.round(newX), Math.round(newY));
    return; // 边界约束优先，不再做贴边吸附
  }

  // 贴边吸附：20px 阈值
  const threshold = 20;
  if (Math.abs(bounds.x - workArea.x) <= threshold) newX = workArea.x;
  if (Math.abs(bounds.x + bounds.width - (workArea.x + workArea.width)) <= threshold) newX = workArea.x + workArea.width - bounds.width;
  if (Math.abs(bounds.y - workArea.y) <= threshold) newY = workArea.y;
  if (Math.abs(bounds.y + bounds.height - (workArea.y + workArea.height)) <= threshold) newY = workArea.y + workArea.height - bounds.height;
  if (newX !== bounds.x || newY !== bounds.y) {
    spectrumWin.setPosition(Math.round(newX), Math.round(newY));
  }
}

// 推送桌面频谱窗口位置（用于工具栏智能定位）
function sendSpectrumPosition() {
  if (!spectrumWin || spectrumWin.isDestroyed()) return;
  const winBounds = spectrumWin.getBounds();
  const display = screen.getDisplayNearestPoint({ x: winBounds.x + 50, y: winBounds.y + 50 });
  const db = display.bounds;
  spectrumWin.webContents.send('spectrum:position', {
    winX: winBounds.x,
    winY: winBounds.y,
    winWidth: winBounds.width,
    winHeight: winBounds.height,
    screenX: db.x,
    screenY: db.y,
    screenWidth: db.width,
    screenHeight: db.height
  });
}

function createTray() {
  // 托盘图标与软件图标统一：蓝紫渐变圆角方块 + 白色音符
  // Windows 优先加载多尺寸 ICO（系统按 DPI 自动选帧，16/20/24/32… 更清晰），其余回退 PNG
  const assetsDir = path.join(__dirname, 'assets');
  const candidates = process.platform === 'win32'
    ? ['tray-icon.ico', 'tray-icon.png']
    : ['tray-icon.png', 'tray-icon@2x.png'];
  let icon = nativeImage.createEmpty();
  for (const name of candidates) {
    const p = path.join(assetsDir, name);
    try {
      if (!fs.existsSync(p)) continue;
      const img = nativeImage.createFromPath(p);
      if (img && !img.isEmpty()) { icon = img; break; }
    } catch (_) {}
  }

  tray = new Tray(icon);
  tray.setToolTip('液态音乐');

  const updateMenu = () => {
    const contextMenu = Menu.buildFromTemplate([
      { label: '显示主窗口', click: () => { win.show(); win.focus(); } },
      { type: 'separator' },
      { label: '播放/暂停', click: () => win && win.webContents.send('tray:toggle-play') },
      { label: '上一首', click: () => win && win.webContents.send('tray:prev') },
      { label: '下一首', click: () => win && win.webContents.send('tray:next') },
      { type: 'separator' },
      {
        label: '桌面歌词',
        submenu: [
          { label: '显示/隐藏桌面歌词', click: () => win && win.webContents.send('tray:toggle-lyrics') },
          { label: '锁定/解锁桌面歌词', click: () => win && win.webContents.send('tray:toggle-lyrics-lock') }
        ]
      },
      {
        label: '桌面频谱',
        submenu: [
          { label: '显示/隐藏桌面频谱', click: () => win && win.webContents.send('tray:toggle-spectrum') },
          { label: '锁定/解锁桌面频谱', click: () => win && win.webContents.send('tray:toggle-spectrum-lock') }
        ]
      },
      { type: 'separator' },
      { label: '退出', click: () => { isQuitting = true; app.quit(); } }
    ]);
    tray.setContextMenu(contextMenu);
  };
  updateMenu();

  tray.on('double-click', () => {
    if (win.isVisible()) win.hide();
    else { win.show(); win.focus(); }
  });
  tray.on('click', () => {
    if (win.isVisible()) win.hide();
    else { win.show(); win.focus(); }
  });
}

// 单实例锁：避免重复启动
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (win) { if (!win.isVisible()) win.show(); win.focus(); }
  });

  app.whenReady().then(() => {
    createWindow();
    createTray();
  });
}

app.on('window-all-closed', (e) => {
  // 不退出，保持后台运行
  if (process.platform !== 'darwin') e.preventDefault?.();
});

app.on('before-quit', () => { isQuitting = true; });
app.on('will-quit', () => { isQuitting = true; });

app.on('activate', () => {
  if (BrowserWindow.getAllWindows().length === 0) createWindow();
  else if (win) { win.show(); win.focus(); }
});

/* ---------- 窗口控制 ---------- */
ipcMain.on('window:minimize', () => win && win.minimize());
ipcMain.on('window:maximize', () => {
  if (!win) return;
  if (win.isMaximized()) win.unmaximize();
  else win.maximize();
});
ipcMain.on('window:close', () => win && win.close());
ipcMain.on('window:hide-to-tray', () => win && win.hide());
ipcMain.on('app:quit', () => { isQuitting = true; app.quit(); });
ipcMain.handle('window:is-maximized', () => win ? win.isMaximized() : false);

/* ---------- 文件 / 文件夹选择 ---------- */
ipcMain.handle('dialog:open-files', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: '选择音乐文件',
    filters: [{ name: '音频文件', extensions: AUDIO_EXTS.map(e => e.slice(1)) }],
    properties: ['openFile', 'multiSelections']
  });
  if (result.canceled || result.filePaths.length === 0) return [];
  return result.filePaths;
});

ipcMain.handle('dialog:open-folder', async () => {
  const result = await dialog.showOpenDialog(win, {
    title: '选择音乐文件夹',
    properties: ['openDirectory']
  });
  if (result.canceled || result.filePaths.length === 0) return [];
  return scanFolder(result.filePaths[0]);
});

function scanFolder(dir) {
  const results = [];
  let stack = [dir];
  while (stack.length) {
    const current = stack.pop();
    let entries;
    try { entries = fs.readdirSync(current, { withFileTypes: true }); }
    catch { continue; }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        stack.push(full);
      } else if (AUDIO_EXTS_SCAN.includes(path.extname(entry.name).toLowerCase())) {
        results.push(full);
      }
    }
  }
  return results.sort((a, b) => a.localeCompare(b, 'zh'));
}

/* ---------- 读取音频元数据（含专辑封面、歌词） ---------- */
let metadataModule = null;
async function getMetadataModule() {
  if (!metadataModule) {
    metadataModule = await import('music-metadata');
  }
  return metadataModule;
}

// 深度安全取值
function safeGet(obj, path, def) {
  const parts = path.split('.');
  let cur = obj;
  for (const p of parts) {
    if (cur == null || typeof cur !== 'object') return def;
    cur = cur[p];
  }
  return cur === undefined ? def : cur;
}

// 从 music-metadata 结果中尽可能提取歌词文本
// 支持多种歌词结构：纯文本、USLT、SYLT 同步歌词
function extractLyrics(meta) {
  // 1. common.lyrics（USLT / SYLT 标准化后的数组）
  const commonLyrics = safeGet(meta, 'common.lyrics', []);
  if (Array.isArray(commonLyrics) && commonLyrics.length > 0) {
    const first = commonLyrics[0];
    // 纯文本歌词（字符串）
    if (typeof first === 'string' && first.trim()) return first.trim();
    // 对象结构
    if (first && typeof first === 'object') {
      // SYLT 同步歌词: { contentType, timeStampFormat, syncText: [{timestamp, text}] }
      if (first.syncText && Array.isArray(first.syncText) && first.syncText.length > 0) {
        return syltToLrc(first);
      }
      // USLT 结构: { language, description, text }
      const text = first.text || first.lyrics || first.description || first.value;
      if (text && typeof text === 'string' && text.trim()) return text.trim();
    }
  }

  // 2. common.comment 中可能含有歌词（需含时间标签才判定为歌词）
  const comments = safeGet(meta, 'common.comment', []);
  if (Array.isArray(comments) && comments.length > 0) {
    const first = comments[0];
    const text = typeof first === 'string' ? first : (first && first.text);
    if (text && text.includes('[') && /\[\d{1,2}:\d{1,2}/.test(text)) return text.trim();
  }

  // 3. 扫描 native 标签
  const native = safeGet(meta, 'native', {});
  for (const [format, frames] of Object.entries(native)) {
    if (!frames || !Array.isArray(frames)) continue;
    for (const frame of frames) {
      const id = (frame.id || '').toUpperCase();
      if (['USLT', 'SYLT', 'LYRICS', 'UNSYNCEDLYRICS'].includes(id)) {
        // SYLT 帧处理
        if (id === 'SYLT' && frame.value && frame.value.syncText) {
          return syltToLrc(frame.value);
        }
        const val = frame.value;
        // 对象结构（含 syncText）
        if (val && typeof val === 'object' && val.syncText) {
          return syltToLrc(val);
        }
        // 字符串结构
        const text = typeof val === 'string' ? val :
                     (val && typeof val === 'object' ? (val.text || val.lyrics || val.description) : '');
        if (text && typeof text === 'string' && text.trim()) return text.trim();
      }
      // FLAC/Vorbis 注释中常见的 LYRICS 键
      const frameIdLower = (frame.id || '').toLowerCase();
      if (frameIdLower === 'lyrics' || frameIdLower === 'lyric' || frameIdLower === 'unsyncedlyrics') {
        const text = frame.value || frame.text;
        if (text && typeof text === 'string' && text.trim()) return text.trim();
      }
    }
  }

  return null;
}

// 将 SYLT 同步歌词转为 LRC 格式文本
// SYLT 结构: { contentType, timeStampFormat, syncText: [{timestamp, text}] }
// timestamp 单位取决于 timeStampFormat: 2=毫秒, 1=帧
// text 内可能含 <mm:ss.cc> 内联时间戳（需清理）
function syltToLrc(sylt) {
  if (!sylt || !sylt.syncText || !Array.isArray(sylt.syncText)) return null;
  const isMsFormat = sylt.timeStampFormat === 2; // 2=毫秒, 1=帧
  const lines = [];
  for (const entry of sylt.syncText) {
    if (!entry) continue;
    let timeSec;
    if (isMsFormat) {
      timeSec = (entry.timestamp || 0) / 1000;
    } else {
      // 帧格式，假设 75 帧/秒
      timeSec = (entry.timestamp || 0) / 75;
    }
    // 清理内联时间戳 <mm:ss.cc>
    let text = (entry.text || '').replace(/<\d{1,2}:\d{1,2}\.\d{1,3}>/g, '');
    text = text.trim();
    if (!text) text = '♪';
    // 转为 [mm:ss.cc] LRC 格式
    const min = Math.floor(timeSec / 60);
    const sec = Math.floor(timeSec % 60);
    const ms = Math.round((timeSec % 1) * 100);
    const lrcTime = `[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]`;
    lines.push(`${lrcTime}${text}`);
  }
  return lines.length > 0 ? lines.join('\n') : null;
}

// 从 music-metadata 结果中提取最佳封面，返回 data URL
function extractPicture(meta) {
  const pictures = safeGet(meta, 'common.picture', []);
  if (!Array.isArray(pictures) || pictures.length === 0) return null;
  // 优先选封面类型为 3(CoverFront) 的图片，否则第一张
  let pic = pictures.find(p => p.type === 'Cover (front)' || p.typeId === 3) || pictures[0];
  if (!pic || !pic.data) return null;
  let mime = pic.format || 'image/jpeg';
  // 修复扩展名格式（如 'jpg'）=> 'image/jpeg'
  if (!mime.includes('/')) {
    const map = { jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png', gif: 'image/gif', bmp: 'image/bmp', webp: 'image/webp' };
    mime = map[mime.toLowerCase()] || `image/${mime}`;
  }
  // 关键修复: music-metadata 10.x 的 pic.data 是 Uint8Array，不是 Buffer
  // Uint8Array.toString('base64') 返回逗号分隔数字，必须用 Buffer.from() 转换
  const base64 = Buffer.from(pic.data).toString('base64');
  return `data:${mime};base64,${base64}`;
}

// 读取同名 .lrc 歌词文件
function readLocalLrc(filePath) {
  const dir = path.dirname(filePath);
  const base = path.basename(filePath, path.extname(filePath));
  const candidates = [
    path.join(dir, base + '.lrc'),
    path.join(dir, base + '.LRC'),
    path.join(dir, base + '.txt'),
    path.join(dir, base + '.TXT')
  ];
  for (const lrcPath of candidates) {
    try {
      if (fs.existsSync(lrcPath)) {
        const content = fs.readFileSync(lrcPath, 'utf-8');
        if (content && content.trim()) return content;
      }
    } catch {}
  }
  return null;
}

ipcMain.handle('meta:read-batch', async (event, filePaths) => {
  const { parseFile } = await getMetadataModule();
  const results = [];
  for (const fp of filePaths) {
    try {
      const meta = await parseFile(fp);
      const info = {
        path: fp,
        title: meta.common.title || path.basename(fp, path.extname(fp)),
        artist: meta.common.artist || '',
        album: meta.common.album || '',
        duration: meta.format.duration || 0,
        picture: extractPicture(meta),
        lyrics: extractLyrics(meta),
        // 音频技术参数（用于音质等级计算）
        bitrate: meta.format.bitrate || 0,
        sampleRate: meta.format.sampleRate || 0,
        bitsPerSample: meta.format.bitsPerSample || 0,
        codec: meta.format.codec || '',
        channels: meta.format.numberOfChannels || 0
      };
      results.push(info);
    } catch (err) {
      console.error('读取元数据失败:', fp, err.message);
      results.push({
        path: fp,
        title: path.basename(fp, path.extname(fp)),
        artist: '', album: '', duration: 0, picture: null, lyrics: null,
        bitrate: 0, sampleRate: 0, bitsPerSample: 0, codec: '', channels: 0
      });
    }
  }
  return results;
});

// 单独获取歌词（本地 .lrc 文件优先 → 歌词目录 → 内嵌）
ipcMain.handle('meta:get-lyrics', async (event, filePath) => {
  try {
    // 1. 先在音乐文件旁边找同名 .lrc
    const localLrc = readLocalLrc(filePath);
    if (localLrc) return localLrc;

    // 2. 在歌词目录中按 artist - title 匹配
    const { parseFile } = await getMetadataModule();
    const meta = await parseFile(filePath);
    const title = meta.common.title || '';
    const artist = meta.common.artist || '';
    if (title) {
      const dirLrc = findLyricsInDir(title, artist);
      if (dirLrc) return dirLrc;
    }

    // 3. 读取内嵌歌词
    return extractLyrics(meta);
  } catch {}
  return null;
});

// 在歌词目录中按歌曲名查找 .lrc 文件
function findLyricsInDir(title, artist) {
  try {
    const dir = getLyricsDir();
    if (!fs.existsSync(dir)) return null;

    const safeName = sanitizeFileName(`${artist || '未知艺术家'} - ${title}.lrc`);
    const lrcPath = path.join(dir, safeName);
    if (fs.existsSync(lrcPath)) {
      return fs.readFileSync(lrcPath, 'utf-8');
    }

    // 也尝试仅用歌名匹配
    const titleOnly = sanitizeFileName(`${title}.lrc`);
    const titleOnlyPath = path.join(dir, titleOnly);
    if (fs.existsSync(titleOnlyPath)) {
      return fs.readFileSync(titleOnlyPath, 'utf-8');
    }
  } catch (_) {}
  return null;
}

// 在线搜索歌词（网易云）
ipcMain.handle('meta:search-lyrics-online', async (event, title, artist, album, musicFilePath) => {
  try {
    const result = await lyricsSearch.searchLyrics(title, artist, album);
    if (result && result.lrc && result.lrc.trim()) {
      // 保存歌词到 lyricsDir
      saveLyricsToDir(title, artist, result.lrc);
      return {
        ok: true,
        lrc: result.lrc,
        tlyric: result.tlyric || '',
        matchedSong: result.matchedSong ? {
          name: result.matchedSong.name,
          artists: result.matchedSong.artists
        } : null
      };
    }
    return { ok: false, error: '未找到匹配歌词' };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// 在线搜索歌词候选列表（返回多个结果供用户选择）
ipcMain.handle('meta:search-lyrics-candidates', async (event, title, artist, album) => {
  try {
    const candidates = await lyricsSearch.searchLyricsCandidates(title, artist, album);
    const results = candidates.map(c => ({
      song: {
        id: c.song.id,
        name: c.song.name,
        artists: c.song.artists,
        album: c.song.album,
        duration: c.song.duration
      },
      lrc: c.lyrics.lrc,
      tlyric: c.lyrics.tlyric || '',
      score: c.score
    }));
    return { ok: true, candidates: results };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// 保存用户选择的歌词
ipcMain.handle('lyrics:save-selected', async (event, title, artist, lrcText) => {
  try {
    const savedPath = saveLyricsToDir(title, artist, lrcText);
    return { ok: true, savedPath };
  } catch (err) {
    return { ok: false, error: err.message };
  }
});

// 获取/设置歌词下载目录
function getLyricsDir() {
  const config = loadConfig();
  if (config.lyricsDir && fs.existsSync(config.lyricsDir)) {
    return config.lyricsDir;
  }
  // 默认：软件安装目录下的 lyrics/
  const defaultDir = path.join(path.dirname(app.getPath('exe')), 'lyrics');
  return defaultDir;
}

function saveLyricsToDir(title, artist, lrcText) {
  const dir = getLyricsDir();
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
  const safeName = sanitizeFileName(`${artist || '未知艺术家'} - ${title || '未知歌曲'}.lrc`);
  const lrcPath = path.join(dir, safeName);
  fs.writeFileSync(lrcPath, lrcText, 'utf-8');
  return lrcPath;
}

function sanitizeFileName(name) {
  return name.replace(/[<>:"/\\|?*]/g, '_').trim();
}

ipcMain.handle('lyrics:get-dir', async () => {
  return getLyricsDir();
});

ipcMain.handle('lyrics:set-dir', async () => {
  const result = await dialog.showOpenDialog({
    title: '选择歌词下载目录',
    properties: ['openDirectory', 'createDirectory']
  });
  if (result.canceled || result.filePaths.length === 0) return null;
  const dir = result.filePaths[0];
  const config = loadConfig();
  config.lyricsDir = dir;
  saveConfig(config);
  return dir;
});

/* ---------- 文件操作：打开所在目录 / 文件属性 / 修改标签 ---------- */
// 在文件管理器中显示文件
ipcMain.handle('shell:show-in-folder', async (event, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在' };
  shell.showItemInFolder(filePath);
  return { ok: true };
});

ipcMain.handle('shell:open-external', async (event, url) => {
  if (!url) return { ok: false, error: 'URL 为空' };
  await shell.openExternal(url);
  return { ok: true };
});

// 批量删除文件到回收站
ipcMain.handle('shell:delete-files', async (event, filePaths) => {
  let deleted = 0, failed = 0;
  for (const fp of filePaths) {
    try {
      if (fp && fs.existsSync(fp)) {
        await shell.trashItem(fp);
        deleted++;
      }
    } catch (e) {
      console.error('删除文件失败:', fp, e);
      failed++;
    }
  }
  return { deleted, failed };
});

// 确认对话框
ipcMain.handle('dialog:confirm', async (event, title, message, okText, cancelText) => {
  const result = await dialog.showMessageBox({
    type: 'warning',
    buttons: [cancelText || '取消', okText || '确定'],
    defaultId: 0,
    cancelId: 0,
    title: title || '确认',
    message: message || ''
  });
  return result.response === 1;
});

// 获取文件详细属性
ipcMain.handle('meta:get-file-info', async (event, filePath) => {
  if (!filePath || !fs.existsSync(filePath)) return null;
  const stat = fs.statSync(filePath);
  const info = {
    path: filePath,
    name: path.basename(filePath),
    size: stat.size,
    sizeMB: (stat.size / 1024 / 1024).toFixed(2),
    ext: path.extname(filePath).toLowerCase().slice(1),
    modified: stat.mtime,
    created: stat.birthtime,
    // 音频技术信息
    duration: 0,
    bitrate: 0,
    sampleRate: 0,
    bitsPerSample: 0,
    channels: 0,
    codec: '',
    container: '',
    // 标签信息
    title: '',
    artist: '',
    album: '',
    albumartist: '',
    year: '',
    genre: '',
    comment: '',
    composer: '',
    track: '',
    disk: '',
    // 是否支持写入标签
    canWriteTags: false,
    writeFormat: ''
  };
  try {
    const { parseFile } = await getMetadataModule();
    const meta = await parseFile(filePath);
    info.duration = meta.format.duration || 0;
    info.bitrate = meta.format.bitrate || 0;
    info.sampleRate = meta.format.sampleRate || 0;
    info.bitsPerSample = meta.format.bitsPerSample || 0;
    info.channels = meta.format.numberOfChannels || 0;
    info.codec = meta.format.codec || '';
    info.container = meta.format.container || '';
    info.title = meta.common.title || '';
    info.artist = meta.common.artist || '';
    info.album = meta.common.album || '';
    info.albumartist = meta.common.albumartist || '';
    info.year = meta.common.year ? String(meta.common.year) : '';
    info.genre = (meta.common.genre && meta.common.genre[0]) || '';
    info.comment = (meta.common.comment && meta.common.comment[0]) || '';
    info.composer = (meta.common.composer && meta.common.composer[0]) || '';
    info.track = meta.common.track ? (meta.common.track.no || '') + '/' + (meta.common.track.of || '') : '';
    info.disk = meta.common.disk ? (meta.common.disk.no || '') + '/' + (meta.common.disk.of || '') : '';
  } catch (e) {
    console.error('读取文件信息失败:', e.message);
  }
  // 判断是否支持写入（由 audio-tags.js 统一路由，覆盖主流格式）
  info.canWriteTags = audioTags.canWriteTags(filePath);
  info.writeFormat = audioTags.writeFormat(filePath);
  return info;
});

// 写入音乐文件标签（统一路由到 audio-tags.js，覆盖 MP3/FLAC/MP4/M4A/WAV/OGG/OPUS/MKA 等）
ipcMain.handle('meta:write-tags', async (event, filePath, tags) => {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在' };
  try {
    const result = await audioTags.writeTagsForFile(filePath, tags);
    return result;
  } catch (err) {
    console.error('写入标签失败:', err);
    return { ok: false, error: err.message };
  }
});

// 将歌词嵌入音乐文件（需求1）
ipcMain.handle('meta:embed-lyrics', async (event, filePath, lrcText) => {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在' };
  try {
    const result = await audioTags.embedLyrics(filePath, lrcText);
    return result;
  } catch (err) {
    console.error('嵌入歌词失败:', err);
    return { ok: false, error: err.message };
  }
});

// 将封面图片嵌入音乐文件（需求5）
ipcMain.handle('meta:embed-cover', async (event, filePath, imageBase64, mime) => {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在' };
  try {
    const buffer = Buffer.from(imageBase64, 'base64');
    const result = await audioTags.embedCover(filePath, buffer, mime);
    return result;
  } catch (err) {
    console.error('嵌入封面失败:', err);
    return { ok: false, error: err.message };
  }
});

// 按歌名 + 歌手自动匹配专辑名（多源：QQ 音乐 / 网易云）
ipcMain.handle('meta:match-album', async (event, title, artist) => {
  if (!title || !String(title).trim()) return { ok: false, error: '缺少歌名', candidates: [] };
  try {
    const r = await coverSearch.searchAlbumBySong(String(title).trim(), String(artist || '').trim());
    return r;
  } catch (err) {
    console.error('匹配专辑失败:', err);
    return { ok: false, error: err.message, candidates: [] };
  }
});

// 仅写入专辑名 / 专辑艺人（合并语义，保留其他标签）
ipcMain.handle('meta:set-album', async (event, filePath, album, albumArtist) => {
  if (!filePath || !fs.existsSync(filePath)) return { ok: false, error: '文件不存在' };
  try {
    return await audioTags.setAlbum(filePath, album, albumArtist);
  } catch (err) {
    console.error('写入专辑标签失败:', err);
    return { ok: false, error: err.message };
  }
});

// 在线搜索专辑封面
// 兼容两种调用：旧版传关键词字符串；新版传 { title, artist, album, keyword }
ipcMain.handle('meta:search-covers', async (event, payload) => {
  try {
    const opts = (typeof payload === 'string') ? { keyword: payload } : (payload || {});
    if (!opts.keyword && !opts.album && !opts.title) {
      return { ok: true, covers: [] };
    }
    const r = await coverSearch.searchCovers(opts);
    return r;
  } catch (err) {
    console.error('搜索封面失败:', err);
    return { ok: false, error: err.message, covers: [] };
  }
});

// 下载封面图片（用于嵌入）：返回 base64
ipcMain.handle('meta:download-image', async (event, url) => {
  try {
    const r = await coverSearch.downloadImage(url);
    if (!r.ok) return { ok: false, error: r.error };
    const mime = audioTags.sniffImageMime(r.buffer) || 'image/jpeg';
    return { ok: true, base64: r.buffer.toString('base64'), mime };
  } catch (err) {
    console.error('下载封面失败:', err);
    return { ok: false, error: err.message };
  }
});

/* ---------- 歌单持久化（保存到本地 JSON） ---------- */
const PLAYLISTS_FILE = path.join(app.getPath('userData'), 'playlists.json');

function loadPlaylistsFile() {
  try {
    if (fs.existsSync(PLAYLISTS_FILE)) {
      const data = JSON.parse(fs.readFileSync(PLAYLISTS_FILE, 'utf-8'));
      if (data && Array.isArray(data.playlists)) return data;
    }
  } catch {}
  return { playlists: [], activeId: null };
}

function savePlaylistsFile(data) {
  try {
    fs.writeFileSync(PLAYLISTS_FILE, JSON.stringify(data, null, 2), 'utf-8');
  } catch (err) {
    console.error('歌单保存失败:', err);
  }
}

ipcMain.handle('playlists:load', async () => {
  return loadPlaylistsFile();
});

ipcMain.handle('playlists:save', async (event, data) => {
  savePlaylistsFile(data);
  return true;
});

ipcMain.handle('playlists:get-path', async () => {
  return PLAYLISTS_FILE;
});

/* ---------- 桌面歌词 ---------- */
ipcMain.handle('lyrics:show', async (event, show) => {
  toggleLyricsWindow(show);
  return !!lyricsWin;
});

ipcMain.handle('lyrics:is-visible', async () => {
  return !!(lyricsWin && !lyricsWin.isDestroyed() && lyricsWin.isVisible());
});

ipcMain.on('lyrics:update', (event, payload) => {
  sendLyricsUpdate(payload);
});

ipcMain.on('lyrics:close', () => {
  toggleLyricsWindow(false);
  closeLyricsControlPanel();
  // 通知主窗口更新按钮状态
  if (win && !win.isDestroyed()) win.webContents.send('lyrics:closed');
});

ipcMain.on('lyrics:drag-start', () => {
  if (lyricsWin && !lyricsWin.isDestroyed()) lyricsWin.setIgnoreMouseEvents(false);
});

ipcMain.on('lyrics:set-ignore-mouse', (event, ignore) => {
  if (lyricsWin && !lyricsWin.isDestroyed()) {
    lyricsWin.setIgnoreMouseEvents(ignore, { forward: true });
  }
});

ipcMain.on('lyrics:move-by', (event, dx, dy) => {
  if (!lyricsWin || lyricsWin.isDestroyed()) return;
  const pos = lyricsWin.getPosition();
  lyricsWin.setPosition(pos[0] + dx, pos[1] + dy);
});

// 桌面歌词播放控制：转发到主窗口渲染进程
ipcMain.on('lyrics:ctrl', (event, cmd) => {
  if (win && !win.isDestroyed()) win.webContents.send('lyrics:ctrl-command', cmd);
});

// 歌词窗口请求更新最小高度（字体大小或行数模式变化时）
ipcMain.on('lyrics:set-min-height', (event, h) => {
  if (lyricsWin && !lyricsWin.isDestroyed()) {
    const newMin = Math.max(48, Math.round(h));
    lyricsWin.setMinimumSize(400, newMin);
    // 如果当前高度小于新最小高度，自动调整
    const bounds = lyricsWin.getBounds();
    if (bounds.height < newMin) {
      lyricsWin.setSize(bounds.width, newMin);
    }
  }
});

/* ---------- 桌面歌词控制面板交互 ---------- */

// 歌词窗口鼠标进入/离开 → 显示/隐藏控制面板
let lyricsPanelHideTimer = null;
ipcMain.on('lyrics:content-hover', (event, enter) => {
  if (enter) {
    if (lyricsPanelHideTimer) { clearTimeout(lyricsPanelHideTimer); lyricsPanelHideTimer = null; }
    // 检查锁定状态
    const config = loadConfig();
    if (config.desktopLyrics?.locked) return;
    if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) {
      lyricsControlPanelWin.show();
      updateLyricsControlPanelPosition();
    } else {
      createLyricsControlPanel();
    }
  } else {
    lyricsPanelHideTimer = setTimeout(() => {
      if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) {
        lyricsControlPanelWin.hide();
      }
      lyricsPanelHideTimer = null;
    }, 400);
  }
});

// 控制面板鼠标进入/离开 → 阻止/允许隐藏
ipcMain.on('lyrics:panel-mouse', (event, enter) => {
  if (enter) {
    if (lyricsPanelHideTimer) { clearTimeout(lyricsPanelHideTimer); lyricsPanelHideTimer = null; }
  } else {
    lyricsPanelHideTimer = setTimeout(() => {
      if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) {
        lyricsControlPanelWin.hide();
      }
      lyricsPanelHideTimer = null;
    }, 400);
  }
});

// 控制面板应用设置 → 转发到歌词窗口
ipcMain.on('lyrics:apply-settings', (event, settings) => {
  if (lyricsWin && !lyricsWin.isDestroyed()) {
    lyricsWin.webContents.send('lyrics:apply-settings', settings);
  }
  // 持久化
  const config = loadConfig();
  if (!config.desktopLyrics) config.desktopLyrics = {};
  Object.assign(config.desktopLyrics, settings);
  saveConfig(config);
});

// 播放状态同步到控制面板
ipcMain.on('lyrics:play-state', (event, playing) => {
  if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) {
    lyricsControlPanelWin.webContents.send('lyrics:play-state', playing);
  }
});

// 桌面歌词设置持久化
ipcMain.handle('lyrics:save-settings', async (event, settings) => {
  const config = loadConfig();
  if (!config.desktopLyrics) config.desktopLyrics = {};
  Object.assign(config.desktopLyrics, settings);
  saveConfig(config);
  return true;
});

ipcMain.handle('lyrics:load-settings', async () => {
  const config = loadConfig();
  return config.desktopLyrics || {};
});

// 歌词字号变化通知（窗口自动适配后同步到控制面板）
ipcMain.on('lyrics:notify-fontsize', (event, size) => {
  if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) {
    lyricsControlPanelWin.webContents.send('lyrics:fontsize-changed', size);
  }
});

// 获取桌面歌词窗口在屏幕上的位置（用于工具栏智能定位）
ipcMain.handle('lyrics:get-position', async () => {
  if (!lyricsWin || lyricsWin.isDestroyed()) return null;
  const winBounds = lyricsWin.getBounds();
  const display = screen.getDisplayNearestPoint({ x: winBounds.x + 50, y: winBounds.y + 50 });
  const db = display.bounds;
  return {
    winX: winBounds.x, winY: winBounds.y,
    winWidth: winBounds.width, winHeight: winBounds.height,
    screenX: db.x, screenY: db.y,
    screenWidth: db.width, screenHeight: db.height
  };
});

// 锁定/解锁桌面歌词（鼠标穿透切换）
ipcMain.handle('lyrics:toggle-lock', async () => {
  if (!lyricsWin || lyricsWin.isDestroyed()) return { locked: false };
  const config = loadConfig();
  if (!config.desktopLyrics) config.desktopLyrics = {};
  const newLocked = !config.desktopLyrics.locked;
  config.desktopLyrics.locked = newLocked;
  saveConfig(config);
  if (newLocked) {
    // 锁定：鼠标穿透，隐藏控制面板
    lyricsWin.setIgnoreMouseEvents(true, { forward: true });
    if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) lyricsControlPanelWin.hide();
  } else {
    // 解锁：可交互，显示控制面板
    lyricsWin.setIgnoreMouseEvents(false);
    if (lyricsControlPanelWin && !lyricsControlPanelWin.isDestroyed()) lyricsControlPanelWin.show();
    else createLyricsControlPanel();
  }
  // 通知桌面歌词窗口更新UI
  lyricsWin.webContents.send('lyrics:lock-changed', newLocked);
  return { locked: newLocked };
});

// 获取锁定状态
ipcMain.handle('lyrics:get-lock-state', async () => {
  const config = loadConfig();
  return { locked: config.desktopLyrics?.locked || false };
});

/* ---------- 桌面频谱 IPC ---------- */
ipcMain.handle('spectrum:show', async (event, show) => {
  toggleSpectrumWindow(show);
  return !!spectrumWin;
});

ipcMain.handle('spectrum:is-visible', async () => {
  return !!(spectrumWin && !spectrumWin.isDestroyed() && spectrumWin.isVisible());
});

// 转发频谱数据到桌面频谱窗口
ipcMain.on('spectrum:update', (event, data) => {
  if (spectrumWin && !spectrumWin.isDestroyed()) {
    spectrumWin.webContents.send('spectrum:data', data);
  }
});

ipcMain.on('spectrum:close', () => {
  toggleSpectrumWindow(false);
  if (win && !win.isDestroyed()) win.webContents.send('spectrum:closed');
});

ipcMain.on('spectrum:set-ignore-mouse', (event, ignore) => {
  if (spectrumWin && !spectrumWin.isDestroyed()) {
    spectrumWin.setIgnoreMouseEvents(ignore, { forward: true });
  }
});

ipcMain.on('spectrum:move-by', (event, dx, dy) => {
  if (!spectrumWin || spectrumWin.isDestroyed()) return;
  const pos = spectrumWin.getPosition();
  spectrumWin.setPosition(pos[0] + dx, pos[1] + dy);
});

// 桌面频谱播放控制：转发到主窗口渲染进程
ipcMain.on('spectrum:ctrl', (event, cmd) => {
  if (win && !win.isDestroyed()) win.webContents.send('lyrics:ctrl-command', cmd);
});

// 桌面频谱设置持久化
ipcMain.handle('spectrum:save-settings', async (event, settings) => {
  const config = loadConfig();
  if (!config.desktopSpectrum) config.desktopSpectrum = {};
  Object.assign(config.desktopSpectrum, settings);
  saveConfig(config);
  return true;
});

ipcMain.handle('spectrum:load-settings', async () => {
  const config = loadConfig();
  return config.desktopSpectrum || {};
});

// 获取桌面频谱窗口位置
ipcMain.handle('spectrum:get-position', async () => {
  if (!spectrumWin || spectrumWin.isDestroyed()) return null;
  const winBounds = spectrumWin.getBounds();
  const display = screen.getDisplayNearestPoint({ x: winBounds.x + 50, y: winBounds.y + 50 });
  const db = display.bounds;
  return {
    winX: winBounds.x, winY: winBounds.y,
    winWidth: winBounds.width, winHeight: winBounds.height,
    screenX: db.x, screenY: db.y,
    screenWidth: db.width, screenHeight: db.height
  };
});

// 锁定/解锁桌面频谱
ipcMain.handle('spectrum:toggle-lock', async () => {
  if (!spectrumWin || spectrumWin.isDestroyed()) return { locked: false };
  const config = loadConfig();
  if (!config.desktopSpectrum) config.desktopSpectrum = {};
  const newLocked = !config.desktopSpectrum.locked;
  config.desktopSpectrum.locked = newLocked;
  saveConfig(config);
  if (newLocked) {
    spectrumWin.setIgnoreMouseEvents(true, { forward: true });
    if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) spectrumControlPanelWin.hide();
  } else {
    spectrumWin.setIgnoreMouseEvents(false);
    if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) spectrumControlPanelWin.show();
    else createSpectrumControlPanel();
  }
  spectrumWin.webContents.send('spectrum:lock-changed', newLocked);
  return { locked: newLocked };
});

ipcMain.handle('spectrum:get-lock-state', async () => {
  const config = loadConfig();
  return { locked: config.desktopSpectrum?.locked || false };
});

/* ---------- 桌面频谱控制面板交互 ---------- */
let spectrumPanelHideTimer = null;
ipcMain.on('spectrum:content-hover', (event, enter) => {
  if (enter) {
    if (spectrumPanelHideTimer) { clearTimeout(spectrumPanelHideTimer); spectrumPanelHideTimer = null; }
    const config = loadConfig();
    if (config.desktopSpectrum?.locked) return;
    if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) {
      spectrumControlPanelWin.show();
      updateSpectrumControlPanelPosition();
    } else {
      createSpectrumControlPanel();
    }
  } else {
    spectrumPanelHideTimer = setTimeout(() => {
      if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) {
        spectrumControlPanelWin.hide();
      }
      spectrumPanelHideTimer = null;
    }, 400);
  }
});

ipcMain.on('spectrum:panel-mouse', (event, enter) => {
  if (enter) {
    if (spectrumPanelHideTimer) { clearTimeout(spectrumPanelHideTimer); spectrumPanelHideTimer = null; }
  } else {
    spectrumPanelHideTimer = setTimeout(() => {
      if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) {
        spectrumControlPanelWin.hide();
      }
      spectrumPanelHideTimer = null;
    }, 400);
  }
});

ipcMain.on('spectrum:apply-settings', (event, settings) => {
  if (spectrumWin && !spectrumWin.isDestroyed()) {
    spectrumWin.webContents.send('spectrum:apply-settings', settings);
  }
  const config = loadConfig();
  if (!config.desktopSpectrum) config.desktopSpectrum = {};
  Object.assign(config.desktopSpectrum, settings);
  saveConfig(config);
});

ipcMain.on('spectrum:play-state', (event, playing) => {
  if (spectrumControlPanelWin && !spectrumControlPanelWin.isDestroyed()) {
    spectrumControlPanelWin.webContents.send('spectrum:play-state', playing);
  }
});

/* ---------- 主题设置 ---------- */
ipcMain.handle('theme:set', async (event, theme) => {
  appTheme = theme || 'dark';
  const config = loadConfig();
  config.theme = appTheme;
  saveConfig(config);
  const effective = getEffectiveTheme();
  if (win && !win.isDestroyed()) {
    win.webContents.send('theme:changed', effective);
    win.setBackgroundColor(effective === 'dark' ? '#0d0d12' : '#f0f0f5');
  }
  return { theme: appTheme, effective };
});

ipcMain.handle('theme:get', async () => {
  return { theme: appTheme, effective: getEffectiveTheme() };
});

ipcMain.handle('theme:system-is-dark', async () => {
  return nativeTheme.shouldUseDarkColors;
});

/* ---------- TTS 歌名播报（edge-tts 神经语音） ---------- */
ipcMain.handle('tts:synthesize', async (event, text, voiceOverride) => {
  if (!text) return { ok: false, reason: 'empty' };
  // 支持显式传入语音，否则用模块级 currentVoice
  const voice = voiceOverride || currentVoice;
  console.log('[TTS] synthesize: voice=', voice, '(override:', !!voiceOverride, ') text=', text.substring(0, 50));
  try {
    const filePath = await ttsService.synthesizeToFile(text, voice);
    if (!filePath) return { ok: false, reason: 'synthesize_failed' };
    return { ok: true, filePath };
  } catch (err) {
    console.error('TTS 异常:', err);
    return { ok: false, reason: 'exception' };
  }
});

ipcMain.handle('tts:set-voice', async (event, voice) => {
  console.log('[TTS] set-voice: old=', currentVoice, 'new=', voice);
  currentVoice = voice || DEFAULT_VOICE;
  // 持久化保存
  const config = loadConfig();
  config.voice = currentVoice;
  saveConfig(config);
  console.log('[TTS] voice saved to config, currentVoice=', currentVoice);
  return true;
});

ipcMain.handle('tts:set-engine', async (event, engine) => {
  ttsEngine = engine === 'web-speech' ? 'web-speech' : 'edge-tts';
  const config = loadConfig();
  config.ttsEngine = ttsEngine;
  saveConfig(config);
  return true;
});

// 检查 TTS 引擎状态（检测网络连通性，离线时自动回退系统 TTS）
ipcMain.handle('tts:check-engine', async () => {
  const online = await ttsService.checkConnectivity();
  return {
    engine: ttsEngine,
    edgeTTSAvailable: online,
    currentVoice
  };
});

// 提供常用神经语音列表（来自 edge-tts）
ipcMain.handle('tts:available-voices', async () => {
  return [
    { id: 'zh-CN-XiaoxiaoNeural', name: '晓晓（女声·温柔）', desc: '推荐·微软神经语音' },
    { id: 'zh-CN-XiaoyiNeural', name: '晓伊（女声·活泼）', desc: '年轻活力' },
    { id: 'zh-CN-YunxiNeural', name: '云希（男声·阳光）', desc: '微软神经语音' },
    { id: 'zh-CN-YunyangNeural', name: '云扬（男声·专业）', desc: '适合新闻播报' },
    { id: 'zh-CN-YunjianNeural', name: '云健（男声·激情）', desc: '运动解说' },
    { id: 'zh-CN-YunxiaNeural', name: '云夏（男童·可爱）', desc: '卡通风格' },
    { id: 'zh-CN-liaoning-XiaobeiNeural', name: '晓北（女声·东北话）', desc: '方言' },
    { id: 'zh-CN-shaanxi-XiaoniNeural', name: '晓妮（女声·陕西话）', desc: '方言' },
    { id: 'zh-HK-HiuGaaiNeural', name: '曉佳（女声·粤语）', desc: '粤语' },
    { id: 'zh-HK-HiuMaanNeural', name: '曉曼（女声·粤语）', desc: '粤语' },
    { id: 'zh-HK-WanLungNeural', name: '允隆（男声·粤语）', desc: '粤语' },
    { id: 'zh-TW-HsiaoChenNeural', name: '曉臻（女声·台湾）', desc: '台湾普通话' },
    { id: 'zh-TW-HsiaoYuNeural', name: '曉雨（女声·台湾）', desc: '台湾普通话' },
    { id: 'zh-TW-YunJheNeural', name: '躍澤（��声·台湾）', desc: '台湾普通话' }
  ];
});

