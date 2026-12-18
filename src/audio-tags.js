/* ===== 统一音频标签写入模块 =====
 * 格式路由：
 *   .mp3        -> node-id3（ID3v2.3，歌词 USLT / 封面经 taglib APIC）
 *   .flac       -> flac-tags（自有实现，Vorbis Comment + PICTURE 块）
 *   .wav/.m4a/.mp4/.ogg/.oga/.opus/.mka -> taglib-wasm（TagLib WASM，通吃 RIFF INFO/MP4 原子/Xiph）
 * 所有写操作均先备份原文件，写入成功后删除备份，失败自动回滚。
 */

const fs = require('fs');
const path = require('path');
const flacTags = require('./flac-tags');

let nodeId3 = null;
try { nodeId3 = require('node-id3'); } catch (e) { console.warn('[AudioTags] node-id3 未加载:', e.message); }

let taglibPromise = null;
function getTaglib() {
  if (!taglibPromise) {
    // 使用动态 import()：taglib-wasm 是 ESM-only 包，
    // 在较旧的 Electron/Node（<22）中 require() 会抛 ERR_REQUIRE_ESM，
    // 而 import() 在所有版本均可正常加载。
    taglibPromise = import('taglib-wasm').then((m) =>
      (m.default && typeof m.default.applyTagsToFile === 'function') ? m.default : m
    );
  }
  return taglibPromise;
}

// 由 taglib-wasm 负责写入的扩展名（标签编辑 + 嵌入）
const TAGLIB_EXTS = ['.wav', '.m4a', '.mp4', '.ogg', '.oga', '.opus', '.mka'];

function extOf(filePath) {
  return path.extname(filePath).toLowerCase();
}

/** 该文件是否支持标签写入（供文件属性/标签编辑器判断） */
function canWriteTags(filePath) {
  const ext = extOf(filePath);
  return ext === '.mp3' || ext === '.flac' || TAGLIB_EXTS.includes(ext);
}

/** 写入格式显示名 */
function writeFormat(filePath) {
  const ext = extOf(filePath);
  if (ext === '.mp3') return 'ID3v2';
  if (ext === '.flac') return 'VorbisComment';
  if (ext === '.wav') return 'RIFF/ID3';
  if (ext === '.m4a' || ext === '.mp4') return 'MP4/iTunes';
  if (ext === '.ogg' || ext === '.oga' || ext === '.opus') return 'Xiph/Vorbis';
  if (ext === '.mka') return 'Matroska';
  return '';
}

/* ---------- 安全写入包装（备份 -> 写 -> 验证 -> 删备份） ---------- */
async function withBackup(filePath, writeFn) {
  const backupPath = filePath + '.lmbak';
  let backupMade = false;
  try {
    fs.copyFileSync(filePath, backupPath);
    backupMade = true;
    await writeFn();
    // 验证文件仍存在且非空
    const stat = fs.statSync(filePath);
    if (stat.size <= 0) throw new Error('写入后文件为空');
    try { fs.unlinkSync(backupPath); } catch {}
    return { ok: true };
  } catch (err) {
    if (backupMade) {
      try { fs.copyFileSync(backupPath, filePath); fs.unlinkSync(backupPath); } catch {}
    }
    console.error('[AudioTags] 写入失败:', filePath, err.message);
    return { ok: false, error: err.message };
  }
}

/* ---------- 通用标签写入（标签编辑器用） ---------- */
async function writeTagsForFile(filePath, tags) {
  const ext = extOf(filePath);
  if (ext === '.mp3' && nodeId3) {
    const id3Tags = {
      title: tags.title || '',
      artist: tags.artist || '',
      album: tags.album || '',
      performerInfo: tags.albumartist || '',
      year: tags.year || '',
      genre: tags.genre || '',
      comment: { text: tags.comment || '' },
      composer: tags.composer || '',
      trackNumber: tags.track || '',
      partOfSet: tags.disk || ''
    };
    Object.keys(id3Tags).forEach(k => {
      if (id3Tags[k] === '' || id3Tags[k] === undefined) delete id3Tags[k];
    });
    return withBackup(filePath, async () => {
      const success = nodeId3.write(id3Tags, filePath);
      if (!success) throw new Error('node-id3 写入失败');
    });
  }
  if (ext === '.flac') {
    return flacTags.writeTags(filePath, {
      title: tags.title,
      artist: tags.artist,
      album: tags.album,
      albumartist: tags.albumartist,
      year: tags.year,
      genre: tags.genre,
      comment: tags.comment,
      composer: tags.composer,
      track: tags.track,
      disk: tags.disk
    });
  }
  if (TAGLIB_EXTS.includes(ext)) {
    const taglib = await getTaglib();
    const libTags = {};
    if (tags.title) libTags.title = tags.title;
    if (tags.artist) libTags.artist = tags.artist;
    if (tags.album) libTags.album = tags.album;
    if (tags.albumartist) libTags.albumArtist = tags.albumartist;
    if (tags.year) libTags.DATE = tags.year;
    if (tags.genre) libTags.GENRE = tags.genre;
    if (tags.comment) libTags.COMMENT = tags.comment;
    if (tags.composer) libTags.COMPOSER = tags.composer;
    if (tags.track) libTags.TRACKNUMBER = tags.track;
    if (tags.disk) libTags.DISCNUMBER = tags.disk;
    return withBackup(filePath, async () => {
      await taglib.applyTagsToFile(filePath, libTags);
    });
  }
  return { ok: false, error: '暂不支持 ' + ext + ' 格式的标签编辑' };
}

