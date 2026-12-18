/* ===== 专辑 / 封面在线匹配模块（多源） =====
 *
 * 为什么需要多源：
 *   网易云部分版权曲目（如周杰伦原曲）不在搜索结果中，单一来源会导致
 *   "歌名+歌手 → 专辑名" 匹配失败。因此同时查询：
 *     1. QQ 音乐（c.y.qq.com）  —— 华语曲库最全，albummid 可拼 800x800 封面
 *     2. 网易云（music.163.com）—— 补充电子/独立/外文曲目
 *   两路结果合并、去重、按相似度打分后返回。
 *
 * 对外接口：
 *   searchAlbumBySong(title, artist)          歌名 + 歌手 -> 专辑候选（含封面）
 *   searchCovers({title, artist, album, keyword})  专辑名 -> 封面候选
 *   downloadImage(url)                        下载图片为 Buffer
 */

const https = require('https');
const http = require('http');
const { URL } = require('url');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36';

/* ---------------- HTTP 基础 ---------------- */

function request(urlStr, { timeout = 9000, referer = '' } = {}) {
  return new Promise((resolve) => {
    const doGet = (u, redirects) => {
      if (redirects > 4) return resolve({ ok: false, error: '重定向次数过多' });
      let parsed;
      try { parsed = new URL(u); } catch { return resolve({ ok: false, error: '无效链接' }); }
      const mod = parsed.protocol === 'https:' ? https : http;
      const req = mod.get(u, {
        headers: {
          'User-Agent': UA,
          'Referer': referer || (parsed.hostname.includes('gtimg') || parsed.hostname.includes('qq.com') ? 'https://y.qq.com/' : 'https://music.163.com/'),
          'Accept': '*/*'
        },
        timeout
      }, (res) => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          const next = new URL(res.headers.location, u).toString();
          return doGet(next, redirects + 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return resolve({ ok: false, error: `HTTP ${res.statusCode}` });
        }
        const chunks = [];
        res.on('data', c => chunks.push(c));
        res.on('end', () => resolve({ ok: true, buffer: Buffer.concat(chunks) }));
      });
      req.on('error', (e) => resolve({ ok: false, error: e.message }));
      req.on('timeout', () => { req.destroy(); resolve({ ok: false, error: '请求超时' }); });
    };
    doGet(urlStr, 0);
  });
}

async function fetchJson(urlStr, opts) {
  const r = await request(urlStr, opts);
  if (!r.ok) return { __error: r.error };
  try {
    return JSON.parse(r.buffer.toString('utf8'));
  } catch {
    return { __error: '响应不是合法 JSON' };
  }
}

/** 下载图片，返回 { ok, buffer, error } */
async function downloadImage(urlStr, timeout = 15000) {
  const r = await request(urlStr, { timeout });
  if (!r.ok) return { ok: false, error: r.error };
  if (!r.buffer || r.buffer.length < 100) return { ok: false, error: '图片数据异常' };
  return { ok: true, buffer: r.buffer };
}

/* ---------------- 文本相似度 ---------------- */

const VARIANT_WORDS = [
  'live', '演唱会', '音乐会', '伴奏', 'karaoke', 'cover', '翻唱', '翻自', 'remix', 'dj',
  '钢琴', 'piano', '吉他', 'guitar', '纯音乐', 'instrumental', '抖音', '片段', '试听',
  '女声', '男声', '童声', '深情版', '治愈版', '慢摇', '改编', '合唱', '串烧', '现场',
  'acoustic', 'demo', '铃声', '原唱', '重制', 'remaster', 'demo版', '片段版', '卡点'
];

function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[\s\-_()（）\[\]【】《》〈〉·,.!?'"“”‘’、:：;；/\\|~`@#$%^&*+=]/g, '')
    .trim();
}

/** 0~1 相似度：完全相同 1，互相包含 0.72，否则按字符重合度估算 */
function similarity(a, b) {
  const x = normalize(a), y = normalize(b);
  if (!x || !y) return 0;
  if (x === y) return 1;
  if (x.includes(y) || y.includes(x)) return 0.72;
  // 字符集 Jaccard（对中文短标题更稳健）
  const sx = new Set(x), sy = new Set(y);
  let inter = 0;
  for (const c of sx) if (sy.has(c)) inter++;
  const union = sx.size + sy.size - inter;
  const jac = union > 0 ? inter / union : 0;
  return jac >= 0.75 ? 0.5 : (jac >= 0.5 ? 0.3 : 0);
}

/** 变体（现场版 / 翻唱 / 钢琴版…）惩罚系数 */
function variantFactor(...texts) {
  const s = texts.filter(Boolean).join(' ').toLowerCase();
  let hits = 0;
  for (const w of VARIANT_WORDS) if (s.includes(w)) hits++;
  if (!hits) return 1;
  return Math.max(0.45, 1 - 0.26 * hits);
}

