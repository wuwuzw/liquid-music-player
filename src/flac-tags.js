/* ===== FLAC Vorbis Comment 标签安全读写 =====
 * 仅修改元数据块，音频数据保持不变。
 * 写入前自动备份，写入失败自动回滚。
 */

const fs = require('fs');
const path = require('path');

const FLAC_MAGIC = Buffer.from('fLaC');

// 读取 uint32 小端
function readUInt32LE(buf, offset) {
  return buf.readUInt32LE(offset);
}

// 读取 3 字节大端（block length）
function readUInt24BE(buf, offset) {
  return (buf[offset] << 16) | (buf[offset + 1] << 8) | buf[offset + 2];
}

// 读取所有元数据块
// 返回 { blocks: [{type, isLast, headerSize, dataStart, dataLen, raw}], audioStart }
function parseFlacBlocks(buffer) {
  if (buffer.length < 4 || !buffer.slice(0, 4).equals(FLAC_MAGIC)) {
    throw new Error('不是有效的 FLAC 文件（缺少 fLaC 标记）');
  }
  const blocks = [];
  let offset = 4;
  while (offset < buffer.length) {
    const header = buffer[offset];
    const isLast = (header & 0x80) !== 0;
    const type = header & 0x7f;
    const dataLen = readUInt24BE(buffer, offset + 1);
    const dataStart = offset + 4;
    blocks.push({
      type, isLast, dataStart, dataLen,
      headerSize: 4,
      rawData: buffer.slice(dataStart, dataStart + dataLen)
    });
    offset = dataStart + dataLen;
    if (isLast) break;
  }
  return { blocks, audioStart: offset };
}

// 解析 Vorbis Comment 块
function parseVorbisComment(data) {
  let offset = 0;
  const vendorLen = readUInt32LE(data, offset);
  offset += 4;
  const vendor = data.slice(offset, offset + vendorLen).toString('utf8');
  offset += vendorLen;
  const count = readUInt32LE(data, offset);
  offset += 4;
  const comments = {};
  for (let i = 0; i < count; i++) {
    const len = readUInt32LE(data, offset);
    offset += 4;
    const str = data.slice(offset, offset + len).toString('utf8');
    offset += len;
    const eqIdx = str.indexOf('=');
    if (eqIdx > 0) {
      const field = str.substring(0, eqIdx).toUpperCase();
      const value = str.substring(eqIdx + 1);
      // 多值字段用分号连接
      if (comments[field] !== undefined) {
        comments[field] += ';' + value;
      } else {
        comments[field] = value;
      }
    }
  }
  return { vendor, comments };
}

// 构造 Vorbis Comment 块数据
function buildVorbisComment(comments, vendor) {
  const parts = [];
  const vendorBuf = Buffer.from(vendor || 'LiquidMusic', 'utf8');
  const vendorLenBuf = Buffer.alloc(4);
  vendorLenBuf.writeUInt32LE(vendorBuf.length, 0);
  parts.push(vendorLenBuf, vendorBuf);

  const entries = [];
  for (const [field, value] of Object.entries(comments)) {
    if (value === undefined || value === null || value === '') continue;
    // 分号分隔的多值拆为多条
    const vals = String(value).split(';').filter(v => v !== '');
    for (const v of vals) {
      entries.push(Buffer.from(field + '=' + v, 'utf8'));
    }
  }
  const countBuf = Buffer.alloc(4);
  countBuf.writeUInt32LE(entries.length, 0);
  parts.push(countBuf);
  for (const entry of entries) {
    const lenBuf = Buffer.alloc(4);
    lenBuf.writeUInt32LE(entry.length, 0);
    parts.push(lenBuf, entry);
  }
  return Buffer.concat(parts);
}

// 写入 3 字节大端 block length
function writeUInt24BE(value) {
  const buf = Buffer.alloc(3);
  buf[0] = (value >> 16) & 0xff;
  buf[1] = (value >> 8) & 0xff;
  buf[2] = value & 0xff;
  return buf;
}

