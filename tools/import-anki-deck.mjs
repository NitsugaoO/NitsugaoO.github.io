#!/usr/bin/env node
/* ============================================================================
 * 本地一键将 Anki 卡组 (.apkg / .txt / .tsv / .csv / .json / .zip)
 * 转换成博客静态分享卡组并注册到 source/ankicards/decks/index.json
 *
 * 用法（Node >= 24，零外部依赖）：
 *   node tools/import-anki-deck.mjs <文件路径> [选项]
 *
 * 常用选项：
 *   --id <slug>           卡组 ID（URL 参数 ?deck=<id>）
 *   --title <名称>        卡组标题
 *   --subtitle <副标题>   副标题
 *   --author <作者>       默认 WooYun
 *   --desc <简介>         卡片说明
 *   --tags <a,b,c>        标签（逗号分隔）
 *   --policy <sm2|cram>   sm2=长期记忆（默认），cram=考前突击归档
 *   --master-reps <N>     cram 模式下答对几次归档（默认 2）
 *   --copy-apkg           当输入为 .apkg 时，顺带复制原包供访客下载
 * ========================================================================= */

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const BLOG_ROOT = path.resolve(__dirname, '..');
const DECKS_ROOT = path.join(BLOG_ROOT, 'source', 'ankicards', 'decks');
const INDEX_PATH = path.join(DECKS_ROOT, 'index.json');

/* ---------- 轻量 ZIP 读取器（基于 Central Directory，无需外部依赖） ---------- */
function readZipEntries(buf) {
  let eocdOffset = -1;
  const minOffset = Math.max(0, buf.length - 65557);
  for (let i = buf.length - 22; i >= minOffset; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocdOffset = i;
      break;
    }
  }
  if (eocdOffset < 0) throw new Error('无效的 ZIP / .apkg 文件（找不到 EOCD）');

  const totalEntries = buf.readUInt16LE(eocdOffset + 10);
  const cdOffset = buf.readUInt32LE(eocdOffset + 16);
  const entries = Object.create(null);

  let pos = cdOffset;
  for (let n = 0; n < totalEntries; n++) {
    if (buf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('ZIP Central Directory 损坏');
    }
    const method = buf.readUInt16LE(pos + 10);
    const compSize = buf.readUInt32LE(pos + 20);
    const nameLen = buf.readUInt16LE(pos + 28);
    const extraLen = buf.readUInt16LE(pos + 30);
    const commentLen = buf.readUInt16LE(pos + 32);
    const localHeaderOffset = buf.readUInt32LE(pos + 42);
    const name = buf.subarray(pos + 46, pos + 46 + nameLen).toString('utf8');
    pos += 46 + nameLen + extraLen + commentLen;

    if (name.endsWith('/')) continue;
    if (buf.readUInt32LE(localHeaderOffset) !== 0x04034b50) continue;
    const lNameLen = buf.readUInt16LE(localHeaderOffset + 26);
    const lExtraLen = buf.readUInt16LE(localHeaderOffset + 28);
    const dataStart = localHeaderOffset + 30 + lNameLen + lExtraLen;
    const compData = buf.subarray(dataStart, dataStart + compSize);

    let raw;
    if (method === 0) raw = Buffer.from(compData);
    else if (method === 8) raw = zlib.inflateRawSync(compData);
    else if (method === 93 && typeof zlib.zstdDecompressSync === 'function') {
      raw = zlib.zstdDecompressSync(compData);
    } else {
      throw new Error(`不支持的 ZIP 压缩方式 (${method}): ${name}`);
    }
    entries[name] = raw;
  }
  return entries;
}

function isZstd(buf) {
  return buf && buf.length >= 4 &&
    buf[0] === 0x28 && buf[1] === 0xb5 && buf[2] === 0x2f && buf[3] === 0xfd;
}

function maybeZstd(buf) {
  if (!isZstd(buf)) return buf;
  if (typeof zlib.zstdDecompressSync !== 'function') {
    throw new Error('当前 Node 版本不支持 zlib.zstdDecompressSync（需 Node >= 22.15 / 24）');
  }
  return zlib.zstdDecompressSync(buf);
}

