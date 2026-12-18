/**
 * 在线歌词搜索模块
 * 使用网易云音乐 API 搜索并获取 LRC 歌词
 */

const https = require('https');
const http = require('http');
const { URL } = require('url');

/**
 * 发起 HTTPS/HTTP GET 请求并返回 JSON
 */
function fetchJson(urlStr, timeout = 8000) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlStr);
    const mod = parsed.protocol === 'https:' ? https : http;
    const req = mod.get(urlStr, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36',
        'Referer': 'https://music.163.com/',
        'Accept': 'application/json, text/plain, */*'
      },
      timeout
    }, (res) => {
      // 处理重定向
      if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
        res.resume();
        return fetchJson(res.headers.location, timeout).then(resolve).catch(reject);
      }
      if (res.statusCode !== 200) {
        res.resume();
        return reject(new Error(`HTTP ${res.statusCode}`));
      }
      let data = '';
      res.on('data', c => { data += c; });
      res.on('end', () => {
        try {
          resolve(JSON.parse(data));
        } catch (e) {
          reject(new Error('Invalid JSON response'));
        }
      });
    });
    req.on('error', reject);
    req.on('timeout', () => { req.destroy(); reject(new Error('Request timeout')); });
  });
}

/**
 * 在网易云音乐搜索歌曲，返回候选列表
 */
async function searchSongs(keyword, limit = 5) {
  const url = `https://music.163.com/api/search/get?type=1&limit=${limit}&s=${encodeURIComponent(keyword)}`;
  const data = await fetchJson(url);
  if (data.code !== 200 || !data.result || !data.result.songs) {
    return [];
  }
  return data.result.songs.map(song => ({
    id: song.id,
    name: song.name,
    artists: (song.artists || []).map(a => a.name).join('/'),
    album: (song.album || {}).name || '',
    duration: (song.duration || 0) / 1000
  }));
}

/**
 * 通过歌曲 ID 获取 LRC 歌词
 */
async function fetchLyricsById(songId) {
  const url = `https://music.163.com/api/song/lyric?id=${songId}&lv=1&kv=1&tv=-1`;
  const data = await fetchJson(url);
  if (data.code !== 200) return null;

  // lrc 是原始 LRC 格式，tlyric 是翻译歌词
  const lrcObj = data.lrc || {};
  const tlyricObj = data.tlyric || {};

  let lrcText = lrcObj.lyric || '';
  // 如果有翻译歌词，合并进去（简单拼接）
  const tlyricText = tlyricObj.lyric || '';

  return {
    lrc: lrcText,
    tlyric: tlyricText
  };
}

/**
 * 计算两个字符串的简单相似度（用于结果排序）
 */
function similarity(a, b) {
  const al = a.toLowerCase().replace(/[^\w\u4e00-\u9fff]/g, '');
  const bl = b.toLowerCase().replace(/[^\w\u4e00-\u9fff]/g, '');
  if (!al || !bl) return 0;
  if (al === bl) return 1;
  if (al.includes(bl) || bl.includes(al)) return 0.8;
  // 简单公共子串比例
  let common = 0;
  const shorter = al.length < bl.length ? al : bl;
  const longer = al.length < bl.length ? bl : al;
  for (let i = 0; i < shorter.length; i++) {
    if (longer.includes(shorter[i])) common++;
  }
  return common / longer.length;
}

/**
 * 根据歌名和艺术家搜索最佳匹配的歌词
 * 返回 { lrc, tlyric, matchedSong }
 */
async function searchLyrics(title, artist = '', album = '') {
  // 尝试不同的搜索关键词组合，按精确度递减
  const queries = [];
  if (title && artist) {
    queries.push(`${title} ${artist}`);
    queries.push(title);
  } else if (title) {
    queries.push(title);
  }
  if (album && title) {
    queries.push(`${title} ${album}`);
  }

  let bestResult = null;
  let bestScore = 0;
  const seen = new Set();

  for (const query of queries) {
    try {
      const songs = await searchSongs(query, 5);
      for (const song of songs) {
        if (seen.has(song.id)) continue;
        seen.add(song.id);

        // 计算匹配分数
        let score = similarity(title || '', song.name);
        if (artist) {
          score += similarity(artist, song.artists) * 0.6;
        }
        if (album) {
          score += similarity(album, song.album) * 0.3;
        }

        if (score > bestScore) {
          try {
            const lyrics = await fetchLyricsById(song.id);
            if (lyrics && lyrics.lrc && lyrics.lrc.trim()) {
              bestScore = score;
              bestResult = {
                ...lyrics,
                matchedSong: song
              };
            }
          } catch (_) {
            // 该歌曲获取歌词失败，继续尝试下一个
          }
        }
      }
    } catch (_) {
      // 某个搜索词失败，继续尝试下一个
    }
  }

  return bestResult;
}

/**
 * 搜索歌词候选列表（返回多个匹配结果供用户选择）
 * 返回 { candidates: [{ song, lyrics, score }] }
 */
async function searchLyricsCandidates(title, artist = '', album = '') {
  const queries = [];
  if (title && artist) {
    queries.push(`${title} ${artist}`);
    queries.push(title);
  } else if (title) {
    queries.push(title);
  }
  if (album && title) {
    queries.push(`${title} ${album}`);
  }

  const seen = new Set();
  /** @type {{ song, lyrics, score }[]} */
  const candidates = [];

  for (const query of queries) {
    try {
      const songs = await searchSongs(query, 8);
      for (const song of songs) {
        if (seen.has(song.id)) continue;
        seen.add(song.id);

        let score = similarity(title || '', song.name);
        if (artist) {
          score += similarity(artist, song.artists) * 0.6;
        }
        if (album) {
          score += similarity(album, song.album) * 0.3;
        }

        try {
          const lyrics = await fetchLyricsById(song.id);
          if (lyrics && lyrics.lrc && lyrics.lrc.trim()) {
            candidates.push({ song, lyrics, score });
          }
        } catch (_) {}
      }
    } catch (_) {}
  }

  // 按分数降序排列
  candidates.sort((a, b) => b.score - a.score);

  return candidates;
}

module.exports = { searchLyrics, searchLyricsCandidates, fetchLyricsById, searchSongs };
