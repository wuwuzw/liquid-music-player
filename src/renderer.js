/* ===== 液态玻璃音乐播放器 - 渲染逻辑 ===== */

const audio = document.getElementById('audioPlayer');
const bgLayer = document.getElementById('bgLayer');

// 状态
let allTracks = [];           // 当前歌单的全部歌曲
let currentIndex = -1;
let isPlaying = false;
let isAnnouncing = false;
let pendingMusicAfterTTS = null;
// 播报专用：独立 <audio> 元素 + 序列号 + 看门狗
// 为什么不复用主播放器：播报音频是流式 WebM（duration 为 Infinity），
// 只在主元素上等 'ended' 单点触发，一旦该事件因设备切换/AudioContext 抖动/
// 缓冲区停住而不来，就会永久停在"正在播报"且不再播放音乐。
let ttsAudio = null;
let announceToken = 0;
let announceTimer = null;
let announceWatch = null;
let shuffle = false;
let repeatMode = 0;           // 0=顺序播放 1=列表循环 2=单曲循环
let announceEnabled = true;
let announceFormat = 'title_artist';
let searchQuery = '';
let ttsEngine = 'edge-tts';
let edgeTTSAvailable = true;
let systemVoices = [];
let selectedVoiceURI = null;
let currentTTSVoice = 'zh-CN-XiaoxiaoNeural';
let autoResume = true;        // 启动时是否自动续播

// 歌单管理状态
let playlists = [];           // [{id, name, tracks:[track,...]}]
let activePlaylistId = null;

// 歌词状态
let currentLyrics = [];       // [{time, text}]
let currentLyricIndex = -1;

// 多选状态
let selectedIndices = new Set();
let lastSelectedIndex = -1;
let multiSelectMode = false;

// 主题状态
let currentAppTheme = 'dark';    // 'dark' | 'light' | 'auto'
let currentEffectiveTheme = 'dark'; // 实际生效的主题

// 元素引用
const els = {
  trackTitle: document.getElementById('trackTitle'),
  trackArtist: document.getElementById('trackArtist'),
  albumArt: document.getElementById('albumArt'),
  albumPlaceholder: document.getElementById('albumPlaceholder'),
  playlistScroll: document.getElementById('playlistScroll'),
  playlistCount: document.getElementById('playlistCount'),
  emptyState: document.getElementById('emptyState'),
  currentTime: document.getElementById('currentTime'),
  totalTime: document.getElementById('totalTime'),
  progressBar: document.getElementById('progressBar'),
  progressFill: document.getElementById('progressFill'),
  progressHandle: document.getElementById('progressHandle'),
  btnPlay: document.getElementById('btnPlay'),
  iconPlay: document.getElementById('iconPlay'),
  iconPause: document.getElementById('iconPause'),
  volumeBar: document.getElementById('volumeBar'),
  volumeFill: document.getElementById('volumeFill'),
  announceBadge: document.getElementById('announceBadge'),
  announceText: document.getElementById('announceText'),
  searchInput: document.getElementById('searchInput'),
  settingsOverlay: document.getElementById('settingsOverlay'),
  toggleAnnounce: document.getElementById('toggleAnnounce'),
  voiceSelect: document.getElementById('voiceSelect'),
  announceFormat: document.getElementById('announceFormat'),
  btnTestTTS: document.getElementById('btnTestTTS'),
  engineStatus: document.getElementById('engineStatus'),
  toggleAutoResume: document.getElementById('toggleAutoResume'),
  // 歌单
  playlistSelector: document.getElementById('playlistSelector'),
  psCurrent: document.getElementById('psCurrent'),
  psName: document.getElementById('psName'),
  psDropdown: document.getElementById('psDropdown'),
  psList: document.getElementById('psList'),
  psNewName: document.getElementById('psNewName'),
  psCreateBtn: document.getElementById('psCreateBtn'),
  // 歌词
  lyricsScroll: document.getElementById('lyricsScroll'),
  lyricsToolbar: document.getElementById('lyricsToolbar'),
  lyricsEmpty: document.getElementById('lyricsEmpty'),
  // 标签
  coverView: document.getElementById('coverView'),
  lyricsView: document.getElementById('lyricsView'),
  // 循环图标
  iconRepeatOff: document.getElementById('iconRepeatOff'),
  iconRepeatList: document.getElementById('iconRepeatList'),
  iconRepeatOne: document.getElementById('iconRepeatOne'),
  // 右键菜单
  contextMenu: document.getElementById('contextMenu'),
  // 模态框
  fileInfoModal: document.getElementById('fileInfoModal'),
  fileInfoBody: document.getElementById('fileInfoBody'),
  btnCloseFileInfo: document.getElementById('btnCloseFileInfo'),
  tagEditorModal: document.getElementById('tagEditorModal'),
  tagEditorBody: document.getElementById('tagEditorBody'),
  btnCloseTagEditor: document.getElementById('btnCloseTagEditor'),
  // 专辑 / 封面匹配向导
  coverSearchModal: document.getElementById('coverSearchModal'),
  coverWizardProgress: document.getElementById('coverWizardProgress'),
  coverTrackInfo: document.getElementById('coverTrackInfo'),
  wizardStep1: document.getElementById('wizardStep1'),
  wizardStep2: document.getElementById('wizardStep2'),
  albumMatchStatus: document.getElementById('albumMatchStatus'),
  albumCandidateList: document.getElementById('albumCandidateList'),
  albumNameInput: document.getElementById('albumNameInput'),
  albumArtistCheck: document.getElementById('albumArtistCheck'),
  albumArtistHint: document.getElementById('albumArtistHint'),
  btnAlbumSkip: document.getElementById('btnAlbumSkip'),
  btnAlbumConfirm: document.getElementById('btnAlbumConfirm'),
  coverSearchInput: document.getElementById('coverSearchInput'),
  coverSearchGrid: document.getElementById('coverSearchGrid'),
  coverMatchStatus: document.getElementById('coverMatchStatus'),
  btnCoverSearchGo: document.getElementById('btnCoverSearchGo'),
  btnCoverBack: document.getElementById('btnCoverBack'),
  btnCoverSkip: document.getElementById('btnCoverSkip'),
  btnCoverConfirm: document.getElementById('btnCoverConfirm'),
  btnCloseCoverSearch: document.getElementById('btnCloseCoverSearch'),
  // 批量操作栏
  batchBar: document.getElementById('batchBar'),
  batchCount: document.getElementById('batchCount'),
  btnSelectAll: document.getElementById('btnSelectAll'),
  btnBatchRemove: document.getElementById('btnBatchRemove'),
  btnBatchMove: document.getElementById('btnBatchMove'),
  batchMoveDropdown: document.getElementById('batchMoveDropdown'),
  btnBatchExit: document.getElementById('btnBatchExit'),
  // 主题
  themeSwitcher: document.getElementById('themeSwitcher'),
  themeDark: document.getElementById('themeDark'),
  themeLight: document.getElementById('themeLight'),
  themeAuto: document.getElementById('themeAuto')
};

// 兼容：playlist 指向当前歌单
function getActivePlaylist() {
  return playlists.find(p => p.id === activePlaylistId);
}
function playlist() { return getActivePlaylist()?.tracks || []; }

/* ===== 工具函数 ===== */
function pathToFileUrl(p) {
  return 'file:///' + p.replace(/\\/g, '/').replace(/^\//, '');
}

function formatTime(sec) {
  if (!sec || isNaN(sec)) return '0:00';
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60);
  return m + ':' + (s < 10 ? '0' : '') + s;
}

function showToast(msg, type) {
  const t = document.createElement('div');
  t.className = 'toast' + (type === 'error' ? ' error' : '');
  t.textContent = msg;
  document.body.appendChild(t);
  setTimeout(() => t.remove(), 2200);
}

function escapeHtml(s) {
  if (!s) return '';
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}

/* ===== 记忆功能：保存/恢复播放状态 ===== */
function saveAppState() {
  try {
    const state = {
      activePlaylistId,
      currentIndex,
      currentTime: audio.currentTime || 0,
      wasPlaying: isPlaying && !audio.paused,
      volume: audio.volume,
      shuffle,
      repeatMode,
      announceEnabled,
      announceFormat,
      currentTTSVoice,
      autoResume,
      lyricsVisible,
      spectrumVisible,
      timestamp: Date.now()
    };
    localStorage.setItem('liquidMusicState', JSON.stringify(state));
  } catch (e) {
    console.warn('保存播放状态失败:', e);
  }
}

async function loadAppState() {
  try {
    const raw = localStorage.getItem('liquidMusicState');
    if (!raw) return;
    const state = JSON.parse(raw);
    if (!state || typeof state !== 'object') return;

    // 恢复设置（不依赖歌单的）
    if (typeof state.shuffle === 'boolean') {
      shuffle = state.shuffle;
      if (btnShuffle) btnShuffle.classList.toggle('active', shuffle);
    }
    if (typeof state.repeatMode === 'number' && state.repeatMode >= 0 && state.repeatMode <= 2) {
      repeatMode = state.repeatMode;
      updateRepeatIcon();
    }
    if (typeof state.volume === 'number') {
      setVolume(Math.max(0, Math.min(1, state.volume)));
    }
    if (typeof state.announceEnabled === 'boolean') {
      announceEnabled = state.announceEnabled;
      if (els.toggleAnnounce) els.toggleAnnounce.checked = announceEnabled;
      if (els.announceBadge) els.announceBadge.classList.toggle('off', !announceEnabled);
      if (els.announceText) els.announceText.textContent = announceEnabled ? '歌名播报已开启' : '歌名播报已关闭';
    }
    if (state.announceFormat) {
      announceFormat = state.announceFormat;
      if (els.announceFormat) els.announceFormat.value = announceFormat;
    }
    if (state.currentTTSVoice) {
      currentTTSVoice = state.currentTTSVoice;
    }
    if (typeof state.autoResume === 'boolean') {
      autoResume = state.autoResume;
      if (els.toggleAutoResume) els.toggleAutoResume.checked = autoResume;
    }

    // 恢复桌面窗口显示状态（延迟执行，等主进程窗口就绪）
    if (state.lyricsVisible) {
      setTimeout(() => {
        if (!lyricsVisible && btnDesktopLyrics) btnDesktopLyrics.click();
      }, 400);
    }
    if (state.spectrumVisible) {
      setTimeout(() => {
        if (!spectrumVisible && btnDesktopSpectrum) btnDesktopSpectrum.click();
      }, 500);
    }

    // 自动续播：恢复歌单和歌曲
    if (autoResume && state.activePlaylistId && state.currentIndex >= 0) {
      const pl = playlists.find(p => p.id === state.activePlaylistId);
      if (pl && state.currentIndex < pl.tracks.length) {
        activePlaylistId = state.activePlaylistId;
        renderPlaylistSelector();
        renderPlaylist();
        prepareTrack(state.currentIndex);
        // 设置进度
        const t = pl.tracks[state.currentIndex];
        if (t.duration && state.currentTime > 0 && state.currentTime < t.duration - 1) {
          audio.currentTime = state.currentTime;
        }
        // 如果之前是播放状态，自动开始播放
        if (state.wasPlaying) {
          audio.play().catch(() => {});
        }
      }
    }
  } catch (e) {
    console.error('恢复播放状态失败:', e);
  }
}

/** 加载指定歌曲到播放器但不播放（用于恢复状态） */
function prepareTrack(index) {
  const list = getActiveTrackList();
  if (index < 0 || index >= list.length) return;
  currentIndex = index;
  const track = list[index];

  els.trackTitle.textContent = track.title || '未知歌曲';
  els.trackArtist.textContent = track.artist || track.album || '';
  els.progressFill.style.width = '0%';
  els.progressHandle.style.left = '0%';
  els.currentTime.textContent = '0:00';
  els.totalTime.textContent = formatTime(track.duration) || '0:00';

  if (track.picture && isPictureCorrupted(track.picture)) {
    track.picture = null;
    refreshTrackMetadata(track);
  }
  updateAlbumArt(track.picture);
  renderPlaylist();
  loadLyrics(track);

  audio.src = pathToFileUrl(track.path);
}

function genId() {
  return 'pl_' + Date.now() + '_' + Math.floor(Math.random() * 10000);
}

/* ===== 窗口控制 ===== */
document.getElementById('btnMin').onclick = () => window.api.minimize();
document.getElementById('btnMax').onclick = () => window.api.toggleMaximize();
document.getElementById('btnClose').onclick = () => {
  showToast('已最小化到系统托盘，双击图标可恢复');
  window.api.hideToTray();
};
window.api.onMaximizedChange(() => {});

window.api.onTrayCommand((cmd) => {
  switch (cmd) {
    case 'toggle-play': els.btnPlay.click(); break;
    case 'prev': prevTrack(); break;
    case 'next': nextTrack(false); break;
    case 'toggle-lyrics': btnDesktopLyrics.click(); break;
    case 'toggle-lyrics-lock':
      window.api.lyricsToggleLock().then(result => {
        showToast(result.locked ? '桌面歌词已锁定（鼠标穿透）' : '桌面歌词已解锁');
      }).catch(() => {});
      break;
    case 'toggle-spectrum': btnDesktopSpectrum.click(); break;
    case 'toggle-spectrum-lock':
      window.api.spectrumToggleLock().then(result => {
        showToast(result.locked ? '桌面频谱已锁定（鼠标穿透）' : '桌面频谱已解锁');
      }).catch(() => {});
      break;
  }
});

// 桌面歌词播放控制（从桌面歌词窗口转发）
window.api.onLyricsCtrl((cmd) => {
  switch (cmd) {
    case 'play-pause': els.btnPlay.click(); break;
    case 'prev': prevTrack(); break;
    case 'next': nextTrack(false); break;
  }
});

/* ===== 标签切换（封面/歌词） ===== */
document.querySelectorAll('.np-tab').forEach(tab => {
  tab.onclick = () => {
    document.querySelectorAll('.np-tab').forEach(t => t.classList.remove('active'));
    tab.classList.add('active');
    const target = tab.dataset.tab;
    els.coverView.classList.toggle('active', target === 'cover');
    els.lyricsView.classList.toggle('active', target === 'lyrics');
  };
});

/* ===== 播放兼容性：内核（Chromium/Electron）实际可解码的格式 ===== */
const PLAYABLE_EXTS = ['.mp3', '.flac', '.wav', '.m4a', '.m4b', '.mp4', '.aac',
  '.ogg', '.oga', '.opus', '.weba', '.webm', '.mka'];
const EXTN_LABEL = {
  '.wma': 'WMA', '.ape': 'APE', '.wv': 'WavPack', '.dsf': 'DSD', '.dff': 'DSD',
  '.aif': 'AIFF', '.aiff': 'AIFF', '.ac3': 'AC3', '.eac3': 'AC3', '.dts': 'DTS',
  '.amr': 'AMR', '.mid': 'MIDI', '.midi': 'MIDI', '.tta': 'TTA', '.mpc': 'Musepack',
  '.ra': 'RealAudio', '.cda': 'CD 音轨'
};

function getExt(p) {
  const m = /\.[^./\\]+$/.exec(p || '');
  return m ? m[0].toLowerCase() : '';
}
function isPlayable(p) {
  return PLAYABLE_EXTS.includes(getExt(p));
}