/* ---------- 歌词嵌入 ---------- */
async function embedLyrics(filePath, lrcText) {
  if (!lrcText || !String(lrcText).trim()) return { ok: false, error: '歌词内容为空' };
  const ext = extOf(filePath);

  // FLAC：写入 LYRICS Vorbis 字段
  if (ext === '.flac') {
    return flacTags.writeTags(filePath, { lyrics: String(lrcText) });
  }

  // MP3：node-id3 USLT（保持与现有 ID3v2.3 生态一致）
  if (ext === '.mp3' && nodeId3) {
    return withBackup(filePath, async () => {
      const success = nodeId3.write({
        unsynchronisedLyrics: { language: 'zho', text: String(lrcText) }
      }, filePath);
      if (!success) throw new Error('node-id3 USLT 写入失败');
    });
  }

  // 其余 taglib 支持格式（USLT / ©lyr / Xiph LYRICS）
  if (TAGLIB_EXTS.includes(ext)) {
    const taglib = await getTaglib();
    return withBackup(filePath, async () => {
      await taglib.applyTagsToFile(filePath, { LYRICS: [String(lrcText)] });
    });
  }

  return { ok: false, error: '暂不支持 ' + ext + ' 格式的歌词嵌入' };
}

/* ---------- 封面嵌入 ---------- */
function sniffImageMime(buf) {
  if (!buf || buf.length < 12) return null;
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'image/jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'image/png';
  if (buf[0] === 0x42 && buf[1] === 0x4D) return 'image/bmp';
  if (buf[0] === 0x47 && buf[1] === 0x49 && buf[2] === 0x46) return 'image/gif';
  if (buf.slice(8, 12).toString('ascii') === 'WEBP') return 'image/webp';
  return null;
}

async function embedCover(filePath, imageBuffer, mime) {
  if (!imageBuffer || !imageBuffer.length) return { ok: false, error: '图片数据为空' };
  const realMime = sniffImageMime(imageBuffer) || mime || 'image/jpeg';
  const ext = extOf(filePath);

  // FLAC：自有 PICTURE 块写入
  if (ext === '.flac') {
    return flacTags.writePicture(filePath, imageBuffer, realMime);
  }

  // MP3 / WAV / M4A / OGG 等：taglib 清空旧图后嵌入新封面（避免重复多张）
  if (ext === '.mp3' || TAGLIB_EXTS.includes(ext)) {
    const taglib = await getTaglib();
    return withBackup(filePath, async () => {
      await taglib.clearPictures(filePath);
      const modified = await taglib.applyCoverArt(filePath, imageBuffer, realMime);
      // applyCoverArt 返回修改后的完整文件内容，需要写回磁盘
      fs.writeFileSync(filePath, Buffer.from(modified));
    });
  }

  return { ok: false, error: '暂不支持 ' + ext + ' 格式的封面嵌入' };
}

/* ---------- 仅写入专辑信息（合并语义，不覆盖其他标签） ----------
 * 用于「匹配专辑」功能：只更新 ALBUM / ALBUMARTIST 两个字段，
 * 标题、艺术家、年份、流派、歌词、封面等一律保持原样。
 */
async function setAlbum(filePath, album, albumArtist) {
  const ext = extOf(filePath);
  const al = album == null ? '' : String(album).trim();
  const aa = albumArtist == null ? '' : String(albumArtist).trim();

  // MP3：node-id3.update 是合并写入（write 会整段替换，不能用）
  if (ext === '.mp3' && nodeId3) {
    return withBackup(filePath, async () => {
      const patch = { album: al };
      if (aa) patch.performerInfo = aa;   // node-id3 中 TPE2（专辑艺人）的字段名
      const ok = nodeId3.update(patch, filePath);
      if (!ok) throw new Error('node-id3 写入专辑失败');
    });
  }

  // FLAC：flac-tags.writeTags 本身即为合并语义（空值会删除字段，故只传需要改的键）
  if (ext === '.flac') {
    const patch = { album: al };
    if (aa) patch.albumartist = aa;
    return flacTags.writeTags(filePath, patch);
  }

  // 其他格式：先读全部标签，合并后再整体写回
  if (TAGLIB_EXTS.includes(ext)) {
    const taglib = await getTaglib();
    const existing = await taglib.readTags(filePath);
    const merged = {};
    for (const [k, v] of Object.entries(existing || {})) {
      merged[k] = Array.isArray(v) ? v : [v];
    }
    merged.album = al ? [al] : [];
    if (aa) merged.albumArtist = [aa];   // taglib 的键名为 camelCase
    return withBackup(filePath, async () => {
      await taglib.applyTagsToFile(filePath, merged);
    });
  }

  return { ok: false, error: '暂不支持 ' + ext + ' 格式的专辑标签写入' };
}

module.exports = {
  canWriteTags,
  writeFormat,
  writeTagsForFile,
  setAlbum,
  embedLyrics,
  embedCover,
  sniffImageMime,
  TAGLIB_EXTS
};