/* ---------- Protobuf 解码（Anki 23.10+ anki21b media） ---------- */
function readVarint(buf, pos) {
  let val = 0;
  let shift = 0;
  while (pos < buf.length) {
    const b = buf[pos++];
    val += (b & 0x7f) * (2 ** shift);
    if ((b & 0x80) === 0) return { val, pos };
    shift += 7;
  }
  throw new Error('varint 截断');
}

function skipField(buf, pos, wt) {
  if (wt === 0) return readVarint(buf, pos).pos;
  if (wt === 1) return pos + 8;
  if (wt === 2) {
    const len = readVarint(buf, pos);
    return len.pos + len.val;
  }
  if (wt === 5) return pos + 4;
  throw new Error(`未知 wireType: ${wt}`);
}

function parseMediaEntryName(buf) {
  let pos = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    pos = tag.pos;
    const fn = Math.floor(tag.val / 8);
    const wt = tag.val & 7;
    if (fn === 1 && wt === 2) {
      const len = readVarint(buf, pos);
      return buf.subarray(len.pos, len.pos + len.val).toString('utf8');
    }
    pos = skipField(buf, pos, wt);
  }
  return '';
}

function parseMediaIndex(raw) {
  if (!raw || !raw.length) return {};
  const buf = maybeZstd(raw);
  const trimmed = buf.toString('utf8').trimStart();
  if (trimmed.startsWith('{')) {
    return JSON.parse(trimmed);
  }
  const out = {};
  let pos = 0;
  let idx = 0;
  while (pos < buf.length) {
    const tag = readVarint(buf, pos);
    pos = tag.pos;
    const fn = Math.floor(tag.val / 8);
    const wt = tag.val & 7;
    if (fn === 1 && wt === 2) {
      const len = readVarint(buf, pos);
      const name = parseMediaEntryName(buf.subarray(len.pos, len.pos + len.val));
      if (name) out[String(idx)] = name;
      idx++;
      pos = len.pos + len.val;
    } else {
      pos = skipField(buf, pos, wt);
    }
  }
  return out;
}

/* ---------- 辅助函数 ---------- */
function slugify(str) {
  const s = String(str || '').trim().toLowerCase()
    .replace(/[\s_]+/g, '-')
    .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, '')
    .replace(/-+/g, '-')
    .replace(/^-|-$/g, '');
  return s || ('deck-' + Date.now().toString(36).slice(-4));
}

