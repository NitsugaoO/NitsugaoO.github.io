#!/usr/bin/env node
/* ============================================================================
 * 将本站 ankicards-deck-v1 JSON 卡组反导出为标准 Anki (.apkg) 压缩包
 * （带 Everforest Hard 亮/暗双主题模板 CSS）
 *
 * 用法：
 *   node tools/export-anki-apkg.mjs <deck.json> [--out <输出路径.apkg>]
 * ========================================================================= */

import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { DatabaseSync } from 'node:sqlite';

function escHtml(s) {
  return String(s == null ? '' : s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function randomGuid() {
  const chars = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789!#$%&()*+,-./:;<=>?@[]^_`{|}~';
  let out = '';
  for (let i = 0; i < 10; i++) out += chars[crypto.randomInt(chars.length)];
  return out;
}

function fieldChecksum(s) {
  const hex = crypto.createHash('sha1').update(String(s || ''), 'utf8').digest('hex');
  return parseInt(hex.slice(0, 8), 16);
}

function makeZip(fileMap) {
  const locals = [];
  const centrals = [];
  let offset = 0;
  const crcTable = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
    crcTable[i] = c >>> 0;
  }
  const crc32 = (buf) => {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  for (const [name, rawBuf] of Object.entries(fileMap)) {
    const raw = Buffer.isBuffer(rawBuf) ? rawBuf : Buffer.from(rawBuf);
    const nameBuf = Buffer.from(name, 'utf8');
    const data = zlib.deflateRawSync(raw);
    const crc = crc32(raw);

    const lh = Buffer.alloc(30 + nameBuf.length);
    lh.writeUInt32LE(0x04034b50, 0);
    lh.writeUInt16LE(20, 4);
    lh.writeUInt16LE(0x0800, 6);
    lh.writeUInt16LE(8, 8);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(data.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(nameBuf.length, 26);
    nameBuf.copy(lh, 30);
    locals.push(lh, data);

    const ch = Buffer.alloc(46 + nameBuf.length);
    ch.writeUInt32LE(0x02014b50, 0);
    ch.writeUInt16LE(20, 4);
    ch.writeUInt16LE(20, 6);
    ch.writeUInt16LE(0x0800, 8);
    ch.writeUInt16LE(8, 10);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(data.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(nameBuf.length, 28);
    ch.writeUInt32LE(offset, 42);
    nameBuf.copy(ch, 46);
    centrals.push(ch);
    offset += lh.length + data.length;
  }
  const cdBuf = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06054b50, 0);
  eocd.writeUInt16LE(centrals.length, 8);
  eocd.writeUInt16LE(centrals.length, 10);
  eocd.writeUInt32LE(cdBuf.length, 12);
  eocd.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cdBuf, eocd]);
}

function formatTextSide(raw, mode) {
  const s = String(raw || '');
  const lines = s.split('\n');
  return lines.map(line => {
    const segs = line.split(/(\[\[[^\]]*\]\])/g);
    return segs.map(seg => {
      if (!seg) return '';
      if (seg.startsWith('[[') && seg.endsWith(']]')) {
        const inner = escHtml(seg.slice(2, -2));
        if (mode === 'blank') return `<span class="blank-chip">……</span>`;
        return `<b class="key-hl">${inner}</b>`;
      }
      return escHtml(seg);
    }).join('');
  }).join('<br>');
}