/* ===== 添加文件 / 文件夹 ===== */
document.getElementById('btnAddFile').onclick = async () => {
  const files = await window.api.openFiles();
  if (files.length) await addTracks(files);
};

document.getElementById('btnAddFolder').onclick = async () => {
  const files = await window.api.openFolder();
  if (!files.length) return;
  const added = await addTracks(files);
  if (added > 0) showToast(`已扫描添加 ${added} 首音乐`);
};

async function addTracks(paths) {
  // 先按内核解码能力分流，避免"加进来却放不出声"
  const ok = [];
  const bad = [];
  for (const p of paths) (isPlayable(p) ? ok : bad).push(p);

  if (bad.length) {
    const kinds = [...new Set(bad.map(p => EXTN_LABEL[getExt(p)] || getExt(p).slice(1).toUpperCase()))];
    showToast(`已跳过 ${bad.length} 个不支持的格式：${kinds.join(' / ')}`, 'error');
  }
  if (!ok.length) return 0;

  showToast('正在读取歌曲信息…');
  const meta = await window.api.readMetadata(ok);
  const pl = getActivePlaylist();
  if (pl) {
    pl.tracks = pl.tracks.concat(meta);
  } else {
    allTracks = allTracks.concat(meta);
  }
  await savePlaylists();
  renderPlaylist();
  renderPlaylistSelector();
  if (currentIndex < 0 && getActiveTrackList().length > 0) {
    const firstNew = getActiveTrackList().length - meta.length;
    playTrack(firstNew, { announce: true });
  }
  return meta.length;
}

// 获取当前播放列表（歌单）
function getActiveTrackList() {
  const pl = getActivePlaylist();
  return pl ? pl.tracks : allTracks;
}

/* ===== 播放列表渲染 ===== */
function renderPlaylist() {
  const list = getActiveTrackList();
  els.playlistCount.textContent = list.length + ' 首';
  // 批量操作栏显隐
  if (els.batchBar) els.batchBar.style.display = multiSelectMode ? 'flex' : 'none';
  if (multiSelectMode) updateBatchCount();
  const filtered = getFilteredPlaylist();

  if (filtered.length === 0) {
    els.playlistScroll.innerHTML = '';
    els.playlistScroll.appendChild(els.emptyState);
    els.emptyState.style.display = list.length === 0 ? 'flex' : 'none';
    if (list.length > 0) {
      const tip = document.createElement('div');
      tip.className = 'empty-state';
      tip.innerHTML = '<p>没有匹配的歌曲</p>';
      els.playlistScroll.appendChild(tip);
    }
    return;
  }

  els.emptyState.style.display = 'none';
  els.playlistScroll.innerHTML = '';

  filtered.forEach((item, displayIndex) => {
    const realIndex = list.indexOf(item);
    const div = document.createElement('div');
    div.className = 'track-item';
    div.dataset.index = realIndex;
    if (realIndex === currentIndex) {
      div.classList.add('active');
      if (isPlaying) div.classList.add('playing');
    }
    if (selectedIndices.has(realIndex)) {
      div.classList.add('selected');
    }
    if (multiSelectMode) {
      div.classList.add('multi-select-mode');
    }

    div.innerHTML = `
      <div class="track-checkbox ${selectedIndices.has(realIndex) ? 'checked' : ''}">
        <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="white" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><path d="M5 13l4 4L19 7"/></svg>
      </div>
      <span class="track-num">${realIndex + 1}</span>
      <div class="equalizer"><span></span><span></span><span></span></div>
      <div class="track-name">
        <div class="name">${escapeHtml(item.title)}</div>
        <div class="sub">${escapeHtml(item.artist || item.album || '')}</div>
      </div>
      <span class="track-quality" id="quality-${realIndex}">${renderQualityBadge(item)}</span>
      <span class="track-dur">${formatTime(item.duration)}</span>
      <button class="track-remove" title="移除">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>
      </button>
    `;

    // 左键：选中 / 多选
    // 注意：这里不能调用 renderPlaylist() 重建列表 —— 节点在 mouseup 前被销毁，
    // 浏览器就不会派发 dblclick，导致「双击播放/暂停」失效。改用就地刷新样式。
    div.onmousedown = (e) => {
      if (e.button !== 0) return;
      if (e.target.closest('.track-remove')) {
        removeTrack(realIndex);
        return;
      }
      if (e.target.closest('.track-checkbox') || multiSelectMode) {
        toggleSelection(realIndex);
        lastSelectedIndex = realIndex;
        updateBatchCount();
        return;
      }
      if (e.ctrlKey || e.metaKey) {
        toggleSelection(realIndex);
        lastSelectedIndex = realIndex;
      } else if (e.shiftKey && lastSelectedIndex >= 0) {
        rangeSelection(lastSelectedIndex, realIndex);
      } else {
        selectedIndices.clear();
        selectedIndices.add(realIndex);
        lastSelectedIndex = realIndex;
        paintSelection();
      }
    };
    // 双击：当前歌曲 -> 播放/暂停切换；其他歌曲 -> 切换到该曲播放
    div.ondblclick = (e) => {
      if (multiSelectMode) return;
      if (e.target.closest('.track-remove') || e.target.closest('.track-checkbox')) return;

      if (realIndex === currentIndex) {
        const atEnd = audio.ended || (isFinite(audio.duration) && audio.duration > 0 &&
          audio.currentTime >= audio.duration - 0.3);
        if (atEnd) {
          playTrack(realIndex, { announce: false });   // 播放结束 -> 从头再来
        } else {
          els.btnPlay.click();                        // 正在播放 -> 暂停；已暂停 -> 继续
        }
      } else {
        selectedIndices.clear();
        selectedIndices.add(realIndex);
        lastSelectedIndex = realIndex;
        playTrack(realIndex, { announce: true });
      }
    };
    // 右键：上下文菜单
    div.oncontextmenu = (e) => {
      e.preventDefault();
      if (!selectedIndices.has(realIndex)) {
        selectedIndices.clear();
        selectedIndices.add(realIndex);
        lastSelectedIndex = realIndex;
        renderPlaylist();
      }
      showContextMenu(e.clientX, e.clientY, realIndex);
    };

    els.playlistScroll.appendChild(div);
  });
}

/** 就地刷新选中/播放态，不重建 DOM（保证 dblclick 可用） */
function paintSelection() {
  els.playlistScroll.querySelectorAll('.track-item').forEach((node) => {
    const i = Number(node.dataset.index);
    const sel = selectedIndices.has(i);
    node.classList.toggle('selected', sel);
    node.classList.toggle('active', i === currentIndex);
    node.classList.toggle('playing', i === currentIndex && isPlaying);
    const cb = node.querySelector('.track-checkbox');
    if (cb) cb.classList.toggle('checked', sel);
  });
  if (multiSelectMode) updateBatchCount();
}

function getFilteredPlaylist() {
  const list = getActiveTrackList();
  if (!searchQuery) return list;
  const q = searchQuery.toLowerCase();
  return list.filter(t =>
    (t.title || '').toLowerCase().includes(q) ||
    (t.artist || '').toLowerCase().includes(q) ||
    (t.album || '').toLowerCase().includes(q)
  );
}

function toggleSelection(index) {
  if (selectedIndices.has(index)) selectedIndices.delete(index);
  else selectedIndices.add(index);
  renderPlaylist();
}

function rangeSelection(from, to) {
  const start = Math.min(from, to);
  const end = Math.max(from, to);
  for (let i = start; i <= end; i++) selectedIndices.add(i);
  renderPlaylist();
}

function removeTrack(index) {
  const list = getActiveTrackList();
  const wasCurrent = index === currentIndex;
  list.splice(index, 1);
  selectedIndices.delete(index);
  // 重新调整选中索引
  const newSelected = new Set();
  selectedIndices.forEach(i => {
    if (i < index) newSelected.add(i);
    else if (i > index) newSelected.add(i - 1);
  });
  selectedIndices = newSelected;

  if (index < currentIndex) currentIndex--;
  if (wasCurrent) {
    pendingMusicAfterTTS = null;
    safePauseAndClearSrc();
    isPlaying = false;
    if (currentIndex >= list.length) currentIndex = list.length - 1;
    if (currentIndex >= 0) playTrack(currentIndex, { announce: false });
    else resetNowPlaying();
  }
  savePlaylists();
  renderPlaylist();
  renderPlaylistSelector();
}

function removeSelectedTracks() {
  const list = getActiveTrackList();
  if (selectedIndices.size === 0) return;
  const indices = Array.from(selectedIndices).sort((a, b) => b - a);
  let removedCurrent = false;
  indices.forEach(idx => {
    if (idx === currentIndex) removedCurrent = true;
    list.splice(idx, 1);
  });
  selectedIndices.clear();
  if (removedCurrent) {
    pendingMusicAfterTTS = null;
    safePauseAndClearSrc();
    isPlaying = false;
    if (currentIndex >= list.length) currentIndex = list.length - 1;
    if (currentIndex >= 0) playTrack(currentIndex, { announce: false });
    else resetNowPlaying();
  } else {
    // 调整 currentIndex
    const removedBefore = indices.filter(i => i < currentIndex).length;
    currentIndex -= removedBefore;
  }
  savePlaylists();
  renderPlaylist();
  renderPlaylistSelector();
  showToast(`已移除 ${indices.length} 首歌曲`);
}

// 安全暂停并清除 audio src（避免 Empty src 错误弹窗）
function safePauseAndClearSrc() {
  audio.pause();
  // 解绑 error 避免空 src 误报
  const oldOnError = audio.onerror;
  audio.onerror = null;
  audio.removeAttribute('src');
  audio.load();
  setTimeout(() => { audio.onerror = oldOnError; }, 50);
}

function sortPlaylist(key) {
  const list = getActiveTrackList();
  if (list.length === 0) return;
  const currentTrack = currentIndex >= 0 ? list[currentIndex] : null;

  const comparators = {
    title: (a, b) => (a.title || '').localeCompare(b.title || '', 'zh'),
    artist: (a, b) => (a.artist || '').localeCompare(b.artist || '', 'zh'),
    album: (a, b) => (a.album || '').localeCompare(b.album || '', 'zh'),
    duration: (a, b) => (a.duration || 0) - (b.duration || 0)
  };

  const cmp = comparators[key];
  if (!cmp) return;
  list.sort(cmp);
  selectedIndices.clear();
  if (currentTrack) {
    currentIndex = list.indexOf(currentTrack);
  }
  savePlaylists();
  renderPlaylist();
  showToast('已按' + { title: '歌曲名', artist: '艺术家', album: '专辑', duration: '时长' }[key] + '排序');
}

function moveSelectedToPlaylist(targetId) {
  const source = getActivePlaylist();
  const target = playlists.find(p => p.id === targetId);
  if (!source || !target || selectedIndices.size === 0) return;

  const indices = Array.from(selectedIndices).sort((a, b) => b - a);
  const tracksToMove = [];
  indices.forEach(idx => {
    tracksToMove.unshift(source.tracks[idx]);
    source.tracks.splice(idx, 1);
  });

  // 处理当前播放的歌曲被移走
  let removedCurrent = indices.includes(currentIndex);
  const removedBefore = indices.filter(i => i < currentIndex).length;
  currentIndex -= removedBefore;
  if (removedCurrent) {
    currentIndex = -1;
    safePauseAndClearSrc();
    isPlaying = false;
    resetNowPlaying();
  }

  target.tracks = target.tracks.concat(tracksToMove);
  selectedIndices.clear();
  savePlaylists();
  renderPlaylist();
  renderPlaylistSelector();
  showToast(`已移动 ${tracksToMove.length} 首到「${target.name}」`);
}

/* ===== 多选模式 ===== */
function toggleMultiSelectMode() {
  multiSelectMode = !multiSelectMode;
  if (!multiSelectMode) {
    selectedIndices.clear();
  }
  renderPlaylist();
  showToast(multiSelectMode ? '已进入多选模式，点击歌曲进行勾选' : '已退出多选模式');
}

function updateBatchCount() {
  if (els.batchCount) {
    els.batchCount.textContent = `已选 ${selectedIndices.size} 首`;
  }
}

function selectAllTracks() {
  const list = getActiveTrackList();
  if (selectedIndices.size === list.length) {
    selectedIndices.clear();
  } else {
    selectedIndices.clear();
    for (let i = 0; i < list.length; i++) selectedIndices.add(i);
  }
  renderPlaylist();
}

/* ===== 清空列表 ===== */
async function clearPlaylist(deleteFiles) {
  const list = getActiveTrackList();
  if (list.length === 0) {
    showToast('列表已经是空的');
    return;
  }
  if (deleteFiles) {
    // 确认删除文件
    const confirmed = await window.api.confirmDialog(
      '确认删除音乐文件',
      `将从磁盘删除 ${list.length} 个音乐文件（移至回收站），此操作不可撤销！\n\n列表中的歌曲将被全部清空。`,
      '删除文件',
      '取消'
    );
    if (!confirmed) return;
    // 删除文件到回收站
    const paths = list.map(t => t.path).filter(p => p);
    const result = await window.api.deleteFiles(paths);
    if (result.failed > 0) {
      showToast(`${result.deleted} 个文件已删除，${result.failed} 个删除失败`);
    }
  }
  // 清空列表
  const pl = getActivePlaylist();
  if (pl) pl.tracks = [];
  selectedIndices.clear();
  currentIndex = -1;
  multiSelectMode = false;
  safePauseAndClearSrc();
  isPlaying = false;
  resetNowPlaying();
  savePlaylists();
  renderPlaylist();
  renderPlaylistSelector();
  showToast(deleteFiles ? '已清空列表并删除文件' : '已清空列表（文件保留）');
}

// 批量操作栏事件
if (els.btnSelectAll) els.btnSelectAll.onclick = selectAllTracks;
if (els.btnBatchRemove) els.btnBatchRemove.onclick = () => {
  if (selectedIndices.size === 0) { showToast('请先选择歌曲'); return; }
  removeSelectedTracks();
};
if (els.btnBatchExit) els.btnBatchExit.onclick = () => toggleMultiSelectMode();
if (els.btnBatchMove) els.btnBatchMove.onclick = (e) => {
  e.stopPropagation();
  const dropdown = els.batchMoveDropdown;
  const otherPlaylists = playlists.filter(p => p.id !== activePlaylistId);
  if (otherPlaylists.length === 0) {
    showToast('没有其他歌单可移动');
    return;
  }
  dropdown.innerHTML = '';
  otherPlaylists.forEach(pl => {
    const item = document.createElement('div');
    item.className = 'ctx-item';
    item.innerHTML = `<span>${escapeHtml(pl.name)}</span>`;
    item.onclick = () => {
      dropdown.classList.remove('show');
      if (selectedIndices.size === 0) { showToast('请先选择歌曲'); return; }
      moveSelectedToPlaylist(pl.id);
    };
    dropdown.appendChild(item);
  });
  dropdown.classList.toggle('show');
};
// 点击外部关闭移动下拉
document.addEventListener('click', (e) => {
  if (els.batchMoveDropdown && !e.target.closest('.batch-move-wrap')) {
    els.batchMoveDropdown.classList.remove('show');
  }
});