function extractClozeNums(text) {
  const nums = [];
  const seen = new Set();
  const re = /\{\{c(\d+)::/gi;
  let m;
  while ((m = re.exec(String(text || ''))) !== null) {
    const n = Number(m[1]);
    if (n > 0 && !seen.has(n)) { seen.add(n); nums.push(n); }
  }
  return nums;
}

function pickFields(fieldNames, isCloze) {
  if (!fieldNames || !fieldNames.length) return { front: [0], back: [] };
  if (fieldNames.length === 1) return { front: [0], back: [] };
  if (isCloze) {
    let idx = fieldNames.findIndex(n => /^(text|正文|题目|内容|cloze|front|正面)$/i.test(n.trim()));
    if (idx < 0) idx = 0;
    return { front: [idx], back: fieldNames.map((_, i) => i).filter(i => i !== idx) };
  }
  let frontIdx = fieldNames.findIndex(n => /^(front|question|prompt|word|expression|term|正面|问题|题目|单词|术语)$/i.test(n.trim()));
  if (frontIdx < 0) frontIdx = 0;
  return { front: [frontIdx], back: fieldNames.map((_, i) => i).filter(i => i !== frontIdx) };
}

function joinFields(flds, idxs) {
  return idxs.map(i => String(flds[i] || '').trim()).filter(Boolean).join('\n<hr>\n');
}

function collectUsedMedia(cards, mediaMap) {
  const allText = cards.map(c => `${c.f}\n${c.b}`).join('\n');
  let decoded = allText;
  try { decoded = decodeURIComponent(allText.replace(/\+/g, ' ')); } catch {}
  const lower = decoded.toLowerCase();
  return mediaMap.filter(m => {
    const n = m.name;
    return allText.includes(n) || lower.includes(n.toLowerCase());
  });
}

function parseTemplateConfigProtobuf(buf) {
  if (!buf || !buf.length) return { qfmt: '', afmt: '' };
  let pos = 0;
  let qfmt = '';
  let afmt = '';
  try {
    while (pos < buf.length) {
      const tag = readVarint(buf, pos);
      pos = tag.pos;
      const fn = Math.floor(tag.val / 8);
      const wt = tag.val & 7;
      if (wt === 2) {
        const len = readVarint(buf, pos);
        const slice = buf.subarray(len.pos, len.pos + len.val).toString('utf8');
        if (fn === 1) qfmt = slice;
        else if (fn === 2) afmt = slice;
        pos = len.pos + len.val;
      } else {
        pos = skipField(buf, pos, wt);
      }
    }
  } catch {}
  return { qfmt, afmt };
}

function evalAnkiTemplate(tmplStr, fieldMap, metaVars, frontHtml) {
  let out = String(tmplStr || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');

  const lookupField = (name) => {
    const k = String(name || '').trim();
    if (k === 'Tags') return metaVars?.tags || '';
    if (k === 'Deck') return metaVars?.deck || '';
    if (k === 'Subdeck') return metaVars?.subdeck || '';
    if (k === 'Card') return metaVars?.card || '';
    if (k === 'FrontSide') return frontHtml || '';
    if (k in fieldMap) return String(fieldMap[k] || '');
    const lower = k.toLowerCase();
    const hit = Object.keys(fieldMap).find(fn => fn.toLowerCase() === lower);
    return hit ? String(fieldMap[hit] || '') : '';
  };

  const isTruthyField = (name) => {
    const val = lookupField(name);
    return String(val || '').replace(/<[^>]+>/g, '').trim().length > 0
      || /<(img|audio|video|svg)\b|\[sound:/i.test(String(val || ''));
  };

  for (let pass = 0; pass < 10; pass++) {
    const next = out.replace(/\{\{([#^])([^{}]+?)\}\}([\s\S]*?)\{\{\/\2\}\}/g, (_, op, name, inner) => {
      const ok = isTruthyField(name);
      return op === '#' ? (ok ? inner : '') : (ok ? '' : inner);
    });
    if (next === out) break;
    out = next;
  }

  out = out.replace(/\{\{FrontSide\}\}/gi, frontHtml || '');
  out = out.replace(/\{\{([^#/^}]+?)\}\}/g, (_, expr) => {
    const raw = String(expr || '').trim();
    const colonIdx = raw.indexOf(':');
    if (colonIdx > 0) {
      const filter = raw.slice(0, colonIdx).trim().toLowerCase();
      const fName = raw.slice(colonIdx + 1).trim();
      const val = lookupField(fName);
      if (filter === 'hint') {
        if (!String(val || '').trim()) return '';
        return `<div class="anki-hint-wrap"><button type="button" class="anki-hint-btn" data-hint-btn>💡 显示 ${fName}</button><div class="anki-hint-box" hidden>${val}</div></div>`;
      }
      if (filter === 'text') return val.replace(/<[^>]+>/g, '');
      if (['type', 'cloze', 'furigana', 'kana', 'kanji'].includes(filter)) return val;
      return lookupField(raw.split(':').pop().trim());
    }
    return lookupField(raw);
  });

  return out.trim();
}

function postProcessAnkiHtml(rawHtml) {
  let out = String(rawHtml || '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<script[\s\S]*?<\/script>/gi, '');

  // .flag-badge[data-flag="..."] 自动补颜色类
  out = out.replace(/<([a-z]+)\b([^>]*\bclass="[^"]*\bflag-badge\b[^"]*"[^>]*)>/gi, (m, tag, attrs) => {
    const fMatch = attrs.match(/\bdata-flag="([^"]*)"/i);
    if (!fMatch) return m;
    const fVal = fMatch[1].trim();
    const clsAdd = (fVal === '红' || fVal === '红旗') ? 'flag-red' : (fVal === '蓝' || fVal === '蓝旗') ? 'flag-blue' : 'flag-extra';
    return `<${tag}${attrs.replace(/\bclass="([^"]*)"/i, (_, c) => `class="${c} ${clsAdd}"`)}>`;
  });

  // 提示按钮与隐藏框：清除内联 onclick 与 style="display:none"，改用 hidden + data-hint-btn
  out = out.replace(/<button\b([^>]*\bclass="[^"]*\bhint-btn\b[^"]*"[^>]*)>/gi, (_, attrs) => {
    const clean = attrs.replace(/\s+onclick="[^"]*"/gi, '').replace(/\s+type="[^"]*"/gi, '');
    return `<button type="button" data-hint-btn${clean}>`;
  });
  out = out.replace(/<div\b([^>]*\bclass="[^"]*\bhint-box\b[^"]*"[^>]*)>/gi, (_, attrs) => {
    const isHidden = /style="[^"]*display\s*:\s*none/i.test(attrs);
    const clean = attrs
      .replace(/\s+onclick="[^"]*"/gi, '')
      .replace(/\s+style="[^"]*"/gi, '')
      .replace(/\s+id="[^"]*"/gi, '');
    return `<div${clean}${isHidden ? ' hidden' : ''}>`;
  });

  // 释义框：按全角分号拆行 + 词性标签
  out = out.replace(/<div\b([^>]*id="meaning-box"[^>]*)>([\s\S]*?)<\/div>/i, (_, attrs, inner) => {
    const cleanAttrs = attrs.replace(/\s+id="meaning-box"/i, '');
    const raw = inner.trim();
    if (!raw) return `<div${cleanAttrs}></div>`;
    const parts = raw.includes('；') ? raw.split('；').map(s => s.trim()).filter(Boolean) : [raw];
    const lines = parts.map(line =>
      `<div class="meaning-line">${line.replace(/^([a-zA-Z]+(?:\/[a-zA-Z]+)*\.)\s*/, '<span class="pos-tag">$1</span> ')}</div>`
    ).join('');
    return `<div${cleanAttrs}>${lines}</div>`;
  });

  // 例句配对框：按 <br> 拆分中英文例句
  out = out.replace(/<div\b([^>]*id="example-pairs"[^>]*)>\s*<div class="ex-en">([\s\S]*?)<\/div>\s*<div class="ex-zh">([\s\S]*?)<\/div>\s*<\/div>/i,
    (_, attrs, enHtml, zhHtml) => {
      const cleanAttrs = attrs.replace(/\s+id="example-pairs"/i, '');
      const enParts = enHtml.split(/<br\s*\/?>/i).map(s => s.trim()).filter(Boolean);
      const zhParts = zhHtml.split(/<br\s*\/?>/i).map(s => s.trim()).filter(Boolean);
      if (enParts.length > 1 && enParts.length === zhParts.length) {
        const paired = enParts.map((en, i) => `<div class="ex-item"><div class="ex-en">${en}</div><div class="ex-zh">${zhParts[i]}</div></div>`).join('');
        return `<div${cleanAttrs}>${paired}</div>`;
      }
      return `<div${cleanAttrs}><div class="ex-en">${enHtml}</div><div class="ex-zh">${zhHtml}</div></div>`;
    }
  );

  return out.trim();
}

/* ---------- 解析 .apkg ---------- */
function convertApkg(filePath, opts = {}) {
  const entries = readZipEntries(fs.readFileSync(filePath));
  const dbName = ['collection.anki21b', 'collection.anki21', 'collection.anki2'].find(k => !!entries[k])
    || Object.keys(entries).find(k => /\.anki2\w*$/i.test(k));
  if (!dbName) throw new Error('压缩包中找不到 Anki 数据库');

  const dbBytes = maybeZstd(entries[dbName]);
  const tmpDb = path.join(os.tmpdir(), `ankicards-${process.pid}-${Date.now()}.sqlite`);
  fs.writeFileSync(tmpDb, dbBytes);

  const modelMap = {};
  const deckMap = {};
  const notesMap = {};
  let rawCards = [];

  try {
    const db = new DatabaseSync(tmpDb, { open: true, readOnly: true });
    try {
      const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table'").all().map(r => r.name);
      const isModern = tables.includes('notetypes') && tables.includes('fields');

      if (isModern) {
        const nts = db.prepare('SELECT id, name FROM notetypes').all();
        const flds = db.prepare('SELECT ntid, ord, name FROM fields ORDER BY ntid, ord').all();
        const tmpls = tables.includes('templates')
          ? db.prepare('SELECT ntid, ord, name, config FROM templates ORDER BY ntid, ord').all()
          : [];
        const dks = db.prepare('SELECT id, name FROM decks').all();

        for (const d of dks) deckMap[String(d.id)] = String(d.name || 'Default').replace(/\x1f/g, '::');
        const fieldsByNt = {};
        for (const f of flds) {
          const k = String(f.ntid);
          (fieldsByNt[k] ||= []).push(String(f.name || '字段'));
        }
        const tmplsByNt = {};
        const clozeNt = {};
        for (const t of tmpls) {
          const k = String(t.ntid);
          const parsed = parseTemplateConfigProtobuf(t.config);
          (tmplsByNt[k] ||= []).push({ ord: Number(t.ord) || 0, name: String(t.name || 'Card'), qfmt: parsed.qfmt, afmt: parsed.afmt });
          if (/\{\{cloze:/i.test(parsed.qfmt)) clozeNt[k] = true;
        }
        for (const nt of nts) {
          const id = String(nt.id);
          modelMap[id] = {
            id,
            name: String(nt.name || `模板 ${id}`),
            isCloze: !!clozeNt[id] || /cloze|填空|挖空/i.test(String(nt.name || '')),
            fields: fieldsByNt[id] || ['Front', 'Back'],
            tmpls: tmplsByNt[id] || []
          };
        }
      } else {
        const col = db.prepare('SELECT models, decks FROM col LIMIT 1').get();
        const models = JSON.parse(col.models || '{}');
        const decks = JSON.parse(col.decks || '{}');
        for (const [did, d] of Object.entries(decks)) deckMap[did] = String(d.name || 'Default');
        for (const [mid, m] of Object.entries(models)) {
          const fNames = (m.flds || []).slice().sort((a, b) => (a.ord || 0) - (b.ord || 0)).map(f => String(f.name || '字段'));
          const hasCloze = (m.tmpls || []).some(t => /\{\{cloze:/i.test(String(t?.qfmt || '')));
          modelMap[mid] = {
            id: mid,
            name: String(m.name || `模板 ${mid}`),
            isCloze: Number(m.type) === 1 || hasCloze,
            fields: fNames,
            tmpls: (m.tmpls || []).map((t, idx) => ({
              ord: t.ord != null ? Number(t.ord) : idx,
              name: String(t.name || `Card ${idx + 1}`),
              qfmt: String(t.qfmt || ''),
              afmt: String(t.afmt || '')
            }))
          };
        }
      }

      for (const n of db.prepare('SELECT id, mid, tags, flds FROM notes').all()) {
        const mid = String(n.mid);
        const parts = String(n.flds || '').split('\x1f');
        if (modelMap[mid] && !modelMap[mid].isCloze && parts.some(p => /\{\{c\d+::/i.test(p))) {
          modelMap[mid].isCloze = true;
        }
        notesMap[String(n.id)] = {
          id: String(n.id),
          mid,
          tags: String(n.tags || '').trim().split(/\s+/).filter(Boolean),
          flds: parts
        };
      }
      rawCards = db.prepare('SELECT id, nid, did, ord FROM cards ORDER BY did, id').all();
    } finally {
      db.close();
    }
  } finally {
    fs.rmSync(tmpDb, { force: true });
  }

  const mediaIdx = entries.media ? parseMediaIndex(entries.media) : {};
  const mediaFiles = [];
  for (const [k, realName] of Object.entries(mediaIdx)) {
    if (!realName || !entries[k]) continue;
    mediaFiles.push({ name: realName, data: maybeZstd(entries[k]) });
  }

  const groups = {};
  const cats = {};
  const outCards = [];
  const seen = new Set();

  const sourceList = rawCards.length
    ? rawCards
    : Object.keys(notesMap).map(nid => ({ id: nid, nid, did: 'Default', ord: 0 }));

  for (const c of sourceList) {
    const note = notesMap[String(c.nid)];
    if (!note) continue;
    const nt = modelMap[note.mid] || { id: note.mid, name: '默认', isCloze: false, fields: ['Front', 'Back'], tmpls: [] };
    const dName = deckMap[String(c.did)] || '';

    let fRaw = '';
    let bRaw = '';
    const canTmpl = !opts.noTemplate && !nt.isCloze && Array.isArray(nt.tmpls) && nt.tmpls.some(t => t.qfmt && /\{\{[^}]+\}\}/.test(t.qfmt));
    if (canTmpl) {
      const tmpl = nt.tmpls.find(t => Number(t.ord) === Number(c.ord || 0)) || nt.tmpls[0];
      const fieldMap = {};
      (nt.fields || []).forEach((fn, idx) => { fieldMap[fn] = note.flds[idx] ?? ''; });
      const metaVars = { tags: note.tags.join(' '), deck: dName, subdeck: dName.split('::').pop() || '', card: tmpl.name || 'Card' };
      const rawFront = evalAnkiTemplate(tmpl.qfmt, fieldMap, metaVars, '');
      const rawBack = tmpl.afmt ? evalAnkiTemplate(tmpl.afmt, fieldMap, metaVars, rawFront) : '';
      fRaw = postProcessAnkiHtml(rawFront);
      bRaw = postProcessAnkiHtml(rawBack);
    } else {
      const mapCfg = pickFields(nt.fields, nt.isCloze);
      fRaw = joinFields(note.flds, mapCfg.front);
      bRaw = joinFields(note.flds, mapCfg.back);
    }
    if (!fRaw && !bRaw) continue;

    let groupKey = '';
    if (opts.groupField) {
      const fi = (nt.fields || []).indexOf(opts.groupField);
      if (fi >= 0 && note.flds[fi]) {
        groupKey = String(note.flds[fi]).replace(/<[^>]+>/g, '').trim();
      }
    } else if (dName && dName !== 'Default' && dName !== '默认') {
      const segs = dName.split('::');
      if (segs.length > 1) groupKey = segs.slice(1).join(' / ');
    }
    if (groupKey) groups[groupKey] = groupKey;

    const catKey = note.tags[0] || '';
    if (catKey) cats[catKey] = catKey;

    const clozeNums = nt.isCloze ? extractClozeNums(`${fRaw}\n${bRaw}`) : [];
    if (nt.isCloze && clozeNums.length) {
      const target = (c.ord != null && clozeNums.includes(Number(c.ord) + 1)) ? Number(c.ord) + 1 : null;
      for (const cn of (target ? [target] : clozeNums)) {
        const cid = `n${note.id}-c${cn}`;
        if (seen.has(cid)) continue;
        seen.add(cid);
        outCards.push({ i: cid, g: groupKey, c: catKey, f: fRaw, b: bRaw, cloze: cn, tags: note.tags.slice(0, 6), fmt: 'html' });
      }
    } else {
      const dedup = `${note.id}::${fRaw}::${bRaw}`;
      if (seen.has(dedup)) continue;
      seen.add(dedup);
      outCards.push({ i: `c${c.id}`, g: groupKey, c: catKey, f: fRaw, b: bRaw, cloze: 0, tags: note.tags.slice(0, 6), fmt: 'html' });
    }
  }

  const usedDids = [...new Set(rawCards.map(c => deckMap[String(c.did)]).filter(Boolean))];
  const baseName = path.basename(filePath, path.extname(filePath));
  let title = baseName;
  if (usedDids.length === 1 && usedDids[0] !== 'Default' && usedDids[0] !== '默认') {
    title = usedDids[0];
  }

  const usedMedia = collectUsedMedia(outCards, mediaFiles);
  return { title, groups, cats, cards: outCards, mediaFiles: usedMedia };
}

/* ---------- 解析 .txt / .json / .zip ---------- */
function convertJsonOrZip(filePath) {
  if (filePath.toLowerCase().endsWith('.zip')) {
    const entries = readZipEntries(fs.readFileSync(filePath));
    const jsonKey = Object.keys(entries).find(k => /(^|\/)deck\.json$/i.test(k))
      || Object.keys(entries).find(k => /\.json$/i.test(k));
    if (!jsonKey) throw new Error('ZIP 中找不到 deck.json');
    const deck = JSON.parse(entries[jsonKey].toString('utf8'));
    const prefix = jsonKey.replace(/[^/]*$/, '') + 'media/';
    const mediaFiles = [];
    for (const [k, data] of Object.entries(entries)) {
      if (k === jsonKey || k.endsWith('/')) continue;
      const name = k.startsWith(prefix) ? k.slice(prefix.length) : path.basename(k);
      if (!name || /\.json$/i.test(name)) continue;
      mediaFiles.push({ name, data });
    }
    return {
      title: deck.title || path.basename(filePath, '.zip'),
      groups: deck.groups || {},
      cats: deck.cats || {},
      cards: deck.cards || [],
      mediaFiles,
      existingMeta: deck
    };
  }
  const deck = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  const cards = Array.isArray(deck) ? deck : (deck.cards || []);
  return {
    title: (!Array.isArray(deck) && deck.title) || path.basename(filePath, '.json'),
    groups: (!Array.isArray(deck) && deck.groups) || {},
    cats: (!Array.isArray(deck) && deck.cats) || {},
    cards,
    mediaFiles: [],
    existingMeta: Array.isArray(deck) ? {} : deck
  };
}

function convertText(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  const lines = raw.split(/\r?\n/);
  let sep = '';
  let tagsCol = -1;
  let deckCol = -1;
  const body = [];
  for (const line of lines) {
    if (!body.length && /^#(separator|html|notetype|deck|tags|guid|columns)/i.test(line)) {
      const mSep = line.match(/^#separator:(.+)$/i);
      if (mSep) {
        const v = mSep[1].trim().toLowerCase();
        sep = v === 'tab' ? '\t' : v === 'comma' ? ',' : v === 'semicolon' ? ';' : v === 'pipe' ? '|' : v[0];
      }
      const mTags = line.match(/^#tags column:(\d+)/i);
      if (mTags) tagsCol = Number(mTags[1]) - 1;
      const mDeck = line.match(/^#deck column:(\d+)/i);
      if (mDeck) deckCol = Number(mDeck[1]) - 1;
      continue;
    }
    body.push(line);
  }
  const text = body.join('\n');
  if (!sep) sep = text.includes('\t') ? '\t' : (text.includes(';') ? ';' : ',');
  const rows = text.split('\n').filter(l => l.trim()).map(l => l.split(sep));
  const groups = {};
  const cats = {};
  const cards = rows.map((cols, idx) => {
    const f = cols[0] || '';
    const b = cols.filter((_, i) => i > 0 && i !== tagsCol && i !== deckCol).join('\n<hr>\n');
    const g = deckCol >= 0 ? (cols[deckCol] || '') : '';
    const tags = tagsCol >= 0 ? String(cols[tagsCol] || '').trim().split(/\s+/).filter(Boolean) : [];
    const c = tags[0] || '';
    if (g) groups[g] = g;
    if (c) cats[c] = c;
    const nums = extractClozeNums(`${f}\n${b}`);
    return { i: `row${idx + 1}`, g, c, f, b, cloze: nums[0] || 0, tags, fmt: 'html' };
  });
  return { title: path.basename(filePath, path.extname(filePath)), groups, cats, cards, mediaFiles: [] };
}

/* ---------- CLI 主流程 ---------- */
function parseArgs(argv) {
  const args = { file: '', tags: [], copyApkg: false, policy: '', masterReps: 2, noTemplate: false };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--id') args.id = argv[++i];
    else if (a === '--title') args.title = argv[++i];
    else if (a === '--subtitle') args.subtitle = argv[++i];
    else if (a === '--author') args.author = argv[++i];
    else if (a === '--desc') args.desc = argv[++i];
    else if (a === '--tags') args.tags = String(argv[++i] || '').split(',').map(s => s.trim()).filter(Boolean);
    else if (a === '--policy') args.policy = argv[++i];
    else if (a === '--master-reps') args.masterReps = Number(argv[++i]) || 2;
    else if (a === '--group-field') args.groupField = argv[++i];
    else if (a === '--group-label') args.groupLabel = argv[++i];
    else if (a === '--cat-label') args.catLabel = argv[++i];
    else if (a === '--no-template') args.noTemplate = true;
    else if (a === '--copy-apkg') args.copyApkg = true;
    else if (!a.startsWith('-') && !args.file) args.file = a;
  }
  return args;
}

function main() {
  const opts = parseArgs(process.argv.slice(2));
  if (!opts.file) {
    console.log('用法: node tools/import-anki-deck.mjs <卡组文件.apkg|.txt|.json|.zip> [--id slug] [--title 标题] [--author 作者] [--group-field 字段] [--policy sm2|cram] [--copy-apkg]');
    process.exit(1);
  }

  const inputPath = path.resolve(opts.file);
  if (!fs.existsSync(inputPath)) {
    console.error('找不到文件:', inputPath);
    process.exit(1);
  }

  const ext = path.extname(inputPath).toLowerCase();
  let res;
  if (ext === '.apkg') res = convertApkg(inputPath, opts);
  else if (ext === '.json' || ext === '.zip') res = convertJsonOrZip(inputPath);
  else res = convertText(inputPath);

  if (!res.cards.length) {
    console.error('未提取到任何卡片。');
    process.exit(1);
  }

  const em = res.existingMeta || {};
  const id = (opts.id || em.id || slugify(opts.title || res.title)).trim();
  const title = (opts.title || res.title || id).trim();
  const studyMode = opts.policy || em.studyMode || 'sm2';
  const masterReps = opts.masterReps || em.masterReps || 2;
  const hasCloze = res.cards.some(c => /\[\[[^\]]+\]\]|\{\{c\d+::/i.test(`${c.f}${c.b}`));
  const today = new Date().toISOString().slice(0, 10);

  const deckDir = path.join(DECKS_ROOT, id);
  fs.mkdirSync(deckDir, { recursive: true });

  if (res.mediaFiles.length) {
    const mediaDir = path.join(deckDir, 'media');
    fs.mkdirSync(mediaDir, { recursive: true });
    for (const m of res.mediaFiles) {
      const safeName = m.name.replace(/^[/\\]+/, '');
      const dest = path.join(mediaDir, safeName);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.writeFileSync(dest, m.data);
    }
  }

  let apkgRel = '';
  if (opts.copyApkg && ext === '.apkg') {
    const apkgName = `${id}.apkg`;
    fs.copyFileSync(inputPath, path.join(deckDir, apkgName));
    apkgRel = `decks/${id}/${apkgName}`;
  }

  const deckJson = {
    schema: 'ankicards-deck-v1',
    id,
    title,
    subtitle: opts.subtitle || em.subtitle || `共 ${res.cards.length} 张卡片`,
    description: opts.desc || em.description || `${title}（共 ${res.cards.length} 张记忆卡）`,
    author: opts.author || em.author || 'WooYun',
    tags: opts.tags.length ? opts.tags : (em.tags || []),
    updatedAt: today,
    defaultMode: em.defaultMode || (hasCloze ? 'cloze' : 'qa'),
    studyMode,
    masterReps,
    ...(opts.groupLabel ? { groupLabel: opts.groupLabel } : {}),
    ...(opts.catLabel ? { catLabel: opts.catLabel } : {}),
    groups: res.groups,
    cats: res.cats,
    cards: res.cards
  };

  fs.writeFileSync(path.join(deckDir, 'deck.json'), JSON.stringify(deckJson, null, 2), 'utf8');

  let indexObj = { version: 1, decks: [] };
  if (fs.existsSync(INDEX_PATH)) {
    indexObj = JSON.parse(fs.readFileSync(INDEX_PATH, 'utf8'));
  }
  const entry = {
    id,
    title: deckJson.title,
    subtitle: deckJson.subtitle,
    description: deckJson.description,
    author: deckJson.author,
    tags: deckJson.tags,
    count: deckJson.cards.length,
    updatedAt: today,
    file: `decks/${id}/deck.json`,
    ...(apkgRel ? { apkg: apkgRel } : {}),
    defaultMode: deckJson.defaultMode,
    studyMode,
    masterReps
  };

  const idxPos = indexObj.decks.findIndex(d => d.id === id);
  if (idxPos >= 0) indexObj.decks[idxPos] = entry;
  else indexObj.decks.push(entry);

  fs.writeFileSync(INDEX_PATH, JSON.stringify(indexObj, null, 2), 'utf8');

  console.log(`✅ 已生成卡组「${title}」（id: ${id}）`);
  console.log(`   - 卡片数: ${deckJson.cards.length}，媒体文件: ${res.mediaFiles.length}`);
  console.log(`   - 输出目录: source/ankicards/decks/${id}/`);
  console.log(`   - 分享直链: /ankicards/?deck=${id}`);
}

main();