/** 多艺人联合署名（"周杰伦/徐林/Will Jay"）时，只要其中之一命中即视为匹配 */
function artistMatch(listText, expected) {
  const exp = normalize(expected);
  if (!exp) return 0.75;
  const parts = String(listText || '')
    .split(/[/、,;&]|\bfeat\.?\b|\bft\.?\b/i)
    .map(normalize)
    .filter(Boolean);
  if (parts.length === 0) return 0;
  if (parts.some(p => p === exp)) return 1;
  if (parts.some(p => p.includes(exp) || exp.includes(p))) return 0.8;
  return 0;
}

/* ---------------- QQ 音乐 ---------------- */

const QQ_SONG_API = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp';
const QQ_ALBUM_API = 'https://c.y.qq.com/soso/fcgi-bin/client_search_cp';

function qqCoverUrl(mid, size = 500) {
  if (!mid) return '';
  return `https://y.gtimg.cn/music/photo_new/T002R${size}x${size}M000${mid}.jpg`;
}

async function qqSearchSongs(keyword, limit = 20) {
  const url = `${QQ_SONG_API}?p=1&n=${limit}&w=${encodeURIComponent(keyword)}&format=json&cr=1&new_json=1&t=0`;
  const d = await fetchJson(url, { referer: 'https://y.qq.com/' });
  if (!d || d.__error || !d.data || !d.data.song) return [];
  return (d.data.song.list || []).map((s) => {
    const album = s.album || {};
    const singers = (s.singer || []).map(x => x.name).filter(Boolean);
    return {
      trackName: s.name || s.title || '',
      artist: singers.join('/'),
      album: album.name || '',
      albumMid: album.mid || '',
      year: album.publish_time ? String(album.publish_time).slice(0, 4) : ''
    };
  }).filter(x => x.album);
}

async function qqSearchAlbums(keyword, limit = 12) {
  const url = `${QQ_ALBUM_API}?p=1&n=${limit}&w=${encodeURIComponent(keyword)}&format=json&t=8`;
  const d = await fetchJson(url, { referer: 'https://y.qq.com/' });
  if (!d || d.__error || !d.data || !d.data.album) return [];
  return (d.data.album.list || []).map(a => ({
    album: a.albumName || '',
    artist: a.singerName || (a.singer && a.singer.map(s => s.name).join('/')) || '',
    albumMid: a.albumMID || '',
    year: a.publicTime ? String(a.publicTime).slice(0, 4) : ''
  })).filter(x => x.album);
}

/* ---------------- 网易云 ---------------- */

async function neSearchSongs(keyword, limit = 20) {
  const url = `https://music.163.com/api/cloudsearch/pc?s=${encodeURIComponent(keyword)}&type=1&limit=${limit}&offset=0`;
  const d = await fetchJson(url);
  if (!d || d.__error || !d.result) return [];
  return (d.result.songs || []).map(s => {
    const al = s.al || {};
    return {
      trackName: s.name || '',
      artist: (s.ar || []).map(a => a.name).filter(Boolean).join('/'),
      album: al.name || '',
      picUrl: al.picUrl || '',
      year: al.publishTime ? String(al.publishTime).slice(0, 4) : ''
    };
  }).filter(x => x.album);
}

async function neSearchAlbums(keyword, limit = 12) {
  const url = `https://music.163.com/api/search/get?type=10&limit=${limit}&s=${encodeURIComponent(keyword)}`;
  const d = await fetchJson(url);
  if (!d || d.__error || !d.result) return [];
  return (d.result.albums || []).map(a => ({
    album: a.name || '',
    artist: (a.artist && a.artist.name) || (a.artists || []).map(x => x.name).join('/') || '',
    picUrl: a.picUrl || '',
    year: a.publishTime ? String(a.publishTime).slice(0, 4) : ''
  })).filter(x => x.album);
}

/* ---------------- 聚合：歌名+歌手 -> 专辑 ---------------- */

function coverOf(item, size) {
  if (item.albumMid) return qqCoverUrl(item.albumMid, size === 'thumb' ? 300 : 800);
  if (item.picUrl) return `${item.picUrl}?param=${size === 'thumb' ? '220y220' : '800y800'}`;
  return '';
}

/**
 * 按歌名 + 歌手匹配专辑名。
 * @returns {Promise<{ok:boolean, candidates:Array, error?:string}>}
 */