// 构造 block header (1 byte type+last flag, 3 bytes length)
function makeBlockHeader(type, dataLen, isLast) {
  const buf = Buffer.alloc(4);
  buf[0] = (isLast ? 0x80 : 0) | (type & 0x7f);
  buf.writeUIntBE(dataLen, 1, 3);
  return buf;
}

// 标准字段名映射
const FIELD_MAP = {
  title: 'TITLE',
  artist: 'ARTIST',
  album: 'ALBUM',
  albumartist: 'ALBUMARTIST',
  year: 'DATE',
  date: 'DATE',
  genre: 'GENRE',
  comment: 'COMMENT',
  composer: 'COMPOSER',
  track: 'TRACKNUMBER',
  disk: 'DISCNUMBER'
};

function readTags(filePath) {
  const buffer = fs.readFileSync(filePath);
  const { blocks } = parseFlacBlocks(buffer);
  for (const block of blocks) {
    if (block.type === 4) {
      const { comments } = parseVorbisComment(block.rawData);
      const result = {};
      for (const [key, val] of Object.entries(comments)) {
        result[key.toLowerCase()] = val;
      }
      return result;
    }
  }
  return {};
}

function writeTags(filePath, tags) {
  const buffer = fs.readFileSync(filePath);
  const { blocks, audioStart } = parseFlacBlocks(buffer);

  // 构造新的 comments
  let existingComments = {};
  let vendor = 'LiquidMusic';
  let vorbisBlockIndex = -1;
  for (let i = 0; i < blocks.length; i++) {
    if (blocks[i].type === 4) {
      const parsed = parseVorbisComment(blocks[i].rawData);
      existingComments = parsed.comments;
      vendor = parsed.vendor;
      vorbisBlockIndex = i;
      break;
    }
  }

  // 合并用户传入的标签
  for (const [key, value] of Object.entries(tags)) {
    const field = FIELD_MAP[key.toLowerCase()] || key.toUpperCase();
    if (value === '' || value === null || value === undefined) {
      delete existingComments[field];
    } else {
      existingComments[field] = String(value);
    }
  }

  const newVorbisData = buildVorbisComment(existingComments, vendor);

  // 重新组装文件
  const parts = [FLAC_MAGIC];
  for (let i = 0; i < blocks.length; i++) {
    if (i === vorbisBlockIndex) {
      // 替换 Vorbis Comment 块
      const isLast = (i === blocks.length - 1);
      parts.push(makeBlockHeader(4, newVorbisData.length, isLast));
      parts.push(newVorbisData);
    } else if (vorbisBlockIndex === -1 && i === 0) {
      // 没有 Vorbis Comment 块，在 STREAMINFO (type 0) 后插入一个
      // 先写当前块（STREAMINFO），再插入新的 Vorbis Comment
      const isLastCurrent = false; // 后面还有内容
      parts.push(makeBlockHeader(blocks[i].type, blocks[i].dataLen, isLastCurrent));
      parts.push(blocks[i].rawData);
      // 插入 Vorbis Comment
      const vorbisIsLast = (i === blocks.length - 1);
      parts.push(makeBlockHeader(4, newVorbisData.length, vorbisIsLast));
      parts.push(newVorbisData);
    } else {
      // 保持原块，但如果最后一个块的 isLast 标志需要更新
      const isLast = (i === blocks.length - 1) && (vorbisBlockIndex !== -1 || i > 0);
      parts.push(makeBlockHeader(blocks[i].type, blocks[i].dataLen, isLast && i === blocks.length - 1));
      parts.push(blocks[i].rawData);
    }
  }

  // 如果没有 Vorbis 块且没有 STREAMINFO（极少见），追加到末尾
  if (vorbisBlockIndex === -1 && blocks.length === 0) {
    parts.push(makeBlockHeader(4, newVorbisData.length, true));
    parts.push(newVorbisData);
  }

  // 追加音频数据
  if (audioStart < buffer.length) {
    parts.push(buffer.slice(audioStart));
  }

  const newBuffer = Buffer.concat(parts);

  // 安全写入：先备份，写成功后删备份
  const backupPath = filePath + '.gmbak';
  fs.writeFileSync(backupPath, buffer);
  try {
    fs.writeFileSync(filePath, newBuffer);
    // 验证：重新读取确认 fLaC 标记存在
    const verify = fs.readFileSync(filePath);
    if (verify.length < 4 || !verify.slice(0, 4).equals(FLAC_MAGIC)) {
      throw new Error('写入后验证失败：文件头部不是 fLaC');
    }
    fs.unlinkSync(backupPath);
    return { ok: true };
  } catch (err) {
    // 写入失败，回滚
    try {
      fs.writeFileSync(filePath, buffer);
      fs.unlinkSync(backupPath);
    } catch {}
    return { ok: false, error: err.message };
  }
}

