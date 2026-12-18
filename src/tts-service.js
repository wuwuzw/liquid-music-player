/* TTS 服务 - 纯 Node.js 实现，基于 msedge-tts 2.x
 * 调用 Microsoft Edge Read Aloud API（免费、无需 API Key）
 * 2.x 内置 Sec-MS-GEC 令牌与时钟偏差自动校正，修复了旧版 403 握手失败问题
 */
const { MsEdgeTTS, OUTPUT_FORMAT } = require('msedge-tts');
const path = require('path');
const fs = require('fs');
const os = require('os');

const log = {
  info: (...a) => console.log('[TTS]', ...a),
  warn: (...a) => console.warn('[TTS]', ...a),
  error: (...a) => console.error('[TTS]', ...a)
};

// 默认语音：晓晓（温柔女声，最自然）
const DEFAULT_VOICE = 'zh-CN-XiaoxiaoNeural';

// 输出格式：webm 容器 + opus 编码 = 体积小、Electron 原生支持
const OUTPUT = OUTPUT_FORMAT.WEBM_24KHZ_16BIT_MONO_OPUS;

/** 合成文本为音频文件，返回临时文件路径；失败返回 null
 *  使用 toStream 收集音频块后落盘（2.x 的 toFile 语义有变，为保证跨版本稳定统一走流）
 */
async function synthesizeToFile(text, voice = DEFAULT_VOICE) {
  if (!text || !text.trim()) return null;

  const tmp = path.join(os.tmpdir(), `tts_${Date.now()}_${Math.floor(Math.random() * 10000)}.webm`);

  log.info('synthesize: voice=', voice, 'text=', text.substring(0, 40));

  return new Promise((resolve) => {
    let settled = false;
    const finish = (ok) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve(ok ? tmp : null);
    };
    const fail = (reason) => {
      log.warn('TTS 合成失败:', reason);
      cleanup(tmp);
      finish(false);
    };

    // 25 秒整体超时保护
    const timeout = setTimeout(() => fail('合成超时'), 25000);

    (async () => {
      let tts = null;
      try {
        tts = new MsEdgeTTS({ connectionTimeoutMs: 10000, synthesisTimeoutMs: 20000 });
        await tts.setMetadata(voice || DEFAULT_VOICE, OUTPUT);

        const { audioStream } = tts.toStream(text);
        const chunks = [];
        let size = 0;
        audioStream.on('data', (d) => { chunks.push(d); size += d.length; });
        audioStream.on('error', (e) => { try { tts.close(); } catch {} fail('流错误: ' + e.message); });
        audioStream.on('close', () => {
          try { tts.close(); } catch {}
          if (size > 200) {
            fs.writeFileSync(tmp, Buffer.concat(chunks));
            log.info('合成成功:', tmp, `(${(size / 1024).toFixed(1)} KB)`);
            finish(true);
          } else {
            fail('合成结果为空');
          }
        });
      } catch (err) {
        try { if (tts) tts.close(); } catch {}
        fail(err && err.message ? err.message : '未知异常');
      }
    })();
  });
}

function cleanup(filePath) {
  try { if (fs.existsSync(filePath)) fs.unlinkSync(filePath); } catch {}
}

/** 快速检测基础网络（国内可达，2 秒超时） */
function checkBasicNetwork() {
  return new Promise((resolve) => {
    const https = require('https');
    const req = https.get('https://www.baidu.com', {
      timeout: 2000,
      headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64)' }
    }, (res) => {
      resolve(res.statusCode >= 200 && res.statusCode < 500);
      req.destroy();
    });
    req.on('error', () => { req.destroy(); resolve(false); });
    req.on('timeout', () => { req.destroy(); resolve(false); });
    // 兜底：2.5 秒强制结束
    setTimeout(() => { req.destroy(); resolve(false); }, 2500);
  });
}

/** 检测网络可用性（仅检测基础网络，微软服务由实际调用时判定）
 *  不再预先测试 MsEdgeTTS WebSocket，避免防火墙/代理导致的假阴性
 */
async function checkConnectivity() {
  const hasBasicNet = await checkBasicNetwork();
  if (!hasBasicNet) {
    log.warn('基础网络检测失败（无法连接互联网）');
  }
  return hasBasicNet;
}

module.exports = { synthesizeToFile, checkConnectivity };
