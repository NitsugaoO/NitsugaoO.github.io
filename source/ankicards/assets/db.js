/* ============================================================================
 * AnkiCards · 存储与间隔重复引擎
 * ----------------------------------------------------------------------------
 * 1. localStorage ('ankicards-state-v1')：按 deckId 隔离多存档与学习进度
 * 2. localStorage ('ankicards-sync-v1') ：GitHub Gist 云同步设置
 * 3. IndexedDB    ('ankicards-db')      ：用户本地导入的卡组数据与图片/音频 Blob
 * 4. 自动兼容迁移：初次启动无损迁移原 wangan-cards-v2 / wangan-sync-v1
 * ========================================================================= */

(function (global) {
  'use strict';

  var MIN = 60000;
  var DAY = 86400000;
  var NEW_STEPS = [1, 10];
  var RELEARN_STEP = 10;
  var HARD_MIN = 5;
  var MAX_IVL = 365;

  var STATE_KEY = 'ankicards-state-v1';
  var SYNC_KEY = 'ankicards-sync-v1';
  var LEGACY_LS = 'wangan-cards-v2';
  var LEGACY_OLD = 'wangan-midterm-cards-v1';
  var LEGACY_SYNC = 'wangan-sync-v1';

  var IDB_NAME = 'ankicards-db';
  var IDB_VER = 1;
  var dbPromise = null;

  function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }

  function dayKey(t) {
    var d = new Date(t);
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }

  function fmtDur(ms) {
    if (ms < 0) ms = 0;
    if (ms < 60000) return Math.max(1, Math.round(ms / 1000)) + ' 秒';
    if (ms < 3600000) return Math.max(1, Math.round(ms / 60000)) + ' 分钟';
    if (ms < 86400000) return (ms / 3600000).toFixed(1).replace('.0', '') + ' 小时';
    return Math.round(ms / 86400000) + ' 天';
  }

  /* ---------- IndexedDB（卡组本体 + 媒体 Blob） ---------- */
  function openIDB() {
    if (dbPromise) return dbPromise;
    dbPromise = new Promise(function (resolve, reject) {
      if (!global.indexedDB) {
        reject(new Error('当前浏览器不支持 IndexedDB'));
        return;
      }
      var req = global.indexedDB.open(IDB_NAME, IDB_VER);
      req.onupgradeneeded = function () {
        var db = req.result;
        if (!db.objectStoreNames.contains('decks')) {
          db.createObjectStore('decks', { keyPath: 'id' });
        }
        if (!db.objectStoreNames.contains('media')) {
          var ms = db.createObjectStore('media', { keyPath: 'key' });
          ms.createIndex('byDeck', 'deckId', { unique: false });
        }
      };
      req.onsuccess = function () { resolve(req.result); };
      req.onerror = function () { reject(req.error || new Error('IndexedDB 打开失败')); };
    });
    return dbPromise;
  }

  function idbListDecks() {
    return openIDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('decks', 'readonly');
        var req = tx.objectStore('decks').getAll();
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { reject(req.error); };
      });
    }).catch(function () { return []; });
  }

  function idbGetDeck(id) {
    return openIDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction('decks', 'readonly');
        var req = tx.objectStore('decks').get(id);
        req.onsuccess = function () { resolve(req.result || null); };
        req.onerror = function () { reject(req.error); };
      });
    });
  }

  function clearMediaInTx(mediaStore, deckId) {
    return new Promise(function (resolve, reject) {
      var idx = mediaStore.index('byDeck');
      var range = IDBKeyRange.only(deckId);
      var req = idx.openCursor(range);
      req.onsuccess = function () {
        var cursor = req.result;
        if (cursor) {
          cursor.delete();
          cursor.continue();
        } else {
          resolve();
        }
      };
      req.onerror = function () { reject(req.error); };
    });
  }

  function idbPutDeck(deck, mediaEntries) {
    return openIDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(['decks', 'media'], 'readwrite');
        var deckStore = tx.objectStore('decks');
        var mediaStore = tx.objectStore('media');

        tx.oncomplete = function () { resolve(deck); };
        tx.onerror = function () { reject(tx.error || new Error('保存卡组失败')); };

        clearMediaInTx(mediaStore, deck.id).then(function () {
          deckStore.put(deck);
          if (mediaEntries && mediaEntries.length) {
            for (var i = 0; i < mediaEntries.length; i++) {
              var m = mediaEntries[i];
              var blob = m.blob instanceof Blob
                ? m.blob
                : new Blob([m.data], { type: m.mime || 'application/octet-stream' });
              mediaStore.put({
                key: deck.id + '/' + m.name,
                deckId: deck.id,
                name: m.name,
                mime: m.mime || blob.type || 'application/octet-stream',
                blob: blob
              });
            }
          }
        }).catch(reject);
      });
    });
  }

  function idbDeleteDeck(deckId) {
    return openIDB().then(function (db) {
      return new Promise(function (resolve, reject) {
        var tx = db.transaction(['decks', 'media'], 'readwrite');
        tx.oncomplete = function () { resolve(); };
        tx.onerror = function () { reject(tx.error); };
        clearMediaInTx(tx.objectStore('media'), deckId).then(function () {
          tx.objectStore('decks').delete(deckId);
        }).catch(reject);
      });
    });
  }

  function idbGetMediaBlob(deckId, rawName) {
    if (!deckId || !rawName) return Promise.resolve(null);
    var cleaned = String(rawName).replace(/^\.\//, '').replace(/^\/+/, '');
    var candidates = [cleaned];
    try {
      var dec = decodeURIComponent(cleaned);
      if (dec !== cleaned) candidates.push(dec);
    } catch (e) {}

    return openIDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('media', 'readonly');
        var store = tx.objectStore('media');
        var idx = 0;

        function tryNext() {
          if (idx < candidates.length) {
            var name = candidates[idx++];
            var req = store.get(deckId + '/' + name);
            req.onsuccess = function () {
              if (req.result && req.result.blob) {
                resolve(req.result.blob);
              } else {
                tryNext();
              }
            };
            req.onerror = tryNext;
            return;
          }
          // 回退：扫描该卡组下媒体做大小写无关和基名匹配
          var index = store.index('byDeck');
          var creq = index.getAll(IDBKeyRange.only(deckId));
          creq.onsuccess = function () {
            var list = creq.result || [];
            var lowerSet = candidates.map(function (c) { return c.toLowerCase(); });
            for (var i = 0; i < list.length; i++) {
              var n = String(list[i].name || '').toLowerCase();
              if (lowerSet.indexOf(n) >= 0) {
                resolve(list[i].blob);
                return;
              }
            }
            resolve(null);
          };
          creq.onerror = function () { resolve(null); };
        }
        tryNext();
      });
    }).catch(function () { return null; });
  }

  function idbListMediaForDeck(deckId) {
    return openIDB().then(function (db) {
      return new Promise(function (resolve) {
        var tx = db.transaction('media', 'readonly');
        var req = tx.objectStore('media').index('byDeck').getAll(IDBKeyRange.only(deckId));
        req.onsuccess = function () { resolve(req.result || []); };
        req.onerror = function () { resolve([]); };
      });
    }).catch(function () { return []; });
  }

  /* ---------- 学习进度状态管理（按 deckId 隔离） ---------- */
  function blankCardState() {
    return { st: 'new', due: 0, ivl: 0, ease: 2.5, reps: 0, lapses: 0, step: 0, last: 0 };
  }

  function newProfile(name) {
    return {
      id: 'p' + Date.now().toString(36) + Math.floor(Math.random() * 999),
      name: name || '第 1 遍',
      created: Date.now(),
      cards: {},
      stats: { right: 0, wrong: 0 },
      days: {}
    };
  }

  function normalizeProfile(p, fallbackName) {
    return {
      id: p && p.id ? String(p.id) : ('p' + Math.random().toString(36).slice(2)),
      name: p && p.name ? String(p.name) : (fallbackName || '第 1 遍'),
      created: (p && p.created) || Date.now(),
      cards: (p && p.cards && typeof p.cards === 'object') ? p.cards : {},
      stats: (p && p.stats && typeof p.stats === 'object')
        ? { right: Number(p.stats.right) || 0, wrong: Number(p.stats.wrong) || 0 }
        : { right: 0, wrong: 0 },
      days: (p && p.days && typeof p.days === 'object') ? p.days : {}
    };
  }

  function defaultState() {
    return {
      version: 1,
      activeDeckId: 'wangan',
      theme: '',
      migratedWangan: false,
      decks: {}
    };
  }

  function readLegacyWangan() {
    try {
      var v2 = JSON.parse(localStorage.getItem(LEGACY_LS) || 'null');
      if (v2 && Array.isArray(v2.profiles) && v2.profiles.length) {
        return {
          currentProfileId: v2.current || v2.profiles[0].id,
          ui: {
            group: (v2.ui && v2.ui.deck) || 'all',
            cat: (v2.ui && v2.ui.cat) || 'all',
            mode: (v2.ui && v2.ui.mode) || 'cloze',
            studyMode: 'cram',
            masterReps: 2
          },
          profiles: v2.profiles.map(function (p) { return normalizeProfile(p); })
        };
      }
    } catch (e) {}

    try {
      var old = JSON.parse(localStorage.getItem(LEGACY_OLD) || 'null');
      if (old && Array.isArray(old.mastered) && old.mastered.length) {
        var prof = newProfile('第 1 遍');
        var t = Date.now();
        old.mastered.forEach(function (id) {
          prof.cards[id] = { st: 'review', due: t + 2 * DAY, ivl: 4, ease: 2.5, reps: 3, lapses: 0, step: 0, last: t };
        });
        return {
          currentProfileId: prof.id,
          ui: { group: 'all', cat: 'all', mode: 'cloze', studyMode: 'cram', masterReps: 2 },
          profiles: [prof]
        };
      }
    } catch (e) {}
    return null;
  }

  function loadState() {
    var st = defaultState();
    try {
      var raw = JSON.parse(localStorage.getItem(STATE_KEY) || 'null');
      if (raw && typeof raw === 'object' && raw.decks && typeof raw.decks === 'object') {
        st = Object.assign(defaultState(), raw);
      }
    } catch (e) {}

    if (!st.migratedWangan) {
      var legacy = readLegacyWangan();
      if (legacy && !st.decks.wangan) {
        st.decks.wangan = legacy;
      }
      st.migratedWangan = true;
      saveState(st);
    }

    return st;
  }

  function saveState(st) {
    try { localStorage.setItem(STATE_KEY, JSON.stringify(st)); } catch (e) {}
  }

  function ensureDeckState(st, deckId, deckMeta) {
    var meta = deckMeta || {};
    var ds = st.decks[deckId];
    if (!ds || typeof ds !== 'object') {
      var p = newProfile('第 1 遍');
      ds = {
        currentProfileId: p.id,
        ui: {
          group: 'all',
          cat: 'all',
          mode: meta.defaultMode || 'cloze',
          studyMode: meta.studyMode || 'sm2',
          masterReps: Number(meta.masterReps) || 2
        },
        profiles: [p]
      };
      st.decks[deckId] = ds;
    }
    if (!Array.isArray(ds.profiles) || !ds.profiles.length) {
      ds.profiles = [newProfile('第 1 遍')];
    } else {
      ds.profiles = ds.profiles.map(function (p) { return normalizeProfile(p); });
    }
    if (!ds.ui || typeof ds.ui !== 'object') {
      ds.ui = {
        group: 'all',
        cat: 'all',
        mode: meta.defaultMode || 'cloze',
        studyMode: meta.studyMode || 'sm2',
        masterReps: Number(meta.masterReps) || 2
      };
    }
    if (!ds.ui.studyMode) ds.ui.studyMode = meta.studyMode || 'sm2';
    if (!ds.ui.masterReps) ds.ui.masterReps = Number(meta.masterReps) || 2;
    if (!ds.ui.mode) ds.ui.mode = meta.defaultMode || 'cloze';
    if (!ds.ui.group) ds.ui.group = 'all';
    if (!ds.ui.cat) ds.ui.cat = 'all';

    if (!ds.currentProfileId || !ds.profiles.some(function (p) { return p.id === ds.currentProfileId; })) {
      ds.currentProfileId = ds.profiles[0].id;
    }
    return ds;
  }

  function curProfile(ds) {
    return ds.profiles.find(function (p) { return p.id === ds.currentProfileId; }) || ds.profiles[0];
  }

  function cardStateOf(prof, cardId) {
    if (!prof.cards[cardId]) prof.cards[cardId] = blankCardState();
    return prof.cards[cardId];
  }

  /* ---------- 调度核心 ---------- */
  function computeNext(s0, g, t, opts) {
    var studyMode = (opts && opts.studyMode) || 'sm2';
    var masterReps = Math.max(1, Number(opts && opts.masterReps) || 2);
    var s = Object.assign({}, s0);

    if (g === 1) {
      if (s0.st === 'review' || s0.st === 'relearn') {
        s.st = 'relearn';
        s.step = 0;
        s.lapses = (Number(s0.lapses) || 0) + 1;
        s.ivl = 1;
        s.due = t + RELEARN_STEP * MIN;
      } else {
        s.st = 'learn';
        s.step = 0;
        s.due = t + NEW_STEPS[0] * MIN;
      }
      s.ease = clamp((Number(s0.ease) || 2.5) - 0.2, 1.3, 2.8);
    } else if (g === 2) {
      s.ease = clamp((Number(s0.ease) || 2.5) - 0.15, 1.3, 2.8);
      if (s0.st === 'new') {
        s.st = 'learn';
        s.step = 0;
        s.due = t + HARD_MIN * MIN;
      } else if (s0.st === 'learn' || s0.st === 'relearn') {
        s.due = t + HARD_MIN * MIN;
      } else {
        s.ivl = Math.max(1, Math.round((Number(s0.ivl) || 1) * 1.2));
        s.due = t + s.ivl * DAY;
      }
    } else {
      s.ease = clamp((Number(s0.ease) || 2.5) + 0.1, 1.3, 2.8);
      s.reps = (Number(s0.reps) || 0) + 1;

      if (studyMode === 'cram' && s.reps >= masterReps) {
        s.st = 'done';
        s.step = 0;
        s.ivl = 0;
        s.due = 8.64e15;
        return s;
      }

      if (s0.st === 'new') {
        s.st = 'learn';
        s.step = 1;
        s.due = t + NEW_STEPS[1] * MIN;
      } else if (s0.st === 'learn') {
        var stp = (Number(s0.step) || 0) + 1;
        if (stp >= NEW_STEPS.length) {
          s.st = 'review';
          s.step = 0;
          s.ivl = 1;
          s.due = t + DAY;
        } else {
          s.step = stp;
          s.due = t + NEW_STEPS[stp] * MIN;
        }
      } else if (s0.st === 'relearn') {
        s.st = 'review';
        s.step = 0;
        s.ivl = 1;
        s.due = t + DAY;
      } else {
        s.ivl = Math.min(MAX_IVL, Math.max(2, Math.round((Number(s0.ivl) || 1) * s.ease)));
        s.due = t + s.ivl * DAY;
      }
    }
    return s;
  }

  /* ---------- 云同步配置 ---------- */
  function loadSync() {
    var s = { token: '', gistId: '', login: '', lastUp: 0, lastDown: 0, dirty: false };
    try {
      var cur = JSON.parse(localStorage.getItem(SYNC_KEY) || 'null');
      if (cur && typeof cur === 'object') return Object.assign(s, cur);
    } catch (e) {}
    try {
      var old = JSON.parse(localStorage.getItem(LEGACY_SYNC) || 'null');
      if (old && typeof old === 'object' && (old.token || old.gistId)) {
        var migrated = Object.assign(s, old);
        saveSync(migrated);
        return migrated;
      }
    } catch (e) {}
    return s;
  }

  function saveSync(sync) {
    try { localStorage.setItem(SYNC_KEY, JSON.stringify(sync)); } catch (e) {}
  }

  function b64EncodeUtf8(str) {
    var bytes = new TextEncoder().encode(str);
    var bin = '';
    for (var i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
    return btoa(bin);
  }

  function b64DecodeUtf8(b64) {
    var bin = atob(b64);
    var bytes = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    return new TextDecoder().decode(bytes);
  }

  function encodeSyncCode(sync) {
    return 'acg1:' + b64EncodeUtf8(JSON.stringify({ t: sync.token, g: sync.gistId, u: sync.login || '' }));
  }

  function parseSyncCode(raw) {
    var s = String(raw || '').trim().replace(/[\s\u3000]/g, '').replace(/：/g, ':');
    var m = s.match(/^(acg1|wgs1):([\s\S]+)$/i);
    if (!m) throw new Error('不是同步码（应以 acg1: 或 wgs1: 开头）');
    var o;
    try {
      o = JSON.parse(b64DecodeUtf8(m[2]));
    } catch (e) {
      throw new Error('同步码内容损坏或没复制全');
    }
    if (!o.t || !o.g) throw new Error('同步码缺少 token 或 gist id');
    return o;
  }

  /* ---------- 进度快照兼容 ---------- */
  function buildProgressSnapshot(state) {
    return {
      app: 'ankicards',
      v: 3,
      exportedAt: new Date().toISOString(),
      activeDeckId: state.activeDeckId,
      decks: state.decks
    };
  }

  function normalizeProgressSnapshot(j) {
    if (!j || typeof j !== 'object') throw new Error('文件格式无效');

    // A. 新版 v3 多卡组快照
    if (j.app === 'ankicards' && j.decks && typeof j.decks === 'object') {
      var cleanDecks = {};
      Object.keys(j.decks).forEach(function (did) {
        var ds = j.decks[did];
        if (!ds || !Array.isArray(ds.profiles) || !ds.profiles.length) return;
        var profs = ds.profiles.map(function (p) { return normalizeProfile(p, '导入存档'); });
        cleanDecks[did] = {
          currentProfileId: (ds.currentProfileId && profs.some(function (x) { return x.id === ds.currentProfileId; }))
            ? ds.currentProfileId
            : profs[0].id,
          ui: (ds.ui && typeof ds.ui === 'object') ? ds.ui : { group: 'all', cat: 'all', mode: 'cloze', studyMode: 'sm2', masterReps: 2 },
          profiles: profs
        };
      });
      var ids = Object.keys(cleanDecks);
      if (!ids.length) throw new Error('快照里没有卡组进度');
      return {
        kind: 'v3',
        activeDeckId: cleanDecks[j.activeDeckId] ? j.activeDeckId : ids[0],
        decks: cleanDecks
      };
    }

    // B. 旧版 wangan-cards v2 快照
    if (Array.isArray(j.profiles) && j.profiles.length) {
      var profs2 = j.profiles.map(function (p) { return normalizeProfile(p, '导入存档'); });
      return {
        kind: 'legacy-wangan',
        deckId: 'wangan',
        deckState: {
          currentProfileId: (j.current && profs2.some(function (x) { return x.id === j.current; }))
            ? j.current
            : profs2[0].id,
          ui: {
            group: (j.ui && j.ui.deck) || 'all',
            cat: (j.ui && j.ui.cat) || 'all',
            mode: (j.ui && j.ui.mode) || 'cloze',
            studyMode: 'cram',
            masterReps: 2
          },
          profiles: profs2
        }
      };
    }

    throw new Error('没有可识别的进度存档数据');
  }

  global.AnkiDB = {
    MIN: MIN,
    DAY: DAY,
    NEW_STEPS: NEW_STEPS,
    RELEARN_STEP: RELEARN_STEP,
    HARD_MIN: HARD_MIN,
    MAX_IVL: MAX_IVL,
    dayKey: dayKey,
    fmtDur: fmtDur,
    clamp: clamp,
    // IndexedDB
    idbListDecks: idbListDecks,
    idbGetDeck: idbGetDeck,
    idbPutDeck: idbPutDeck,
    idbDeleteDeck: idbDeleteDeck,
    idbGetMediaBlob: idbGetMediaBlob,
    idbListMediaForDeck: idbListMediaForDeck,
    // LocalStorage & 调度
    blankCardState: blankCardState,
    newProfile: newProfile,
    loadState: loadState,
    saveState: saveState,
    ensureDeckState: ensureDeckState,
    curProfile: curProfile,
    cardStateOf: cardStateOf,
    computeNext: computeNext,
    // 云同步与快照
    loadSync: loadSync,
    saveSync: saveSync,
    encodeSyncCode: encodeSyncCode,
    parseSyncCode: parseSyncCode,
    buildProgressSnapshot: buildProgressSnapshot,
    normalizeProgressSnapshot: normalizeProgressSnapshot
  };
})(window);