/* ===== 右键菜单 ===== */
let suppressCtxOutside = false;  // 拖动右键菜单后抑制一次外部点击关闭
function showContextMenu(x, y, index) {
  const menu = els.contextMenu;
  document.body.classList.add('ctx-open');
  menu.innerHTML = '';
  // 先隐藏以便测量真实尺寸（用于智能定位，避免被窗口边缘截断）
  menu.classList.remove('show');
  menu.style.visibility = 'hidden';
  menu.classList.add('show');
  // 顶部拖动条（需求3：允许拖动菜单）
  const dragBar = document.createElement('div');
  dragBar.className = 'ctx-drag-bar';
  dragBar.innerHTML = '<span class="ctx-grip">⋮⋮</span><span class="ctx-drag-tip">拖动以移动</span>';
  menu.appendChild(dragBar);

  const selectionCount = selectedIndices.size;
  const isMulti = selectionCount > 1;

  const addItem = (label, iconSvg, onClick, danger = false) => {
    const item = document.createElement('div');
    item.className = 'ctx-item' + (danger ? ' danger' : '');
    item.innerHTML = `<span class="ctx-icon">${iconSvg}</span><span class="ctx-label">${label}</span>`;
    item.onclick = () => { hideContextMenu(); onClick(); };
    menu.appendChild(item);
  };

  addItem('播放', '<svg width="14" height="14" viewBox="0 0 24 24" fill="currentColor"><path d="M8 5v14l11-7z"/></svg>', () => playTrack(index, { announce: true }));
  addItem(isMulti ? `移除选中 (${selectionCount})` : '从歌单移除', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2"><path d="M6 6l12 12M18 6L6 18"/></svg>', () => {
    if (isMulti) removeSelectedTracks();
    else removeTrack(index);
  }, true);

  // 移动到其他歌单（合并为单个入口，点击展开二级菜单，避免歌单越多菜单越长）
  const otherPlaylists = playlists.filter(p => p.id !== activePlaylistId);
  if (otherPlaylists.length > 0) {
    const sep = document.createElement('div');
    sep.className = 'ctx-sep';
    menu.appendChild(sep);

    const moveItem = document.createElement('div');
    moveItem.className = 'ctx-item has-sub';
    moveItem.innerHTML = '<span class="ctx-icon"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/><path d="M12 10v5M9.5 12.5L12 15l2.5-2.5" stroke-linecap="round" stroke-linejoin="round"/></svg></span><span class="ctx-label">移动到歌单</span><span class="ctx-chevron">›</span>';
    moveItem.addEventListener('click', (e) => {
      e.stopPropagation();
      showCtxSubmenu(moveItem, otherPlaylists);
    });
    menu.appendChild(moveItem);
  }

  // 排序
  const sep2 = document.createElement('div');
  sep2.className = 'ctx-sep';
  menu.appendChild(sep2);
  addItem('按歌曲名排序', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 6h18M3 12h12M3 18h6"/></svg>', () => sortPlaylist('title'));
  addItem('按艺术家排序', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M17 21v-2a4 4 0 00-4-4H5a4 4 0 00-4 4v2M9 7a4 4 0 100-8 4 4 0 000 8zM23 21v-2a4 4 0 00-3-3.87M16 3.13a4 4 0 010 7.75"/></svg>', () => sortPlaylist('artist'));

  // 文件操作
  const sep3 = document.createElement('div');
  sep3.className = 'ctx-sep';
  menu.appendChild(sep3);
  addItem('嵌入歌词到文件', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="4" y="4" width="16" height="16" rx="1" stroke-linecap="round" stroke-linejoin="round"/><path d="M8 9h8M8 13h8M8 17h5" stroke-linecap="round"/></svg>', async () => {
    const track = getTrackByIndex(index);
    if (track && track.title) await embedLyricsForTrack(track);
  });
  addItem('匹配专辑与封面', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.6"/><path d="M21 15l-5-5L5 21" stroke-linecap="round" stroke-linejoin="round"/></svg>', () => openAlbumWizard(index));
  addItem('重新搜索歌词', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M23 4v6h-6M1 20v-6h6" stroke-linecap="round" stroke-linejoin="round"/><path d="M3.5 15.5a9 9 0 0114.4-3.3L23 17M.5 8.5a9 9 0 0114.4 3.3L19.5 7" stroke-linecap="round"/></svg>', () => {
    const track = getTrackByIndex(index);
    if (track && track.title) searchOnlineLyricsForTrack(track);
  });
  addItem('打开文件所在位置', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 7a2 2 0 012-2h4l2 2h8a2 2 0 012 2v8a2 2 0 01-2 2H5a2 2 0 01-2-2V7z"/><path d="M9 13l3 3 3-3M12 9v7" stroke-linecap="round"/></svg>', () => showInFolder(index));
  addItem('文件属性', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01" stroke-linecap="round"/></svg>', () => showFileInfo(index));
  addItem('修改音乐标签', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M11 4H4a2 2 0 00-2 2v14a2 2 0 002 2h14a2 2 0 002-2v-7"/><path d="M18.5 2.5a2.12 2.12 0 013 3L12 15l-4 1 1-4 9.5-9.5z"/></svg>', () => showTagEditor(index));

  // 多选 & 清空列表
  const sep4 = document.createElement('div');
  sep4.className = 'ctx-sep';
  menu.appendChild(sep4);
  addItem(multiSelectMode ? '退出多选模式' : '多选模式', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8"><rect x="3" y="3" width="7" height="7" rx="1"/><rect x="14" y="3" width="7" height="7" rx="1"/><rect x="3" y="14" width="7" height="7" rx="1"/><rect x="14" y="14" width="7" height="7" rx="1"/></svg>', () => toggleMultiSelectMode());
  addItem('清空列表（保留文件）', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/></svg>', () => clearPlaylist(false));
  addItem('清空列表（删除文件）', '<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.5"><path d="M3 6h18M8 6V4a2 2 0 012-2h4a2 2 0 012 2v2M19 6l-1 14a2 2 0 01-2 2H8a2 2 0 01-2-2L5 6"/><path d="M10 11v6M14 11v6" stroke-linecap="round"/></svg>', () => clearPlaylist(true), true);

  // 智能定位：测量真实尺寸后约束在视口内，避免被窗口边缘截断（需求3）
  const mw = menu.offsetWidth;
  const mh = menu.offsetHeight;
  let left = x, top = y;
  if (left + mw > window.innerWidth - 8) left = Math.max(8, window.innerWidth - mw - 8);
  if (top + mh > window.innerHeight - 8) top = Math.max(8, window.innerHeight - mh - 8);
  if (left < 8) left = 8;
  if (top < 8) top = 8;
  menu.style.left = left + 'px';
  menu.style.top = top + 'px';
  menu.style.visibility = '';
  menu.onscroll = () => hideCtxSubmenu();   // 主菜单滚动时收起子菜单，避免错位
  setupCtxDrag(menu, dragBar);
}

function hideContextMenu() {
  els.contextMenu.classList.remove('show');
  document.body.classList.remove('ctx-open');
  hideCtxSubmenu();
}

/* 二级菜单：移动到歌单（点击主菜单项后弹出，避免主菜单过长） */
let ctxSubmenu = null;
function hideCtxSubmenu() {
  if (ctxSubmenu) { ctxSubmenu.remove(); ctxSubmenu = null; }
}
function showCtxSubmenu(anchorEl, items) {
  hideCtxSubmenu();
  const sub = document.createElement('div');
  sub.className = 'context-submenu show';
  items.forEach(pl => {
    const it = document.createElement('div');
    it.className = 'ctx-item';
    it.innerHTML = `<span class="ctx-label">${escapeHtml(pl.name)}</span>`;
    it.addEventListener('click', (e) => {
      e.stopPropagation();
      hideContextMenu();
      moveSelectedToPlaylist(pl.id);
    });
    sub.appendChild(it);
  });
  document.body.appendChild(sub);
  ctxSubmenu = sub;
  // 定位到主菜单项右侧；靠近窗口边缘时自动翻转到左侧 / 上移
  const r = anchorEl.getBoundingClientRect();
  const sw = sub.offsetWidth, sh = sub.offsetHeight;
  let left = r.right + 4;
  let top = r.top - 6;
  if (left + sw > window.innerWidth - 8) left = Math.max(8, r.left - sw - 4);
  if (top + sh > window.innerHeight - 8) top = Math.max(8, window.innerHeight - sh - 8);
  if (top < 8) top = 8;
  if (left < 8) left = 8;
  sub.style.left = left + 'px';
  sub.style.top = top + 'px';
}

/* 右键菜单拖动（需求3）：按住顶部拖动条移动菜单 */
function setupCtxDrag(menu, handle) {
  let dragging = false, startX = 0, startY = 0, baseLeft = 0, baseTop = 0, moved = false;
  handle.addEventListener('pointerdown', (e) => {
    dragging = true; moved = false;
    hideCtxSubmenu();
    startX = e.clientX; startY = e.clientY;
    baseLeft = parseInt(menu.style.left, 10) || 0;
    baseTop = parseInt(menu.style.top, 10) || 0;
    menu.classList.add('dragging');
    try { handle.setPointerCapture(e.pointerId); } catch {}
    e.preventDefault();
    e.stopPropagation();
  });
  handle.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const dx = e.clientX - startX, dy = e.clientY - startY;
    if (Math.abs(dx) > 2 || Math.abs(dy) > 2) moved = true;
    const mw = menu.offsetWidth, mh = menu.offsetHeight;
    let nx = Math.max(8, Math.min(baseLeft + dx, window.innerWidth - mw - 8));
    let ny = Math.max(8, Math.min(baseTop + dy, window.innerHeight - mh - 8));
    menu.style.left = nx + 'px';
    menu.style.top = ny + 'px';
  });
  const end = (e) => {
    if (!dragging) return;
    dragging = false;
    menu.classList.remove('dragging');
    try { handle.releasePointerCapture(e.pointerId); } catch {}
    if (moved) suppressCtxOutside = true;  // 松手瞬间落在菜单外的 click 不关闭
  };
  handle.addEventListener('pointerup', end);
  handle.addEventListener('pointercancel', end);
}

/* ===== 文件操作：打开位置 / 属性 / 标签编辑 ===== */
function getTrackByIndex(index) {
  const list = getActiveTrackList();
  return list[index];
}

async function showInFolder(index) {
  const track = getTrackByIndex(index);
  if (!track) return;
  const result = await window.api.showInFolder(track.path);
  if (!result.ok) showToast('无法打开文件位置：' + (result.error || '文件不存在'));
}

async function showFileInfo(index) {
  const track = getTrackByIndex(index);
  if (!track) return;
  els.fileInfoBody.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-tertiary)">读取中…</div>';
  els.fileInfoModal.classList.add('show');
  const info = await window.api.getFileInfo(track.path);
  if (!info) {
    els.fileInfoBody.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-tertiary)">读取失败</div>';
    return;
  }
  const rows = [
    ['文件名', info.name],
    ['格式', info.ext.toUpperCase() + (info.container ? ' / ' + info.container : '') + (info.codec ? ' / ' + info.codec : '')],
    ['文件大小', info.sizeMB + ' MB'],
    ['时长', formatTime(info.duration)],
    ['比特率', info.bitrate ? Math.round(info.bitrate / 1000) + ' kbps' : '—'],
    ['采样率', info.sampleRate ? (info.sampleRate / 1000) + ' kHz' : '—'],
    ['位深度', info.bitsPerSample ? info.bitsPerSample + ' bit' : '—'],
    ['声道数', info.channels ? (info.channels === 2 ? '立体声' : info.channels + ' 声道') : '—'],
    { sep: true, label: '标签信息' },
    ['标题', info.title || '—'],
    ['艺术家', info.artist || '—'],
    ['专辑', info.album || '—'],
    ['专辑艺术家', info.albumartist || '—'],
    ['年份', info.year || '—'],
    ['流派', info.genre || '—'],
    ['作曲', info.composer || '—'],
    ['音轨', info.track || '—'],
    ['备注', info.comment || '—'],
    { sep: true, label: '文件路径' },
    ['路径', info.path]
  ];
  let html = '<div class="info-grid">';
  for (const row of rows) {
    if (row.sep) {
      html += `<div class="info-section-title">${row.label}</div>`;
      continue;
    }
    html += `<div class="info-cell"><div class="info-key">${row[0]}</div><div class="info-val" title="${escapeHtml(row[1])}">${escapeHtml(row[1])}</div></div>`;
  }
  html += '</div>';
  els.fileInfoBody.innerHTML = html;
}

async function showTagEditor(index) {
  const track = getTrackByIndex(index);
  if (!track) return;
  els.tagEditorBody.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-tertiary)">读取中…</div>';
  els.tagEditorModal.classList.add('show');
  const info = await window.api.getFileInfo(track.path);
  if (!info) {
    els.tagEditorBody.innerHTML = '<div style="text-align:center;padding:30px;color:var(--text-tertiary)">读取失败</div>';
    return;
  }
  if (!info.canWriteTags) {
    els.tagEditorBody.innerHTML = `<div style="padding:30px;text-align:center">
      <p style="color:#ff9f0a;margin-bottom:8px">暂不支持 ${info.ext.toUpperCase()} 格式的标签直接编辑</p>
      <p style="color:var(--text-tertiary);font-size:12px">目前支持 MP3 / FLAC / M4A / MP4 / WAV / OGG / OPUS / MKA 等主流格式<br>请使用专业标签编辑软件处理其它格式</p>
      <button class="test-btn" id="btnTagEditorClose2" style="margin-top:20px">关闭</button>
    </div>`;
    document.getElementById('btnTagEditorClose2').onclick = () => els.tagEditorModal.classList.remove('show');
    return;
  }
  const fields = [
    { key: 'title', label: '标题', value: info.title },
    { key: 'artist', label: '艺术家', value: info.artist },
    { key: 'album', label: '专辑', value: info.album },
    { key: 'albumartist', label: '专辑艺术家', value: info.albumartist },
    { key: 'year', label: '年份', value: info.year },
    { key: 'genre', label: '流派', value: info.genre },
    { key: 'composer', label: '作曲', value: info.composer },
    { key: 'track', label: '音轨号', value: info.track },
    { key: 'comment', label: '备注', value: info.comment }
  ];
  let html = '<div class="tag-editor-form">';
  for (const f of fields) {
    html += `<div class="tag-field"><label>${f.label}</label><input type="text" id="tagInput_${f.key}" value="${escapeHtml(f.value)}" placeholder="（空）"></div>`;
  }
  html += '</div>';
  html += `<div class="tag-editor-hint">写入格式：${info.writeFormat}（写入前自动备份原文件）</div>`;
  html += '<div class="tag-editor-actions"><button class="ctrl-btn" id="btnTagCancel">取消</button><button class="test-btn" id="btnTagSave" style="flex:1">保存标签</button></div>';
  els.tagEditorBody.innerHTML = html;

  document.getElementById('btnTagCancel').onclick = () => els.tagEditorModal.classList.remove('show');
  document.getElementById('btnTagSave').onclick = async () => {
    const tags = {};
    for (const f of fields) {
      const input = document.getElementById('tagInput_' + f.key);
      tags[f.key] = input ? input.value : '';
    }
    const btn = document.getElementById('btnTagSave');
    btn.disabled = true;
    btn.textContent = '保存中…';
    const result = await window.api.writeTags(track.path, tags);
    btn.disabled = false;
    btn.textContent = '保存标签';
    if (result.ok) {
      showToast('标签已保存');
      // 更新播放列表中的元数据
      const updated = await window.api.readMetadata([track.path]);
      if (updated && updated[0]) {
        Object.assign(track, updated[0]);
        savePlaylists();
        renderPlaylist();
        if (currentIndex === index) {
          els.trackTitle.textContent = track.title;
          els.trackArtist.textContent = track.artist || track.album || '';
        }
      }
      els.tagEditorModal.classList.remove('show');
    } else {
      showToast('保存失败：' + (result.error || '未知错误'));
    }
  };
}

