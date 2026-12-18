# 液态音乐 LiquidMusic

一个本地音乐播放器，采用液态玻璃（Liquid Glass）视觉风格，支持明暗主题。在普通播放器的基础上，补齐了标签与封面写入、歌名播报、桌面歌词/频谱，以及一个 10 段图形均衡器音效中心。

> **请先阅读底部的「版权与免责声明」再发布或分发本项目。**

![音效面板（深色）](docs/screenshots/fx-dark3.png)

## 功能特性

- **播放**：本地歌单管理、进度拖动、音量、随机/循环、双击曲目播放或暂停
- **音效中心**：10 段均衡器（31 Hz ~ 16 kHz）、9 种预设、前级增益 ±12 dB、环绕宽度、响度均衡、实时频响曲线，设置自动保存
- **桌面组件**：可独立悬浮的桌面歌词与音频频谱窗口，支持锁定与位置记忆
- **歌词**：在线搜索歌词，右键一键嵌入到音频文件标签
- **标签编辑**：支持 MP3 / FLAC / M4A / WAV / OGG / OPUS / MKA 等主流容器
- **专辑与封面**：按「歌名 + 歌手」匹配专辑名、再按「歌名 + 歌手 + 专辑名」匹配封面，两步均可手动确认后写入文件
- **歌名播报**：Edge TTS 在线语音（含离线系统语音兜底），播报结束自动开始播放音乐
- **界面**：液态玻璃风格、深色/浅色主题切换、托盘图标与托盘菜单

![专辑与封面匹配向导](docs/screenshots/album-wizard-step1.png)

## 音频格式支持

基于 Electron 33 / Chromium 130 内核实测：

| 类别 | 格式 |
| --- | --- |
| ✅ 可播放 | MP3、MP2、WAV（PCM 16/24bit、32bit float）、FLAC、AAC、M4A、MP4、M4B、Ogg Vorbis、Ogg Opus、WebM/Opus、MKA（取决于内部编码） |
| ❌ 内核无解码器 | WMA、APE、WavPack、DSD、AC3、DTS、AMR、MIDI、AIFF、ALAC |

不支持的格式仍会被文件夹扫描发现，但会提示跳过；点击时给出明确的转换建议，而不是静默失败。

## 本地运行

环境要求：Node.js 20 或更高版本、npm。

```bash
npm install
npm start
```

`npm install` 会安装 Electron 与运行依赖（首次下载 Electron 可能需要几分钟）。

## 打包

```bash
npm run pack        # 生成 app.asar
```

生成的 `app.asar` 放到 Electron 程序的 `resources/` 目录下即可替换应用代码。如需制作 Windows 安装包，还需自行准备 NSIS 脚本与 Electron 运行时文件（本项目未附带这些二进制文件）。

## 项目结构

```
.
├── main.js                 主进程：窗口、托盘、IPC、标签/封面/TTS 服务
├── preload.js              contextBridge 安全桥接
├── package.json
├── src/
│   ├── renderer.js         渲染进程：播放状态、歌单、菜单、封面向导、播报
│   ├── index.html / styles.css
│   ├── audio-graph.js      音效引擎（均衡器 / 环绕 / 限幅）
│   ├── spectrum.js         频谱分析
│   ├── audio-tags.js       多格式标签、歌词、封面写入路由
│   ├── cover-search.js     专辑与封面在线匹配
│   ├── tts-service.js      Edge TTS 语音合成
│   └── desktop-*.html/js/css   桌面歌词与频谱窗口
├── assets/                 托盘图标
└── docs/                   说明文档与截图
```

在线查询使用 QQ 音乐与网易云的公开搜索接口，歌词与封面结果依赖第三方服务可用性。

## 版权与免责声明

- 本项目源码基于一份已有的 Electron 音乐播放器程序修改而来。发布前请**自行确认上游软件的授权条款**：原始 `package.json` 声明为 MIT，但仓库中未附带原作者的 LICENSE 文本。若无法确认，请勿以本项目名义重新分发，或先联系原作者取得授权。
- `LICENSE` 文件仅覆盖本仓库中新增与修改的内容，不能替代上游软件的许可证。若上游要求保留版权声明，请一并保留。
- 歌词、专辑名与封面图片来自第三方公开接口，版权归各自权利人所有；项目仅作个人本地使用演示，不提供任何音乐或图片内容。
- 歌名播报使用微软 Edge 的公开朗读接口（通过 `msedge-tts`），该接口并非正式开放的商业 API，可能随时失效或限制使用。
- 本项目不内置任何音乐文件，也不鼓励绕过数字版权保护。

## 致谢

感谢 `electron`、`music-metadata`、`node-id3`、`taglib-wasm`、`msedge-tts` 等开源项目的作者。
