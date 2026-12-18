# 第三方组件与许可声明

本项目使用了以下开源组件。下面列出各自的许可证与来源，便于使用者核对。

## 运行时依赖（由 `npm install` 安装）

| 组件 | 许可证 | 来源 |
| --- | --- | --- |
| Electron | MIT | https://github.com/electron/electron/blob/main/LICENSE |
| music-metadata | MIT | https://github.com/Borewit/music-metadata |
| node-id3 | MIT | https://github.com/Zazama/node-id3 |
| taglib-wasm | MIT | https://github.com/CharlesWiltgen/TagLib-Wasm |
| msedge-tts | MIT | https://github.com/Migushthe2nd/MsEdgeTTS |

此外，`npm install` 会自动安装上述组件的间接依赖（如 `axios`、`ws`、`strtok3` 等）。各间接依赖的许可证文本随 npm 包一起分发，可在 `node_modules/<包名>/LICENSE` 中查看。

## 需要特别注意的 Electron

Electron 本体采用 **MIT 许可证**，要求「在任何软件副本或重要部分中包含版权声明与许可文本」。

- **本源码仓库不包含 Electron 二进制文件**，只是把它列为 `devDependencies` 并调用其 API，因此仓库本身不构成对 Electron 代码的复制，不需要把 Electron 的 LICENSE 文本塞进仓库。
- **如果你要把本项目打包成可安装的应用程序**（`.exe` / `.dmg` / `.AppImage` 等，其中含有 Electron 预编译二进制），就必须在分发物中一并附上 Electron 的 MIT 许可文本。可以在打包目录放入 `LICENSE.electron.txt`，内容取自上面的官方链接。
- Electron 官方发行包中还包含 Chromium、Node.js、V8 等组件的许可声明文件（例如 `LICENSES.chromium.html`）。若直接分发官方预编译二进制，请保留这些原始文件，不要删除。

## 第三方在线服务（非开源依赖）

| 服务 | 用途 | 说明 |
| --- | --- | --- |
| QQ 音乐 / 网易云音乐公开搜索接口 | 专辑名、封面图片、歌词查询 | 非官方开放 API，接口随时可能变化；返回内容的版权归各权利人所有 |
| 微软 Edge 朗读接口（经 `msedge-tts`） | 歌名播报 | 非商业公开 API，可用性不受本项目保证 |

本项目不内置、不分发任何音乐、歌词或封面图片，这些资源仅由使用者本机向第三方服务请求。

## 上游程序

本项目源码基于一份已有的 Electron 音乐播放器修改而来。上游 `package.json` 声明为 MIT，但未附带独立的 LICENSE 文本。发布前请自行确认上游授权；`LICENSE` 文件仅覆盖本仓库新增与修改的内容。