/* ===== 歌词嵌入文件（需求1） ===== */
async function embedLyricsForTrack(track) {
  let lrc = track.lyrics;
  if (!lrc || !String(lrc).trim()) {
    showToast('正在获取歌词…');
    try {
      const res = await window.api.searchLyricsCandidates(track.title, track.artist || '', track.album || '');
      if (res && res.ok && res.candidates && res.candidates.length) {
        const best = res.candidates.reduce((a, b) => (a.score > b.score ? a : b));
        lrc = best.lrc;
      }
    } catch (e) { console.warn('在线歌词获取失败:', e); }
  }
  if (!lrc || !String(lrc).trim()) {
    showToast('未找到可嵌入的歌词', 'error');
    return;
  }
  const r = await window.api.embedLyrics(track.path, lrc);
  if (r && r.ok) {
    track.lyrics = lrc;
    showToast('歌词已嵌入音乐文件');
  } else {
    showToast('嵌入失败：' + ((r && r.error) || '未知错误'), 'error');
  }
}

/* ===== 专辑 / 封面匹配向导（两步确认） =====
 * 第 1 步：按「歌名 + 歌手」在线匹配专辑名 → 用户勾选/修改 → 确认后才写入标签
 * 第 2 步：按「歌手 + 专辑名」匹配封面 → 用户点选 → 再点确认才嵌入文件
 * 全程不静默改文件。
 */

// 可写入专辑标签的扩展名（与主进程 audio-tags.js 保持一致）
const ALBUM_WRITABLE_EXTS = ['.mp3', '.flac', '.wav', '.m4a', '.mp4', '.ogg', '.oga', '.opus', '.mka'];

let coverWizard = null;

function canWriteAlbumFor(track) {
  const p = (track && track.path ? track.path : '').toLowerCase();
  return ALBUM_WRITABLE_EXTS.some(ext => p.endsWith(ext));
}

function refreshWizardTrackLine() {
  const w = coverWizard;
  if (!w) return;
  const t = w.track;
  els.coverTrackInfo.innerHTML = `
    <strong>${escapeHtml(t.title || '未知曲目')}</strong>
    ${t.artist ? `<span class="wt-sep">·</span><span>${escapeHtml(t.artist)}</span>` : ''}
    <span class="wt-album">${t.album ? '专辑：' + escapeHtml(t.album) : '暂无专辑信息'}</span>`;
}

function setWizardStep(step) {
  if (!coverWizard) return;
  coverWizard.step = step;
  const is1 = step === 1;
  els.wizardStep1.style.display = is1 ? 'flex' : 'none';
  els.wizardStep2.style.display = is1 ? 'none' : 'flex';
  els.coverWizardProgress.textContent = is1 ? '第 1 步 · 确认专辑名' : '第 2 步 · 选择封面';
}

function closeCoverWizard() {
  els.coverSearchModal.classList.remove('show');
  coverWizard = null;
}

function openAlbumWizard(index) {
  const track = getTrackByIndex(index);
  if (!track) return;

  coverWizard = {
    track,
    candidates: [],
    currentCovers: [],
    selectedCandidate: null,
    selectedCover: null,
    canWrite: canWriteAlbumFor(track),
    step: 1
  };

  els.coverSearchModal.classList.add('show');
  refreshWizardTrackLine();
  els.albumNameInput.value = track.album || '';
  els.albumArtistCheck.checked = true;
  els.albumArtistHint.textContent = '';
  els.btnAlbumConfirm.textContent = '写入专辑名，下一步';
  els.btnAlbumConfirm.disabled = !coverWizard.canWrite;
  els.btnAlbumSkip.disabled = false;

  setWizardStep(1);
  runAlbumMatch();
}

async function runAlbumMatch() {
  const w = coverWizard;
  if (!w) return;

  els.albumMatchStatus.className = 'wizard-hint';
  els.albumMatchStatus.textContent = '正在按歌名与歌手匹配专辑…';
  els.albumCandidateList.innerHTML = '<div class="album-list-empty">匹配中…</div>';

  const title = w.track.title || '';
  const artist = w.track.artist || '';
  const res = await window.api.matchAlbum(title, artist);
  if (!coverWizard || coverWizard !== w) return;

  const list = (res && res.ok && Array.isArray(res.candidates)) ? res.candidates : [];
  w.candidates = list;

  const writable = w.canWrite;
  const noWriteNote = writable ? '' : ' · 该格式不支持写入标签';

  if (!list.length) {
    els.albumCandidateList.innerHTML = '<div class="album-list-empty">未匹配到可用专辑<br>可在下方手动填写专辑名后点击「下一步」</div>';
    els.albumMatchStatus.className = 'wizard-hint';
    els.albumMatchStatus.textContent = ((res && res.error)
      ? ('匹配失败：' + res.error + '（可手动填写）')
      : '曲库中未找到对应专辑，可手动填写专辑名') + noWriteNote;
    return;
  }

  els.albumMatchStatus.className = 'wizard-hint';
  els.albumMatchStatus.textContent =
    `已按「${title}${artist ? ' - ' + artist : ''}」匹配到 ${list.length} 个候选，请确认专辑名后再写入` + noWriteNote;
  renderAlbumCandidates();
  selectAlbumCandidate(0, { silent: true });
}

function renderAlbumCandidates() {
  const w = coverWizard;
  if (!w) return;
  const box = els.albumCandidateList;
  box.innerHTML = '';

  w.candidates.forEach((c, i) => {
    const row = document.createElement('div');
    row.className = 'album-candidate';
    row.dataset.i = String(i);
    const cover = c.thumbUrl
      ? `<img class="album-candidate-cover" src="${c.thumbUrl}" loading="lazy" onerror="this.style.visibility='hidden'">`
      : '<div class="album-candidate-cover"></div>';
    const meta = [
      c.albumArtist || '未知艺人',
      c.year || '',
      c.source === 'qq' ? 'QQ音乐' : (c.source === 'netease' ? '网易云' : '')
    ].filter(Boolean).map(escapeHtml).join(' · ');

    row.innerHTML = `
      ${cover}
      <div class="album-candidate-info">
        <div class="album-candidate-name">${escapeHtml(c.album || '')}</div>
        <div class="album-candidate-meta">${meta}</div>
      </div>
      <span class="album-candidate-score">${Math.round((c.score || 0) * 100)}%</span>
      <div class="album-candidate-radio"></div>`;
    row.onclick = () => selectAlbumCandidate(i);
    box.appendChild(row);
  });
}

function selectAlbumCandidate(i, { silent } = {}) {
  const w = coverWizard;
  if (!w) return;
  const c = w.candidates[i];
  if (!c) return;

  w.selectedCandidate = c;
  els.albumCandidateList.querySelectorAll('.album-candidate').forEach((el, idx) => {
    el.classList.toggle('active', idx === i);
  });
  els.albumNameInput.value = c.album || '';
  els.albumArtistHint.textContent = c.albumArtist ? `（${c.albumArtist}）` : '';

  if (!silent) {
    const row = els.albumCandidateList.querySelector(`.album-candidate[data-i="${i}"]`);
    if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' });
  }
}

async function confirmAlbumStep() {
  const w = coverWizard;
  if (!w) return;

  const album = els.albumNameInput.value.trim();
  if (!album) { showToast('请先选择候选或手动填写专辑名'); return; }
  if (!w.canWrite) { showToast('该格式不支持写入标签', 'error'); return; }

  const unchanged = album === (w.track.album || '');

  if (unchanged) {
    w.album = album;
    showToast('专辑名未变化，已跳过写入');
  } else {
    const albumArtist = els.albumArtistCheck.checked
      ? ((w.selectedCandidate && w.selectedCandidate.albumArtist) || w.track.artist || '')
      : '';

    els.btnAlbumConfirm.disabled = true;
    els.btnAlbumSkip.disabled = true;
    els.btnAlbumConfirm.textContent = '写入中…';

    const r = await window.api.setAlbum(w.track.path, album, albumArtist);

    els.btnAlbumConfirm.disabled = false;
    els.btnAlbumSkip.disabled = false;
    els.btnAlbumConfirm.textContent = '写入专辑名，下一步';

    if (!r || !r.ok) {
      showToast('写入专辑失败：' + ((r && r.error) || '未知错误'), 'error');
      return;
    }

    w.track.album = album;
    if (albumArtist) w.track.albumArtist = albumArtist;
    w.album = album;
    savePlaylists();
    renderPlaylist();
    refreshWizardTrackLine();
    showToast('专辑名已写入音乐文件');
  }

  goCoverStep(album);
}

function goCoverStep(albumOverride) {
  const w = coverWizard;
  if (!w) return;

  const album = albumOverride != null ? albumOverride : els.albumNameInput.value.trim();
  w.album = album || '';

  setWizardStep(2);
  els.btnCoverConfirm.disabled = true;
  els.btnCoverConfirm.textContent = '嵌入所选封面';

  const kw = [w.track.artist, w.album].filter(Boolean).join(' ') || (w.track.title || '');
  els.coverSearchInput.value = kw;
  loadCoverCandidates();
}

async function loadCoverCandidates(keyword) {
  const w = coverWizard;
  if (!w) return;

  const kw = String(keyword != null ? keyword : els.coverSearchInput.value || '').trim();
  const album = w.album || '';

  w.selectedCover = null;
  w.currentCovers = [];
  els.btnCoverConfirm.disabled = true;
  els.coverSearchGrid.innerHTML = '<div class="cover-loading">搜索中…</div>';
  els.coverMatchStatus.className = 'wizard-hint';
  els.coverMatchStatus.textContent = kw ? `正在搜索封面：${kw}` : '正在按专辑名搜索封面…';

  const res = await window.api.searchCovers({
    title: w.track.title || '',
    artist: w.track.artist || '',
    album,
    keyword: kw
  });

  if (!coverWizard || coverWizard !== w || w.step !== 2) return;

  let covers = (res && res.ok && Array.isArray(res.covers)) ? res.covers.slice() : [];

  // 第一步命中专辑自带的封面通常最准确，置顶
  const cand = w.selectedCandidate;
  if (cand && cand.fullUrl) {
    const idx = covers.findIndex(c => c.fullUrl === cand.fullUrl);
    if (idx > 0) covers.unshift(covers.splice(idx, 1)[0]);
    else if (idx === -1) {
      covers.unshift({
        album: cand.album,
        artist: cand.albumArtist || w.track.artist || '',
        year: cand.year || '',
        source: cand.source,
        score: 1.2,
        thumbUrl: cand.thumbUrl,
        fullUrl: cand.fullUrl
      });
    }
  }

  if (!covers.length) {
    els.coverSearchGrid.innerHTML = '<div class="cover-empty">未找到匹配的封面<br>可修改上方关键词后重新搜索</div>';
    els.coverMatchStatus.textContent = '没有可用封面';
    return;
  }

  w.currentCovers = covers;
  els.coverMatchStatus.textContent = `共 ${covers.length} 个候选，点击选择后按「嵌入所选封面」确认`;
  els.coverSearchGrid.innerHTML = '';

  covers.forEach((c, i) => {
    const card = document.createElement('div');
    card.className = 'cover-card';
    card.dataset.i = String(i);
    card.innerHTML = `
      <img src="${c.thumbUrl}" alt="" loading="lazy" onerror="this.style.opacity=0.2">
      <div class="cover-meta">
        <div class="cover-album">${escapeHtml(c.album || '未知专辑')}</div>
        <div class="cover-artist">${escapeHtml(c.artist || '')}</div>
      </div>`;
    card.onclick = () => selectCover(i);
    els.coverSearchGrid.appendChild(card);
  });

  // 默认高亮第一张，但必须用户点「嵌入所选封面」才真正写入
  selectCover(0, { silent: true });
}

function selectCover(i, { silent } = {}) {
  const w = coverWizard;
  if (!w) return;
  const c = w.currentCovers[i];
  if (!c) return;

  w.selectedCover = c;
  els.coverSearchGrid.querySelectorAll('.cover-card').forEach((el, idx) => {
    el.classList.toggle('selected', idx === i);
  });
  els.btnCoverConfirm.disabled = false;
  if (!silent) els.coverMatchStatus.textContent = `已选择：${c.album || ''}${c.artist ? ' · ' + c.artist : ''}`;
}

async function confirmCoverEmbed() {
  const w = coverWizard;
  if (!w || !w.selectedCover) { showToast('请先选择一张封面'); return; }

  const c = w.selectedCover;
  const btn = els.btnCoverConfirm;
  const oldText = btn.textContent;

  btn.disabled = true;
  btn.textContent = '下载中…';
  els.coverMatchStatus.className = 'wizard-hint';
  els.coverMatchStatus.textContent = '正在下载封面：' + (c.album || '');

  const dl = await window.api.downloadImage(c.fullUrl);
  if (!dl || !dl.ok) {
    btn.disabled = false;
    btn.textContent = oldText;
    els.coverMatchStatus.className = 'wizard-hint error';
    els.coverMatchStatus.textContent = '封面下载失败：' + ((dl && dl.error) || '未知错误');
    return;
  }

  btn.textContent = '写入中…';
  const emb = await window.api.embedCover(w.track.path, dl.base64, dl.mime);

  btn.textContent = oldText;
  btn.disabled = false;

  if (!emb || !emb.ok) {
    els.coverMatchStatus.className = 'wizard-hint error';
    els.coverMatchStatus.textContent = '嵌入失败：' + ((emb && emb.error) || '未知错误');
    return;
  }

  w.track.picture = 'data:' + (dl.mime || 'image/jpeg') + ';base64,' + dl.base64;
  const list = getActiveTrackList();
  if (currentIndex >= 0 && list[currentIndex] === w.track) updateAlbumArt(w.track.picture);
  savePlaylists();
  renderPlaylist();
  closeCoverWizard();
  showToast('封面已嵌入音乐文件');
}

/* ---- 向导事件绑定（一次性） ---- */
els.btnCloseCoverSearch.onclick = closeCoverWizard;
els.coverSearchModal.onclick = (e) => { if (e.target === els.coverSearchModal) closeCoverWizard(); };

els.btnAlbumConfirm.onclick = confirmAlbumStep;
els.btnAlbumSkip.onclick = () => {
  if (!coverWizard) return;
  // 不写入标签，但保留当前输入的建议专辑名用于第 2 步搜封面（命中率更高）
  const suggested = els.albumNameInput.value.trim();
  showToast('已跳过写入，仅搜索封面');
  goCoverStep(suggested);
};