const EVERFOREST_CSS = `/* Everforest Hard (Light + NightMode) */
.card {
  font-family: "JetBrains Maple Mono", -apple-system, BlinkMacSystemFont, "Segoe UI", "PingFang SC", "Microsoft YaHei", sans-serif;
  font-size: 16px;
  line-height: 1.7;
  color: #5c6a72;
  background-color: #fdf6e3;
  margin: 0;
  padding: 16px 14px;
  text-align: left;
}
.card-shell { max-width: 660px; margin: 0 auto; }
.top-meta {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}
.pill-group { display: flex; gap: 6px; flex-wrap: wrap; align-items: center; }
.pill {
  font-size: 12.5px;
  font-weight: 600;
  padding: 2px 10px;
  border-radius: 999px;
  border: 1px solid #e0d9bd;
  background: #f4f0d9;
  color: #708089;
}
.pill.deck {
  color: #3a94c5;
  background: rgba(58, 148, 197, 0.12);
  border-color: rgba(58, 148, 197, 0.35);
}
.seq {
  font-size: 12px;
  color: #829181;
}
.panel-box {
  background: #fffdf4;
  border: 1px solid #e0d9bd;
  border-radius: 14px;
  padding: 16px 18px;
  margin-bottom: 12px;
}
.question {
  font-size: 19px;
  font-weight: 700;
  line-height: 1.6;
  color: #4c585f;
}
.answer {
  font-size: 16px;
  line-height: 1.82;
  color: #5c6a72;
}
.section-label {
  font-size: 12px;
  font-weight: 700;
  letter-spacing: 0.7px;
  color: #829181;
  margin-bottom: 8px;
}
.key-hl {
  color: #8da101;
  background: rgba(141, 161, 1, 0.14);
  border-radius: 5px;
  padding: 0 5px;
  font-weight: 700;
}
.blank-chip {
  display: inline-block;
  color: #3a94c5;
  background: rgba(58, 148, 197, 0.12);
  border: 1px dashed rgba(58, 148, 197, 0.5);
  border-radius: 5px;
  padding: 0 8px;
  font-size: 14px;
}
.hint-wrap { text-align: center; margin-top: 8px; }
.hint-btn {
  appearance: none;
  border: 1px solid #e0d9bd;
  background: #f4f0d9;
  color: #5c6a72;
  font-size: 14px;
  font-weight: 600;
  padding: 8px 16px;
  border-radius: 999px;
  cursor: pointer;
}
.hint-box {
  margin-top: 10px;
  text-align: left;
  background: #fffdf4;
  border: 1px solid #e0d9bd;
  border-left: 4px solid #8da101;
  border-radius: 12px;
  padding: 12px 14px;
  font-size: 15.5px;
  line-height: 1.75;
}

.nightMode, .nightMode .card, .night_mode, .night_mode .card {
  background-color: #272e33 !important;
  color: #d3c6aa !important;
}
.nightMode .panel-box, .nightMode .hint-box,
.night_mode .panel-box, .night_mode .hint-box {
  background-color: #2e383c !important;
  border-color: #414b50 !important;
}
.nightMode .hint-box, .night_mode .hint-box { border-left-color: #a7c080 !important; }
.nightMode .question, .nightMode .answer,
.night_mode .question, .night_mode .answer { color: #d3c6aa !important; }
.nightMode .pill, .night_mode .pill {
  background-color: #374145 !important;
  border-color: #414b50 !important;
  color: #9da9a0 !important;
}
.nightMode .pill.deck, .night_mode .pill.deck {
  color: #7fbbb3 !important;
  background-color: rgba(127, 187, 179, 0.16) !important;
  border-color: rgba(127, 187, 179, 0.4) !important;
}
.nightMode .seq, .nightMode .section-label,
.night_mode .seq, .night_mode .section-label { color: #9da9a0 !important; }
.nightMode .key-hl, .night_mode .key-hl {
  color: #a7c080 !important;
  background-color: rgba(167, 192, 128, 0.16) !important;
}
.nightMode .blank-chip, .night_mode .blank-chip {
  color: #7fbbb3 !important;
  background-color: rgba(127, 187, 179, 0.15) !important;
  border-color: rgba(127, 187, 179, 0.45) !important;
}
.nightMode .hint-btn, .night_mode .hint-btn {
  background-color: #374145 !important;
  border-color: #414b50 !important;
  color: #d3c6aa !important;
}`;