async function searchAlbumBySong(title, artist, { limit = 8 } = {}) {
  const t = String(title || '').trim();
  const a = String(artist || '').trim();
  if (!t) return { ok: false, error: '缺少歌名', candidates: [] };

  const primary = [t, a].filter(Boolean).join(' ');
  const [qqSongs, neSongs] = await Promise.all([
    qqSearchSongs(primary, 20).catch(() => []),
    neSearchSongs(primary, 20).catch(() => [])
  ]);

  // 主查询无结果时，退化为只搜歌名
  let qq2 = [], ne2 = [];
  if (qqSongs.length === 0 && neSongs.length === 0) {
    [qq2, ne2] = await Promise.all([
      qqSearchSongs(t, 20).catch(() => []),
      neSearchSongs(t, 20).catch(() => [])
    ]);
  }

  const pool = [
    ...qqSongs.map(x => ({ ...x, source: 'qq' })),
    ...neSongs.map(x => ({ ...x, source: 'netease' })),
    ...qq2.map(x => ({ ...x, source: 'qq' })),
    ...ne2.map(x => ({ ...x, source: 'netease' }))
  ];

  const scored = [];
  for (const item of pool) {
    if (!item.album) continue;
    const tSim = similarity(item.trackName, t);
    const aSim = artistMatch(item.artist, a);
    // 歌名权重略高：专辑归属主要由歌名决定
    let base = a ? (0.55 * tSim + 0.45 * aSim) : (0.6 * tSim + 0.4 * 0.8);
    // 现场 / 翻唱 / 钢琴版等变体降权
    base *= variantFactor(item.album, item.trackName);
    if (base < 0.45) continue;
    scored.push({
      album: item.album,
      albumArtist: item.artist,
      trackName: item.trackName,
      year: item.year || '',
      source: item.source,
      score: Math.round(base * 100) / 100,
      thumbUrl: coverOf(item, 'thumb'),
      fullUrl: coverOf(item, 'full')
    });
  }

  // 去重：同名专辑 + 同艺人只留分最高的一条
  const map = new Map();
  for (const c of scored) {
    const key = normalize(c.album) + '|' + normalize(c.albumArtist);
    const prev = map.get(key);
    if (!prev || c.score > prev.score) map.set(key, c);
  }

  const candidates = [...map.values()]
    .sort((x, y) => y.score - x.score)
    .slice(0, limit);

  return { ok: true, candidates };
}

/* ---------------- 聚合：专辑 -> 封面 ---------------- */

/**
 * 按专辑名（可配合歌名/歌手）搜索封面候选。
 * @param {{title?:string, artist?:string, album?:string, keyword?:string}} opts
 * @returns {Promise<{ok:boolean, covers:Array, error?:string}>}
 */
async function searchCovers({ title = '', artist = '', album = '', keyword = '' } = {}) {
  const al = String(album || '').trim();
  const ar = String(artist || '').trim();
  const kw = String(keyword || '').trim() || [ar, al].filter(Boolean).join(' ') || String(title || '').trim();
  if (!kw) return { ok: false, error: '缺少搜索关键词', covers: [] };

  // 已知专辑名时额外按专辑名单独查一轮，避免「歌手+专辑」组合词命中率下降
  const exactQuery = al && al !== kw ? qqSearchAlbums(al, 10).catch(() => []) : Promise.resolve([]);

  const [qqAlbums, qqSongs, neAlbums, qqExact] = await Promise.all([
    qqSearchAlbums(kw, 12).catch(() => []),
    qqSearchSongs(kw, 20).catch(() => []),
    neSearchAlbums(kw, 12).catch(() => []),
    exactQuery
  ]);

  const pool = [
    ...qqAlbums.map(x => ({ ...x, source: 'qq' })),
    ...qqExact.map(x => ({ ...x, source: 'qq' })),
    ...qqSongs.map(x => ({ ...x, source: 'qq' })),
    ...neAlbums.map(x => ({ ...x, source: 'netease' }))
  ];

  const out = [];
  for (const item of pool) {
    if (!item.album) continue;
    // 有专辑名时按专辑名相似度排序；无专辑名时按歌手/关键词相似度
    let score;
    if (al) {
      score = similarity(item.album, al) * variantFactor(item.album);
      if (score < 0.4) continue;
      // 艺人命中加权，艺人明显不符的降权（避免同名不同专辑挤到前面）
      if (ar) score *= (0.55 + 0.45 * artistMatch(item.artist, ar));
    } else {
      score = 0.5 * similarity(item.album, kw) + 0.5 * (ar ? artistMatch(item.artist, ar) : 0.5);
      score *= variantFactor(item.album);
    }
    const thumb = coverOf(item, 'thumb');
    const full = coverOf(item, 'full');
    if (!thumb || !full) continue;
    out.push({
      album: item.album,
      artist: item.artist || ar,
      year: item.year || '',
      source: item.source,
      score: Math.round(score * 100) / 100,
      thumbUrl: thumb,
      fullUrl: full
    });
  }

  // 去重：封面图片 URL 唯一标识一张专辑封面（同一专辑常有多位合作艺人而重复）
  const map = new Map();
  for (const c of out) {
    const prev = map.get(c.fullUrl);
    if (!prev || c.score > prev.score) map.set(c.fullUrl, c);
  }

  const covers = [...map.values()].sort((x, y) => y.score - x.score).slice(0, 24);
  return { ok: true, covers };
}

module.exports = {
  searchAlbumBySong,
  searchCovers,
  downloadImage,
  // 供内部测试/复用
  _internal: { similarity, normalize, variantFactor, qqCoverUrl }
};
