/* ============================================================================
 * AnkiCards · 主应用逻辑
 * ========================================================================= */

(function () {
  'use strict';

  var DB = window.AnkiDB;
  var RD = window.AnkiRender;
  var IMP = window.AnkiImporter;

  var $ = function (s) { return document.querySelector(s); };
  var esc = RD.esc;

  var SITE_INDEX = [];      // decks/index.json 中的公开分享卡组元信息
  var LOCAL_DECKS = [];     // IndexedDB 中的本地导入卡组
  var STATE = DB.loadState();
  var SYNC = DB.loadSync();
  var GIST_FILE = 'ankicards-progress.json';
  var LEGACY_GIST_FILE = 'wangan-progress.json';

  var ACTIVE_META = null;   // 当前卡组元信息
  var ACTIVE_DECK = null;   // 当前完整卡组对象（含 cards）
  var DECK_STATE = null;    // STATE.decks[deckId]
  var RUSH = 0;             // 跳过等待时间偏移
  var CUR = null;           // 当前展示卡片
  var waitTimer = null;

  var PARSED_IMPORT = null; // 导入向导当前解析结果

  function nowMs() { return Date.now() + RUSH; }

  /* ---------- 主题切换 ---------- */
  function initTheme() {
    var btn = $('#btnTheme');
    if (!btn) return;
    btn.addEventListener('click', function () {
      var cur = document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
      var nextTheme = cur === 'light' ? 'dark' : 'light';
      document.documentElement.setAttribute('data-theme', nextTheme);
      try { localStorage.setItem('ankicards-theme', nextTheme); } catch (e) {}
    });
  }

  /* ---------- 读取卡组清单与本体 ---------- */
  async function loadCatalog() {
    try {
      var res = await fetch('decks/index.json?v=' + Date.now());
      if (res.ok) {
        var json = await res.json();
        SITE_INDEX = (json && Array.isArray(json.decks)) ? json.decks.map(function (d) {
          return Object.assign({}, d, { source: 'site' });
        }) : [];
      }
    } catch (e) {
      SITE_INDEX = [];
    }
    LOCAL_DECKS = (await DB.idbListDecks()).map(function (d) {
      return Object.assign({}, d, { source: 'local', count: (d.cards || []).length });
    });
  }

  function findMetaById(id) {
    return SITE_INDEX.find(function (d) { return d.id === id; })
      || LOCAL_DECKS.find(function (d) { return d.id === id; })
      || null;
  }

  async function loadDeckContent(meta) {
    if (!meta) return null;
    if (meta.source === 'local') {
      var full = await DB.idbGetDeck(meta.id);
      if (full) return Object.assign({}, full, { source: 'local' });
      return Object.assign({}, meta, { source: 'local' });
    }
    var fileUrl = meta.file || ('decks/' + meta.id + '.json');
    var res = await fetch(fileUrl);
    if (!res.ok) throw new Error('无法读取卡组文件：' + fileUrl + '（HTTP ' + res.status + '）');
    var deck = await res.json();
    var inferredMediaBase = meta.mediaBase || deck.mediaBase ||
      (/\/deck\.json$/i.test(fileUrl) ? fileUrl.replace(/\/deck\.json$/i, '/media') : '');
    // 把 index.json 中的公开分享元信息合并进来（如 apkg 下载链接、mediaBase 等）
    return Object.assign({}, meta, deck, { source: 'site', mediaBase: inferredMediaBase });
  }

  function normalizeDeckCards(deck) {
    var cards = Array.isArray(deck.cards) ? deck.cards : [];
    var groups = Object.assign({}, deck.groups || {});
    var cats = Object.assign({}, deck.cats || {});
    var hasCatField = false;
    var hasTagsField = false;

    cards.forEach(function (c, idx) {
      if (!c.i) c.i = 'c' + (idx + 1);
      if (c.g == null && c.d != null) c.g = c.d;
      if (c.g == null) c.g = '';
      if (c.c == null) c.c = '';
      if (!Array.isArray(c.tags)) c.tags = [];
      if (!c.fmt) c.fmt = 'html';
      if (c.g && !groups[c.g]) groups[c.g] = c.g;
      if (c.c) {
        hasCatField = true;
        if (!cats[c.c]) cats[c.c] = c.c;
      }
      if (c.tags.length) hasTagsField = true;
    });

    // 如果没有专门的 c（类型），但有 tags，就用 tags 做第二筛选维
    var catMode = hasCatField ? 'cat' : (hasTagsField ? 'tag' : 'none');
    if (catMode === 'tag') {
      cats = {};
      cards.forEach(function (c) {
        c.tags.forEach(function (tg) { if (tg) cats[tg] = tg; });
      });
    }

    deck._groups = groups;
    deck._cats = cats;
    deck._catMode = catMode;
    deck.cards = cards;
    return deck;
  }

  async function selectDeck(deckId, updateUrl) {
    RD.revokeMediaUrls();
    clearInterval(waitTimer);
    waitTimer = null;

    var meta = findMetaById(deckId);
    if (!meta) {
      meta = SITE_INDEX[0] || LOCAL_DECKS[0] || null;
    }

    if (!meta) {
      ACTIVE_META = null;
      ACTIVE_DECK = null;
      renderEmptyNoDeck();
      return;
    }

    try {
      var deck = await loadDeckContent(meta);
      ACTIVE_META = meta;
      ACTIVE_DECK = normalizeDeckCards(deck);
      STATE.activeDeckId = ACTIVE_DECK.id;
      DECK_STATE = DB.ensureDeckState(STATE, ACTIVE_DECK.id, ACTIVE_DECK);
      DB.saveState(STATE);
      RUSH = 0;

      if (updateUrl) {
        try {
          var u = new URL(location.href);
          u.searchParams.set('deck', ACTIVE_DECK.id);
          history.replaceState(null, '', u.pathname + u.search);
        } catch (e) {}
      }

      renderDeckHeader();
      initSelects();
      next();
    } catch (e) {
      alert('打开卡组失败：' + e.message);
    }
  }

  function renderEmptyNoDeck() {
    $('#deckTitle').textContent = '暂无卡组';
    $('#deckSubtitle').textContent = '点击右上「+ 导入 Anki」导入卡包';
    $('#deckBanner').classList.add('hide');
    $('#cQ').textContent = '还没有可用卡组，点击上方「+ 导入 Anki」或拖拽 .apkg / .txt / .json 文件到这里开始学习。';
    $('#cA').innerHTML = '';
    $('#cHint').textContent = '';
    updateStats();
  }

  function renderDeckHeader() {
    if (!ACTIVE_DECK) return;
    $('#deckTitle').textContent = ACTIVE_DECK.title || ACTIVE_DECK.id;
    document.title = (ACTIVE_DECK.title || '记忆卡') + ' · AnkiCards';
    $('#deckSubtitle').textContent = ACTIVE_DECK.subtitle
      || (ACTIVE_DECK.source === 'local' ? '本机导入卡组 · IndexedDB' : '站内分享卡组');

    var banner = $('#deckBanner');
    var metaEl = $('#deckBannerMeta');
    var pieces = [];
    if (ACTIVE_DECK.author) pieces.push('整理：<b>' + esc(ACTIVE_DECK.author) + '</b>');
    pieces.push('共 <b>' + ACTIVE_DECK.cards.length + '</b> 张');
    if (ACTIVE_DECK.updatedAt) pieces.push('更新：' + esc(ACTIVE_DECK.updatedAt));
    var html = pieces.join(' · ');
    if (ACTIVE_DECK.description) {
      html += '<span class="deck-banner-desc" title="' + esc(ACTIVE_DECK.description) + '"> · ' + esc(ACTIVE_DECK.description) + '</span>';
    }
    metaEl.innerHTML = html;

    var apkgBtn = $('#btnDownloadApkg');
    if (ACTIVE_DECK.apkg) {
      apkgBtn.href = ACTIVE_DECK.apkg;
      apkgBtn.classList.remove('hide');
    } else {
      apkgBtn.classList.add('hide');
    }

    $('#btnShareDeck').style.display = ACTIVE_DECK.source === 'site' ? '' : 'none';
    banner.classList.remove('hide');
  }

  /* ---------- 当前卡组状态代理 ---------- */
  function curP() { return DB.curProfile(DECK_STATE); }
  function uiCfg() { return DECK_STATE.ui; }
  function stateOf(cardId, prof) { return DB.cardStateOf(prof || curP(), cardId); }
  function policyOpts() {
    var u = uiCfg();
    return { studyMode: u.studyMode || 'sm2', masterReps: Number(u.masterReps) || 2 };
  }

  /* ---------- 池子、筛选与调度 ---------- */
  function pool() {
    if (!ACTIVE_DECK) return [];
    var u = uiCfg();
    var g = u.group || 'all';
    var cat = u.cat || 'all';
    var catMode = ACTIVE_DECK._catMode;

    return ACTIVE_DECK.cards.filter(function (c) {
      if (g !== 'all' && c.g !== g) return false;
      if (cat !== 'all') {
        if (catMode === 'cat' && c.c !== cat) return false;
        if (catMode === 'tag' && (!c.tags || c.tags.indexOf(cat) < 0)) return false;
      }
      return true;
    });
  }

  function counts(prof) {
    var p = prof || curP();
    var t = nowMs();
    var ps = pool();
    var studied = 0, done = 0, due = 0, fresh = 0, consolidated = 0;
    for (var i = 0; i < ps.length; i++) {
      var s = p.cards[ps[i].i];
      if (!s || s.st === 'new') { fresh++; continue; }
      studied++;
      if (s.st === 'done') { done++; continue; }
      if (s.st === 'review' && (s.ivl || 0) >= 21) consolidated++;
      if (s.due <= t) due++;
    }
    return {
      total: ps.length,
      studied: studied,
      done: done,
      consolidated: consolidated,
      due: due,
      fresh: fresh,
      waiting: due + fresh
    };
  }

  function pick() {
    var t = nowMs();
    var p = curP();
    var due = [];
    var news = [];
    var ps = pool();
    for (var i = 0; i < ps.length; i++) {
      var c = ps[i];
      var s = stateOf(c.i, p);
      if (s.st === 'done') continue;
      if (s.st === 'new') news.push(c);
      else if (s.due <= t) due.push(c);
    }
    var rank = function (s) { return s.st === 'relearn' ? 0 : (s.st === 'learn' ? 1 : 2); };
    due.sort(function (a, b) {
      var ra = rank(p.cards[a.i]);
      var rb = rank(p.cards[b.i]);
      if (ra !== rb) return ra - rb;
      return p.cards[a.i].due - p.cards[b.i].due;
    });
    if (due.length) return due[0];
    if (news.length) return news[Math.floor(Math.random() * news.length)];
    return null;
  }

  function nextDueTime() {
    var t = nowMs();
    var p = curP();
    var min = Infinity;
    var ps = pool();
    for (var i = 0; i < ps.length; i++) {
      var s = p.cards[ps[i].i];
      if (s && s.st !== 'new' && s.st !== 'done' && s.due > t) {
        min = Math.min(min, s.due);
      }
    }
    return isFinite(min) ? min : 0;
  }

  function predictLabel(s, g) {
    if (!s || !DECK_STATE) return '—';
    var n = DB.computeNext(s, g, nowMs(), policyOpts());
    if (n.st === 'done') return '已掌握';
    return DB.fmtDur(n.due - nowMs());
  }

  function tagOf(s) {
    var pol = policyOpts();
    if (s.st === 'done') return { t: '已掌握', c: 'done' };
    if (s.st === 'new') return { t: '新卡', c: 'new' };
    if (s.st === 'learn' || s.st === 'relearn') {
      var prefix = s.st === 'relearn' ? '重学' : '学习中';
      var cls = s.st === 'relearn' ? 'rel' : '';
      if (pol.studyMode === 'cram') {
        var need = Math.max(1, pol.masterReps - (Number(s.reps) || 0));
        return { t: prefix + ' · 再答对 ' + need + ' 次即归档（' + DB.fmtDur(s.due - nowMs()) + '后）', c: cls };
      }
      return { t: prefix + ' · ' + DB.fmtDur(s.due - nowMs()) + '后复习', c: cls };
    }
    return { t: '间隔 ' + s.ivl + ' 天 · 第 ' + Math.max(1, s.reps) + ' 次', c: '' };
  }

  /* ---------- 渲染与交互 ---------- */
  function updateStats() {
    if (!ACTIVE_DECK || !DECK_STATE) {
      $('#sLearned').textContent = '0';
      $('#sTotal').textContent = '0';
      $('#sDone').textContent = '0';
      $('#sAcc').textContent = '–';
      $('#sToday').textContent = '0';
      $('#sStreak').textContent = '0';
      $('#sDue').textContent = '0';
      $('#barFill').style.width = '0%';
      return;
    }

    var c = counts();
    var p = curP();
    var u = uiCfg();
    var tot = (p.stats.right || 0) + (p.stats.wrong || 0);
    var today = p.days[DB.dayKey(Date.now())] || 0;
    var streak = 0;
    var d = new Date();
    for (var i = 0; i < 3650; i++) {
      var k = DB.dayKey(d.getTime());
      if (p.days[k]) { streak++; d.setDate(d.getDate() - 1); }
      else break;
    }

    $('#sLearned').textContent = c.studied;
    $('#sTotal').textContent = c.total;
    $('#sDone').textContent = u.studyMode === 'cram' ? c.done : (c.done + c.consolidated);
    $('#sAcc').textContent = tot ? Math.round((p.stats.right || 0) / tot * 100) + '%' : '–';
    $('#sToday').textContent = today;
    $('#sStreak').textContent = streak;
    $('#sDue').textContent = c.waiting;
    $('#barFill').style.width = (c.total ? (c.studied / c.total * 100) : 0) + '%';
    $('#pName').textContent = p.name;

    var isClozeMode = (u.mode || 'cloze') === 'cloze';
    $('#btnMode').textContent = isClozeMode ? '挖空模式' : '翻卡模式';
    $('#btnMode').classList.toggle('on', isClozeMode);
    $('#btnPolicyBadge').textContent = u.studyMode === 'cram'
      ? ('考前突击 · ' + (u.masterReps || 2) + '次归档')
      : '长期记忆 · SM-2';
  }

  function renderCard() {
    clearInterval(waitTimer);
    waitTimer = null;
    RD.stopAudio();

    var c = CUR;
    var s = stateOf(c.i);
    var tag = tagOf(s);
    var u = uiCfg();

    $('#cGroup').textContent = c.g ? (ACTIVE_DECK._groups[c.g] || c.g) : '';
    var catTxt = c.c ? (ACTIVE_DECK._cats[c.c] || c.c) : ((c.tags && c.tags.length) ? c.tags.slice(0, 2).join(' · ') : '');
    $('#cCat').textContent = catTxt;

    var srcTag = $('#cDeckSource');
    if (ACTIVE_DECK.source === 'local') {
      srcTag.textContent = '本机卡组';
      srcTag.classList.remove('hide');
    } else {
      srcTag.classList.add('hide');
    }

    var tg = $('#cTag');
    tg.textContent = tag.t;
    tg.className = 'tag ' + tag.c;

    var q = $('#cQ');
    var a = $('#cA');
    var fmt = c.fmt || 'text';
    var clozeNum = Number(c.cloze) || 0;
    var frontHasCloze = RD.hasActiveCloze(c.f, clozeNum);
    var backHasCloze = RD.hasActiveCloze(c.b, clozeNum);
    var hasBack = !!(c.b && String(c.b).trim());

    q.classList.toggle('tf', c.c === 'trap');
    q.classList.toggle('text-fmt', fmt === 'text');

    var isQaMode = u.mode === 'qa';
    var shouldMaskBack = false;
    var showFrontKeys = false;
    var showBackKeys = false;

    if (frontHasCloze) {
      // Anki Cloze 类（正面挖空，背面为额外笔记）
      showFrontKeys = false;
      showBackKeys = isQaMode;
      shouldMaskBack = hasBack;
    } else if (backHasCloze) {
      // 网安类（正面提问，背面带挖空）
      showFrontKeys = true;
      showBackKeys = isQaMode;
      shouldMaskBack = isQaMode && hasBack;
    } else {
      // 普通 Basic 问答卡：无论何种模式都先遮罩背面，避免剧透
      showFrontKeys = true;
      showBackKeys = true;
      shouldMaskBack = hasBack;
    }

    RD.renderFieldInto(q, c.f, {
      fmt: fmt,
      showKeys: showFrontKeys,
      cloze: clozeNum,
      deckMeta: ACTIVE_DECK
    });

    a.classList.toggle('empty-back', !hasBack);
    a.classList.toggle('masked', shouldMaskBack);
    RD.renderFieldInto(a, c.b, {
      fmt: fmt,
      showKeys: showBackKeys,
      cloze: clozeNum,
      deckMeta: ACTIVE_DECK
    });

    var hasFrontWord = !!q.querySelector('.word-block');
    var hasBackSection = !!a.querySelector('.section-card, .ex-item, .meaning-line');
    $('#card').classList.toggle('has-front-word-block', hasFrontWord && hasBackSection);

    var hintLeft = '';
    if (frontHasCloze && hasBack) {
      hintLeft = '点 […] 揭示挖空，点解析区或按空格查看全部';
    } else if (frontHasCloze) {
      hintLeft = '点 […] 揭示挖空，或按空格揭开';
    } else if (shouldMaskBack) {
      hintLeft = '点答案区或按空格揭开';
    } else {
      hintLeft = '点「…」逐个揭示，或按空格揭开全部';
    }
    $('#cHint').innerHTML = '<span>' + esc(hintLeft) + ' · 快捷键：1 不会 / 2 模糊 / 3 会</span><span>' + esc(c.i) + '</span>';

    document.querySelector('[data-g="1"] small').textContent = predictLabel(s, 1);
    document.querySelector('[data-g="2"] small').textContent = predictLabel(s, 2);
    document.querySelector('[data-g="3"] small').textContent = predictLabel(s, 3);
    updateStats();
  }

  function revealAll() {
    if (!CUR) return;
    var q = $('#cQ');
    var a = $('#cA');
    q.querySelectorAll('.blank').forEach(function (b) {
      RD.revealBlankButton(b, q, ACTIVE_DECK);
    });
    a.classList.remove('masked');
    a.querySelectorAll('.blank').forEach(function (b) {
      RD.revealBlankButton(b, a, ACTIVE_DECK);
    });
  }

  function renderWait(ts) {
    clearInterval(waitTimer);
    $('#cGroup').textContent = '等待';
    $('#cCat').textContent = '';
    $('#cDeckSource').classList.add('hide');
    var tg = $('#cTag'); tg.textContent = ''; tg.className = 'tag';

    var tick = function () {
      var left = ts - nowMs();
      if (left <= 0) { clearInterval(waitTimer); next(); return; }
      $('#cQ').textContent = '本批学完了，下一张 ' + DB.fmtDur(left) + ' 后到期';
    };
    tick();
    $('#cA').classList.remove('masked', 'empty-back');
    $('#cA').innerHTML = '<div class="line"><button type="button" class="ghost" id="skipWait">跳过等待，立即复习</button></div>';
    $('#cHint').innerHTML = '<span>也可以先休息一会，到点会自动出现（间隔仍按正常规则计算）</span>';
    updateStats();
    waitTimer = setInterval(tick, 1000);
  }

  function renderDone() {
    clearInterval(waitTimer);
    waitTimer = null;
    $('#cGroup').textContent = '完成';
    $('#cCat').textContent = '';
    $('#cDeckSource').classList.add('hide');
    var tg = $('#cTag'); tg.textContent = ''; tg.className = 'tag';

    $('#cQ').textContent = '本存档这一轮全部学完了 🎉';
    var c = counts(), p = curP(), tot = (p.stats.right || 0) + (p.stats.wrong || 0);
    $('#cA').classList.remove('masked', 'empty-back');
    $('#cA').innerHTML = '<div class="line">已学 ' + c.studied + '/' + c.total + ' 张（已掌握 ' + c.done + '）· 累计作答 ' + tot + ' 次（会 ' + (p.stats.right || 0) + ' / 需加强 ' + (p.stats.wrong || 0) + '）</div>'
      + '<div class="line">正确率 ' + (tot ? Math.round((p.stats.right || 0) / tot * 100) : 0) + '%</div>'
      + '<div class="line"><button type="button" class="ghost" id="skipWait">再来一轮（重置本存档）</button></div>';
    $('#cHint').innerHTML = '<span>可以去右上角「存档」里新建一个第 2 遍，或切换到其它卡组。</span>';
    updateStats();
    setTimeout(showDoneModal, 120);
  }

  function showDoneModal() {
    var c = counts(), p = curP(), tot = (p.stats.right || 0) + (p.stats.wrong || 0);
    $('#doneTitle').textContent = '本存档这一轮完成 🎉';
    $('#doneAcc').textContent = (tot ? Math.round((p.stats.right || 0) / tot * 100) : 0) + '%';
    $('#doneInfo').textContent = '已学 ' + c.studied + '/' + c.total + ' 张（已掌握 ' + c.done + '）· 累计作答 ' + tot + ' 次';
    var soon = 0;
    var t = nowMs() + DB.DAY;
    var ps = pool();
    for (var i = 0; i < ps.length; i++) {
      var s = p.cards[ps[i].i];
      if (s && s.st !== 'new' && s.st !== 'done' && s.due <= t && s.due > nowMs()) soon++;
    }
    $('#doneNext2').textContent = '24 小时内还会到期 ' + soon + ' 张';
    $('#doneModal').classList.remove('hide');
  }

  function next() {
    if (!ACTIVE_DECK) return;
    CUR = pick();
    if (CUR) {
      renderCard();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    var nd = nextDueTime();
    if (nd) renderWait(nd);
    else renderDone();
  }

  function grade(g) {
    if (!CUR || !ACTIVE_DECK) return;
    var p = curP();
    var s = stateOf(CUR.i, p);
    var t = nowMs();
    Object.assign(s, DB.computeNext(s, g, t, policyOpts()));
    s.last = t;
    var k = DB.dayKey(Date.now());
    p.days[k] = (p.days[k] || 0) + 1;
    if (g === 3) p.stats.right = (p.stats.right || 0) + 1;
    else p.stats.wrong = (p.stats.wrong || 0) + 1;
    DB.saveState(STATE);
    markDirty();
    next();
  }

  /* ---------- 筛选下拉框 ---------- */
  function initSelects() {
    if (!ACTIVE_DECK) return;
    var gEl = $('#selGroup');
    var cEl = $('#selCat');
    var u = uiCfg();

    var gKeys = Object.keys(ACTIVE_DECK._groups || {});
    if (gKeys.length) {
      gEl.classList.remove('hide');
      var gLabel = ACTIVE_DECK.groupLabel || '全部分组';
      gEl.innerHTML = '<option value="all">' + esc(gLabel) + '</option>' +
        gKeys.map(function (k) { return '<option value="' + esc(k) + '">' + esc(ACTIVE_DECK._groups[k]) + '</option>'; }).join('');
      if (u.group !== 'all' && !ACTIVE_DECK._groups[u.group]) u.group = 'all';
      gEl.value = u.group;
    } else {
      gEl.classList.add('hide');
      u.group = 'all';
    }

    var cKeys = Object.keys(ACTIVE_DECK._cats || {});
    if (cKeys.length && ACTIVE_DECK._catMode !== 'none') {
      cEl.classList.remove('hide');
      var cLabel = ACTIVE_DECK.catLabel || (ACTIVE_DECK._catMode === 'tag' ? '全部标签' : '全部类型');
      cEl.innerHTML = '<option value="all">' + esc(cLabel) + '</option>' +
        cKeys.map(function (k) { return '<option value="' + esc(k) + '">' + esc(ACTIVE_DECK._cats[k]) + '</option>'; }).join('');
      if (u.cat !== 'all' && !ACTIVE_DECK._cats[u.cat]) u.cat = 'all';
      cEl.value = u.cat;
    } else {
      cEl.classList.add('hide');
      u.cat = 'all';
    }
    DB.saveState(STATE);
  }

  /* ---------- 卡组库弹窗 ---------- */
  function deckProgressSummary(meta) {
    var ds = STATE.decks[meta.id];
    var total = meta.count || (meta.cards ? meta.cards.length : 0);
    if (!ds || !ds.profiles || !ds.profiles.length) return { studied: 0, done: 0, total: total };
    var p = DB.curProfile(ds);
    var studied = 0, done = 0;
    Object.keys(p.cards || {}).forEach(function (cid) {
      var s = p.cards[cid];
      if (s && s.st && s.st !== 'new') {
        studied++;
        if (s.st === 'done') done++;
      }
    });
    return { studied: studied, done: done, total: total };
  }

  function renderDeckHubItem(meta, isLocal) {
    var sum = deckProgressSummary(meta);
    var pct = sum.total ? Math.min(100, Math.round(sum.studied / sum.total * 100)) : 0;
    var active = ACTIVE_DECK && ACTIVE_DECK.id === meta.id;
    var badge = isLocal
      ? '<span class="badge-chip local">本机导入</span>'
      : '<span class="badge-chip site">公开分享</span>';

    var acts = '<div class="ditem-acts">'
      + '<button type="button" class="ghost ' + (active ? 'on' : '') + '" data-dact="open" data-did="' + esc(meta.id) + '">' + (active ? '当前正在学' : '切换学习') + '</button>'
      + '<button type="button" class="ghost" data-dact="export" data-did="' + esc(meta.id) + '">导出分享包</button>';

    if (!isLocal && meta.apkg) {
      acts += '<a class="ghost" href="' + esc(meta.apkg) + '" target="_blank" rel="noopener">下载 .apkg</a>';
    }
    if (!isLocal) {
      acts += '<button type="button" class="ghost" data-dact="share" data-did="' + esc(meta.id) + '">复制链接</button>';
    }
    if (isLocal) {
      acts += '<button type="button" class="ghost danger" data-dact="del" data-did="' + esc(meta.id) + '">删除</button>';
    }
    acts += '</div>';

    return '<div class="ditem ' + (active ? 'on' : '') + '">'
      + '<div class="ditem-head">'
      + '<div class="dname">' + esc(meta.title || meta.id) + badge + '</div>'
      + '<span class="dmeta" style="margin:0">' + sum.studied + '/' + sum.total + ' 张（' + pct + '%）</span>'
      + '</div>'
      + '<div class="dmeta">' + esc(meta.description || meta.subtitle || '') + '</div>'
      + '<div class="pbar"><i style="width:' + pct + '%"></i></div>'
      + acts
      + '</div>';
  }

  function openDeckModal() {
    var siteBox = $('#dmSiteList');
    var localBox = $('#dmLocalList');
    siteBox.innerHTML = SITE_INDEX.length
      ? SITE_INDEX.map(function (m) { return renderDeckHubItem(m, false); }).join('')
      : '<div class="st">暂无站内分享卡组。</div>';
    localBox.innerHTML = LOCAL_DECKS.length
      ? LOCAL_DECKS.map(function (m) { return renderDeckHubItem(m, true); }).join('')
      : '<div class="st">还没有本地导入的卡组。点击右上「+ 导入 Anki」或直接把 <code>.apkg</code> 拖进页面即可导入。</div>';
    $('#deckModal').classList.remove('hide');
  }

  function closeDeckModal() { $('#deckModal').classList.add('hide'); }

  async function handleExportDeckById(deckId) {
    var meta = findMetaById(deckId);
    if (!meta) return;
    var full = (ACTIVE_DECK && ACTIVE_DECK.id === deckId) ? ACTIVE_DECK : await loadDeckContent(meta);
    if (full.source === 'local') {
      var mediaRecs = await DB.idbListMediaForDeck(full.id);
      if (mediaRecs.length) {
        await IMP.exportDeckZip(full, mediaRecs);
        return;
      }
    }
    IMP.exportDeckJson(full);
  }

  /* ---------- 卡片浏览器 ---------- */
  function stripTags(html) {
    var s = String(html || '');
    if (s.indexOf('card-shell') >= 0) {
      var tpl = document.createElement('template');
      tpl.innerHTML = s;
      var root = tpl.content;
      var meanings = Array.prototype.slice.call(root.querySelectorAll('.meaning-line'));
      if (meanings.length) {
        return meanings.map(function (m) { return m.textContent.trim(); }).join('；');
      }
      var word = root.querySelector('.word');
      var phonetic = root.querySelector('.phonetic');
      if (word) {
        return (word.textContent.trim() + ' ' + (phonetic ? phonetic.textContent.trim() : '')).trim();
      }
    }
    return s
      .replace(/\{\{c\d+::([\s\S]*?)\}\}/gi, function (_, body) {
        return '[' + body.split('::')[0] + ']';
      })
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function renderBrowseList() {
    if (!ACTIVE_DECK) return;
    var kw = String($('#bmSearch').value || '').trim().toLowerCase();
    var stFilter = $('#bmFilter').value || 'all';
    var p = curP();
    var matched = ACTIVE_DECK.cards.filter(function (c) {
      var s = p.cards[c.i];
      var st = (s && s.st) || 'new';
      if (stFilter === 'new' && st !== 'new') return false;
      if (stFilter === 'learning' && (st === 'new' || st === 'done')) return false;
      if (stFilter === 'done' && st !== 'done') return false;
      if (!kw) return true;
      var hay = (c.f + ' ' + c.b + ' ' + c.g + ' ' + c.c + ' ' + (c.tags || []).join(' ')).toLowerCase();
      return hay.indexOf(kw) >= 0;
    });

    $('#bmCount').textContent = matched.length + '/' + ACTIVE_DECK.cards.length;
    var slice = matched.slice(0, 120);
    var html = slice.map(function (c) {
      var s = p.cards[c.i];
      var tag = tagOf(s || DB.blankCardState());
      return '<div class="preview-card" style="margin-bottom:8px">'
        + '<div style="display:flex;justify-content:space-between;align-items:center;gap:8px;font-size:12px;color:var(--fg-dim);margin-bottom:4px;flex-wrap:wrap">'
        + '<span>' + esc(c.g || '未分组') + (c.c ? ' · ' + esc(c.c) : '') + '</span>'
        + '<span style="display:inline-flex;align-items:center;gap:6px">'
        + '<span>' + esc(tag.t) + '</span>'
        + '<button type="button" class="mini-btn" data-jump-card="' + esc(c.i) + '">练习此卡</button>'
        + '</span>'
        + '</div>'
        + '<div class="pf">' + esc(stripTags(c.f).slice(0, 180)) + '</div>'
        + (c.b ? '<div class="pb">' + esc(stripTags(c.b).slice(0, 200)) + '</div>' : '')
        + '</div>';
    }).join('');

    if (matched.length > 120) {
      html += '<div class="st">仅展示前 120 条，请输入关键词缩小范围。</div>';
    }
    $('#bmList').innerHTML = html || '<div class="st">没有匹配的卡片。</div>';
  }

  /* ---------- Anki 导入向导 ---------- */
  function openImportModal() {
    $('#imStep1').classList.remove('hide');
    $('#imStep2').classList.add('hide');
    $('#imStatus').textContent = '';
    $('#importModal').classList.remove('hide');
  }

  function closeImportModal() { $('#importModal').classList.add('hide'); }

  async function handleImportFile(file) {
    if (!file) return;
    openImportModal();
    $('#imStatus').textContent = '正在解析 ' + file.name + '（首次解析 .apkg 需加载本地 SQLite 引擎）…';
    try {
      PARSED_IMPORT = await IMP.parseFile(file);
      showImportStep2();
    } catch (e) {
      PARSED_IMPORT = null;
      $('#imStatus').textContent = '❌ 解析失败：' + e.message;
    }
  }

  function readImportConfigFromDom() {
    if (!PARSED_IMPORT) return null;
    if (PARSED_IMPORT.sourceKind !== 'direct') {
      PARSED_IMPORT.noteTypes.forEach(function (nt) {
        var box = document.querySelector('[data-nt-id="' + nt.id + '"]');
        if (!box) return;
        var tmplCb = box.querySelector('input[data-role="use-tmpl"]');
        if (tmplCb) {
          nt.useTemplate = tmplCb.checked;
          var manual = box.querySelector('.manual-fields');
          if (manual) manual.style.display = nt.useTemplate ? 'none' : '';
        }
        var fChecks = Array.prototype.slice.call(box.querySelectorAll('input[data-side="front"]:checked'));
        var bChecks = Array.prototype.slice.call(box.querySelectorAll('input[data-side="back"]:checked'));
        nt.frontFields = fChecks.map(function (el) { return Number(el.value); });
        nt.backFields = bChecks.map(function (el) { return Number(el.value); });
        var sp = box.querySelector('input[data-role="split-cloze"]');
        if (sp) nt.splitCloze = sp.checked;
      });
    }
    return {
      id: $('#imId').value.trim(),
      title: $('#imTitle').value.trim(),
      author: $('#imAuthor').value.trim(),
      description: $('#imDesc').value.trim(),
      studyMode: $('#imPolicy').value,
      masterReps: 2,
      groupSource: $('#imGroupSrc').value,
      catSource: $('#imCatSrc').value,
      noteTypes: PARSED_IMPORT.noteTypes
    };
  }

  function renderImportPreview() {
    if (!PARSED_IMPORT) return;
    var cfg = readImportConfigFromDom();
    var built = IMP.buildDeckFromParsed(PARSED_IMPORT, cfg);
    var previewMeta = Object.assign({}, built.deck);
    if (built.mediaEntries && built.mediaEntries.length) {
      var memMap = {};
      built.mediaEntries.forEach(function (m) {
        memMap[m.name] = m;
        memMap[String(m.name || '').toLowerCase()] = m;
      });
      previewMeta.memoryMedia = memMap;
    }
    var previewEl = $('#imPreview');
    previewEl.innerHTML = '';

    var sample = built.deck.cards.slice(0, 3);
    if (!sample.length) {
      previewEl.innerHTML = '<div class="st">当前字段映射下未生成卡片，请至少勾选一个正面字段。</div>';
      return;
    }
    sample.forEach(function (c) {
      var box = document.createElement('div');
      box.className = 'preview-card';
      var pf = document.createElement('div');
      pf.className = 'pf';
      var pb = document.createElement('div');
      pb.className = 'pb';
      RD.renderFieldInto(pf, c.f, { fmt: c.fmt, showKeys: false, cloze: c.cloze, deckMeta: previewMeta });
      if (c.b) RD.renderFieldInto(pb, c.b, { fmt: c.fmt, showKeys: false, cloze: c.cloze, deckMeta: previewMeta });
      else pb.textContent = '（无背面内容）';
      if (pf.querySelector('.word-block') && pb.querySelector('.section-card')) {
        pb.querySelectorAll('.top-meta, .word-block').forEach(function (el) { el.remove(); });
      }
      box.appendChild(pf);
      box.appendChild(pb);
      previewEl.appendChild(box);
    });

    $('#imConfirm').textContent = '确认导入到本地库（共 ' + built.deck.cards.length + ' 张）';
  }

  function showImportStep2() {
    var p = PARSED_IMPORT;
    $('#imStep1').classList.add('hide');
    $('#imStep2').classList.remove('hide');

    if (p.sourceKind === 'direct') {
      $('#imTitle').value = p.deck.title || '';
      $('#imId').value = p.deck.id || '';
      $('#imAuthor').value = p.deck.author || '';
      $('#imDesc').value = p.deck.description || '';
      $('#imPolicy').value = p.deck.studyMode || 'sm2';
      $('#imGroupSrc').parentElement.style.display = 'none';
      $('#imCatSrc').parentElement.style.display = 'none';
      $('#imTemplatesWrap').innerHTML = '<div class="st">已识别完整分享包：<b>' + esc(p.deck.title) + '</b>（' + p.deck.cards.length + ' 张卡片，' + p.mediaEntries.length + ' 个媒体文件）</div>';
    } else {
      $('#imTitle').value = p.title || '';
      $('#imId').value = p.suggestedId || '';
      $('#imAuthor').value = '';
      $('#imDesc').value = p.description || '';
      var hasCloze = p.noteTypes.some(function (nt) { return nt.isCloze; });
      $('#imPolicy').value = 'sm2';
      $('#imGroupSrc').parentElement.style.display = '';
      $('#imCatSrc').parentElement.style.display = '';

      // 动态补充按字段分组选项（适合如「旗标 / 单元 / 章节」字段）
      var groupSelect = $('#imGroupSrc');
      var allFieldNames = [];
      p.noteTypes.forEach(function (nt) {
        (nt.fields || []).forEach(function (fn) {
          if (allFieldNames.indexOf(fn) < 0) allFieldNames.push(fn);
        });
      });
      var optHtml = '<option value="deck">按 Anki 子卡组名称</option>'
        + '<option value="tag">按第一条标签</option>';
      allFieldNames.forEach(function (fn) {
        optHtml += '<option value="field:' + esc(fn) + '">按字段「' + esc(fn) + '」</option>';
      });
      optHtml += '<option value="none">不分组</option>';
      groupSelect.innerHTML = optHtml;

      var deckPaths = Object.values(p.deckMap || {}).filter(function (n) { return n && n !== 'Default' && n !== '默认'; });
      var hasSubDecks = deckPaths.some(function (n) { return n.indexOf('::') >= 0; });
      var preferredGroupField = allFieldNames.find(function (fn) { return /^(旗标|标签|分类|章节|单元|unit|chapter|category|group|flag)$/i.test(fn.trim()); });
      if (!hasSubDecks && preferredGroupField) {
        groupSelect.value = 'field:' + preferredGroupField;
      } else {
        groupSelect.value = 'deck';
      }

      var tHtml = '<h4>模板排版与字段映射（识别出 ' + p.noteTypes.length + ' 个模板，' + p.mediaEntries.length + ' 个媒体文件）</h4>';
      p.noteTypes.forEach(function (nt) {
        tHtml += '<div class="tpl-box" data-nt-id="' + esc(nt.id) + '">'
          + '<div class="tpl-head">'
          + '<span>' + esc(nt.name) + '（' + nt.noteCount + ' 条笔记' + (nt.isCloze ? ' · 挖空模板' : '') + '）</span>'
          + '<span style="display:flex;gap:8px;flex-wrap:wrap">'
          + (nt.hasTemplate
            ? '<label class="fcheck"><input type="checkbox" data-role="use-tmpl" ' + (nt.useTemplate ? 'checked' : '') + '> 保留 Anki 模板排版（自动适配 Everforest）</label>'
            : '')
          + (nt.isCloze
            ? '<label class="fcheck"><input type="checkbox" data-role="split-cloze" ' + (nt.splitCloze ? 'checked' : '') + '> 按 {{cN}} 拆卡</label>'
            : '')
          + '</span>'
          + '</div>'
          + '<div class="manual-fields" style="display:' + (nt.useTemplate ? 'none' : '') + '">'
          + '<div class="st" style="margin-top:8px">正面字段：</div>'
          + '<div class="field-checks">'
          + nt.fields.map(function (fn, idx) {
              var checked = nt.frontFields.indexOf(idx) >= 0 ? 'checked' : '';
              return '<label class="fcheck"><input type="checkbox" data-side="front" value="' + idx + '" ' + checked + '>' + esc(fn) + '</label>';
            }).join('')
          + '</div>'
          + '<div class="st" style="margin-top:8px">背面 / 解析字段：</div>'
          + '<div class="field-checks">'
          + nt.fields.map(function (fn, idx) {
              var checked = nt.backFields.indexOf(idx) >= 0 ? 'checked' : '';
              return '<label class="fcheck"><input type="checkbox" data-side="back" value="' + idx + '" ' + checked + '>' + esc(fn) + '</label>';
            }).join('')
          + '</div>'
          + '</div>'
          + '</div>';
      });
      $('#imTemplatesWrap').innerHTML = tHtml;
      if (hasCloze) {
        $('#imDesc').value = p.description;
      }
    }
    renderImportPreview();
  }

  async function confirmImport() {
    if (!PARSED_IMPORT) return;
    var cfg = readImportConfigFromDom();
    if (!cfg.id) { alert('请填写卡组 ID'); return; }
    if (!/^[a-z0-9\u4e00-\u9fa5_-]+$/i.test(cfg.id)) {
      alert('卡组 ID 只能包含字母、数字、汉字、横线和下划线');
      return;
    }
    if (SITE_INDEX.some(function (d) { return d.id === cfg.id; })) {
      alert('该 ID 与站内公开卡组重名，请换一个 ID（例如加后缀 -my）');
      return;
    }

    var existLocal = LOCAL_DECKS.some(function (d) { return d.id === cfg.id; });
    if (existLocal && !confirm('本地已有 ID 为「' + cfg.id + '」的卡组，确定更新覆盖其卡片内容？（学习进度会保留）')) {
      return;
    }

    var built = IMP.buildDeckFromParsed(PARSED_IMPORT, cfg);
    if (!built.deck.cards.length) {
      alert('没有生成任何卡片，请检查字段映射。');
      return;
    }

    var btn = $('#imConfirm');
    btn.disabled = true;
    btn.textContent = '正在写入本地存储…';
    try {
      await DB.idbPutDeck(built.deck, built.mediaEntries);
      await loadCatalog();
      closeImportModal();
      closeDeckModal();
      await selectDeck(built.deck.id, true);
    } catch (e) {
      alert('保存失败：' + e.message);
    } finally {
      btn.disabled = false;
      btn.textContent = '确认导入到本地库';
    }
  }

  /* ---------- 存档与设置面板 ---------- */
  function renderPanel() {
    if (!ACTIVE_DECK || !DECK_STATE) return;
    var p = curP();
    var u = uiCfg();

    $('#setPolicy').value = u.studyMode || 'sm2';
    $('#setMasterReps').value = Number(u.masterReps) || 2;
    $('#setMasterWrap').style.display = u.studyMode === 'cram' ? '' : 'none';

    var ids = Object.keys(p.cards).filter(function (k) { return p.cards[k].st === 'done'; });
    $('#prestore').textContent = '恢复「已掌握」（' + ids.length + ' 张）';
    var sum = $('#doneList summary');
    if (sum) sum.textContent = '查看已掌握清单（' + ids.length + ' 张）';
    var box = $('#doneItems');
    if (box) {
      box.innerHTML = ids.length
        ? ids.map(function (id) {
            var card = ACTIVE_DECK.cards.find(function (x) { return x.i === id; });
            if (!card) return '';
            return '<div class="drow"><span>' + esc(stripTags(card.f).slice(0, 100)) + '</span><button type="button" class="ghost" data-restore="' + esc(id) + '">恢复</button></div>';
          }).join('')
        : '<div class="st" style="margin:0">还没有「已掌握」的卡片。</div>';
    }

    var ps = pool();
    $('#plist').innerHTML = DECK_STATE.profiles.map(function (prof) {
      var learned = 0, doneN = 0;
      for (var i = 0; i < ps.length; i++) {
        var s = prof.cards[ps[i].i];
        if (s && s.st !== 'new') {
          learned++;
          if (s.st === 'done') doneN++;
        }
      }
      var tot = (prof.stats.right || 0) + (prof.stats.wrong || 0);
      var acc = tot ? Math.round((prof.stats.right || 0) / tot * 100) : 0;
      return '<button type="button" class="pitem ' + (prof.id === DECK_STATE.currentProfileId ? 'on' : '') + '" data-id="' + esc(prof.id) + '">'
        + '<div class="pname">' + esc(prof.name) + (prof.id === DECK_STATE.currentProfileId ? ' · 当前' : '') + '</div>'
        + '<div class="pmeta">已学 ' + learned + '/' + ps.length + '（已掌握 ' + doneN + '） · 正确率 ' + acc + '% · 建于 ' + new Date(prof.created).toLocaleDateString() + '</div>'
        + '<div class="pbar"><i style="width:' + (ps.length ? learned / ps.length * 100 : 0) + '%"></i></div>'
        + '</button>';
    }).join('');
  }

  function openPanel() {
    renderPanel();
    renderCloud();
    $('#panelModal').classList.remove('hide');
  }
  function closePanel() { $('#panelModal').classList.add('hide'); }

  /* ---------- 进度导出 / 导入 ---------- */
  function exportProgress() {
    var data = DB.buildProgressSnapshot(STATE);
    var blob = new Blob([JSON.stringify(data)], { type: 'application/json' });
    var a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'ankicards-progress-' + DB.dayKey(Date.now()) + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 5000);
  }

  function applyProgressSnapshot(j, srcLabel) {
    var norm;
    try { norm = DB.normalizeProgressSnapshot(j); }
    catch (e) { alert('数据无效：' + e.message); return false; }

    if (norm.kind === 'legacy-wangan') {
      var nCards = norm.deckState.profiles.reduce(function (acc, p) {
        return acc + Object.values(p.cards || {}).filter(function (s) { return s && s.st && s.st !== 'new'; }).length;
      }, 0);
      if (!confirm('检测到旧版网安记忆卡进度（' + norm.deckState.profiles.length + ' 个存档，' + nCards + ' 张已学），覆盖网安卡组进度？')) return false;
      STATE.decks[norm.deckId] = norm.deckState;
    } else {
      var deckCount = Object.keys(norm.decks).length;
      if (!confirm('用' + srcLabel + '的 ' + deckCount + ' 个卡组进度覆盖当前全部卡组进度，确定？')) return false;
      STATE.decks = norm.decks;
      if (findMetaById(norm.activeDeckId)) STATE.activeDeckId = norm.activeDeckId;
    }

    DB.saveState(STATE);
    RUSH = 0;
    closePanel();
    $('#doneModal').classList.add('hide');
    selectDeck(STATE.activeDeckId, true);
    markDirty();
    return true;
  }

  /* ---------- GitHub Gist 云同步 ---------- */
  function markDirty() {
    if (!SYNC.token || SYNC.dirty) return;
    SYNC.dirty = true;
    DB.saveSync(SYNC);
    renderCloudInfo();
  }

  function cloudMsg(t) { var el = $('#cmsg'); if (el) el.textContent = t; }

  function renderCloudInfo() {
    var on = !!(SYNC.token && SYNC.gistId);
    $('#cloudOff').classList.toggle('hide', on);
    $('#cloudOn').classList.toggle('hide', !on);
    if (!on) return;
    var f = function (t) { return t ? new Date(t).toLocaleString('zh-CN', { hour12: false }) : '—'; };
    $('#cinfo').innerHTML = 'Gist <b>' + esc((SYNC.gistId || '').slice(0, 8)) + '</b>'
      + (SYNC.login ? ' · <b>' + esc(SYNC.login) + '</b>' : '')
      + ' · 上次上传 <b>' + f(SYNC.lastUp) + '</b> · 上次下载 <b>' + f(SYNC.lastDown) + '</b>'
      + (SYNC.dirty ? ' <span class="dot">● 有未上传改动</span>' : '');
  }

  function renderCloud() { renderCloudInfo(); cloudMsg(''); }

  async function gh(path, opts) {
    opts = opts || {};
    var r = await fetch('https://api.github.com' + path, {
      method: opts.method || 'GET',
      headers: Object.assign({
        'Authorization': 'Bearer ' + SYNC.token,
        'Accept': 'application/vnd.github+json',
        'Content-Type': 'application/json'
      }, opts.headers || {}),
      body: opts.body
    });
    if (!r.ok) {
      var t = '';
      try { t = await r.text(); } catch (e) {}
      var hint = r.status === 401 ? '（Token 无效或无 Gists 权限）'
        : r.status === 403 ? '（权限不足或被限流）'
        : r.status === 404 ? '（Gist 不存在）' : '';
      throw new Error('HTTP ' + r.status + ' ' + hint + ' ' + t.slice(0, 100));
    }
    return r.json();
  }

  async function findGist() {
    var list = await gh('/gists?per_page=100');
    var hit = (list || []).find(function (g) {
      return g.files && (g.files[GIST_FILE] || g.files[LEGACY_GIST_FILE]);
    });
    return hit ? hit.id : null;
  }

  async function cloudCreate() {
    var body = { description: 'AnkiCards 复习进度（自动同步）', public: false, files: {} };
    body.files[GIST_FILE] = { content: JSON.stringify(DB.buildProgressSnapshot(STATE)) };
    var j = await gh('/gists', { method: 'POST', body: JSON.stringify(body) });
    SYNC.gistId = j.id;
    SYNC.lastUp = Date.now();
    SYNC.dirty = false;
    DB.saveSync(SYNC);
    cloudMsg('已创建 Gist 并上传当前进度。');
  }

  async function cloudConnect() {
    var inp = $('#ctoken');
    var raw = (inp.value || '').trim();
    if (!raw) { alert('请先粘贴 Token 或同步码'); return; }
    var v = raw.replace(/[\s\u3000]/g, '').replace(/：/g, ':');

    if (/^(acg1|wgs1):/i.test(v)) {
      var o;
      try { o = DB.parseSyncCode(v); }
      catch (e) { alert('同步码无效：' + e.message); return; }
      SYNC.token = o.t; SYNC.gistId = o.g; SYNC.login = o.u || '';
      DB.saveSync(SYNC);
      inp.value = '';
      renderCloudInfo();
      cloudMsg('已配置云同步，点「从 Gist 下载」拉取进度。');
      return;
    }

    if (!/^(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_)/i.test(v)) {
      alert('这串内容不像 GitHub Token 或同步码（acg1: / wgs1:）。');
      return;
    }

    SYNC.token = v; SYNC.gistId = ''; SYNC.login = '';
    var btn = $('#cconnect');
    btn.disabled = true;
    cloudMsg('连接中…');
    try {
      var u = await gh('/user');
      SYNC.login = u.login || '';
      DB.saveSync(SYNC);
      var found = await findGist();
      if (found) {
        SYNC.gistId = found;
        DB.saveSync(SYNC);
        cloudMsg('已找到现有 Gist，可点「从 Gist 下载」拉取进度。');
      } else {
        await cloudCreate();
      }
      inp.value = '';
      renderCloudInfo();
    } catch (e) {
      cloudMsg('失败：' + e.message);
      alert('连接失败：' + e.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function cloudUpload() {
    if (!SYNC.token) { cloudMsg('未连接'); return; }
    var btn = $('#cupload');
    btn.disabled = true;
    cloudMsg('上传中…');
    try {
      if (!SYNC.gistId) {
        await cloudCreate();
      } else {
        var body = { files: {} };
        body.files[GIST_FILE] = { content: JSON.stringify(DB.buildProgressSnapshot(STATE)) };
        await gh('/gists/' + SYNC.gistId, { method: 'PATCH', body: JSON.stringify(body) });
        SYNC.lastUp = Date.now();
        SYNC.dirty = false;
        DB.saveSync(SYNC);
        cloudMsg('上传成功 · ' + new Date().toLocaleTimeString('zh-CN', { hour12: false }));
      }
      renderCloudInfo();
    } catch (e) {
      cloudMsg('上传失败：' + e.message);
    } finally {
      btn.disabled = false;
    }
  }

  async function cloudDownload() {
    if (!SYNC.gistId) { alert('还没有 Gist，请先「连接 / 创建」'); return; }
    var btn = $('#cdownload');
    btn.disabled = true;
    cloudMsg('下载中…');
    try {
      var j = await gh('/gists/' + SYNC.gistId);
      var f = j.files[GIST_FILE] || j.files[LEGACY_GIST_FILE] || Object.values(j.files || {})[0];
      if (!f) throw new Error('Gist 里没有进度文件');
      var content = f.content;
      if (f.truncated && f.raw_url) content = await (await fetch(f.raw_url)).text();
      var obj = JSON.parse(content);
      if (applyProgressSnapshot(obj, '云端')) {
        SYNC.lastDown = Date.now();
        DB.saveSync(SYNC);
        cloudMsg('下载成功并已应用。');
      } else {
        cloudMsg('已取消。');
      }
      renderCloudInfo();
    } catch (e) {
      cloudMsg('下载失败：' + e.message);
    } finally {
      btn.disabled = false;
    }
  }

  function cloudCode() {
    if (!SYNC.token || !SYNC.gistId) { alert('请先连接'); return; }
    var code = DB.encodeSyncCode(SYNC);
    var deckParam = ACTIVE_DECK ? ('deck=' + encodeURIComponent(ACTIVE_DECK.id) + '&') : '';
    var link = location.origin + location.pathname + '?' + deckParam + 'sync=' + encodeURIComponent(code);
    $('#codeBox').classList.remove('hide');
    $('#clink').value = link;
    $('#ccodeval').value = code;
    try { $('#clink').focus(); $('#clink').select(); } catch (e) {}
    var done = function () { cloudMsg('已复制一键链接：手机打开即可自动配置。'); };
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(link).then(done).catch(function () {
        cloudMsg('请手动复制下方链接。');
      });
    } else {
      cloudMsg('请手动复制下方链接。');
    }
  }

  function cloudDisconnect() {
    if (!confirm('断开云同步？（不影响本地进度，Token 会从本机删除）')) return;
    SYNC = { token: '', gistId: '', login: '', lastUp: 0, lastDown: 0, dirty: false };
    DB.saveSync(SYNC);
    renderCloudInfo();
    renderPanel();
  }

  /* ---------- 事件绑定 ---------- */
  function bindEvents() {
    // 正背面点击揭开
    $('#cQ').addEventListener('click', function (e) {
      var b = e.target.closest('.blank');
      if (b) {
        RD.revealBlankButton(b, $('#cQ'), ACTIVE_DECK);
        if (!$('#cQ .blank') && !$('#cA .blank') && $('#cA').classList.contains('masked')) {
          $('#cA').classList.remove('masked');
        }
      }
    });

    $('#cA').addEventListener('click', function (e) {
      var b = e.target.closest('.blank');
      if (b) {
        RD.revealBlankButton(b, $('#cA'), ACTIVE_DECK);
        return;
      }
      if (e.target.id === 'skipWait') {
        if ($('#cQ').textContent.indexOf('全部学完') >= 0) { $('#btnReset').click(); return; }
        RUSH += 15 * 60 * 1000;
        next();
        return;
      }
      if ($('#cA').classList.contains('masked')) revealAll();
    });

    $('#btnReveal').addEventListener('click', revealAll);
    document.querySelectorAll('[data-g]').forEach(function (b) {
      b.addEventListener('click', function () { grade(Number(b.dataset.g)); });
    });

    $('#btnMode').addEventListener('click', function () {
      if (!DECK_STATE) return;
      uiCfg().mode = uiCfg().mode === 'cloze' ? 'qa' : 'cloze';
      DB.saveState(STATE);
      if (CUR) renderCard();
      else updateStats();
    });

    $('#btnPolicyBadge').addEventListener('click', openPanel);

    $('#btnReset').addEventListener('click', function () {
      if (!DECK_STATE) return;
      if (!confirm('重置「' + curP().name + '」的全部学习记录？（其他存档与卡组不受影响）')) return;
      curP().cards = {};
      curP().stats = { right: 0, wrong: 0 };
      curP().days = {};
      RUSH = 0;
      DB.saveState(STATE);
      markDirty();
      $('#doneModal').classList.add('hide');
      next();
    });

    $('#selGroup').addEventListener('change', function () {
      uiCfg().group = $('#selGroup').value;
      DB.saveState(STATE);
      RUSH = 0;
      next();
    });
    $('#selCat').addEventListener('change', function () {
      uiCfg().cat = $('#selCat').value;
      DB.saveState(STATE);
      RUSH = 0;
      next();
    });

    // 横幅按钮
    $('#btnShareDeck').addEventListener('click', function () {
      if (!ACTIVE_DECK) return;
      var url = location.origin + location.pathname + '?deck=' + encodeURIComponent(ACTIVE_DECK.id);
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(url).then(function () {
          $('#btnShareDeck').textContent = '已复制 ✓';
          setTimeout(function () { $('#btnShareDeck').textContent = '复制分享链接'; }, 1800);
        }).catch(function () { prompt('复制卡组分享链接：', url); });
      } else {
        prompt('复制卡组分享链接：', url);
      }
    });
    $('#btnExportDeck').addEventListener('click', function () {
      if (ACTIVE_DECK) handleExportDeckById(ACTIVE_DECK.id);
    });

    // 卡组库弹窗
    $('#btnDecks').addEventListener('click', openDeckModal);
    $('#btnDecksLogo').addEventListener('click', openDeckModal);
    $('#dmClose').addEventListener('click', closeDeckModal);
    $('#dmImportBtn').addEventListener('click', function () { closeDeckModal(); openImportModal(); });
    $('#deckModal').addEventListener('click', function (e) { if (e.target.id === 'deckModal') closeDeckModal(); });
    $('#deckModal').addEventListener('click', async function (e) {
      var btn = e.target.closest('[data-dact]');
      if (!btn) return;
      var act = btn.dataset.dact;
      var did = btn.dataset.did;
      if (act === 'open') {
        closeDeckModal();
        await selectDeck(did, true);
      } else if (act === 'export') {
        await handleExportDeckById(did);
      } else if (act === 'share') {
        var url = location.origin + location.pathname + '?deck=' + encodeURIComponent(did);
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(url).then(function () {
            btn.textContent = '已复制 ✓';
            setTimeout(function () { btn.textContent = '复制链接'; }, 1600);
          }).catch(function () { prompt('复制卡组链接：', url); });
        } else {
          prompt('复制卡组链接：', url);
        }
      } else if (act === 'del') {
        var targetMeta = findMetaById(did);
        if (!confirm('删除本地卡组「' + (targetMeta ? targetMeta.title : did) + '」及媒体文件？（学习记录暂留在进度中）')) return;
        await DB.idbDeleteDeck(did);
        await loadCatalog();
        if (ACTIVE_DECK && ACTIVE_DECK.id === did) {
          await selectDeck((SITE_INDEX[0] || LOCAL_DECKS[0] || {}).id, true);
        }
        openDeckModal();
      }
    });

    // 卡片浏览弹窗
    $('#btnBrowse').addEventListener('click', function () {
      renderBrowseList();
      $('#browseModal').classList.remove('hide');
    });
    $('#bmClose').addEventListener('click', function () { $('#browseModal').classList.add('hide'); });
    $('#browseModal').addEventListener('click', function (e) { if (e.target.id === 'browseModal') $('#browseModal').classList.add('hide'); });
    $('#bmSearch').addEventListener('input', renderBrowseList);
    $('#bmFilter').addEventListener('change', renderBrowseList);
    $('#bmList').addEventListener('click', function (e) {
      var btn = e.target.closest('[data-jump-card]');
      if (!btn || !ACTIVE_DECK) return;
      var cid = btn.getAttribute('data-jump-card');
      var found = ACTIVE_DECK.cards.find(function (c) { return c.i === cid; });
      if (!found) return;
      $('#browseModal').classList.add('hide');
      CUR = found;
      renderCard();
    });

    // Anki 导入向导
    $('#btnOpenImport').addEventListener('click', openImportModal);
    $('#imClose').addEventListener('click', closeImportModal);
    $('#importModal').addEventListener('click', function (e) { if (e.target.id === 'importModal') closeImportModal(); });
    $('#imBack').addEventListener('click', function () {
      $('#imStep2').classList.add('hide');
      $('#imStep1').classList.remove('hide');
    });
    $('#imDropzone').addEventListener('click', function () { $('#imFile').click(); });
    $('#imFile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (f) handleImportFile(f);
      e.target.value = '';
    });
    $('#imDropzone').addEventListener('dragover', function (e) {
      e.preventDefault();
      $('#imDropzone').classList.add('drag');
    });
    $('#imDropzone').addEventListener('dragleave', function () {
      $('#imDropzone').classList.remove('drag');
    });
    $('#imDropzone').addEventListener('drop', function (e) {
      e.preventDefault();
      $('#imDropzone').classList.remove('drag');
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) handleImportFile(f);
    });
    $('#importModal').addEventListener('change', function (e) {
      if (e.target.closest('#imStep2')) renderImportPreview();
    });
    $('#imConfirm').addEventListener('click', confirmImport);

    // 全局拖拽导入
    var dragDepth = 0;
    document.addEventListener('dragenter', function (e) {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) {
        dragDepth++;
        $('#dragOverlay').classList.remove('hide');
      }
    });
    document.addEventListener('dragover', function (e) {
      if (e.dataTransfer && Array.from(e.dataTransfer.types || []).indexOf('Files') >= 0) {
        e.preventDefault();
      }
    });
    document.addEventListener('dragleave', function () {
      dragDepth = Math.max(0, dragDepth - 1);
      if (dragDepth === 0) $('#dragOverlay').classList.add('hide');
    });
    document.addEventListener('drop', function (e) {
      dragDepth = 0;
      $('#dragOverlay').classList.add('hide');
      if (e.target.closest('#imDropzone')) return;
      var f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
      if (f) {
        e.preventDefault();
        handleImportFile(f);
      }
    });

    // 存档与设置弹窗
    $('#btnProfile').addEventListener('click', openPanel);
    $('#pclose').addEventListener('click', closePanel);
    $('#panelModal').addEventListener('click', function (e) { if (e.target.id === 'panelModal') closePanel(); });

    $('#plist').addEventListener('click', function (e) {
      var it = e.target.closest('.pitem');
      if (!it || !DECK_STATE) return;
      DECK_STATE.currentProfileId = it.dataset.id;
      RUSH = 0;
      DB.saveState(STATE);
      closePanel();
      $('#doneModal').classList.add('hide');
      next();
    });

    $('#pnew').addEventListener('click', function () {
      if (!DECK_STATE) return;
      var inp = $('#pname');
      var name = (inp.value || '').trim() || ('第 ' + (DECK_STATE.profiles.length + 1) + ' 遍');
      var prof = DB.newProfile(name);
      DECK_STATE.profiles.push(prof);
      DECK_STATE.currentProfileId = prof.id;
      inp.value = '';
      RUSH = 0;
      DB.saveState(STATE);
      markDirty();
      renderPanel();
      $('#doneModal').classList.add('hide');
      next();
    });

    $('#prename').addEventListener('click', function () {
      if (!DECK_STATE) return;
      var p = curP();
      var n = prompt('存档名称：', p.name);
      if (n && n.trim()) {
        p.name = n.trim();
        DB.saveState(STATE);
        renderPanel();
        updateStats();
      }
    });

    $('#pdel').addEventListener('click', function () {
      if (!DECK_STATE) return;
      if (DECK_STATE.profiles.length <= 1) { alert('至少保留一个存档。'); return; }
      var p = curP();
      if (!confirm('删除存档「' + p.name + '」及其全部进度？')) return;
      DECK_STATE.profiles = DECK_STATE.profiles.filter(function (x) { return x.id !== p.id; });
      DECK_STATE.currentProfileId = DECK_STATE.profiles[0].id;
      RUSH = 0;
      DB.saveState(STATE);
      markDirty();
      renderPanel();
      next();
    });

    $('#setPolicy').addEventListener('change', function () {
      if (!DECK_STATE) return;
      uiCfg().studyMode = $('#setPolicy').value;
      $('#setMasterWrap').style.display = uiCfg().studyMode === 'cram' ? '' : 'none';
      DB.saveState(STATE);
      if (CUR) renderCard();
      else updateStats();
    });

    $('#setMasterReps').addEventListener('change', function () {
      if (!DECK_STATE) return;
      var v = Math.max(1, Math.min(10, Number($('#setMasterReps').value) || 2));
      $('#setMasterReps').value = v;
      uiCfg().masterReps = v;
      DB.saveState(STATE);
      if (CUR) renderCard();
      else updateStats();
    });

    $('#prestore').addEventListener('click', function () {
      if (!DECK_STATE) return;
      var p = curP();
      var ids = Object.keys(p.cards).filter(function (k) { return p.cards[k].st === 'done'; });
      if (!ids.length) { alert('当前存档没有「已掌握」的卡片。'); return; }
      if (!confirm('把 ' + ids.length + ' 张「已掌握」的卡片放回复习队列？（立即变为可复习）')) return;
      var t = nowMs();
      ids.forEach(function (k) {
        var s = p.cards[k];
        s.st = 'review'; s.step = 0; s.ivl = 1; s.due = t;
      });
      DB.saveState(STATE);
      markDirty();
      renderPanel();
      closePanel();
      next();
    });

    $('#doneItems').addEventListener('click', function (e) {
      var b = e.target.closest('[data-restore]');
      if (!b || !DECK_STATE) return;
      var id = b.dataset.restore;
      var s = curP().cards[id];
      if (!s) return;
      s.st = 'review'; s.step = 0; s.ivl = 1; s.due = nowMs();
      DB.saveState(STATE);
      markDirty();
      renderPanel();
    });

    $('#pexport').addEventListener('click', exportProgress);
    $('#pimport').addEventListener('click', function () { $('#pfile').click(); });
    $('#pfile').addEventListener('change', function (e) {
      var f = e.target.files && e.target.files[0];
      if (!f) return;
      var r = new FileReader();
      r.onload = function () {
        var j;
        try { j = JSON.parse(r.result); }
        catch (err) { alert('导入失败：不是合法的 JSON 文件'); return; }
        if (applyProgressSnapshot(j, '文件')) alert('导入成功。');
      };
      r.readAsText(f);
      e.target.value = '';
    });

    // 云同步
    $('#cconnect').addEventListener('click', cloudConnect);
    $('#cupload').addEventListener('click', cloudUpload);
    $('#cdownload').addEventListener('click', cloudDownload);
    $('#ccode').addEventListener('click', cloudCode);
    $('#cdisconnect').addEventListener('click', cloudDisconnect);
    $('#ctoken').addEventListener('keydown', function (e) { if (e.key === 'Enter') cloudConnect(); });
    ['clink', 'ccodeval'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.addEventListener('focus', function (ev) { try { ev.target.select(); } catch (_) {} });
    });

    // 本轮完成弹窗
    $('#doneContinue').addEventListener('click', function () {
      $('#doneModal').classList.add('hide');
      RUSH += 15 * 60 * 1000;
      next();
    });
    $('#doneReset').addEventListener('click', function () {
      $('#doneModal').classList.add('hide');
      $('#btnReset').click();
    });
    $('#doneClose').addEventListener('click', function () {
      $('#doneModal').classList.add('hide');
    });

    // 快捷键
    document.addEventListener('keydown', function (e) {
      var tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'SELECT' || tag === 'TEXTAREA') return;
      var anyOpen = !$('#panelModal').classList.contains('hide')
        || !$('#deckModal').classList.contains('hide')
        || !$('#importModal').classList.contains('hide')
        || !$('#browseModal').classList.contains('hide')
        || !$('#doneModal').classList.contains('hide');
      if (anyOpen) {
        if (e.key === 'Escape') {
          closePanel(); closeDeckModal(); closeImportModal();
          $('#browseModal').classList.add('hide');
          $('#doneModal').classList.add('hide');
        }
        return;
      }
      if (e.code === 'Space' || e.key === ' ') { e.preventDefault(); revealAll(); return; }
      if (e.key === '1' || e.key === '2' || e.key === '3') { e.preventDefault(); grade(Number(e.key)); }
    });
  }

  /* ---------- 启动 ---------- */
  async function boot() {
    initTheme();
    bindEvents();

    var params = new URLSearchParams(location.search || '');
    var syncParam = params.get('sync');
    if (syncParam) {
      try {
        var o = DB.parseSyncCode(syncParam);
        SYNC.token = o.t; SYNC.gistId = o.g; SYNC.login = o.u || '';
        DB.saveSync(SYNC);
        params.delete('sync');
        try {
          var cleanSearch = params.toString();
          history.replaceState(null, '', location.pathname + (cleanSearch ? '?' + cleanSearch : ''));
        } catch (e) {}
        setTimeout(function () {
          alert('已通过链接配置云同步（' + (SYNC.login || 'GitHub') + '）。\n\n下一步：点右上「存档 ▾」→「从 Gist 下载」拉取进度。');
        }, 400);
      } catch (e) {
        console.warn('sync link invalid:', e);
      }
    }

    await loadCatalog();
    var targetDeck = params.get('deck') || STATE.activeDeckId || 'wangan';
    await selectDeck(targetDeck, false);
  }

  boot();
})();