const QFMT = `<div class="card-shell">
  <div class="top-meta">
    <div class="pill-group">
      {{#讲次}}<span class="pill deck">{{讲次}}</span>{{/讲次}}
      {{#类型}}<span class="pill">{{类型}}</span>{{/类型}}
    </div>
    <span class="seq">#{{编号}}</span>
  </div>
  <div class="panel-box">
    <div class="question">{{问题}}</div>
  </div>
  {{#挖空提示}}
  <div class="hint-wrap">
    <button type="button" class="hint-btn" onclick="event.stopPropagation(); var b=document.getElementById('anki-cloze-hint'); var show=b.style.display!=='block'; b.style.display=show?'block':'none'; this.textContent=show?'🙈 收起挖空提示':'💡 显示挖空提示';">💡 显示挖空提示</button>
    <div id="anki-cloze-hint" class="hint-box" style="display:none;" onclick="event.stopPropagation();">{{挖空提示}}</div>
  </div>
  {{/挖空提示}}
</div>`;

const AFMT = `<div class="card-shell">
  <div class="top-meta">
    <div class="pill-group">
      {{#讲次}}<span class="pill deck">{{讲次}}</span>{{/讲次}}
      {{#类型}}<span class="pill">{{类型}}</span>{{/类型}}
    </div>
    <span class="seq">#{{编号}}</span>
  </div>
  <div class="panel-box">
    <div class="question">{{问题}}</div>
  </div>
  <div class="panel-box">
    <div class="section-label">答案</div>
    <div class="answer">{{答案}}</div>
  </div>
</div>`;