els.btnCoverBack.onclick = () => setWizardStep(1);
els.btnCoverSkip.onclick = () => {
  closeCoverWizard();
  showToast('已跳过封面嵌入');
};
els.btnCoverConfirm.onclick = confirmCoverEmbed;
els.btnCoverSearchGo.onclick = () => {
  const kw = els.coverSearchInput.value.trim();
  if (!kw) { showToast('请输入搜索关键词'); return; }
  loadCoverCandidates(kw);
};
els.coverSearchInput.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const kw = els.coverSearchInput.value.trim();
    if (!kw) { showToast('请输入搜索关键词'); return; }
    loadCoverCandidates(kw);
  }
};

// 模态框关闭
els.btnCloseFileInfo.onclick = () => els.fileInfoModal.classList.remove('show');
els.btnCloseTagEditor.onclick = () => els.tagEditorModal.classList.remove('show');
els.fileInfoModal.onclick = (e) => { if (e.target === els.fileInfoModal) els.fileInfoModal.classList.remove('show'); };
els.tagEditorModal.onclick = (e) => { if (e.target === els.tagEditorModal) els.tagEditorModal.classList.remove('show'); };

// 右键菜单关闭：点击任意位置 / Esc / 窗口失焦
// 关键：曲目列表在 mousedown 阶段就会重建 DOM（renderPlaylist），
// 被按下的节点在 mouseup 前被移除，Chromium 不再派发 click —— 这是"菜单不消失"的根因。
// 改用捕获阶段的 pointerdown：它先于曲目的 mousedown 处理器执行，不受 DOM 重建影响。
const ctxMenuOpen = () => els.contextMenu.classList.contains('show');
const ctxTargetInside = (t) =>
  els.contextMenu.contains(t) || (ctxSubmenu && ctxSubmenu.contains(t));

window.addEventListener('pointerdown', (e) => {
  if (!ctxMenuOpen()) return;
  if (suppressCtxOutside) { suppressCtxOutside = false; return; }
  if (ctxTargetInside(e.target)) return;
  hideContextMenu();
}, true);

document.addEventListener('click', (e) => {
  if (!ctxMenuOpen()) return;
  if (ctxTargetInside(e.target)) return;
  hideContextMenu();
});

document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape') return;
  // 向导优先：打开时 Esc 关闭向导
  if (els.coverSearchModal && els.coverSearchModal.classList.contains('show')) {
    closeCoverWizard();
    return;
  }
  if (ctxMenuOpen()) hideContextMenu();
});
window.addEventListener('blur', () => { if (ctxMenuOpen()) hideContextMenu(); });
window.addEventListener('resize', () => { if (ctxMenuOpen()) hideContextMenu(); });
document.addEventListener('contextmenu', (e) => {
  if (!e.target.closest('.track-item') && !els.contextMenu.contains(e.target)) {
    e.preventDefault();
    hideContextMenu();
  }
});

/* ===== 播放控制 ===== */
function playTrack(index, { announce }) {
  const list = getActiveTrackList();
  if (index < 0 || index >= list.length) return;
  currentIndex = index;
  const track = list[index];

  // 格式校验：内核没有解码器的格式直接提示，避免"点了没反应"
  if (!isPlayable(track.path)) {
    const ext = getExt(track.path);
    const label = EXTN_LABEL[ext] || (ext ? ext.slice(1).toUpperCase() : '该格式');
    safePauseAndClearSrc();
    els.trackTitle.textContent = track.title || '未知歌曲';
    els.trackArtist.textContent = track.artist || track.album || '';
    els.progressFill.style.width = '0%';
    els.progressHandle.style.left = '0%';
    els.currentTime.textContent = '0:00';
    els.totalTime.textContent = formatTime(track.duration) || '0:00';
    updateAlbumArt(track.picture);
    renderPlaylist();
    showToast(`无法播放 ${label}：内核不支持该格式，建议转换为 MP3 / FLAC`, 'error');
    return;
  }

  // 更新界面
  els.trackTitle.textContent = track.title;
  els.trackArtist.textContent = track.artist || track.album || '';
  // 重置进度条和时间，避免显示上一首的进度
  els.progressFill.style.width = '0%';
  els.progressHandle.style.left = '0%';
  els.currentTime.textContent = '0:00';
  els.totalTime.textContent = formatTime(track.duration) || '0:00';

  // 检测损坏的封面数据（旧版 base64 编码 bug: 逗号分隔数字）
  // 如果损坏，重新读取元数据
  if (track.picture && isPictureCorrupted(track.picture)) {
    track.picture = null;
    refreshTrackMetadata(track);
  }

  // 专辑封面：有则显示，无则隐藏图片显示占位
  updateAlbumArt(track.picture);
  renderPlaylist();

  // 加载歌词（总是重新获取以确保最新）
  loadLyrics(track);

  // 决定是否播报
  if (announce && announceEnabled && track.title) {
    if (ttsEngine === 'edge-tts' && edgeTTSAvailable) {
      announceThenPlay(track);
    } else {
      // 无网络或手动切到系统语音：用离线系统 TTS
      announceWithSystemVoice(track);
    }
  } else {
    playMusicOnly(track);
  }
  saveAppState();
}

// 检测封面数据是否损坏（旧版 bug: Uint8Array.toString('base64') 产生逗号分隔数字）
function isPictureCorrupted(dataUrl) {
  if (!dataUrl || !dataUrl.startsWith('data:')) return false;
  const commaIdx = dataUrl.indexOf(',');
  if (commaIdx < 0) return false;
  const base64Part = dataUrl.substring(commaIdx + 1, commaIdx + 100);
  // 正常 base64 只含 A-Za-z0-9+/=，损坏数据含逗号分隔数字
  return /^\d+,\d+/.test(base64Part);
}

// 重新读取单首歌的元数据（封面+歌词）
async function refreshTrackMetadata(track) {
  try {
    const meta = await window.api.readMetadata([track.path]);
    if (meta && meta[0]) {
      if (meta[0].picture) track.picture = meta[0].picture;
      if (meta[0].lyrics) track.lyrics = meta[0].lyrics;
      updateAlbumArt(track.picture);
      savePlaylists();
    }
  } catch (e) {
    console.warn('重新读取元数据失败:', e);
  }
}

function updateAlbumArt(picture) {
  if (picture) {
    els.albumArt.style.display = 'block';
    els.albumPlaceholder.style.display = 'none';
    // 重置 onerror，避免旧错误状态影响新图片
    els.albumArt.onerror = () => {
      els.albumArt.style.display = 'none';
      els.albumPlaceholder.style.display = 'flex';
      bgLayer.style.backgroundImage = '';
      bgLayer.classList.remove('has-art');
    };
    els.albumArt.onload = () => {
      bgLayer.style.backgroundImage = `url(${picture})`;
      bgLayer.classList.add('has-art');
    };
    els.albumArt.src = picture;
  } else {
    els.albumArt.style.display = 'none';
    els.albumArt.src = '';
    els.albumPlaceholder.style.display = 'flex';
    bgLayer.style.backgroundImage = '';
    bgLayer.classList.remove('has-art');
  }
}

/* ================= 歌名播报：独立播放管线 =================
   结构：主播放器 audio 只负责音乐；播报用独立的 ttsAudio。
   结束判定走三路（任意一路先到即收尾，且幂等）：
     ① ttsAudio 的 'ended' / 'error' 事件
     ② 时长已知时 currentTime 逼近末尾（不依赖事件到达）
     ③ 看门狗轮询：合成超时 / 播放卡死 / 总时长上限
   任一路触发都调用 finishAnnounce()，因此不会出现"播完仍停在正在播报"。
   ========================================================= */

const ANNEX = {
  SYNTH_TIMEOUT: 20000,   // 合成阶段上限
  STALL_LIMIT: 2600,      // 播放中 currentTime 停止推进多久判为卡死(ms)
  STALL_LIMIT_AT_END: 900,// 若停在缓冲区末尾，说明音频已播尽，可更快收尾
  LOAD_LIMIT: 9000,       // 拿到音频后迟迟不开始出声的上限(ms)
  TAIL: 0.22,             // 距结尾多少秒算播完
  TICK: 300               // 轮询间隔(ms)
};

function ensureTtsAudio() {
  if (ttsAudio) return ttsAudio;
  const el = new Audio();
  el.preload = 'auto';
  el.addEventListener('ended', () => finishAnnounce('ended'));
  el.addEventListener('error', () => finishAnnounce('audio-error'));
  el.addEventListener('stalled', () => { /* 交给看门狗 */ });
  el.addEventListener('emptied', () => { /* 释放时触发，忽略 */ });
  el.addEventListener('timeupdate', () => {
    if (!pendingMusicAfterTTS) return;
    const d = el.duration;
    if (isFinite(d) && d > 0 && el.currentTime >= d - ANNEX.TAIL) {
      finishAnnounce('tail');
    }
  });
  el.addEventListener('play', () => { setPlayingUI(true); });
  el.addEventListener('pause', () => {
    // 播报收尾过程中会被主动 pause，此时不要翻转界面
    if (pendingMusicAfterTTS && !el.ended) setPlayingUI(false);
  });
  ttsAudio = el;
  return el;
}

/* 依据文本长度估算播报时长，作为总时长硬上限（中文约 3.6 字/秒，语速 0.95） */
function announceLimit(text) {
  const chars = (text || '').length;
  return Math.min(150, Math.max(10, chars / 3.6 + 10));
}

function startAnnounceWatch(token, text, phase) {
  stopAnnounceWatch();
  announceWatch = {
    token, phase, text,
    t0: performance.now(),
    lastCt: -1,
    still: 0,
    limit: announceLimit(text)
  };
  announceTimer = setInterval(tickAnnounceWatch, ANNEX.TICK);
}

function stopAnnounceWatch() {
  if (announceTimer) { clearInterval(announceTimer); announceTimer = null; }
  announceWatch = null;
}

function tickAnnounceWatch() {
  const w = announceWatch;
  if (!w) return;
  // 已被新的播报/切歌取代，或收尾已完成
  if (w.token !== announceToken || !pendingMusicAfterTTS) { stopAnnounceWatch(); return; }

  const elapsed = performance.now() - w.t0;

  if (w.phase === 'synth') {
    if (elapsed > ANNEX.SYNTH_TIMEOUT) finishAnnounce('synth-timeout');
    return;
  }

  const el = ttsAudio;
  if (!el) { finishAnnounce('no-element'); return; }

  if (el.ended) { finishAnnounce('ended-flag'); return; }

  const ct = el.currentTime || 0;
  const dur = el.duration;
  if (isFinite(dur) && dur > 0 && ct >= dur - ANNEX.TAIL) { finishAnnounce('tail-poll'); return; }

  if (!el.paused) {
    if (ct <= 0.2) {
      // 已 play() 但迟迟不出声（加载卡住）
      if (elapsed > ANNEX.LOAD_LIMIT) { finishAnnounce('load-timeout'); return; }
    } else if (Math.abs(ct - w.lastCt) < 0.015) {
      w.still += ANNEX.TICK;
      // 是否已停在缓冲区末尾：若是，说明音频其实播尽了，只是没给 ended
      let atEnd = false;
      try {
        const b = el.buffered;
        if (b && b.length) atEnd = ct >= b.end(b.length - 1) - 0.25;
      } catch (_) {}
      const limit = atEnd ? ANNEX.STALL_LIMIT_AT_END : ANNEX.STALL_LIMIT;
      if (w.still >= limit) { finishAnnounce(atEnd ? 'buffer-end' : 'stalled'); return; }
    } else {
      w.still = 0;
      w.lastCt = ct;
    }
  }

  if (elapsed > w.limit * 1000) finishAnnounce('timeout');
}

/* 收尾：唯一出口。幂等，重复调用无副作用 */
function finishAnnounce(reason) {
  const pending = pendingMusicAfterTTS;
  if (!pending) return;
  if (reason && reason !== 'ended' && reason !== 'tail') {
    console.warn('[播报] 兜底收尾：' + reason);
  }
  announceToken++;              // 让所有在途回调/看门狗失效
  stopAnnounceWatch();
  if (ttsAudio) {
    try {
      ttsAudio.onended = null;
      ttsAudio.pause();
      ttsAudio.removeAttribute('src');
    } catch (_) {}
  }
  isAnnouncing = false;
  playMusicOnly(pending.track);
}

// 播报后播音乐（edge-tts 神经语音）
async function announceThenPlay(track) {
  const token = ++announceToken;
  const text = buildAnnounceText(track);
  isAnnouncing = true;
  pendingMusicAfterTTS = { track };
  els.announceBadge.classList.add('speaking');
  els.announceText.textContent = '正在播报…';

  // 播报期间停掉当前音乐，避免两路声音叠在一起
  try { if (!audio.paused) audio.pause(); } catch (_) {}

  startAnnounceWatch(token, text, 'synth');

  let result = null;
  try {
    result = await window.api.synthesize(text, currentTTSVoice);
  } catch (e) {
    console.warn('[播报] 合成异常:', e);
  }

  if (token !== announceToken) return;      // 已被新的播报取代
  if (!result || !result.ok || !result.filePath) {
    console.warn('[播报] 合成失败，直接播放音乐');
    finishAnnounce('synth-failed');
    return;
  }

  const el = ensureTtsAudio();
  el.volume = audio.volume;
  el.src = pathToFileUrl(result.filePath);

  try {
    await el.play();
  } catch (e) {
    console.warn('[播报] 播放失败:', e);
    if (token === announceToken) finishAnnounce('play-failed');
    return;
  }
  if (token !== announceToken) { try { el.pause(); } catch (_) {} return; }

  setPlayingUI(true);
  startAnnounceWatch(token, text, 'play');
}

// 离线系统语音（无网络时的备选）
function announceWithSystemVoice(track) {
  const token = ++announceToken;
  const text = buildAnnounceText(track);
  isAnnouncing = true;
  pendingMusicAfterTTS = { track };
  els.announceBadge.classList.add('speaking');
  els.announceText.textContent = '正在播报（离线）…';
  try { if (!audio.paused) audio.pause(); } catch (_) {}

  // 离线播报没有音频元素可监听，靠 onend + 硬上限双重兜底
  const cap = setTimeout(() => {
    if (token === announceToken) finishAnnounce('offline-timeout');
  }, 15000);

  announceWithWebSpeech(text, () => {
    clearTimeout(cap);
    if (token !== announceToken) return;
    finishAnnounce('offline-done');
  });
}

// 直接播放音乐
function playMusicOnly(track) {
  announceToken++;              // 作废在途的播报回调
  stopAnnounceWatch();
  if (ttsAudio) {
    try {
      ttsAudio.pause();
      ttsAudio.removeAttribute('src');
    } catch (_) {}
  }
  pendingMusicAfterTTS = null;
  isAnnouncing = false;
  els.announceBadge.classList.remove('speaking');
  els.announceText.textContent = announceEnabled ? '歌名播报已开启' : '歌名播报已关闭';

  audio.src = pathToFileUrl(track.path);
  audio.play().catch(err => {
    console.error('音乐播放失败:', err);
    showToast('播放失败：' + (err.message || '未知错误'));
  });
}

