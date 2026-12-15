/* ============================================================================
 * AnkiCards · Anki (.apkg / .txt / .tsv / .csv / .json / .zip) 解析与导出器
 * ----------------------------------------------------------------------------
 * - 平时不加载任何解析依赖；只有真正导入 .apkg / .zip 时才按需加载
 *   vendor/fflate.umd.js、vendor/fzstd.umd.js、vendor/sql-wasm.js
 * - 完整兼容 Anki 旧版 (collection.anki2 / anki21) 与新版 23.10+
 *   (collection.anki21b Zstd 压缩 SQLite + 独立表 + Protobuf/Zstd 媒体映射)
 * ========================================================================= */

(function (global) {
  'use strict';

  var vendorPromise = null;
  var sqlModulePromise = null;

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      var exist = document.querySelector('script[data-vendor="' + src + '"]');
      if (exist && exist.dataset.loaded === '1') { resolve(); return; }
      var s = document.createElement('script');
      s.src = src;
      s.dataset.vendor = src;
      s.onload = function () { s.dataset.loaded = '1'; resolve(); };
      s.onerror = function () { reject(new Error('加载依赖失败：' + src)); };
      document.head.appendChild(s);
    });
  }

  function ensureZipDeps() {
    if (global.fflate) return Promise.resolve();
    return loadScript('vendor/fflate.umd.js');
  }

  function ensureApkgDeps() {
    if (vendorPromise) return vendorPromise;
    vendorPromise = Promise.all([
      loadScript('vendor/fflate.umd.js'),
      loadScript('vendor/fzstd.umd.js'),
      loadScript('vendor/sql-wasm.js')
    ]).then(function () {
      if (!sqlModulePromise) {
        sqlModulePromise = global.initSqlJs({
          locateFile: function (file) { return 'vendor/' + file; }
        });
      }
      return sqlModulePromise;
    }).catch(function (err) {
      vendorPromise = null;
      throw err;
    });
    return vendorPromise;
  }

  function isZstd(bytes) {
    return bytes && bytes.length >= 4 &&
      bytes[0] === 0x28 && bytes[1] === 0xb5 && bytes[2] === 0x2f && bytes[3] === 0xfd;
  }

  function maybeDecompressZstd(bytes) {
    if (!bytes || !bytes.length) return bytes;
    if (isZstd(bytes)) {
      if (!global.fzstd || typeof global.fzstd.decompress !== 'function') {
        throw new Error('缺少 Zstd 解压器 (fzstd)');
      }
      return global.fzstd.decompress(bytes);
    }
    return bytes;
  }

  function guessMime(name) {
    var ext = String(name || '').split('.').pop().toLowerCase();
    var map = {
      png: 'image/png',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      gif: 'image/gif',
      webp: 'image/webp',
      svg: 'image/svg+xml',
      bmp: 'image/bmp',
      mp3: 'audio/mpeg',
      ogg: 'audio/ogg',
      oga: 'audio/ogg',
      wav: 'audio/wav',
      m4a: 'audio/mp4',
      aac: 'audio/aac',
      flac: 'audio/flac',
      opus: 'audio/opus',
      mp4: 'video/mp4',
      webm: 'video/webm'
    };
    return map[ext] || 'application/octet-stream';
  }

  /* ---------- 轻量 Protobuf 解析（用于 Anki 23.10+ anki21b media 文件） ---------- */
  function readVarint(buf, pos) {
    var val = 0;
    var shift = 0;
    while (pos < buf.length) {
      var b = buf[pos++];
      val += (b & 0x7f) * Math.pow(2, shift);
      if ((b & 0x80) === 0) return { val: val, pos: pos };
      shift += 7;
      if (shift > 53) throw new Error('varint 溢出');
    }
    throw new Error('varint 截断');
  }

  function skipField(buf, pos, wireType) {
    if (wireType === 0) return readVarint(buf, pos).pos;
    if (wireType === 1) return pos + 8;
    if (wireType === 2) {
      var len = readVarint(buf, pos);
      return len.pos + len.val;
    }
    if (wireType === 5) return pos + 4;
    throw new Error('未知 Protobuf wireType: ' + wireType);
  }

  function parseMediaEntryName(buf) {
    var pos = 0;
    var td = new TextDecoder('utf-8');
    while (pos < buf.length) {
      var tag = readVarint(buf, pos);
      pos = tag.pos;
      var fn = Math.floor(tag.val / 8);
      var wt = tag.val & 7;
      if (fn === 1 && wt === 2) {
        var len = readVarint(buf, pos);
        var slice = buf.subarray(len.pos, len.pos + len.val);
        return td.decode(slice);
      }
      pos = skipField(buf, pos, wt);
    }
    return '';
  }

  function parseAnki21bMediaProtobuf(buf) {
    var out = {};
    var pos = 0;
    var index = 0;
    while (pos < buf.length) {
      var tag = readVarint(buf, pos);
      pos = tag.pos;
      var fn = Math.floor(tag.val / 8);
      var wt = tag.val & 7;
      if (fn === 1 && wt === 2) {
        var len = readVarint(buf, pos);
        var entryBytes = buf.subarray(len.pos, len.pos + len.val);
        var name = parseMediaEntryName(entryBytes);
        if (name) out[String(index)] = name;
        index++;
        pos = len.pos + len.val;
      } else {
        pos = skipField(buf, pos, wt);
      }
    }
    return out;
  }

  function parseMediaIndex(rawBytes) {
    if (!rawBytes || !rawBytes.length) return {};
    var bytes = maybeDecompressZstd(rawBytes);
    var first = 0;
    for (var i = 0; i < bytes.length; i++) {
      if (bytes[i] > 32) { first = bytes[i]; break; }
    }
    if (first === 0x7b) { // '{'
      var txt = new TextDecoder('utf-8').decode(bytes);
      var obj = JSON.parse(txt);
      return (obj && typeof obj === 'object') ? obj : {};
    }
    return parseAnki21bMediaProtobuf(bytes);
  }

  function queryAll(db, sql) {
    var res = db.exec(sql);
    if (!res || !res.length) return [];
    var cols = res[0].columns;
    return res[0].values.map(function (row) {
      var o = {};
      for (var i = 0; i < cols.length; i++) o[cols[i]] = row[i];
      return o;
    });
  }

  function slugify(str) {
    var s = String(str || '').trim().toLowerCase()
      .replace(/[\s_]+/g, '-')
      .replace(/[^a-z0-9\u4e00-\u9fa5-]/g, '')
      .replace(/-+/g, '-')
      .replace(/^-|-$/g, '');
    if (!s) s = 'deck';
    return s.slice(0, 32) + '-' + Date.now().toString(36).slice(-4);
  }

  function parseTemplateConfigProtobuf(buf) {
    if (!buf || !buf.length) return { qfmt: '', afmt: '' };
    var pos = 0;
    var td = new TextDecoder('utf-8', { fatal: false });
    var qfmt = '';
    var afmt = '';
    try {
      while (pos < buf.length) {
        var tag = readVarint(buf, pos);
        pos = tag.pos;
        var fn = Math.floor(tag.val / 8);
        var wt = tag.val & 7;
        if (wt === 2) {
          var len = readVarint(buf, pos);
          var slice = buf.subarray(len.pos, len.pos + len.val);
          if (fn === 1) qfmt = td.decode(slice);
          else if (fn === 2) afmt = td.decode(slice);
          pos = len.pos + len.val;
        } else {
          pos = skipField(buf, pos, wt);
        }
      }
    } catch (e) {}
    return { qfmt: qfmt, afmt: afmt };
  }

  function hasUsableTemplate(tmpls) {
    return Array.isArray(tmpls) && tmpls.some(function (t) {
      return !!(t && t.qfmt && /\{\{[^}]+\}\}/.test(t.qfmt));
    });
  }

  function evalAnkiTemplate(tmplStr, fieldMap, metaVars, frontHtml) {
    var out = String(tmplStr || '');
    out = out.replace(/<style[\s\S]*?<\/style>/gi, '');
    out = out.replace(/<script[\s\S]*?<\/script>/gi, '');

    function lookupField(name) {
      var k = String(name || '').trim();
      if (k === 'Tags') return (metaVars && metaVars.tags) || '';
      if (k === 'Deck') return (metaVars && metaVars.deck) || '';
      if (k === 'Subdeck') return (metaVars && metaVars.subdeck) || '';
      if (k === 'Card') return (metaVars && metaVars.card) || '';
      if (k === 'FrontSide') return frontHtml || '';
      if (k in fieldMap) return String(fieldMap[k] || '');
      var lower = k.toLowerCase();
      var hit = Object.keys(fieldMap).find(function (fn) { return fn.toLowerCase() === lower; });
      return hit ? String(fieldMap[hit] || '') : '';
    }

    function isTruthyField(name) {
      var val = lookupField(name);
      return String(val || '').replace(/<[^>]+>/g, '').trim().length > 0
        || /<(img|audio|video|svg)\b|\[sound:/i.test(String(val || ''));
    }

    for (var pass = 0; pass < 10; pass++) {
      var next = out.replace(/\{\{([#^])([^{}]+?)\}\}([\s\S]*?)\{\{\/\2\}\}/g, function (_, op, name, inner) {
        var ok = isTruthyField(name);
        if (op === '#') return ok ? inner : '';
        return ok ? '' : inner;
      });
      if (next === out) break;
      out = next;
    }

    out = out.replace(/\{\{FrontSide\}\}/gi, frontHtml || '');
    out = out.replace(/\{\{([^#/^}]+?)\}\}/g, function (_, expr) {
      var raw = String(expr || '').trim();
      var colonIdx = raw.indexOf(':');
      if (colonIdx > 0) {
        var filter = raw.slice(0, colonIdx).trim().toLowerCase();
        var fName = raw.slice(colonIdx + 1).trim();
        var val = lookupField(fName);
        if (filter === 'hint') {
          if (!String(val || '').trim()) return '';
          return '<div class="anki-hint-wrap"><button type="button" class="anki-hint-btn" data-hint-btn>💡 显示 ' + fName + '</button><div class="anki-hint-box" hidden>' + val + '</div></div>';
        }
        if (filter === 'text') return val.replace(/<[^>]+>/g, '');
        if (filter === 'type' || filter === 'cloze' || filter === 'furigana' || filter === 'kana' || filter === 'kanji') {
          return val;
        }
        return lookupField(raw.split(':').pop().trim());
      }
      return lookupField(raw);
    });

    return out.trim();
  }

  function postProcessAnkiHtml(rawHtml) {
    var tpl = document.createElement('template');
    tpl.innerHTML = String(rawHtml || '');
    var root = tpl.content;

    root.querySelectorAll('script, style').forEach(function (n) { n.remove(); });

    root.querySelectorAll('.flag-badge[data-flag]').forEach(function (el) {
      var f = (el.getAttribute('data-flag') || '').trim();
      if (f === '红' || f === '红旗') el.classList.add('flag-red');
      else if (f === '蓝' || f === '蓝旗') el.classList.add('flag-blue');
      else if (f) el.classList.add('flag-extra');
    });

    root.querySelectorAll('.hint-btn').forEach(function (btn) {
      btn.removeAttribute('onclick');
      btn.setAttribute('type', 'button');
      btn.setAttribute('data-hint-btn', '');
    });
    root.querySelectorAll('.hint-box').forEach(function (box) {
      box.removeAttribute('onclick');
      var st = box.getAttribute('style') || '';
      if (/display\s*:\s*none/i.test(st)) box.setAttribute('hidden', '');
      box.removeAttribute('style');
      box.removeAttribute('id');
    });

    var mBox = root.querySelector('#meaning-box, .meaning-text');
    if (mBox && !mBox.querySelector('.meaning-line')) {
      var raw = mBox.innerHTML.trim();
      if (raw) {
        var parts = raw.indexOf('；') >= 0
          ? raw.split('；').map(function (s) { return s.trim(); }).filter(Boolean)
          : [raw];
        mBox.innerHTML = parts.map(function (line) {
          return '<div class="meaning-line">' +
            line.replace(/^([a-zA-Z]+(?:\/[a-zA-Z]+)*\.)\s*/, '<span class="pos-tag">$1</span> ') +
            '</div>';
        }).join('');
      }
      mBox.removeAttribute('id');
    }

    var pairsBox = root.querySelector('#example-pairs, .example-pairs');
    if (pairsBox && !pairsBox.querySelector('.ex-item')) {
      var enEl = pairsBox.querySelector('.ex-en');
      var zhEl = pairsBox.querySelector('.ex-zh');
      if (enEl && zhEl) {
        var enParts = enEl.innerHTML.split(/<br\s*\/?>/i).map(function (s) { return s.trim(); }).filter(Boolean);
        var zhParts = zhEl.innerHTML.split(/<br\s*\/?>/i).map(function (s) { return s.trim(); }).filter(Boolean);
        if (enParts.length > 1 && enParts.length === zhParts.length) {
          var paired = '';
          for (var i = 0; i < enParts.length; i++) {
            paired += '<div class="ex-item"><div class="ex-en">' + enParts[i] + '</div><div class="ex-zh">' + zhParts[i] + '</div></div>';
          }
          pairsBox.innerHTML = paired;
        }
      }
      pairsBox.removeAttribute('id');
    }

    var host = document.createElement('div');
    host.appendChild(root);
    return host.innerHTML.trim();
  }

  function pickDefaultFields(fieldNames, isCloze) {
    var names = fieldNames || [];
    if (!names.length) return { front: [0], back: [] };
    if (names.length === 1) return { front: [0], back: [] };

    if (isCloze) {
      var textIdx = names.findIndex(function (n) { return /^(text|正文|题目|内容|cloze|front|正面)$/i.test(n.trim()); });
      if (textIdx < 0) textIdx = 0;
      var extraIdx = [];
      for (var i = 0; i < names.length; i++) {
        if (i !== textIdx) extraIdx.push(i);
      }
      return { front: [textIdx], back: extraIdx };
    }

    var frontIdx = names.findIndex(function (n) {
      return /^(front|question|prompt|word|expression|term|正面|问题|题目|单词|术语)$/i.test(n.trim());
    });
    if (frontIdx < 0) frontIdx = 0;

    var backIdx = [];
    for (var j = 0; j < names.length; j++) {
      if (j !== frontIdx) backIdx.push(j);
    }
    return { front: [frontIdx], back: backIdx };
  }

  /* ---------- 解析 .apkg ---------- */
  async function parseApkgFile(file) {
    var SQL = await ensureApkgDeps();
    var buf = new Uint8Array(await file.arrayBuffer());
    var zip = global.fflate.unzipSync(buf);

    var dbName = ['collection.anki21b', 'collection.anki21', 'collection.anki2']
      .find(function (k) { return !!zip[k]; });
    if (!dbName) {
      dbName = Object.keys(zip).find(function (k) { return /\.anki2\w*$/i.test(k); });
    }
    if (!dbName) throw new Error('压缩包里找不到 Anki 数据库（collection.anki2 / anki21 / anki21b）');

    var dbBytes = maybeDecompressZstd(zip[dbName]);
    var db = new SQL.Database(dbBytes);

    var modelMap = {};  // mid -> { id, name, isCloze, fields: string[] }
    var deckMap = {};   // did -> name
    var notesMap = {};  // nid -> { id, mid, tags: string[], flds: string[] }
    var cards = [];

    try {
      var tables = queryAll(db, "SELECT name FROM sqlite_master WHERE type='table'").map(function (r) { return r.name; });
      var isModernSchema = tables.indexOf('notetypes') >= 0 && tables.indexOf('fields') >= 0;

      if (isModernSchema) {
        var nts = queryAll(db, 'SELECT id, name, config FROM notetypes');
        var flds = queryAll(db, 'SELECT ntid, ord, name FROM fields ORDER BY ntid, ord');
        var tmpls = tables.indexOf('templates') >= 0
          ? queryAll(db, 'SELECT ntid, ord, name, config FROM templates ORDER BY ntid, ord')
          : [];
        var dks = queryAll(db, 'SELECT id, name FROM decks');

        dks.forEach(function (d) {
          deckMap[String(d.id)] = String(d.name || 'Default').replace(/\x1f/g, '::');
        });

        var fieldsByNt = {};
        flds.forEach(function (f) {
          var k = String(f.ntid);
          if (!fieldsByNt[k]) fieldsByNt[k] = [];
          fieldsByNt[k].push(String(f.name || ('字段' + (fieldsByNt[k].length + 1))));
        });

        var tmplsByNt = {};
        var clozeNt = {};
        tmpls.forEach(function (t) {
          var k = String(t.ntid);
          var parsed = parseTemplateConfigProtobuf(t.config);
          if (!tmplsByNt[k]) tmplsByNt[k] = [];
          tmplsByNt[k].push({
            ord: Number(t.ord) || 0,
            name: String(t.name || 'Card'),
            qfmt: parsed.qfmt,
            afmt: parsed.afmt
          });
          if (/\{\{cloze:/i.test(parsed.qfmt)) clozeNt[k] = true;
        });

        nts.forEach(function (nt) {
          var id = String(nt.id);
          modelMap[id] = {
            id: id,
            name: String(nt.name || ('模板 ' + id)),
            isCloze: !!clozeNt[id] || /cloze|填空|挖空/i.test(String(nt.name || '')),
            fields: fieldsByNt[id] || ['Front', 'Back'],
            tmpls: tmplsByNt[id] || []
          };
        });
      } else {
        var colRows = queryAll(db, 'SELECT models, decks FROM col LIMIT 1');
        if (!colRows.length) throw new Error('数据库缺少 col 表，无法读取卡组与模板');
        var rawModels = JSON.parse(colRows[0].models || '{}');
        var rawDecks = JSON.parse(colRows[0].decks || '{}');

        Object.keys(rawDecks).forEach(function (did) {
          deckMap[did] = String((rawDecks[did] && rawDecks[did].name) || 'Default');
        });

        Object.keys(rawModels).forEach(function (mid) {
          var m = rawModels[mid];
          var fldNames = (m.flds || []).slice().sort(function (a, b) { return (a.ord || 0) - (b.ord || 0); })
            .map(function (f) { return String(f.name || '字段'); });
          var hasClozeTmpl = (m.tmpls || []).some(function (t) {
            return /\{\{cloze:/i.test(String((t && t.qfmt) || ''));
          });
          modelMap[mid] = {
            id: mid,
            name: String(m.name || ('模板 ' + mid)),
            isCloze: Number(m.type) === 1 || hasClozeTmpl,
            fields: fldNames.length ? fldNames : ['Front', 'Back'],
            tmpls: (m.tmpls || []).map(function (t, idx) {
              return {
                ord: t.ord != null ? Number(t.ord) : idx,
                name: String(t.name || ('Card ' + (idx + 1))),
                qfmt: String(t.qfmt || ''),
                afmt: String(t.afmt || '')
              };
            })
          };
        });
      }

      var rawNotes = queryAll(db, 'SELECT id, mid, tags, flds FROM notes');
      rawNotes.forEach(function (n) {
        var mid = String(n.mid);
        var parts = String(n.flds || '').split('\x1f');
        if (modelMap[mid] && !modelMap[mid].isCloze) {
          if (parts.some(function (p) { return /\{\{c\d+::/i.test(p); })) {
            modelMap[mid].isCloze = true;
          }
        }
        var tagList = String(n.tags || '').trim().split(/\s+/).filter(Boolean);
        notesMap[String(n.id)] = {
          id: String(n.id),
          mid: mid,
          tags: tagList,
          flds: parts
        };
      });

      cards = queryAll(db, 'SELECT id, nid, did, ord FROM cards ORDER BY did, id');
    } finally {
      try { db.close(); } catch (e) {}
    }

    var mediaMapping = {};
    if (zip.media) {
      try { mediaMapping = parseMediaIndex(zip.media); } catch (e) { mediaMapping = {}; }
    }

    var mediaEntries = [];
    Object.keys(mediaMapping).forEach(function (zipKey) {
      var realName = mediaMapping[zipKey];
      var bytes = zip[zipKey];
      if (!realName || !bytes) return;
      try { bytes = maybeDecompressZstd(bytes); } catch (e) {}
      mediaEntries.push({
        name: realName,
        mime: guessMime(realName),
        data: bytes
      });
    });

    // 整理出非空且有意义的卡组名称（排除单一 Default 干扰）
    var usedDidSet = {};
    cards.forEach(function (c) { usedDidSet[String(c.did)] = true; });
    var usedDeckNames = Object.keys(usedDidSet).map(function (did) { return deckMap[did]; }).filter(Boolean);
    var fileBase = file.name.replace(/\.apkg$/i, '');
    var deckTitle = fileBase;
    if (usedDeckNames.length === 1 && usedDeckNames[0] && usedDeckNames[0] !== 'Default' && usedDeckNames[0] !== '默认') {
      deckTitle = usedDeckNames[0];
    } else if (usedDeckNames.length > 1) {
      // 取公共前缀
      var firstParts = usedDeckNames[0].split('::');
      if (firstParts[0] && usedDeckNames.every(function (dn) { return dn === firstParts[0] || dn.indexOf(firstParts[0] + '::') === 0; })) {
        deckTitle = firstParts[0];
      }
    }

    // 统计各模板笔记数与默认映射
    var ntCounts = {};
    Object.keys(notesMap).forEach(function (nid) {
      var mid = notesMap[nid].mid;
      ntCounts[mid] = (ntCounts[mid] || 0) + 1;
    });

    var noteTypes = Object.keys(ntCounts).map(function (mid) {
      var m = modelMap[mid] || { id: mid, name: '默认模板', isCloze: false, fields: ['Front', 'Back'], tmpls: [] };
      var def = pickDefaultFields(m.fields, m.isCloze);
      var canUseTmpl = !m.isCloze && hasUsableTemplate(m.tmpls);
      return {
        id: m.id,
        name: m.name,
        noteCount: ntCounts[mid],
        isCloze: m.isCloze,
        fields: m.fields,
        tmpls: m.tmpls || [],
        hasTemplate: canUseTmpl,
        useTemplate: canUseTmpl,
        frontFields: def.front,
        backFields: def.back,
        splitCloze: m.isCloze
      };
    });

    return {
      sourceKind: 'apkg',
      suggestedId: slugify(deckTitle),
      title: deckTitle,
      subtitle: '从 ' + file.name + ' 导入',
      description: '从 Anki 卡包 ' + file.name + ' 导入（' + Object.keys(notesMap).length + ' 条笔记 / ' + mediaEntries.length + ' 个媒体文件）',
      noteTypes: noteTypes,
      deckMap: deckMap,
      notesMap: notesMap,
      cards: cards,
      mediaEntries: mediaEntries
    };
  }

  /* ---------- 解析 .txt / .tsv / .csv ---------- */
  function parseDelimitedText(text, delim) {
    var rows = [];
    var row = [];
    var cell = '';
    var inQuotes = false;
    var s = String(text || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

    for (var i = 0; i < s.length; i++) {
      var ch = s[i];
      if (inQuotes) {
        if (ch === '"') {
          if (s[i + 1] === '"') { cell += '"'; i++; }
          else inQuotes = false;
        } else {
          cell += ch;
        }
      } else {
        if (ch === '"' && cell === '') {
          inQuotes = true;
        } else if (ch === delim) {
          row.push(cell);
          cell = '';
        } else if (ch === '\n') {
          row.push(cell);
          rows.push(row);
          row = [];
          cell = '';
        } else {
          cell += ch;
        }
      }
    }
    if (cell !== '' || row.length) {
      row.push(cell);
      rows.push(row);
    }
    return rows.filter(function (r) { return r.some(function (c) { return String(c).trim() !== ''; }); });
  }

  function resolveSep(name) {
    var s = String(name || '').trim().toLowerCase();
    if (s === 'tab' || s === '\\t') return '\t';
    if (s === 'comma' || s === ',') return ',';
    if (s === 'semicolon' || s === ';') return ';';
    if (s === 'pipe' || s === '|') return '|';
    if (s === 'space') return ' ';
    return s.charAt(0) || '\t';
  }

  async function parseTextFile(file) {
    var raw = await file.text();
    var lines = raw.replace(/^\uFEFF/, '').split(/\r?\n/);
    var directives = { sep: '', html: true, tagsCol: -1, deckCol: -1, columns: null };
    var bodyLines = [];

    for (var i = 0; i < lines.length; i++) {
      var line = lines[i];
      if (!bodyLines.length && /^#(separator|html|notetype|deck|tags|guid|columns)/i.test(line)) {
        var mSep = line.match(/^#separator:(.+)$/i);
        if (mSep) directives.sep = resolveSep(mSep[1]);
        var mHtml = line.match(/^#html:(true|false)/i);
        if (mHtml) directives.html = mHtml[1].toLowerCase() === 'true';
        var mTags = line.match(/^#tags column:(\d+)/i);
        if (mTags) directives.tagsCol = Number(mTags[1]) - 1;
        var mDeck = line.match(/^#deck column:(\d+)/i);
        if (mDeck) directives.deckCol = Number(mDeck[1]) - 1;
        var mCols = line.match(/^#columns:(.+)$/i);
        if (mCols) directives.columns = mCols[1].split(/[,;\t]/).map(function (x) { return x.trim(); });
        continue;
      }
      bodyLines.push(line);
    }

    var body = bodyLines.join('\n');
    var sep = directives.sep;
    if (!sep) {
      var ext = file.name.split('.').pop().toLowerCase();
      if (ext === 'csv' && body.indexOf('\t') < 0) sep = ',';
      else if (body.indexOf('\t') >= 0) sep = '\t';
      else if (body.indexOf(';') >= 0) sep = ';';
      else sep = ',';
    }

    var rows = parseDelimitedText(body, sep);
    if (!rows.length) throw new Error('文件里没有读到有效卡片行');

    var maxCols = rows.reduce(function (m, r) { return Math.max(m, r.length); }, 0);
    var fieldNames = [];
    for (var c = 0; c < maxCols; c++) {
      if (directives.columns && directives.columns[c]) fieldNames.push(directives.columns[c]);
      else if (c === directives.tagsCol) fieldNames.push('Tags');
      else if (c === directives.deckCol) fieldNames.push('Deck');
      else if (c === 0) fieldNames.push('正面 / 字段 1');
      else if (c === 1) fieldNames.push('背面 / 字段 2');
      else fieldNames.push('字段 ' + (c + 1));
    }

    var isCloze = rows.some(function (r) {
      return r.some(function (cell) { return /\{\{c\d+::/i.test(cell); });
    });

    var frontFields = [0];
    var backFields = [];
    for (var b = 1; b < maxCols; b++) {
      if (b !== directives.tagsCol && b !== directives.deckCol) backFields.push(b);
    }

    var notesMap = {};
    var cards = [];
    rows.forEach(function (r, idx) {
      var nid = 'row' + (idx + 1);
      var tagStr = directives.tagsCol >= 0 ? (r[directives.tagsCol] || '') : '';
      var deckStr = directives.deckCol >= 0 ? (r[directives.deckCol] || 'Default') : 'Default';
      notesMap[nid] = {
        id: nid,
        mid: 'text',
        tags: String(tagStr).trim().split(/\s+/).filter(Boolean),
        flds: r
      };
      cards.push({ id: nid, nid: nid, did: deckStr, ord: 0 });
    });

    var deckMap = {};
    cards.forEach(function (c) { deckMap[c.did] = String(c.did || 'Default'); });
    var deckTitle = file.name.replace(/\.(txt|tsv|csv)$/i, '');

    return {
      sourceKind: 'text',
      suggestedId: slugify(deckTitle),
      title: deckTitle,
      subtitle: '从 ' + file.name + ' 导入',
      description: '从文本表格 ' + file.name + ' 导入（' + rows.length + ' 条记录）',
      noteTypes: [{
        id: 'text',
        name: isCloze ? '文本 Cloze 模板' : '文本卡片',
        noteCount: rows.length,
        isCloze: isCloze,
        fields: fieldNames,
        frontFields: frontFields,
        backFields: backFields,
        splitCloze: isCloze
      }],
      deckMap: deckMap,
      notesMap: notesMap,
      cards: cards,
      mediaEntries: []
    };
  }

  /* ---------- 解析本站 .json 或 .zip 分享包 ---------- */
  function normalizeJsonDeck(obj, fallbackName) {
    if (!obj || typeof obj !== 'object') throw new Error('JSON 格式无效');
    var list = Array.isArray(obj) ? obj : (Array.isArray(obj.cards) ? obj.cards : null);
    if (!list || !list.length) throw new Error('JSON 中没有 cards 数组');

    var title = (!Array.isArray(obj) && obj.title) ? String(obj.title) : String(fallbackName || '导入卡组');
    var id = (!Array.isArray(obj) && obj.id) ? String(obj.id) : slugify(title);
    var groups = (!Array.isArray(obj) && obj.groups && typeof obj.groups === 'object') ? obj.groups : {};
    var cats = (!Array.isArray(obj) && obj.cats && typeof obj.cats === 'object') ? obj.cats : {};

    var cards = list.map(function (c, idx) {
      return {
        i: String(c.i || c.id || ('c' + (idx + 1))),
        g: String(c.g || c.d || c.group || ''),
        c: String(c.c || c.cat || ''),
        f: String(c.f || c.front || ''),
        b: String(c.b || c.back || ''),
        e: c.e ? String(c.e) : (c.extra ? String(c.extra) : ''),
        cloze: Number(c.cloze) || 0,
        tags: Array.isArray(c.tags) ? c.tags : [],
        fmt: c.fmt || 'html'
      };
    });

    cards.forEach(function (c) {
      if (c.g && !groups[c.g]) groups[c.g] = c.g;
      if (c.c && !cats[c.c]) cats[c.c] = c.c;
    });

    return {
      schema: 'ankicards-deck-v1',
      id: id,
      title: title,
      subtitle: (!Array.isArray(obj) && obj.subtitle) ? String(obj.subtitle) : '',
      description: (!Array.isArray(obj) && obj.description) ? String(obj.description) : ('共 ' + cards.length + ' 张卡片'),
      author: (!Array.isArray(obj) && obj.author) ? String(obj.author) : '',
      tags: (!Array.isArray(obj) && Array.isArray(obj.tags)) ? obj.tags : [],
      updatedAt: (!Array.isArray(obj) && obj.updatedAt) ? String(obj.updatedAt) : new Date().toISOString().slice(0, 10),
      defaultMode: (!Array.isArray(obj) && obj.defaultMode) || 'cloze',
      studyMode: (!Array.isArray(obj) && obj.studyMode) || 'sm2',
      masterReps: (!Array.isArray(obj) && Number(obj.masterReps)) || 2,
      groups: groups,
      cats: cats,
      cards: cards
    };
  }

  async function parseJsonOrZipFile(file) {
    if (/\.zip$/i.test(file.name)) {
      await ensureZipDeps();
      var buf = new Uint8Array(await file.arrayBuffer());
      var zip = global.fflate.unzipSync(buf);
      var jsonKey = Object.keys(zip).find(function (k) { return /(^|\/)deck\.json$/i.test(k); })
        || Object.keys(zip).find(function (k) { return /\.json$/i.test(k); });
      if (!jsonKey) throw new Error('ZIP 中找不到 deck.json');
      var jsonObj = JSON.parse(new TextDecoder('utf-8').decode(zip[jsonKey]));
      var deck = normalizeJsonDeck(jsonObj, file.name.replace(/\.zip$/i, ''));

      var mediaPrefix = jsonKey.replace(/[^/]*$/, '') + 'media/';
      var mediaEntries = [];
      Object.keys(zip).forEach(function (k) {
        if (k === jsonKey || k.slice(-1) === '/') return;
        var name = k.indexOf(mediaPrefix) === 0 ? k.slice(mediaPrefix.length) : k.split('/').pop();
        if (!name || /\.json$/i.test(name)) return;
        mediaEntries.push({ name: name, mime: guessMime(name), data: zip[k] });
      });

      return { sourceKind: 'direct', deck: deck, mediaEntries: mediaEntries };
    }

    var text = await file.text();
    var obj = JSON.parse(text);
    var deck2 = normalizeJsonDeck(obj, file.name.replace(/\.json$/i, ''));
    return { sourceKind: 'direct', deck: deck2, mediaEntries: [] };
  }

  async function parseFile(file) {
    var name = String((file && file.name) || '').toLowerCase();
    if (name.endsWith('.apkg')) return parseApkgFile(file);
    if (name.endsWith('.json') || name.endsWith('.zip')) return parseJsonOrZipFile(file);
    if (name.endsWith('.txt') || name.endsWith('.tsv') || name.endsWith('.csv')) return parseTextFile(file);
    throw new Error('不支持的文件格式：' + file.name + '（支持 .apkg / .txt / .tsv / .csv / .json / .zip）');
  }

  /* ---------- 按映射配置生成标准卡组 ---------- */
  function joinFields(flds, indices) {
    var parts = [];
    for (var i = 0; i < indices.length; i++) {
      var v = String(flds[indices[i]] || '').trim();
      if (v) parts.push(v);
    }
    return parts.join('\n<hr>\n');
  }

  function extractClozeNums(text) {
    var nums = [];
    var seen = {};
    var re = /\{\{c(\d+)::/gi;
    var m;
    while ((m = re.exec(String(text || ''))) !== null) {
      var n = Number(m[1]);
      if (n > 0 && !seen[n]) { seen[n] = true; nums.push(n); }
    }
    return nums;
  }

  function collectReferencedMedia(cards, mediaEntries) {
    if (!mediaEntries || !mediaEntries.length) return [];
    var allText = cards.map(function (c) { return (c.f || '') + '\n' + (c.b || ''); }).join('\n');
    var decoded = allText;
    try { decoded = decodeURIComponent(allText.replace(/\+/g, ' ')); } catch (e) {}
    var lowerDecoded = decoded.toLowerCase();
    return mediaEntries.filter(function (m) {
      var n = String(m.name || '');
      if (!n) return false;
      return allText.indexOf(n) >= 0 || lowerDecoded.indexOf(n.toLowerCase()) >= 0;
    });
  }

  function buildDeckFromParsed(parsed, cfg) {
    if (parsed.sourceKind === 'direct') {
      var d = Object.assign({}, parsed.deck);
      if (cfg.id) d.id = cfg.id;
      if (cfg.title) d.title = cfg.title;
      if (cfg.author !== undefined) d.author = cfg.author;
      if (cfg.description !== undefined) d.description = cfg.description;
      if (cfg.studyMode) d.studyMode = cfg.studyMode;
      if (cfg.masterReps) d.masterReps = Number(cfg.masterReps) || 2;
      return { deck: d, mediaEntries: parsed.mediaEntries || [] };
    }

    var ntCfgMap = {};
    (cfg.noteTypes || parsed.noteTypes).forEach(function (nt) {
      ntCfgMap[nt.id] = nt;
    });

    var groupSource = cfg.groupSource || 'deck';
    var catSource = cfg.catSource || 'tag';
    var groups = {};
    var cats = {};
    var outCards = [];
    var seenCardKey = {};

    var sourceList = (parsed.cards && parsed.cards.length)
      ? parsed.cards
      : Object.keys(parsed.notesMap).map(function (nid) { return { id: nid, nid: nid, did: 'Default', ord: 0 }; });

    sourceList.forEach(function (c) {
      var note = parsed.notesMap[String(c.nid)];
      if (!note) return;
      var nt = ntCfgMap[note.mid];
      if (!nt) return;

      var deckPath = parsed.deckMap[String(c.did)] || '';
      var fRaw = '';
      var bRaw = '';
      var usedTmpl = false;

      if (nt.useTemplate && Array.isArray(nt.tmpls) && nt.tmpls.length) {
        var tmpl = nt.tmpls.find(function (t) { return Number(t.ord) === Number(c.ord || 0); }) || nt.tmpls[0];
        if (tmpl && tmpl.qfmt) {
          var fieldMap = {};
          (nt.fields || []).forEach(function (fn, idx) {
            fieldMap[fn] = note.flds[idx] != null ? note.flds[idx] : '';
          });
          var metaVars = {
            tags: note.tags.join(' '),
            deck: deckPath,
            subdeck: deckPath.split('::').pop() || '',
            card: tmpl.name || 'Card'
          };
          var rawFront = evalAnkiTemplate(tmpl.qfmt, fieldMap, metaVars, '');
          var rawBack = tmpl.afmt ? evalAnkiTemplate(tmpl.afmt, fieldMap, metaVars, rawFront) : '';
          fRaw = postProcessAnkiHtml(rawFront);
          bRaw = postProcessAnkiHtml(rawBack);
          usedTmpl = true;
        }
      }

      if (!usedTmpl) {
        fRaw = joinFields(note.flds, nt.frontFields || [0]);
        bRaw = joinFields(note.flds, nt.backFields || []);
      }
      if (!fRaw && !bRaw) return;

      var groupKey = '';
      if (groupSource.indexOf('field:') === 0) {
        var targetField = groupSource.slice(6);
        var fIdx = (nt.fields || []).indexOf(targetField);
        if (fIdx >= 0 && note.flds[fIdx]) {
          groupKey = String(note.flds[fIdx]).replace(/<[^>]+>/g, '').trim();
        }
      } else if (groupSource === 'deck' && deckPath && deckPath !== 'Default' && deckPath !== '默认') {
        var segs = deckPath.split('::');
        groupKey = segs.length > 1 ? segs.slice(1).join(' / ') : segs[0];
      } else if (groupSource === 'tag' && note.tags.length) {
        groupKey = note.tags[0];
      }
      if (groupKey) groups[groupKey] = groupKey;

      var catKey = '';
      if (catSource === 'tag' && note.tags.length) {
        catKey = note.tags[0];
      } else if (catSource === 'notetype') {
        catKey = nt.name;
      }
      if (catKey) cats[catKey] = catKey;

      var clozeNums = nt.splitCloze ? extractClozeNums(fRaw + '\n' + bRaw) : [];

      if (nt.isCloze && nt.splitCloze && clozeNums.length) {
        var targetNum = (c.ord != null && clozeNums.indexOf(Number(c.ord) + 1) >= 0)
          ? Number(c.ord) + 1
          : null;
        var numsToEmit = targetNum ? [targetNum] : clozeNums;

        numsToEmit.forEach(function (cn) {
          var cid = 'n' + note.id + '-c' + cn;
          if (seenCardKey[cid]) return;
          seenCardKey[cid] = true;
          outCards.push({
            i: cid,
            g: groupKey,
            c: catKey,
            f: fRaw,
            b: bRaw,
            cloze: cn,
            tags: note.tags.slice(0, 6),
            fmt: 'html'
          });
        });
      } else {
        // 标准模板如果多个 card ord 共用同一对正面背面字段，避免重复卡
        var cidBase = 'c' + c.id;
        var dedupKey = note.id + '::' + fRaw + '::' + bRaw;
        if (seenCardKey[dedupKey]) return;
        seenCardKey[dedupKey] = true;
        outCards.push({
          i: cidBase,
          g: groupKey,
          c: catKey,
          f: fRaw,
          b: bRaw,
          cloze: 0,
          tags: note.tags.slice(0, 6),
          fmt: 'html'
        });
      }
    });

    var hasAnyCloze = outCards.some(function (x) {
      return /\[\[[^\]]+\]\]|\{\{c\d+::/i.test(x.f + x.b);
    });

    var usedMedia = collectReferencedMedia(outCards, parsed.mediaEntries || []);

    var deck = {
      schema: 'ankicards-deck-v1',
      id: (cfg.id || parsed.suggestedId || ('deck-' + Date.now().toString(36))).trim(),
      title: (cfg.title || parsed.title || '导入卡组').trim(),
      subtitle: (cfg.subtitle || parsed.subtitle || '').trim(),
      description: (cfg.description || parsed.description || '').trim(),
      author: (cfg.author || '').trim(),
      tags: Array.isArray(cfg.tags) ? cfg.tags : [],
      updatedAt: new Date().toISOString().slice(0, 10),
      defaultMode: hasAnyCloze ? 'cloze' : 'qa',
      studyMode: cfg.studyMode || 'sm2',
      masterReps: Number(cfg.masterReps) || 2,
      groups: groups,
      cats: cats,
      cards: outCards
    };

    return { deck: deck, mediaEntries: usedMedia };
  }

  /* ---------- 导出分享包（JSON / ZIP含媒体） ---------- */
  function triggerDownload(blob, filename) {
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 8000);
  }

  function exportDeckJson(deck) {
    var clean = {
      schema: 'ankicards-deck-v1',
      id: deck.id,
      title: deck.title,
      subtitle: deck.subtitle || '',
      description: deck.description || '',
      author: deck.author || '',
      tags: deck.tags || [],
      updatedAt: deck.updatedAt || new Date().toISOString().slice(0, 10),
      defaultMode: deck.defaultMode || 'cloze',
      studyMode: deck.studyMode || 'sm2',
      masterReps: Number(deck.masterReps) || 2,
      groups: deck.groups || {},
      cats: deck.cats || {},
      cards: deck.cards || []
    };
    var blob = new Blob([JSON.stringify(clean, null, 2)], { type: 'application/json;charset=utf-8' });
    triggerDownload(blob, deck.id + '.json');
  }

  async function exportDeckZip(deck, mediaRecords) {
    await ensureZipDeps();
    var files = {};
    var td = new TextEncoder();
    var clean = {
      schema: 'ankicards-deck-v1',
      id: deck.id,
      title: deck.title,
      subtitle: deck.subtitle || '',
      description: deck.description || '',
      author: deck.author || '',
      tags: deck.tags || [],
      updatedAt: deck.updatedAt || new Date().toISOString().slice(0, 10),
      defaultMode: deck.defaultMode || 'cloze',
      studyMode: deck.studyMode || 'sm2',
      masterReps: Number(deck.masterReps) || 2,
      groups: deck.groups || {},
      cats: deck.cats || {},
      cards: deck.cards || []
    };
    files[deck.id + '/deck.json'] = td.encode(JSON.stringify(clean, null, 2));

    if (mediaRecords && mediaRecords.length) {
      for (var i = 0; i < mediaRecords.length; i++) {
        var rec = mediaRecords[i];
        if (!rec || !rec.blob) continue;
        var ab = await rec.blob.arrayBuffer();
        files[deck.id + '/media/' + rec.name] = new Uint8Array(ab);
      }
    }

    var zipped = global.fflate.zipSync(files, { level: 6 });
    triggerDownload(new Blob([zipped], { type: 'application/zip' }), deck.id + '-ankicards.zip');
  }

  global.AnkiImporter = {
    parseFile: parseFile,
    buildDeckFromParsed: buildDeckFromParsed,
    exportDeckJson: exportDeckJson,
    exportDeckZip: exportDeckZip
  };
})(window);
