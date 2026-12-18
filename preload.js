const { contextBridge, ipcRenderer } = require('electron');

contextBridge.exposeInMainWorld('api', {
  // 窗口控制
  minimize: () => ipcRenderer.send('window:minimize'),
  toggleMaximize: () => ipcRenderer.send('window:maximize'),
  close: () => ipcRenderer.send('window:close'),
  hideToTray: () => ipcRenderer.send('window:hide-to-tray'),
  quit: () => ipcRenderer.send('app:quit'),
  onMaximizedChange: (cb) => ipcRenderer.on('window:maximized', (_, v) => cb(v)),

  // 文件
  openFiles: () => ipcRenderer.invoke('dialog:open-files'),
  openFolder: () => ipcRenderer.invoke('dialog:open-folder'),
  readMetadata: (paths) => ipcRenderer.invoke('meta:read-batch', paths),
  getLyrics: (filePath) => ipcRenderer.invoke('meta:get-lyrics', filePath),
  searchLyricsOnline: (title, artist, album) => ipcRenderer.invoke('meta:search-lyrics-online', title, artist, album),
  searchLyricsCandidates: (title, artist, album) => ipcRenderer.invoke('meta:search-lyrics-candidates', title, artist, album),
  saveSelectedLyrics: (title, artist, lrcText) => ipcRenderer.invoke('lyrics:save-selected', title, artist, lrcText),
  getLyricsDir: () => ipcRenderer.invoke('lyrics:get-dir'),
  setLyricsDir: () => ipcRenderer.invoke('lyrics:set-dir'),
  showInFolder: (filePath) => ipcRenderer.invoke('shell:show-in-folder', filePath),
  openExternal: (url) => ipcRenderer.invoke('shell:open-external', url),
  getFileInfo: (filePath) => ipcRenderer.invoke('meta:get-file-info', filePath),
  writeTags: (filePath, tags) => ipcRenderer.invoke('meta:write-tags', filePath, tags),
  embedLyrics: (filePath, lrcText) => ipcRenderer.invoke('meta:embed-lyrics', filePath, lrcText),
  embedCover: (filePath, imageBase64, mime) => ipcRenderer.invoke('meta:embed-cover', filePath, imageBase64, mime),
  searchCovers: (payload) => ipcRenderer.invoke('meta:search-covers', payload),
  matchAlbum: (title, artist) => ipcRenderer.invoke('meta:match-album', title, artist),
  setAlbum: (filePath, album, albumArtist) => ipcRenderer.invoke('meta:set-album', filePath, album, albumArtist),
  downloadImage: (url) => ipcRenderer.invoke('meta:download-image', url),
  deleteFiles: (paths) => ipcRenderer.invoke('shell:delete-files', paths),
  confirmDialog: (title, message, okText, cancelText) => ipcRenderer.invoke('dialog:confirm', title, message, okText, cancelText),

  // 歌单
  loadPlaylists: () => ipcRenderer.invoke('playlists:load'),
  savePlaylists: (data) => ipcRenderer.invoke('playlists:save', data),
  getPlaylistsPath: () => ipcRenderer.invoke('playlists:get-path'),

  // TTS
  synthesize: (text, voice) => ipcRenderer.invoke('tts:synthesize', text, voice),
  setVoice: (voice) => ipcRenderer.invoke('tts:set-voice', voice),
  setEngine: (engine) => ipcRenderer.invoke('tts:set-engine', engine),
  checkTTSEngine: () => ipcRenderer.invoke('tts:check-engine'),
  availableVoices: () => ipcRenderer.invoke('tts:available-voices'),

  // 主题
  setTheme: (theme) => ipcRenderer.invoke('theme:set', theme),
  getTheme: () => ipcRenderer.invoke('theme:get'),
  onThemeChanged: (cb) => ipcRenderer.on('theme:changed', (_, effective) => cb(effective)),

  // 系统托盘命令
  onTrayCommand: (cb) => ipcRenderer.on('tray:toggle-play', () => cb('toggle-play'))
    .on('tray:prev', () => cb('prev'))
    .on('tray:next', () => cb('next'))
    .on('tray:toggle-lyrics', () => cb('toggle-lyrics'))
    .on('tray:toggle-lyrics-lock', () => cb('toggle-lyrics-lock'))
    .on('tray:toggle-spectrum', () => cb('toggle-spectrum'))
    .on('tray:toggle-spectrum-lock', () => cb('toggle-spectrum-lock')),

  // 桌面歌词
  showLyrics: (show) => ipcRenderer.invoke('lyrics:show', show),
  isLyricsVisible: () => ipcRenderer.invoke('lyrics:is-visible'),
  updateLyrics: (payload) => ipcRenderer.send('lyrics:update', payload),
  onLyricsUpdate: (cb) => ipcRenderer.on('lyrics:update', (_, payload) => cb(payload)),
  onLyricsSettings: (cb) => ipcRenderer.on('lyrics:settings', (_, payload) => cb(payload)),
  onLyricsLockChanged: (cb) => ipcRenderer.on('lyrics:lock-changed', (_, locked) => cb(locked)),
  onLyricsClosed: (cb) => ipcRenderer.on('lyrics:closed', () => cb()),
  closeLyrics: () => ipcRenderer.send('lyrics:close'),
  lyricsIgnoreMouse: (ignore) => ipcRenderer.send('lyrics:set-ignore-mouse', ignore),
  moveLyricsWindow: (dx, dy) => ipcRenderer.send('lyrics:move-by', dx, dy),
  lyricsSaveSettings: (settings) => ipcRenderer.invoke('lyrics:save-settings', settings),
  lyricsLoadSettings: () => ipcRenderer.invoke('lyrics:load-settings'),
  lyricsToggleLock: () => ipcRenderer.invoke('lyrics:toggle-lock'),
  lyricsGetLockState: () => ipcRenderer.invoke('lyrics:get-lock-state'),
  lyricsGetPosition: () => ipcRenderer.invoke('lyrics:get-position'),
  onLyricsPosition: (cb) => ipcRenderer.on('lyrics:position', (_, pos) => cb(pos)),
  lyricsControl: (cmd) => ipcRenderer.send('lyrics:ctrl', cmd),
  onLyricsCtrl: (cb) => ipcRenderer.on('lyrics:ctrl-command', (_, cmd) => cb(cmd)),
  lyricsSetMinHeight: (h) => ipcRenderer.send('lyrics:set-min-height', h),

  // 歌词控制面板（鼠标悬停、播放状态、设置转发）
  lyricsContentHover: (enter) => ipcRenderer.send('lyrics:content-hover', enter),
  lyricsPlayState: (playing) => ipcRenderer.send('lyrics:play-state', playing),
  onLyricsApplySettings: (cb) => ipcRenderer.on('lyrics:apply-settings', (_, settings) => cb(settings)),
  lyricsApplySettings: (settings) => ipcRenderer.send('lyrics:apply-settings', settings),
  lyricsPanelMouse: (enter) => ipcRenderer.send('lyrics:panel-mouse', enter),
  onLyricsPlayState: (cb) => ipcRenderer.on('lyrics:play-state', (_, playing) => cb(playing)),
  lyricsNotifyFontSize: (size) => ipcRenderer.send('lyrics:notify-fontsize', size),
  onLyricsFontSizeChanged: (cb) => ipcRenderer.on('lyrics:fontsize-changed', (_, size) => cb(size)),

  // 桌面频谱
  showSpectrum: (show) => ipcRenderer.invoke('spectrum:show', show),
  isSpectrumVisible: () => ipcRenderer.invoke('spectrum:is-visible'),
  updateSpectrumData: (data) => ipcRenderer.send('spectrum:update', data),
  onSpectrumData: (cb) => ipcRenderer.on('spectrum:data', (_, data) => cb(data)),
  onSpectrumSettings: (cb) => ipcRenderer.on('spectrum:settings', (_, settings) => cb(settings)),
  onSpectrumLockChanged: (cb) => ipcRenderer.on('spectrum:lock-changed', (_, locked) => cb(locked)),
  onSpectrumClosed: (cb) => ipcRenderer.on('spectrum:closed', () => cb()),
  onSpectrumPosition: (cb) => ipcRenderer.on('spectrum:position', (_, pos) => cb(pos)),
  closeSpectrum: () => ipcRenderer.send('spectrum:close'),
  spectrumIgnoreMouse: (ignore) => ipcRenderer.send('spectrum:set-ignore-mouse', ignore),
  moveSpectrumWindow: (dx, dy) => ipcRenderer.send('spectrum:move-by', dx, dy),
  spectrumSaveSettings: (settings) => ipcRenderer.invoke('spectrum:save-settings', settings),
  spectrumLoadSettings: () => ipcRenderer.invoke('spectrum:load-settings'),
  spectrumToggleLock: () => ipcRenderer.invoke('spectrum:toggle-lock'),
  spectrumGetLockState: () => ipcRenderer.invoke('spectrum:get-lock-state'),
  spectrumGetPosition: () => ipcRenderer.invoke('spectrum:get-position'),

  // 频谱控制面板
  spectrumContentHover: (enter) => ipcRenderer.send('spectrum:content-hover', enter),
  spectrumPlayState: (playing) => ipcRenderer.send('spectrum:play-state', playing),
  onSpectrumApplySettings: (cb) => ipcRenderer.on('spectrum:apply-settings', (_, settings) => cb(settings)),
  spectrumApplySettings: (settings) => ipcRenderer.send('spectrum:apply-settings', settings),
  spectrumPanelMouse: (enter) => ipcRenderer.send('spectrum:panel-mouse', enter),
  onSpectrumPlayState: (cb) => ipcRenderer.on('spectrum:play-state', (_, playing) => cb(playing)),

});