function main() {
  const args = process.argv.slice(2);
  let inputFile = '';
  let outFile = '';
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--out') outFile = args[++i];
    else if (!args[i].startsWith('-') && !inputFile) inputFile = args[i];
  }
  if (!inputFile) {
    console.error('用法: node tools/export-anki-apkg.mjs <deck.json> [--out output.apkg]');
    process.exit(1);
  }

  const deck = JSON.parse(fs.readFileSync(path.resolve(inputFile), 'utf8'));
  const cards = deck.cards || [];
  if (!cards.length) throw new Error('cards 为空');

  if (!outFile) {
    outFile = path.join(path.dirname(path.resolve(inputFile)), `${deck.id || 'deck'}.apkg`);
  }

  const nowSec = Math.floor(Date.now() / 1000);
  const nowMs = Date.now();
  const modelId = 1892340100 + Math.floor(Math.random() * 10000);
  const deckId = 2089120100 + Math.floor(Math.random() * 10000);

  const flds = ['编号', '讲次', '类型', '问题', '答案', '挖空提示'].map((name, ord) => ({
    name, ord, font: 'Arial', media: [], rtl: false, size: 20, sticky: false
  }));

  const models = {
    [String(modelId)]: {
      id: modelId,
      name: `${deck.title || deck.id} · Everforest`,
      type: 0,
      did: deckId,
      flds,
      sortf: 0,
      tags: [],
      tmpls: [{
        name: '记忆卡',
        ord: 0,
        qfmt: QFMT,
        afmt: AFMT,
        bqfmt: '',
        bafmt: '',
        did: null
      }],
      css: EVERFOREST_CSS,
      latexPre: '',
      latexPost: '',
      latexsvg: false,
      mod: nowSec,
      req: [[0, 'any', [3]]]
    }
  };

  const decks = {
    '1': { id: 1, name: 'Default', collapsed: false, conf: 1, desc: '', dyn: 0, extendNew: 10, extendRev: 50, lrnToday: [0, 0], mod: nowSec, newToday: [0, 0], revToday: [0, 0], timeToday: [0, 0], usn: 0 },
    [String(deckId)]: { id: deckId, name: deck.title || deck.id, collapsed: false, conf: 1, desc: deck.description || '', dyn: 0, extendNew: 10, extendRev: 50, lrnToday: [0, 0], mod: nowSec, newToday: [0, 0], revToday: [0, 0], timeToday: [0, 0], usn: -1 }
  };

  const dconf = {
    '1': {
      id: 1, name: 'Default', autoplay: true, maxTaken: 60, mod: 0, replayq: true, timer: 0, usn: 0,
      new: { bury: true, delays: [1, 10], initialFactor: 2500, ints: [1, 4, 7], order: 1, perDay: 20, separate: true },
      rev: { bury: true, ease4: 1.3, fuzz: 0.05, ivlFct: 1, maxIvl: 36500, minSpace: 1, perDay: 100 },
      lapse: { delays: [10], leechAction: 0, leechFails: 8, minInt: 1, mult: 0 }
    }
  };

  const tmpDb = path.join(os.tmpdir(), `export-apkg-${process.pid}-${Date.now()}.sqlite`);
  const db = new DatabaseSync(tmpDb);

  db.exec(`
    CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null, scm integer not null, ver integer not null, dty integer not null, usn integer not null, ls integer not null, conf text not null, models text not null, decks text not null, dconf text not null, tags text not null);
    CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null, mod integer not null, usn integer not null, tags text not null, flds text not null, sfld integer not null, csum integer not null, flags integer not null, data text not null);
    CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null, ord integer not null, mod integer not null, usn integer not null, type integer not null, queue integer not null, due integer not null, ivl integer not null, factor integer not null, reps integer not null, lapses integer not null, left integer not null, odue integer not null, odid integer not null, flags integer not null, data text not null);
    CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null, ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null, time integer not null, type integer not null);
    CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
  `);

  db.prepare('INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, ?)')
    .run(nowSec, nowMs, nowMs, JSON.stringify({ activeDecks: [deckId], curDeck: deckId, curModel: String(modelId) }), JSON.stringify(models), JSON.stringify(decks), JSON.stringify(dconf), '{}');

  const insNote = db.prepare('INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, ?)');
  const insCard = db.prepare('INSERT INTO cards VALUES (?, ?, ?, 0, ?, -1, 0, 0, ?, 0, 0, 0, 0, 0, 0, 0, 0, ?)');

  let nidBase = nowMs * 10;
  let cidBase = nowMs * 10 + 1;

  cards.forEach((c, idx) => {
    const nid = nidBase + idx * 2;
    const cid = cidBase + idx * 2;
    const gLabel = (deck.groups && c.g && deck.groups[c.g]) || c.g || '';
    const cLabel = (deck.cats && c.c && deck.cats[c.c]) || c.c || '';
    const isText = !c.fmt || c.fmt === 'text';

    const qHtml = isText ? formatTextSide(c.f, 'highlight') : String(c.f || '');
    const aHtml = isText ? formatTextSide(c.b, 'highlight') : String(c.b || '');
    const hasBlanks = /\[\[[^\]]+\]\]/.test(String(c.b || ''));
    const hintHtml = (isText && hasBlanks) ? formatTextSide(c.b, 'blank') : '';

    const noteTags = [];
    if (gLabel) noteTags.push(gLabel.replace(/\s+/g, '_'));
    if (cLabel) noteTags.push(cLabel.replace(/\s+/g, '_'));
    (c.tags || []).forEach(t => { if (t) noteTags.push(String(t).replace(/\s+/g, '_')); });

    const fldsStr = [c.i || String(idx + 1), gLabel, cLabel, qHtml, aHtml, hintHtml].join('\x1f');
    insNote.run(nid, randomGuid(), modelId, nowSec, noteTags.length ? ` ${noteTags.join(' ')} ` : '', fldsStr, c.f || '', fieldChecksum(c.f || ''), '');
    insCard.run(cid, nid, deckId, nowSec, idx + 1, '');
  });

  db.close();
  const dbBytes = fs.readFileSync(tmpDb);
  fs.rmSync(tmpDb, { force: true });

  const mediaPrefix = path.join(path.dirname(path.resolve(inputFile)), 'media');
  const mediaJson = {};
  const zipEntries = { 'collection.anki2': dbBytes };

  if (fs.existsSync(mediaPrefix) && fs.statSync(mediaPrefix).isDirectory()) {
    let mIdx = 0;
    for (const file of fs.readdirSync(mediaPrefix)) {
      const full = path.join(mediaPrefix, file);
      if (fs.statSync(full).isFile()) {
        mediaJson[String(mIdx)] = file;
        zipEntries[String(mIdx)] = fs.readFileSync(full);
        mIdx++;
      }
    }
  }
  zipEntries['media'] = Buffer.from(JSON.stringify(mediaJson), 'utf8');

  fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
  fs.writeFileSync(path.resolve(outFile), makeZip(zipEntries));
  console.log(`✅ 已导出 Anki 卡包: ${outFile}（${cards.length} 张卡）`);
}

main();