function resetNowPlaying() {
  els.trackTitle.textContent = '未选择歌曲';
  els.trackArtist.textContent = '添加音乐文件开始播放';
  updateAlbumArt(null);
  els.currentTime.textContent = '0:00';
  els.totalTime.textContent = '0:00';
  els.progressFill.style.width = '0%';
  els.progressHandle.style.left = '0%';
  // 清空时一并收尾正在进行的播报，避免状态残留
  announceToken++;
  stopAnnounceWatch();
  if (ttsAudio) {
    try { ttsAudio.pause(); ttsAudio.removeAttribute('src'); } catch (_) {}
  }
  pendingMusicAfterTTS = null;
  isAnnouncing = false;
  if (els.announceBadge) els.announceBadge.classList.remove('speaking');
  if (els.announceText) els.announceText.textContent = announceEnabled ? '歌名播报已开启' : '歌名播报已关闭';
  clearLyrics();
}

/* ===== 歌名播报文案 ===== */
function buildAnnounceText(track) {
  const title = track.title || '';
  const artist = track.artist || '';
  switch (announceFormat) {
    case 'title': return title;
    case 'full': return `接下来播放，${title}${artist ? '，' + artist : ''}`;
    case 'title_artist':
    default: return artist ? `${title}，${artist}` : title;
  }
}

/* ===== Web Speech API（离线备选） ===== */
if ('speechSynthesis' in window) {
  speechSynthesis.onvoiceschanged = () => {
    systemVoices = speechSynthesis.getVoices();
    if (!selectedVoiceURI) {
      const zh = systemVoices.find(v => v.lang && v.lang.startsWith('zh'));
      selectedVoiceURI = zh ? zh.voiceURI : (systemVoices[0] ? systemVoices[0].voiceURI : null);
    }
  };
  systemVoices = speechSynthesis.getVoices();
}

function announceWithWebSpeech(text, onDone) {
  if (!('speechSynthesis' in window) || systemVoices.length === 0) {
    if (onDone) onDone();
    return;
  }
  const u = new SpeechSynthesisUtterance(text);
  const voice = systemVoices.find(v => v.voiceURI === selectedVoiceURI) ||
                systemVoices.find(v => v.lang && v.lang.startsWith('zh')) ||
                systemVoices[0];
  if (voice) { u.voice = voice; u.lang = voice.lang; }
  else { u.lang = 'zh-CN'; }
  u.rate = 0.95;
  let finished = false;
  const finish = () => { if (!finished) { finished = true; if (onDone) onDone(); } };
  u.onend = finish;
  u.onerror = finish;
  setTimeout(finish, 15000);
  try { speechSynthesis.speak(u); } catch { finish(); }
}

/* ===== 界面播放状态 ===== */
function setPlayingUI(playing) {
  isPlaying = playing;
  if (els.iconPlay) els.iconPlay.style.display = playing ? 'none' : 'block';
  if (els.iconPause) els.iconPause.style.display = playing ? 'block' : 'none';
  renderPlaylist();
}

/* ===== audio 元素事件 ===== */
els.btnPlay.onclick = () => {
  const list = getActiveTrackList();
  if (currentIndex < 0) {
    if (list.length > 0) playTrack(0, { announce: true });
    return;
  }
  // 播报阶段：这个按钮控制"播报"本身（暂停/继续），而不是直接跳到音乐
  if (pendingMusicAfterTTS) {
    if (ttsAudio && ttsAudio.getAttribute('src')) {
      if (ttsAudio.paused) {
        ttsAudio.play().then(() => setPlayingUI(true)).catch(() => {});
      } else {
        ttsAudio.pause();
        setPlayingUI(false);
      }
    } else {
      // 还在合成中，没有可暂停的音频：直接跳过播报
      finishAnnounce('user-skip');
    }
    return;
  }
  if (isPlaying) {
    audio.pause();
  } else {
    audio.play().catch(err => {
      showToast('播放失败：' + (err.message || '未知错误'));
    });
  }
};

audio.onplay = () => {
  if (!pendingMusicAfterTTS) setPlayingUI(true);
  sendLyricsToDesktop();
  // 恢复 Web Audio AudioContext（频谱需要）
  if (window.spectrumAPI) window.spectrumAPI.resume();
  // 桌面频谱：确保分析器和转发循环运行
  if (spectrumVisible) {
    if (window.spectrumAPI) window.spectrumAPI.ensureAnalyser();
    startSpectrumForward();
  }
  saveAppState();
};

audio.onpause = () => {
  // 播报期间主播放器被主动暂停，界面状态由播报元素接管
  if (!pendingMusicAfterTTS) {
    setPlayingUI(false);
    sendLyricsToDesktop();
  }
  saveAppState();
};

audio.ontimeupdate = () => {
  // TTS 播报歌名时不更新音乐进度条，避免显示播报音频的进度
  if (isAnnouncing) return;
  if (!audio.duration || !isFinite(audio.duration)) return;
  const ratio = audio.currentTime / audio.duration;
  els.progressFill.style.width = (ratio * 100) + '%';
  els.progressHandle.style.left = (ratio * 100) + '%';
  els.currentTime.textContent = formatTime(audio.currentTime);
  // 歌词同步
  updateLyrics(audio.currentTime);
  // 桌面歌词卡拉OK进度（节流推送，约5次/秒）
  if (lyricsVisible) {
    const now = performance.now();
    if (!audio._lastDesktopSync || now - audio._lastDesktopSync > 200) {
      audio._lastDesktopSync = now;
      sendLyricsToDesktop();
    }
  }
  // 每5秒保存一次播放进度
  const nowMs = performance.now();
  if (!audio._lastStateSave || nowMs - audio._lastStateSave > 5000) {
    audio._lastStateSave = nowMs;
    saveAppState();
  }
};

audio.onloadedmetadata = () => {
  if (!isAnnouncing) {
    els.totalTime.textContent = formatTime(audio.duration);
  }
};

audio.onended = () => {
  // 兜底：正常情况下播报由 ttsAudio 负责，这里只防旧版残留状态
  if (pendingMusicAfterTTS) { finishAnnounce('main-ended'); return; }
  isAnnouncing = false;
  els.announceBadge.classList.remove('speaking');
  if (repeatMode === 2) {
    audio.currentTime = 0;
    audio.play().catch(() => {});
  } else {
    nextTrack(true);
  }
};

audio.onerror = (e) => {
  // 忽略用户主动清除 src 导致的空 src 错误
  if (!audio.src || audio.src === '' || audio.src === 'file:///') {
    console.warn('audio 空 src 错误，已忽略');
    return;
  }
  console.error('audio 错误:', audio.error);
  if (pendingMusicAfterTTS) {
    finishAnnounce('main-error');
  } else {
    const err = audio.error;
    const code = err ? err.code : 0;
    let msg = err ? err.message : '未知';
    if (msg && msg.includes('Empty src')) return; // 再次兜底

    if (code === 4) {
      // MEDIA_ERR_SRC_NOT_SUPPORTED
      const ext = getExt(decodeURIComponent(audio.src || ''));
      const label = EXTN_LABEL[ext] || (ext ? ext.slice(1).toUpperCase() : '该格式');
      const advice = PLAYABLE_EXTS.includes(ext)
        ? '文件可能损坏，或编码参数异常（如非标准 WAV 压缩、加密 M4A）'
        : `内核没有 ${label} 解码器，建议先转换为 MP3 / FLAC / M4A`;
      showToast(`无法播放 ${label}：${advice}`, 'error');
      return;
    }
    if (code === 3) {
      showToast('解码失败：文件可能损坏，或编码不被支持', 'error');
      return;
    }
    if (code === 2) {
      showToast('网络/读取中断，请检查文件是否仍存在', 'error');
      return;
    }
    showToast('音频错误：' + msg, 'error');
  }
};

/* ===== 上一首 / 下一首 ===== */
document.getElementById('btnPrev').onclick = () => prevTrack();
document.getElementById('btnNext').onclick = () => nextTrack(false);

function nextTrack(isAuto) {
  const list = getActiveTrackList();
  if (list.length === 0) return;
  let next;
  if (shuffle) {
    do {
      next = Math.floor(Math.random() * list.length);
    } while (next === currentIndex && list.length > 1);
  } else {
    next = currentIndex + 1;
    if (next >= list.length) {
      if (repeatMode === 1 || !isAuto) next = 0;
      else { isPlaying = false; return; }
    }
  }
  playTrack(next, { announce: true });
}

function prevTrack() {
  const list = getActiveTrackList();
  if (list.length === 0) return;
  if (audio.currentTime > 3 && !pendingMusicAfterTTS) {
    audio.currentTime = 0;
    return;
  }
  let prev = currentIndex - 1;
  if (prev < 0) prev = list.length - 1;
  playTrack(prev, { announce: true });
}

/* ===== 随机 / 循环 ===== */
const btnShuffle = document.getElementById('btnShuffle');
btnShuffle.onclick = () => {
  shuffle = !shuffle;
  btnShuffle.classList.toggle('active', shuffle);
  showToast(shuffle ? '随机播放已开启' : '随机播放已关闭');
  saveAppState();
};

const btnRepeat = document.getElementById('btnRepeat');
btnRepeat.onclick = () => {
  repeatMode = (repeatMode + 1) % 3;
  updateRepeatIcon();
  const labels = ['顺序播放', '列表循环', '单曲循环'];
  showToast(labels[repeatMode]);
  saveAppState();
};

function updateRepeatIcon() {
  els.iconRepeatOff.style.display = repeatMode === 0 ? 'block' : 'none';
  els.iconRepeatList.style.display = repeatMode === 1 ? 'block' : 'none';
  els.iconRepeatOne.style.display = repeatMode === 2 ? 'block' : 'none';
  btnRepeat.classList.toggle('active', repeatMode > 0);
}

/* ===== 进度条 ===== */
els.progressBar.onclick = (e) => {
  if (!audio.duration || !isFinite(audio.duration)) return;
  const rect = els.progressBar.getBoundingClientRect();
  const ratio = (e.clientX - rect.left) / rect.width;
  audio.currentTime = ratio * audio.duration;
};

let dragging = false;
els.progressBar.onmousedown = (e) => { dragging = true; seekTo(e); };
document.addEventListener('mousemove', (e) => { if (dragging) seekTo(e); });
document.addEventListener('mouseup', () => dragging = false);

function seekTo(e) {
  if (!audio.duration || !isFinite(audio.duration)) return;
  const rect = els.progressBar.getBoundingClientRect();
  let ratio = (e.clientX - rect.left) / rect.width;
  ratio = Math.max(0, Math.min(1, ratio));
  audio.currentTime = ratio * audio.duration;
}

/* ===== 音量 ===== */
els.volumeBar.onclick = (e) => {
  const rect = els.volumeBar.getBoundingClientRect();
  let ratio = (e.clientX - rect.left) / rect.width;
  ratio = Math.max(0, Math.min(1, ratio));
  setVolume(ratio);
};

let volDragging = false;
els.volumeBar.onmousedown = () => volDragging = true;
document.addEventListener('mousemove', (e) => {
  if (volDragging) {
    const rect = els.volumeBar.getBoundingClientRect();
    let r = (e.clientX - rect.left) / rect.width;
    setVolume(Math.max(0, Math.min(1, r)));
  }
});
document.addEventListener('mouseup', () => volDragging = false);

function setVolume(v) {
  audio.volume = v;
  if (ttsAudio) ttsAudio.volume = v;   // 播报音量跟随主音量
  els.volumeFill.style.width = (v * 100) + '%';
  saveAppState();
}
setVolume(0.7);

/* ===== 搜索 ===== */
els.searchInput.oninput = (e) => {
  searchQuery = e.target.value.trim();
  renderPlaylist();
};

/* ===== 歌单管理 ===== */
els.psCurrent.onclick = (e) => {
  e.stopPropagation();
  els.playlistSelector.classList.toggle('open');
};

document.addEventListener('click', (e) => {
  if (!els.playlistSelector.contains(e.target)) {
    els.playlistSelector.classList.remove('open');
  }
});

els.psCreateBtn.onclick = async () => {
  const name = els.psNewName.value.trim();
  if (!name) { els.psNewName.focus(); return; }
  const pl = { id: genId(), name, tracks: [] };
  playlists.push(pl);
  activePlaylistId = pl.id;
  els.psNewName.value = '';
  await savePlaylists();
  renderPlaylistSelector();
  renderPlaylist();
  els.playlistSelector.classList.remove('open');
  showToast('已创建歌单「' + name + '」');
};

els.psNewName.onkeydown = (e) => {
  if (e.key === 'Enter') els.psCreateBtn.click();
};

function renderPlaylistSelector() {
  els.psList.innerHTML = '';
  playlists.forEach(pl => {
    const item = document.createElement('div');
    item.className = 'ps-item' + (pl.id === activePlaylistId ? ' active' : '');
    const isDefault = pl.id === 'default';
    item.innerHTML = `
      <div class="ps-item-icon">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><path d="M9 18V5l12-2v13" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/><circle cx="6" cy="18" r="3" stroke="currentColor" stroke-width="1.5"/><circle cx="18" cy="16" r="3" stroke="currentColor" stroke-width="1.5"/></svg>
      </div>
      <div class="ps-item-info">
        <div class="ps-item-name">${escapeHtml(pl.name)}</div>
        <div class="ps-item-count">${pl.tracks.length} 首</div>
      </div>
      ${isDefault ? '' : `<button class="ps-item-del" title="删除歌单"><svg width="13" height="13" viewBox="0 0 24 24" fill="none"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button>`}
    `;
    item.onclick = async (e) => {
      if (e.target.closest('.ps-item-del')) {
        if (confirm('确定删除歌单「' + pl.name + '」？歌单内歌曲记录将移除（文件不会被删除）')) {
          playlists = playlists.filter(p => p.id !== pl.id);
          if (activePlaylistId === pl.id) activePlaylistId = playlists[0]?.id || null;
          currentIndex = -1;
          audio.pause();
          resetNowPlaying();
          await savePlaylists();
          renderPlaylistSelector();
          renderPlaylist();
          els.playlistSelector.classList.remove('open');
          showToast('已删除歌单');
        }
        return;
      }
      if (pl.id === activePlaylistId) {
        els.playlistSelector.classList.remove('open');
        return;
      }
      // 切换歌单
      activePlaylistId = pl.id;
      currentIndex = -1;
      selectedIndices.clear();
      lastSelectedIndex = -1;
      safePauseAndClearSrc();
      isPlaying = false;
      resetNowPlaying();
      renderPlaylistSelector();
      renderPlaylist();
      els.playlistSelector.classList.remove('open');
    };
    els.psList.appendChild(item);
  });
  // 更新当前歌单名
  const active = getActivePlaylist();
  els.psName.textContent = active ? active.name : '默认列表';
}

async function savePlaylists() {
  try {
    await window.api.savePlaylists({ playlists, activeId: activePlaylistId });
  } catch (e) {
    console.error('保存歌单失败:', e);
  }
}