/* ===== FLAC PICTURE 块（封面）写入 =====
 * 块结构（type 6）:
 *   4B 图片类型(大端, 3=封面正面) + 4B MIME长度 + MIME + 4B 描述长度 + 描述
 *   + 4B 宽 + 4B 高 + 4B 色深 + 4B 色数 + 4B 数据长度 + 图片数据
 * 图片类型/宽高等不影响解码器读取，填 0 即可（部分工具会校验类型）
 */
function buildPictureBlock(imageBuffer, mime) {
  const parts = [];
  const typeBuf = Buffer.alloc(4);
  typeBuf.writeUInt32BE(3, 0); // 3 = Cover (front)
  parts.push(typeBuf);

  const mimeBuf = Buffer.from(mime || 'image/jpeg', 'utf8');
  const mimeLen = Buffer.alloc(4);
  mimeLen.writeUInt32BE(mimeBuf.length, 0);
  parts.push(mimeLen, mimeBuf);

  const descBuf = Buffer.alloc(0);
  const descLen = Buffer.alloc(4);
  descLen.writeUInt32BE(0, 0);
  parts.push(descLen, descBuf);

  // 宽、高、色深、色数（0 = 未知，兼容）
  for (let i = 0; i < 4; i++) {
    const z = Buffer.alloc(4);
    z.writeUInt32BE(0, 0);
    parts.push(z);
  }

  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(imageBuffer.length, 0);
  parts.push(lenBuf, imageBuffer);
  return Buffer.concat(parts);
}

/** 写入/替换 FLAC 封面图片（移除旧 PICTURE 块，插入新块）
 *  与 writeTags 相同的安全策略：先备份，成功后删除备份
 */
function writePicture(filePath, imageBuffer, mime) {
  const buffer = fs.readFileSync(filePath);
  const { blocks, audioStart } = parseFlacBlocks(buffer);

  const picData = buildPictureBlock(imageBuffer, mime);

  // 重组：跳过旧 PICTURE 块（type 6），在保留块之前插入新 PICTURE
  // 先收集保留块，再统一设置 isLast 标志（避免跳过末尾块时标志丢失）
  const keepBlocks = blocks.filter(b => b.type !== 6);
  const parts = [FLAC_MAGIC];
  parts.push(makeBlockHeader(6, picData.length, keepBlocks.length === 0));
  parts.push(picData);
  for (let i = 0; i < keepBlocks.length; i++) {
    const isLast = (i === keepBlocks.length - 1);
    parts.push(makeBlockHeader(keepBlocks[i].type, keepBlocks[i].dataLen, isLast));
    parts.push(keepBlocks[i].rawData);
  }

  if (audioStart < buffer.length) {
    parts.push(buffer.slice(audioStart));
  }

  const newBuffer = Buffer.concat(parts);

  // 安全写入：先备份，写成功后删备份
  const backupPath = filePath + '.gmbak';
  fs.writeFileSync(backupPath, buffer);
  try {
    fs.writeFileSync(filePath, newBuffer);
    const verify = fs.readFileSync(filePath);
    if (verify.length < 4 || !verify.slice(0, 4).equals(FLAC_MAGIC)) {
      throw new Error('写入后验证失败：文件头部不是 fLaC');
    }
    fs.unlinkSync(backupPath);
    return { ok: true };
  } catch (err) {
    try {
      fs.writeFileSync(filePath, buffer);
      fs.unlinkSync(backupPath);
    } catch {}
    return { ok: false, error: err.message };
  }
}

module.exports = { readTags, writeTags, writePicture, parseFlacBlocks, parseVorbisComment };