/* ===== 歌词功能 ===== */
// 解析 LRC 格式歌词
function parseLrc(text) {
  if (!text) return [];
  const lines = text.split(/\r?\n/);
  const result = [];
  // 时间标签正则: [mm:ss.xx] 或 [mm:ss]
  const timeRe = /\[(\d{1,2}):(\d{1,2})(?:\.(\d{1,3}))?\]/g;
  for (const line of lines) {
    const matches = [...line.matchAll(timeRe)];
    if (matches.length === 0) {
      // 无时间标签的行（可能是纯文本歌词）
      const trimmed = line.trim();
      if (trimmed && !trimmed.startsWith('[')) {
        result.push({ time: -1, text: trimmed });
      }
      continue;
    }
    const lyricText = line.replace(timeRe, '').trim();
    for (const m of matches) {
      const min = parseInt(m[1]);
      const sec = parseInt(m[2]);
      const ms = m[3] ? parseInt(m[3].padEnd(3, '0')) : 0;
      const time = min * 60 + sec + ms / 1000;
      result.push({ time, text: lyricText });
    }
  }
  // 按时间排序
  result.sort((a, b) => a.time - b.time);
  return result;
}

// 将 SYLT 对象转为 LRC 格式文本（用于处理旧版缓存的歌词对象）
function syltObjectToLrc(sylt) {
  if (!sylt || !sylt.syncText || !Array.isArray(sylt.syncText)) return '';
  const isMsFormat = sylt.timeStampFormat === 2;
  const lines = [];
  for (const entry of sylt.syncText) {
    if (!entry) continue;
    const timeSec = isMsFormat ? (entry.timestamp || 0) / 1000 : (entry.timestamp || 0) / 75;
    let text = (entry.text || '').replace(/<\d{1,2}:\d{1,2}\.\d{1,3}>/g, '').trim();
    if (!text) text = '♪';
    const min = Math.floor(timeSec / 60);
    const sec = Math.floor(timeSec % 60);
    const ms = Math.round((timeSec % 1) * 100);
    lines.push(`[${String(min).padStart(2, '0')}:${String(sec).padStart(2, '0')}.${String(ms).padStart(2, '0')}]${text}`);
  }
  return lines.join('\n');
}

async function loadLyrics(track) {
  clearLyrics();
  if (!track) return;

  // 处理缓存的歌词数据
  if (track.lyrics) {
    let lyricsText = track.lyrics;
    // 旧版缓存可能是 SYLT 对象结构，需转换
    if (typeof track.lyrics === 'object' && track.lyrics.syncText) {
      lyricsText = syltObjectToLrc(track.lyrics);
      track.lyrics = lyricsText; // 更新缓存
      savePlaylists();
    }
    // 确保是字符串
    if (typeof lyricsText === 'string' && lyricsText.trim()) {
      const parsed = parseLrc(lyricsText);
      if (parsed.length > 0) {
        renderLyrics(parsed);
        sendLyricsToDesktop();
        return;
      }
      // 纯文本歌词（无时间轴）
      renderPlainTextLyrics(lyricsText);
      sendLyricsToDesktop();
      return;
    }
  }

  // 单独获取（查本地 .lrc 文件 + 内嵌，使用修复后的提取逻辑）
  try {
    const lrcText = await window.api.getLyrics(track.path);
    if (lrcText) {
      // 更新缓存
      track.lyrics = lrcText;
      savePlaylists();
      const parsed = parseLrc(lrcText);
      if (parsed.length > 0) {
        renderLyrics(parsed);
      } else if (lrcText.trim()) {
        renderPlainTextLyrics(lrcText);
      }
      sendLyricsToDesktop();
      return; // 本地找到了，不触发在线搜索
    }
  } catch (e) {
    console.warn('获取本地歌词失败:', e);
  }

  // 本地无歌词，自动匹配最高分候选（不弹窗）
  if (track.title && track.path) {
    autoMatchOnlineLyrics(track);
  }
}

// 当前正在在线搜索的 track（防止重复搜索）
let searchingTrack = null;

async function searchOnlineLyricsForTrack(track) {
  if (searchingTrack === track) return;
  searchingTrack = track;

  // 显示搜索中状态
  els.lyricsEmpty.innerHTML = `
    <div class="lyrics-searching-spinner"></div>
    <p>正在搜索在线歌词...</p>
    <p class="sub">${escapeHtml(track.title)} — ${escapeHtml(track.artist || '未知艺术家')}</p>`;
  els.lyricsEmpty.style.display = 'flex';
  els.lyricsScroll.innerHTML = '';
  els.lyricsScroll.appendChild(els.lyricsEmpty);

  try {
    const result = await window.api.searchLyricsCandidates(
      track.title,
      track.artist || '',
      track.album || ''
    );
    searchingTrack = null;

    if (result.ok && result.candidates && result.candidates.length > 0) {
      showLyricsCandidatePopup(result.candidates, track);
      return;
    }
  } catch (e) {
    console.warn('在线歌词搜索失败:', e);
  }

  searchingTrack = null;
  // 搜索失败，恢复空状态
  restoreLyricsEmpty();
  showToast('未找到在线歌词', 'error');
}

/**
 * 自动匹配在线歌词（不弹窗，直接用最高分候选）
 * @param {Object} track - 当前播放的 track
 */
async function autoMatchOnlineLyrics(track) {
  if (searchingTrack === track) return;
  searchingTrack = track;

  // 显示搜索中状态
  els.lyricsEmpty.innerHTML = `
    <div class="lyrics-searching-spinner"></div>
    <p>正在匹配在线歌词...</p>
    <p class="sub">${escapeHtml(track.title)} — ${escapeHtml(track.artist || '未知艺术家')}</p>`;
  els.lyricsEmpty.style.display = 'flex';
  els.lyricsScroll.innerHTML = '';
  els.lyricsScroll.appendChild(els.lyricsEmpty);

  try {
    const result = await window.api.searchLyricsCandidates(
      track.title,
      track.artist || '',
      track.album || ''
    );
    searchingTrack = null;

    if (result.ok && result.candidates && result.candidates.length > 0) {
      // 自动选择最高匹配度的候选
      const best = result.candidates.reduce((a, b) => (a.score > b.score ? a : b));

      // 保存歌词到 track 缓存
      track.lyrics = best.lrc;
      await savePlaylists();

      // 保存到歌词目录
      try {
        const saveResult = await window.api.saveSelectedLyrics(
          track.title,
          track.artist || '',
          best.lrc
        );
        if (saveResult.ok) {
          showToast('已自动匹配歌词：' + best.song.name + ' (' + Math.round(best.score * 100) + '%)');
        }
      } catch (_) {}

      // 渲染歌词
      const parsed = parseLrc(best.lrc);
      if (parsed.length > 0) {
        renderLyrics(parsed);
      } else {
        renderPlainTextLyrics(best.lrc);
      }
      sendLyricsToDesktop();
      return;
    }
  } catch (e) {
    console.warn('自动匹配在线歌词失败:', e);
  }

  searchingTrack = null;
  // 匹配失败，恢复空状态（让用户手动搜索）
  restoreLyricsEmpty();
}

/**
 * 弹出歌词候选选择弹窗
 * @param {Array} candidates - [{ song: { name, artists, album }, lrc, tlyric, score }]
 * @param {Object} track - 当前播放的 track
 */
function showLyricsCandidatePopup(candidates, track) {
  // 移除已有弹窗
  const existing = document.querySelector('.lyrics-candidate-overlay');
  if (existing) existing.remove();

  const overlay = document.createElement('div');
  overlay.className = 'lyrics-candidate-overlay';

  const panel = document.createElement('div');
  panel.className = 'lyrics-candidate-panel glass-panel';

  // 标题
  const header = document.createElement('div');
  header.className = 'lyrics-candidate-header';
  header.innerHTML = `
    <span>选择歌词 — 共 ${candidates.length} 个结果</span>
    <button class="lyrics-candidate-close">&times;</button>`;
  panel.appendChild(header);

  // 搜索关键词提示
  const hint = document.createElement('div');
  hint.className = 'lyrics-candidate-hint';
  hint.textContent = `歌曲：${track.title}  ·  艺术家：${track.artist || '未知'}`;
  panel.appendChild(hint);

  // 列表容器
  const list = document.createElement('div');
  list.className = 'lyrics-candidate-list';

  candidates.forEach((c, i) => {
    const item = document.createElement('div');
    item.className = 'lyrics-candidate-item';
    // 预览前4行歌词
    const lrcPreview = (c.lrc || '')
      .split('\n')
      .filter(line => line.trim() && !/^\s*$/.test(line))
      .slice(0, 4)
      .map(line => line.replace(/^\[\d{2}:\d{2}[.:]\d{2,3}\]/, '').trim())
      .filter(Boolean)
      .join(' · ');

    const matchPct = Math.round(c.score * 100);

    item.innerHTML = `
      <div class="lci-left">
        <div class="lci-title">${escapeHtml(c.song.name)}</div>
        <div class="lci-artist">${escapeHtml(c.song.artists)}${c.song.album ? ' · ' + escapeHtml(c.song.album) : ''}</div>
        <div class="lci-preview">${escapeHtml(lrcPreview || '(纯音乐或无歌词)')}</div>
      </div>
      <div class="lci-right">
        <span class="lci-score" title="匹配度">${matchPct}%</span>
        <button class="lci-select-btn" data-index="${i}">选择</button>
      </div>`;

    item.addEventListener('click', (e) => {
      // 点击"选择"按钮或整行
      if (e.target.classList.contains('lci-select-btn') || e.target.closest('.lyrics-candidate-item')) {
        selectCandidate(c, track, overlay);
      }
    });

    list.appendChild(item);
  });

  panel.appendChild(list);
  overlay.appendChild(panel);
  document.body.appendChild(overlay);

  // 关闭事件
  const closeBtn = panel.querySelector('.lyrics-candidate-close');
  closeBtn.onclick = () => overlay.remove();
  overlay.addEventListener('click', (e) => {
    if (e.target === overlay) overlay.remove();
  });
}

async function selectCandidate(candidate, track, overlay) {
  overlay.remove();

  // 保存歌词到 track 缓存
  track.lyrics = candidate.lrc;
  await savePlaylists();

  // 保存到歌词目录
  try {
    const saveResult = await window.api.saveSelectedLyrics(
      track.title,
      track.artist || '',
      candidate.lrc
    );
    if (saveResult.ok) {
      showToast('歌词已保存：' + candidate.song.name);
    }
  } catch (_) {}

  // 渲染歌词
  const parsed = parseLrc(candidate.lrc);
  if (parsed.length > 0) {
    renderLyrics(parsed);
  } else {
    renderPlainTextLyrics(candidate.lrc);
  }
  sendLyricsToDesktop();
}

function restoreLyricsEmpty() {
  els.lyricsToolbar.classList.remove('visible');
  els.lyricsEmpty.innerHTML = `
    <svg width="40" height="40" viewBox="0 0 24 24" fill="none" opacity="0.4"><path d="M4 4h12v4M8 4v16M4 12h12M16 12v8M16 16h4" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
    <p>暂无歌词</p>
    <p class="sub">支持内嵌歌词和同名 .lrc 文件</p>
    <button class="lyrics-search-btn" id="lyricsSearchBtn">
      <svg width="14" height="14" viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="7" stroke="currentColor" stroke-width="1.5"/><path d="M21 21l-4.3-4.3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>
      搜索在线歌词
    </button>`;
  // 重新绑定按钮事件
  const btn = document.getElementById('lyricsSearchBtn');
  if (btn) {
    btn.onclick = () => {
      const list = getActiveTrackList();
      const t = currentIndex >= 0 && currentIndex < list.length ? list[currentIndex] : null;
      if (t && t.title) searchOnlineLyricsForTrack(t);
    };
  }
}

function renderLyrics(lyrics) {
  currentLyrics = lyrics;
  currentLyricIndex = -1;
  els.lyricsEmpty.style.display = 'none';
  els.lyricsToolbar.classList.add('visible');
  els.lyricsScroll.innerHTML = '';
  // 顶部留白
  const topPad = document.createElement('div');
  topPad.style.height = '40%';
  els.lyricsScroll.appendChild(topPad);
  lyrics.forEach((line, i) => {
    const div = document.createElement('div');
    div.className = 'lyric-line';
    div.textContent = line.text || '♪';
    div.dataset.index = i;
    div.onclick = () => {
      if (line.time >= 0 && audio.duration) {
        audio.currentTime = line.time + 0.01;
      }
    };
    els.lyricsScroll.appendChild(div);
  });
  // 底部留白
  const botPad = document.createElement('div');
  botPad.style.height = '40%';
  els.lyricsScroll.appendChild(botPad);
}

function renderPlainTextLyrics(text) {
  currentLyrics = [];
  els.lyricsEmpty.style.display = 'none';
  els.lyricsToolbar.classList.add('visible');
  els.lyricsScroll.innerHTML = '';
  const lines = text.split(/\r?\n/);
  lines.forEach(line => {
    const div = document.createElement('div');
    div.className = 'lyric-line';
    div.textContent = line.trim() || '♪';
    els.lyricsScroll.appendChild(div);
  });
}

function clearLyrics() {
  currentLyrics = [];
  currentLyricIndex = -1;
  els.lyricsToolbar.classList.remove('visible');
  els.lyricsScroll.innerHTML = '';
  els.lyricsScroll.appendChild(els.lyricsEmpty);
  els.lyricsEmpty.style.display = 'flex';
}

function updateLyrics(currentTime) {
  if (currentLyrics.length === 0) return;
  // 找到当前歌词行
  let idx = -1;
  for (let i = 0; i < currentLyrics.length; i++) {
    if (currentLyrics[i].time >= 0 && currentLyrics[i].time <= currentTime) {
      idx = i;
    } else if (currentLyrics[i].time >= 0 && currentLyrics[i].time > currentTime) {
      break;
    }
  }
  if (idx === currentLyricIndex) return;
  currentLyricIndex = idx;
  // 更新高亮
  els.lyricsScroll.querySelectorAll('.lyric-line').forEach(el => {
    el.classList.toggle('active', parseInt(el.dataset.index) === idx);
  });
  // 滚动到当前行
  if (idx >= 0) {
    const activeEl = els.lyricsScroll.querySelector('.lyric-line.active');
    if (activeEl) {
      activeEl.scrollIntoView({ behavior: 'smooth', block: 'center' });
    }
  }
  // 同步到桌面歌词
  sendLyricsToDesktop();
}

/* ===== 桌面歌词 ===== */
let lyricsVisible = false;
const btnDesktopLyrics = document.getElementById('btnDesktopLyrics');

async function updateDesktopLyricsButton() {
  try { lyricsVisible = await window.api.isLyricsVisible(); } catch {}
  btnDesktopLyrics.classList.toggle('active', lyricsVisible);
}

btnDesktopLyrics.onclick = async () => {
  // 如果桌面歌词已显示且已锁定，则解锁（而不是关闭）
  if (lyricsVisible) {
    try {
      const state = await window.api.lyricsGetLockState();
      if (state.locked) {
        // 解锁
        await window.api.lyricsToggleLock();
        showToast('桌面歌词已解锁');
        return;
      }
    } catch {}
  }

  lyricsVisible = !lyricsVisible;
  try {
    await window.api.showLyrics(lyricsVisible);
    btnDesktopLyrics.classList.toggle('active', lyricsVisible);
    if (lyricsVisible) {
      // 立即推送当前歌曲信息
      sendLyricsToDesktop();
    }
    saveAppState();
  } catch (e) {
    console.error('桌面歌词控制失败:', e);
  }
};

// 监听桌面歌词关闭事件（从桌面歌词窗口的关闭按钮触发）
window.api.onLyricsClosed(() => {
  lyricsVisible = false;
  btnDesktopLyrics.classList.remove('active');
  saveAppState();
});

function sendLyricsToDesktop() {
  if (!lyricsVisible) return;
  const track = currentIndex >= 0 ? getActiveTrackList()[currentIndex] : null;
  window.api.updateLyrics({
    lyrics: currentLyrics,
    index: currentLyricIndex,
    title: track ? track.title : '',
    artist: track ? track.artist : '',
    isPlaying: isPlaying,
    currentTime: audio.currentTime || 0
  });
}

// 初始化桌面歌词按钮状态
updateDesktopLyricsButton();

/* ===== 桌面频谱 ===== */
let spectrumVisible = false;
const btnDesktopSpectrum = document.getElementById('btnDesktopSpectrum');

// 频谱数据转发循环
let spectrumForwardTimer = null;

function startSpectrumForward() {
  if (spectrumForwardTimer) return;
  // 确保分析器已初始化
  if (window.spectrumAPI) window.spectrumAPI.ensureAnalyser();
  // 使用 setInterval 而非 requestAnimationFrame，确保主窗口最小化/隐藏时持续发送频谱数据
  spectrumForwardTimer = setInterval(() => {
    if (window.spectrumAPI && window.spectrumAPI.getFreqData) {
      const data = window.spectrumAPI.getFreqData();
      if (data) {
        window.api.updateSpectrumData({
          freq: Array.from(data.freq),
          time: Array.from(data.time),
          isPlaying: isPlaying
        });
      }
    }
  }, 33); // ~30fps
}

function stopSpectrumForward() {
  if (spectrumForwardTimer) {
    clearInterval(spectrumForwardTimer);
    spectrumForwardTimer = null;
  }
}

async function updateDesktopSpectrumButton() {
  try { spectrumVisible = await window.api.isSpectrumVisible(); } catch {}
  btnDesktopSpectrum.classList.toggle('active', spectrumVisible);
}

btnDesktopSpectrum.onclick = async () => {
  // 如果桌面频谱已显示且已锁定，则解锁（而不是关闭）
  if (spectrumVisible) {
    try {
      const state = await window.api.spectrumGetLockState();
      if (state.locked) {
        await window.api.spectrumToggleLock();
        showToast('桌面频谱已解锁');
        return;
      }
    } catch {}
  }

  spectrumVisible = !spectrumVisible;
  try {
    await window.api.showSpectrum(spectrumVisible);
    btnDesktopSpectrum.classList.toggle('active', spectrumVisible);
    if (spectrumVisible) {
      startSpectrumForward();
    } else {
      stopSpectrumForward();
    }
    saveAppState();
  } catch (e) {
    console.error('桌面频谱控制失败:', e);
  }
};

// 监听桌面频谱关闭事件
window.api.onSpectrumClosed(() => {
  spectrumVisible = false;
  btnDesktopSpectrum.classList.remove('active');
  stopSpectrumForward();
  saveAppState();
});

// 初始化桌面频谱按钮状态
updateDesktopSpectrumButton();

/* ===== 设置 ===== */
const btnSettings = document.getElementById('btnSettings');

btnSettings.onclick = async () => {
  els.settingsOverlay.classList.add('show');
  // 同步自动续播开关状态
  if (els.toggleAutoResume) els.toggleAutoResume.checked = autoResume;
  const status = await window.api.checkTTSEngine();
  edgeTTSAvailable = status.edgeTTSAvailable;
  ttsEngine = status.engine;
  if (els.engineStatus) {
    if (edgeTTSAvailable) {
      els.engineStatus.textContent = '神经语音已就绪（推荐）';
      els.engineStatus.className = 'engine-status ok';
    } else {
      els.engineStatus.textContent = '无网络，已自动切换为系统语音（离线可用）';
      els.engineStatus.className = 'engine-status warn';
    }
  }
  await populateVoices(status.currentVoice);
  // 更新主题按钮状态
  updateThemeButtons();
};

// 自动续播开关
if (els.toggleAutoResume) {
  els.toggleAutoResume.onchange = (e) => {
    autoResume = e.target.checked;
    saveAppState();
  };
}

/* ===== 主题切换 ===== */
function applyTheme(effective) {
  currentEffectiveTheme = effective;
  if (effective === 'light') {
    document.body.classList.add('light-theme');
  } else {
    document.body.classList.remove('light-theme');
  }
}

function updateThemeButtons() {
  [els.themeDark, els.themeLight, els.themeAuto].forEach(btn => {
    btn.classList.toggle('active', btn.dataset.theme === currentAppTheme);
  });
}

async function setTheme(theme) {
  currentAppTheme = theme;
  const result = await window.api.setTheme(theme);
  currentEffectiveTheme = result.effective;
  applyTheme(currentEffectiveTheme);
  updateThemeButtons();
}

els.themeDark.onclick = () => setTheme('dark');
els.themeLight.onclick = () => setTheme('light');
els.themeAuto.onclick = () => setTheme('auto');

// 监听主进程推送的主题变化（系统主题变化时，auto 模式）
window.api.onThemeChanged((effective) => {
  applyTheme(effective);
});

// 初始化主题（从配置恢复）
(async () => {
  try {
    const result = await window.api.getTheme();
    currentAppTheme = result.theme;
    currentEffectiveTheme = result.effective;
    applyTheme(currentEffectiveTheme);
    updateThemeButtons();
  } catch (e) { /* 默认深色 */ }
})();

async function populateVoices(currentVoice) {
  els.voiceSelect.innerHTML = '';
  // 从主进程获取完整语音列表（单一数据源）
  let edgeVoices = [];
  try {
    edgeVoices = await window.api.availableVoices();
  } catch (e) {
    console.warn('获取语音列表失败:', e);
  }
  edgeVoices.forEach(v => {
    if (!edgeTTSAvailable) return;
    const opt = document.createElement('option');
    opt.value = v.id;
    opt.textContent = v.name + (v.desc ? ' · ' + v.desc : '');
    els.voiceSelect.appendChild(opt);
  });
  if (systemVoices.length === 0 && 'speechSynthesis' in window) {
    systemVoices = speechSynthesis.getVoices();
  }
  const zhVoices = systemVoices.filter(v => v.lang && v.lang.startsWith('zh'));
  if (zhVoices.length > 0) {
    const sep = document.createElement('option');
    sep.disabled = true;
    sep.textContent = '─── 系统语音（离线）───';
    els.voiceSelect.appendChild(sep);
    zhVoices.forEach(v => {
      const opt = document.createElement('option');
      opt.value = 'system:' + v.voiceURI;
      opt.textContent = v.name + ' (' + v.lang + ')';
      els.voiceSelect.appendChild(opt);
    });
  }
  if (currentVoice) {
    const target = edgeTTSAvailable ? currentVoice : ('system:' + selectedVoiceURI);
    if (target) els.voiceSelect.value = target;
  }
}

document.getElementById('btnCloseSettings').onclick = () => {
  els.settingsOverlay.classList.remove('show');
};

document.getElementById('btnQuit').onclick = () => {
  if (confirm('确定退出程序？后台播放也会停止')) {
    window.api.quit();
  }
};

els.settingsOverlay.onclick = (e) => {
  if (e.target === els.settingsOverlay) els.settingsOverlay.classList.remove('show');
};

els.toggleAnnounce.onchange = (e) => {
  announceEnabled = e.target.checked;
  els.announceBadge.classList.toggle('off', !announceEnabled);
  els.announceText.textContent = announceEnabled ? '歌名播报已开启' : '歌名播报已关闭';
  saveAppState();
};

els.voiceSelect.onchange = async (e) => {
  const val = e.target.value;
  if (val.startsWith('system:')) {
    ttsEngine = 'web-speech';
    selectedVoiceURI = val.substring(7);
    await window.api.setTTSEngine('web-speech');
    showToast('已切换到系统语音（离线）');
  } else {
    ttsEngine = 'edge-tts';
    currentTTSVoice = val;
    await window.api.setTTSEngine('edge-tts');
    await window.api.setVoice(val);
    showToast('已切换神经语音');
  }
  saveAppState();
};

els.announceFormat.onchange = (e) => {
  announceFormat = e.target.value;
  saveAppState();
};

els.btnTestTTS.onclick = async () => {
  const text = buildAnnounceText({ title: '示例歌曲', artist: '示例歌手' });
  els.btnTestTTS.disabled = true;
  els.btnTestTTS.textContent = '合成中…';
  if (ttsEngine === 'edge-tts' && edgeTTSAvailable) {
    const result = await window.api.synthesize(text, currentTTSVoice);
    if (result.ok) {
      audio.src = pathToFileUrl(result.filePath);
      audio.onended = () => {
        els.btnTestTTS.disabled = false;
        els.btnTestTTS.textContent = '试听播报';
      };
      audio.play();
    } else {
      showToast('神经语音网络不通，已切换离线播报');
      els.btnTestTTS.disabled = false;
      els.btnTestTTS.textContent = '试听播报';
    }
  } else {
    speechSynthesis.cancel();
    announceWithWebSpeech(text, () => {});
    setTimeout(() => {
      els.btnTestTTS.disabled = false;
      els.btnTestTTS.textContent = '试听播报';
    }, 3000);
  }
};

/* ===== 键盘快捷键 ===== */
document.addEventListener('keydown', (e) => {
  if (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT') return;
  switch (e.code) {
    case 'Space': e.preventDefault(); els.btnPlay.click(); break;
    case 'ArrowRight': if (e.shiftKey) nextTrack(false); else if (audio.duration) audio.currentTime += 5; break;
    case 'ArrowLeft': if (e.shiftKey) prevTrack(); else if (audio.duration) audio.currentTime -= 5; break;
    case 'ArrowUp': e.preventDefault(); setVolume(Math.min(1, audio.volume + 0.05)); break;
    case 'ArrowDown': e.preventDefault(); setVolume(Math.max(0, audio.volume - 0.05)); break;
    case 'KeyL':
      if (e.ctrlKey) {
        e.preventDefault();
        window.api.lyricsToggleLock().then(result => {
          showToast(result.locked ? '桌面歌词已锁定（鼠标穿透）' : '桌面歌词已解锁');
        }).catch(() => {});
      }
      break;
  }
});

/* ===== 初始化 ===== */
async function init() {
  // 初始化循环图标
  updateRepeatIcon();

  // 加载歌单
  try {
    const data = await window.api.loadPlaylists();
    if (data && data.playlists && data.playlists.length > 0) {
      playlists = data.playlists;
      activePlaylistId = data.activeId || playlists[0].id;
    } else {
      // 首次使用，创建默认歌单
      const defaultPl = { id: 'default', name: '默认列表', tracks: [] };
      playlists = [defaultPl];
      activePlaylistId = 'default';
      await savePlaylists();
    }
  } catch (e) {
    console.error('加载歌单失败:', e);
    const defaultPl = { id: 'default', name: '默认列表', tracks: [] };
    playlists = [defaultPl];
    activePlaylistId = 'default';
  }

  renderPlaylistSelector();
  renderPlaylist();

  // 检查 TTS 引擎
  try {
    const status = await window.api.checkTTSEngine();
    edgeTTSAvailable = status.edgeTTSAvailable;
    ttsEngine = status.engine;
    currentTTSVoice = status.currentVoice;
  } catch (e) {
    console.error('检查 TTS 状态失败:', e);
  }

  // TTS 状态已检查完毕

  // 恢复上次播放状态（自动续播）
  await loadAppState();

  // 歌词操作按钮（document 级事件委托，覆盖空状态按钮 + 工具栏按钮）
  document.addEventListener('click', (e) => {
    if (e.target.closest('#lyricsSearchBtn') || e.target.closest('.lyrics-reload-btn')) {
      const list = getActiveTrackList();
      const t = currentIndex >= 0 && currentIndex < list.length ? list[currentIndex] : null;
      if (t && t.title) searchOnlineLyricsForTrack(t);
    }
  });

  // 歌词下载目录设置
  const btnChangeLyricsDir = document.getElementById('btnChangeLyricsDir');
  const lyricsDirDesc = document.getElementById('lyricsDirDesc');
  if (btnChangeLyricsDir && lyricsDirDesc) {
    // 初始化显示当前目录
    try {
      const dir = await window.api.getLyricsDir();
      lyricsDirDesc.textContent = dir;
      lyricsDirDesc.title = dir;
    } catch (_) {}
    btnChangeLyricsDir.onclick = async () => {
      const newDir = await window.api.setLyricsDir();
      if (newDir) {
        lyricsDirDesc.textContent = newDir;
        lyricsDirDesc.title = newDir;
        showToast('歌词下载目录已更新');
      }
    };
  }
}

/* ================================================================
   音质徽标渲染
   ================================================================ */
function renderQualityBadge(track) {
  const quality = computeQuality(track);
  if (!quality || quality.level === 'unknown') return '';
  const kbps = track.bitrate ? Math.round(track.bitrate / 1000) : '';
  const sr = track.sampleRate ? (track.sampleRate / 1000).toFixed(1) + 'kHz' : '';
  const bits = track.bitsPerSample ? track.bitsPerSample + 'bit' : '';
  const info = [kbps, sr, bits].filter(Boolean).join(' | ');
  return `<span class="quality-badge ${quality.level}" title="${quality.label}${info ? ' · ' + info : ''}">${quality.label}</span>`;
}

function computeQuality(track) {
  // 优先使用缓存的 quality 对象
  if (track.quality && track.quality.level && track.quality.level !== 'unknown') {
    return track.quality;
  }
  const bitrate = track.bitrate || 0;
  const sampleRate = track.sampleRate || 0;
  const bits = track.bitsPerSample || 0;
  const codec = (track.codec || '').toLowerCase();

  // Hi-Res: 采样率 >= 96000 或 位深 >= 24
  if (sampleRate >= 96000 || bits >= 24) {
    return { level: 'hires', label: 'Hi-Res' };
  }
  // 无损：FLAC/ALAC/APE/WAV/DSD 等
  if (codec === 'flac' || codec === 'alac' || codec === 'ape' || codec === 'wavpack' ||
      codec === 'dsd' || codec === 'dsf' || codec === 'dff' || codec === 'aiff' ||
      codec === 'truehd' || codec === 'mlp' || (codec === 'pcm' && bitrate > 0)) {
    return { level: 'lossless', label: '无损' };
  }
  // 高品：bitrate >= 256 kbps
  if (bitrate >= 256000) {
    return { level: 'high', label: '高品' };
  }
  // 标准：bitrate >= 128 kbps
  if (bitrate >= 128000) {
    return { level: 'standard', label: '标准' };
  }
  // 低品：有 bitrate 但低于 128 kbps
  if (bitrate > 0) {
    return { level: 'low', label: '低品' };
  }
  return { level: 'unknown', label: '' };
}


// 关闭前保存状态（正常关闭 + 异常关闭前的最佳尝试）
window.addEventListener('beforeunload', () => {
  saveAppState();
});

init();
