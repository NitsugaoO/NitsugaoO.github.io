/* ============================================================================
 * WooYun 的博客 —— 交互脚本
 * ----------------------------------------------------------------------------
 * 只对 DOM 做小改造，不修改主题源码（themes/butterfly/ 保持可升级）。
 * 引入方式：_config.butterfly.yml → inject.bottom
 * 配套样式：source/css/custom.css
 *
 * 现有功能：
 *   1. 侧栏作者名 → 包一层链接，指向自我介绍页
 *   2. 侧栏座右铭 → 点击展开 / 收起下半句
 *   3. 页脚左侧 → 插入二次元动图挂件（图不存在时静默隐藏）
 *   4. 侧栏歌词卡 → 读取 LRC，用自走时钟按原曲速度滚动，可暂停 / 换歌
 *   5. 作者卡 / 移动端统计格（文章·标签·分类）→ 统一跳文章库 /library/
 * ========================================================================= */

(function () {
  'use strict';

  /* 自我介绍页地址（source/about/index.md） */
  var ABOUT_URL = '/about/';

  /* 页脚的二次元动图：把文件放到 source/img/ 下即可生效。
     换图、换路径只改这一行。
     当前图：**透明背景**的立绘动画（原图 1920×1080 / 84 帧 / 30.7MB），
     整幅未裁剪，压缩为 400×225 / 10fps / 658KB（保持 alpha 通道）。 */
  var MASCOT_SRC = '/img/mascot.webp';

  /* 歌词视窗可见行数 */
  var LYRIC_ROWS = 4;

  /* 时钟刷新间隔(ms)：200 表示每秒算 5 次当前时间，对逐行歌词绰绰有余 */
  var LYRIC_TICK = 200;

  /* 自动跳过前奏：从第一句歌词前几秒开始（《贝加尔湖畔》有 48 秒前奏） */
  var LYRIC_LEAD_IN = 3;

  /* 等元素出现：侧栏是服务端渲染的静态 DOM，但额外加一层保险，
     避免将来主题改成异步插入时失效。 */
  function whenReady(selector, callback, tries) {
    tries = tries === undefined ? 40 : tries;
    var el = document.querySelector(selector);
    if (el) return callback(el);
    if (tries > 0) {
      window.setTimeout(function () { whenReady(selector, callback, tries - 1); }, 100);
    }
  }

  /* 秒 → m:ss */
  function fmtTime(sec) {
    sec = Math.max(0, Math.floor(sec));
    var m = Math.floor(sec / 60);
    var s = sec % 60;
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  /* ---- 1. 作者名变成链接（点击进入自我介绍页）-------------------------- */
  function linkAuthorName() {
    /* 首页会把这张作者卡搬到 .home-side，所以两个位置都要匹配 */
    whenReady('#aside-content .card-info .author-info-name, .home-side .card-info .author-info-name', function (name) {
      if (name.querySelector('a')) return;   // 已处理过

      var a = document.createElement('a');
      a.className = 'author-info-link';
      a.href = ABOUT_URL;
      a.title = '关于我';
      a.innerHTML = name.innerHTML;

      name.innerHTML = '';
      name.appendChild(a);
    });
  }

  /* ---- 2. 座右铭点击展开下半句 ----------------------------------------- */
  function initMotto() {
    whenReady('#aside-content .card-info .author-info-description, .home-side .card-info .author-info-description', function (motto) {
      if (!motto.querySelector('.motto-extra')) return;   // 没配下半句就不管

      motto.setAttribute('role', 'button');
      motto.setAttribute('tabindex', '0');

      function open() { motto.classList.add('revealed'); }
      function close() { motto.classList.remove('revealed'); }
      function toggle() { motto.classList.toggle('revealed'); }

      /* 鼠标移到前半句上展开，离开自动折叠 */
      motto.addEventListener('mouseenter', open);
      motto.addEventListener('mouseleave', close);

      /* 触屏没有 hover：退化成点击 */
      motto.addEventListener('click', function () {
        if (window.matchMedia && window.matchMedia('(hover: none)').matches) toggle();
      });

      /* 键盘仍可切换（无障碍） */
      motto.addEventListener('keydown', function (e) {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          toggle();
        }
      });
    });
  }

  /* ---- 3. 页脚的二次元动图 + 完整艺术字 Logo --------------------------- */
  /* 图片还没准备好（或路径写错）时自己消失，不会留下一个裂图框。 */
  function addFooterMascot() {
    whenReady('#footer', function (footer) {
      if (!footer.querySelector('.footer-mascot')) {
        var img = document.createElement('img');
        img.className = 'footer-mascot';
        img.src = MASCOT_SRC;
        img.alt = '';
        img.loading = 'lazy';   /* 动图不跟着首屏一起抢带宽 */
        img.setAttribute('aria-hidden', 'true');
        img.addEventListener('error', function () { img.remove(); });
        footer.appendChild(img);
      }

      if (!footer.querySelector('.footer-logo-wrap')) {
        var wrap = document.createElement('div');
        wrap.className = 'footer-logo-wrap';
        var link = document.createElement('a');
        link.href = '/';
        link.title = '回到首页';
        var logo = document.createElement('img');
        logo.className = 'footer-logo no-lightbox';
        logo.alt = '呜云の博客';
        logo.loading = 'lazy';
        logo.src = document.documentElement.getAttribute('data-theme') === 'dark'
          ? '/img/logo-full-dark.svg'
          : '/img/logo-full-light.svg';
        link.appendChild(logo);
        wrap.appendChild(link);
        var other = footer.querySelector('.footer-other');
        if (other && other.parentNode) other.parentNode.insertBefore(wrap, other);
        else footer.insertBefore(wrap, footer.firstChild);
      }
    });
  }

  /* ==========================================================================
   * 4. 侧栏歌词卡
   * --------------------------------------------------------------------------
   * 数据来自 source/_data/lyrics.yml（由 /site.json 下发）。
   *
   * 「按原曲速度」是怎么做到的：
   *   没有音频，所以时间由自己走 —— 点开就用 performance.now() 起一个时钟，
   *   每 200ms 拿「当前秒数」去 LRC 时间轴里查该高亮哪一行，歌词按真实时间戳
   *   滚动、进度条按原曲时长推进。也就是说它相当于一个「无声播放器」，
   *   歌词与真实听歌的时间轴一致，只是耳机里没声音。
   * ========================================================================== */

  /* [mm:ss.xx] —— 也兼容 [mm:ss:xx] 这种少见写法 */
  var LRC_TIME = /\[(\d{1,3}):(\d{1,2}(?:[.:]\d{1,3})?)\]/g;

  /* LRC 头部混着「作词 : 李健」这类元信息，它们不该当歌词显示 */
  var LRC_META = /^(作词|作曲|编曲|制作人|混音|母带|吉他|贝斯|鼓|键盘|录音|出品|发行|监制|统筹|和声|弦乐|企划|词|曲|OP|SP)\s*[:：]/;

  /* LRC 文本 → [{ time: 48.2, text: '在我的怀里 在你的眼里' }]  （按时间升序） */
  function parseLrc(text) {
    var out = [];

    text.split(/\r?\n/).forEach(function (raw) {
      var line = raw.trim();
      if (!line) return;

      /* 一行可能挂多个时间戳（重复段落），全部收集 */
      var times = [];
      var m;
      LRC_TIME.lastIndex = 0;
      while ((m = LRC_TIME.exec(line)) !== null) {
        times.push(parseInt(m[1], 10) * 60 + parseFloat(m[2].replace(':', '.')));
      }
      if (!times.length) return;

      var content = line.replace(LRC_TIME, '').trim();
      if (!content) return;                  // 纯时间戳 = 间奏，跳过
      if (LRC_META.test(content)) return;    // 元信息，跳过

      times.forEach(function (t) { out.push({ time: t, text: content }); });
    });

    out.sort(function (a, b) { return a.time - b.time; });
    return out;
  }

  function startLyricsCard(songs) {
    var root = document.getElementById('lyrics-root');
    var nav = document.getElementById('nav');
    if (!root && !nav) return;

    var current = -1;
    var stopPlayer = null;   // 当前播放器的清理函数，切歌前必须先停

    /* 参与随机播放的索引池（shuffle: false 的旧歌排除）；空时退回全歌单 */
    var shufflePool = [];
    songs.forEach(function (item, index) {
      if (item.shuffle !== false) shufflePool.push(index);
    });
    if (!shufflePool.length) {
      songs.forEach(function (_, index) { shufflePool.push(index); });
    }

    function pickRandomIndex(exclude) {
      var candidates = shufflePool.filter(function (index) { return index !== exclude; });
      if (!candidates.length) return exclude >= 0 ? exclude : 0;
      return candidates[Math.floor(Math.random() * candidates.length)];
    }

    /* ---- 顶栏紧凑歌词槽位（#blog-info 与 #menus 之间）------------------ */
    function ensureNavSlot() {
      if (!nav) return null;
      var slot = nav.querySelector('#nav-lyrics');
      if (slot) return slot;

      var menus = document.getElementById('menus');
      if (!menus || !menus.parentNode) return null;

      slot = document.createElement('div');
      slot.id = 'nav-lyrics';
      slot.className = 'nav-lyrics';

      var toggle = document.createElement('button');
      toggle.type = 'button';
      toggle.className = 'nav-lyrics-toggle';
      toggle.innerHTML = '<i class="fas fa-play"></i>';
      toggle.setAttribute('aria-label', '播放');
      toggle.title = '播放 / 暂停';

      var textWrap = document.createElement('div');
      textWrap.className = 'nav-lyrics-text';

      var text = document.createElement('span');
      text.className = 'nav-lyrics-line';

      var sub = document.createElement('span');
      sub.className = 'nav-lyrics-sub';

      textWrap.appendChild(text);
      textWrap.appendChild(sub);

      var source = document.createElement('a');
      source.className = 'nav-lyrics-song';
      source.target = '_blank';
      source.rel = 'noopener';

      slot.appendChild(toggle);

      if (shufflePool.length > 1) {
        var shuffleBtn = document.createElement('button');
        shuffleBtn.type = 'button';
        shuffleBtn.className = 'nav-lyrics-shuffle';
        shuffleBtn.innerHTML = '<i class="fas fa-random"></i>';
        shuffleBtn.setAttribute('aria-label', '换一首');
        shuffleBtn.title = '换一首';
        shuffleBtn.addEventListener('click', function () {
          show(pickRandomIndex(current));
        });
        slot.appendChild(shuffleBtn);
      }

      slot.appendChild(source);
      slot.appendChild(textWrap);

      menus.parentNode.insertBefore(slot, menus);
      return slot;
    }

    var navSlot = ensureNavSlot();
    var navRefs = navSlot ? {
      slot: navSlot,
      toggle: navSlot.querySelector('.nav-lyrics-toggle'),
      line: navSlot.querySelector('.nav-lyrics-line'),
      sub: navSlot.querySelector('.nav-lyrics-sub'),
      song: navSlot.querySelector('.nav-lyrics-song')
    } : null;

    function setNavText(mainText, subText) {
      if (!navRefs) return;
      navRefs.line.textContent = mainText || '';
      navRefs.line.title = mainText || '';
      var hasSub = !!subText;
      navRefs.sub.textContent = subText || '';
      navRefs.sub.title = subText || '';
      navRefs.sub.style.display = hasSub ? '' : 'none';
      navRefs.slot.classList.toggle('has-sub', hasSub);
    }

    function updateNavSong(song, fallbackLine, fallbackSub) {
      if (!navRefs) return;
      navRefs.song.href = song.url || '#';
      navRefs.song.textContent = song.title || '';
      navRefs.song.title = song.title + (song.artist ? ' · ' + song.artist : '');
      if (fallbackLine !== undefined) {
        setNavText(fallbackLine, fallbackSub);
      }
      if (navRefs.toggle) {
        navRefs.toggle.style.display = fallbackLine === undefined ? '' : 'none';
      }
    }

    /* 行高的实测值（字号/字体变化都能跟上）；侧栏在移动端若处于隐藏状态
       会测得 0，此时退回计算样式里的 line-height。 */
    function rowHeight(rows) {
      var h = rows[0] ? rows[0].getBoundingClientRect().height : 0;
      if (!h && rows[0]) h = parseFloat(window.getComputedStyle(rows[0]).lineHeight) || 0;
      return h || 24;
    }

    /* 歌词播放状态持久化（sessionStorage：同标签页切换/刷新保持连贯，新开标签页随机） */
    var LYRICS_STORE_KEY = 'wooyun-lyrics-state-v1';

    function loadLyricsState() {
      try {
        var raw = window.sessionStorage.getItem(LYRICS_STORE_KEY);
        return raw ? JSON.parse(raw) : null;
      } catch (e) {
        return null;
      }
    }

    function saveLyricsState(patch) {
      try {
        window.sessionStorage.setItem(LYRICS_STORE_KEY, JSON.stringify(patch));
      } catch (e) {}
    }

    function songKey(song) {
      return (song && (song.lrc || song.url || song.title)) || '';
    }

    /* ---- 时间轴播放器：无声，但时间是真的 ---------------------------- */
    function playTimeline(refs, timeline, duration, navRows, song, initialState) {
      var rows = refs.rows;
      var start = Math.max(0, timeline[0].time - LYRIC_LEAD_IN);   // 跳前奏
      var base = start;      // 时钟基准（秒）
      var t0 = 0;            // performance.now() 对应 base 的那一刻
      var playing = false;
      var timer = null;
      var active = -1;
      var key = songKey(song);

      /* 若有同首歌的持久化状态，恢复进度与播放/暂停状态 */
      if (initialState && initialState.key === key) {
        var savedElapsed = Number(initialState.elapsed);
        if (isFinite(savedElapsed)) {
          if (initialState.playing && initialState.savedAt) {
            savedElapsed += Math.max(0, (Date.now() - Number(initialState.savedAt)) / 1000);
          }
          if (savedElapsed >= 0 && savedElapsed < duration) {
            base = Math.max(start, savedElapsed);
          }
        }
      }

      function persist() {
        saveLyricsState({
          key: key,
          elapsed: elapsed(),
          playing: playing,
          savedAt: Date.now()
        });
      }

      function elapsed() {
        return playing ? base + (window.performance.now() - t0) / 1000 : base;
      }

      function indexAt(t) {
        var i = -1;
        for (var k = 0; k < timeline.length; k++) {
          if (timeline[k].time <= t) i = k; else break;
        }
        return i;
      }

      /* 高亮第 i 行，并把它挪到视窗中间（首尾夹住，避免露出空白） */
      function paint(i) {
        if (i === active) return;
        active = i;

        for (var k = 0; k < rows.length; k++) {
          rows[k].classList.toggle('is-active', k === i);
        }

        if (refs.track && rows.length) {
          var middle = (LYRIC_ROWS - 1) >> 1;
          var max = Math.max(0, rows.length - LYRIC_ROWS);
          var top = Math.min(Math.max(i - middle, 0), max);
          refs.track.style.transform = 'translateY(' + (-top * rowHeight(rows)) + 'px)';
        }

        if (navRefs) {
          var navRow = i >= 0 && navRows && navRows[i] ? navRows[i] : (navRows && navRows[0]);
          setNavText(navRow ? navRow.main : '', navRow ? navRow.sub : '');
        }
      }

      function tick() {
        var t = elapsed();

        /* 唱完一轮：能随机切歌就切下一首，否则单曲循环 */
        if (t >= duration) {
          if (shufflePool.length > 1) {
            show(pickRandomIndex(current), false);
            return;
          }
          seek(start);
          return;
        }

        paint(indexAt(t));
        if (refs.bar) refs.bar.style.width = (t / duration * 100) + '%';
        if (refs.time) refs.time.textContent = fmtTime(t) + ' / ' + fmtTime(duration);
      }

      function seek(t) {
        base = t;
        t0 = window.performance.now();
        active = -1;
        tick();
        persist();
      }

      function setPlayIcon(isPlaying) {
        var html = isPlaying ? '<i class="fas fa-pause"></i>' : '<i class="fas fa-play"></i>';
        var label = isPlaying ? '暂停' : '播放';
        if (refs.toggle) {
          refs.toggle.innerHTML = html;
          refs.toggle.setAttribute('aria-label', label);
        }
        if (navRefs && navRefs.toggle) {
          navRefs.toggle.innerHTML = html;
          navRefs.toggle.setAttribute('aria-label', label);
        }
      }

      function play() {
        if (playing) return;
        playing = true;
        t0 = window.performance.now();
        setPlayIcon(true);
        timer = window.setInterval(tick, LYRIC_TICK);
        tick();
        persist();
      }

      function pause() {
        if (!playing) return;
        base = base + (window.performance.now() - t0) / 1000;   // 把时间冻在当前这一刻
        playing = false;
        setPlayIcon(false);
        if (timer) { window.clearInterval(timer); timer = null; }
        persist();
      }

      function onToggleClick() {
        if (playing) { pause(); } else { play(); }
      }

      function onPageLeave() {
        persist();
      }

      if (refs.toggle) refs.toggle.addEventListener('click', onToggleClick);
      if (navRefs && navRefs.toggle) navRefs.toggle.addEventListener('click', onToggleClick);
      window.addEventListener('pagehide', onPageLeave);
      window.addEventListener('beforeunload', onPageLeave);

      var shouldPlay = !(initialState && initialState.key === key && initialState.playing === false);
      active = -1;
      t0 = window.performance.now();
      tick();
      if (shouldPlay) {
        play();
      } else {
        setPlayIcon(false);
        persist();
      }

      return function () {
        playing = false;
        if (timer) { window.clearInterval(timer); timer = null; }
        if (navRefs && navRefs.toggle) navRefs.toggle.removeEventListener('click', onToggleClick);
        window.removeEventListener('pagehide', onPageLeave);
        window.removeEventListener('beforeunload', onPageLeave);
      };
    }

    /* ---- 没有 LRC 时的降级：静态显示开头几行 ------------------------- */
    function paintStatic(refs) {
      if (refs.track) refs.track.style.transform = 'translateY(0)';
      if (refs.rows[0]) refs.rows[0].classList.add('is-active');
    }

    /* ---- 把某一首歌渲染进卡片 ---------------------------------------- */
    function build(song, timeline, translations, initialState) {
      if (stopPlayer) { stopPlayer(); stopPlayer = null; }

      /* 每行：主文 + 可选翻译（按时间戳对齐，四舍五入到 0.1s） */
      var rows = timeline
        ? timeline.map(function (row) {
            return {
              main: row.text,
              sub: (translations && translations[Math.round(row.time * 10)]) || ''
            };
          })
        : (song.lines || []).slice(0, LYRIC_ROWS).map(function (text) {
            return { main: text, sub: '' };
          });

      var refs = { rows: [] };

      if (root) {
        var hasSub = rows.some(function (row) { return !!row.sub; });
        var track = document.createElement('div');
        track.className = 'lyrics-track' + (hasSub ? ' has-sub' : '');
        rows.forEach(function (row) {
          var p = document.createElement('p');
          p.className = 'lyric-line';

          var main = document.createElement('span');
          main.className = 'lyric-main';
          main.textContent = row.main;
          p.appendChild(main);

          if (row.sub) {
            var sub = document.createElement('span');
            sub.className = 'lyric-sub';
            sub.textContent = row.sub;
            p.appendChild(sub);
          }

          track.appendChild(p);
        });

        var viewport = document.createElement('div');
        viewport.className = 'lyrics-viewport' + (hasSub ? ' has-sub' : '');
        viewport.appendChild(track);

        refs = { track: track, rows: track.children };

        var root2 = document.createDocumentFragment();
        root2.appendChild(viewport);

        /* 控制行：只有拿到时间轴才出现 */
        if (timeline) {
          var toggle = document.createElement('button');
          toggle.className = 'lyrics-toggle';
          toggle.type = 'button';
          toggle.innerHTML = '<i class="fas fa-play"></i>';
          toggle.setAttribute('aria-label', '播放');

          var progress = document.createElement('div');
          progress.className = 'lyrics-progress';
          var bar = document.createElement('div');
          bar.className = 'lyrics-progress-bar';
          progress.appendChild(bar);

          var time = document.createElement('span');
          time.className = 'lyrics-time';

          var control = document.createElement('div');
          control.className = 'lyrics-control';
          control.appendChild(toggle);
          control.appendChild(progress);
          control.appendChild(time);
          root2.appendChild(control);

          refs.toggle = toggle;
          refs.bar = bar;
          refs.time = time;
        }

    /* 感想：直接完整显示（样式见 custom.css，Markdown 已在构建时渲染成 HTML） */
        if (song.noteHtml) {
          var note = document.createElement('div');
          note.className = 'lyrics-note';
          note.innerHTML = song.noteHtml;
          root2.appendChild(note);
        }

        /* 底部：歌名（点了去网易云）+ 换一首（歌单超过一首才出现） */
        var link = document.createElement('a');
        link.className = 'lyrics-source';
        link.href = song.url || '#';
        link.target = '_blank';
        link.rel = 'noopener';
        link.innerHTML = '<i class="fas fa-headphones"></i> ';
        link.appendChild(document.createTextNode(song.title + ' · ' + song.artist));

        var foot = document.createElement('div');
        foot.className = 'lyrics-foot';
        foot.appendChild(link);

        /* 换一首：只在「参与随机播放」的歌里挑（shuffle: false 的旧歌排除） */
        if (shufflePool.length > 1) {
          var btn = document.createElement('button');
          btn.className = 'lyrics-shuffle';
          btn.type = 'button';
          btn.title = '换一首';
          btn.setAttribute('aria-label', '换一首');
          btn.innerHTML = '<i class="fas fa-random"></i>';
          btn.addEventListener('click', function () {
            show(pickRandomIndex(current));
          });
          foot.appendChild(btn);
        }

        root2.appendChild(foot);

        root.innerHTML = '';
        root.appendChild(root2);
        root.dataset.built = '1';   /* 之后切歌才显示 loading */
      }

      updateNavSong(
        song,
        timeline ? undefined : ((rows[0] && rows[0].main) || ''),
        timeline ? undefined : ((rows[0] && rows[0].sub) || '')
      );

      if (timeline) {
        /* 时长：优先用数据里的 duration，否则拿最后一句 + 8 秒收尾 */
        var duration = song.duration || (timeline[timeline.length - 1].time + 8);
        stopPlayer = playTimeline(refs, timeline, duration, rows, song, initialState);
      } else {
        paintStatic(refs);
        saveLyricsState({ key: songKey(song), elapsed: 0, playing: false, savedAt: Date.now() });
      }
    }

    /* ---- 切到第 index 首歌 -------------------------------------------- */
    function show(index, restoreState) {
      current = index;
      var song = songs[index];
      var initialState = restoreState ? loadLyricsState() : null;

      if (stopPlayer) { stopPlayer(); stopPlayer = null; }

      if (!restoreState) {
        saveLyricsState({ key: songKey(song), elapsed: 0, playing: true, savedAt: Date.now() });
      }

      if (!song.lrc) { build(song, null, null, initialState); return; }

      /* 首次进页面不动 DOM：root 里是 widget.yml 的兜底歌词，跟最终结构
         差不多高；整块换成一行「加载歌词…」会让右栏塌下去再长回来
         （实测 CLS 里最明显的一笔）。只有用户主动切歌时才换成 loading。 */
      if (root && root.dataset.built) root.innerHTML = '<p class="lyrics-loading">加载歌词…</p>';
      if (navRefs) updateNavSong(song, '加载歌词…');

      /* 记下这一轮是给第几首歌发的请求：若用户又快速切了歌，
         晚回来的旧响应就不能再覆盖新内容。 */
      var token = index;

      window.fetch(song.lrc)
        .then(function (res) {
          if (!res.ok) throw new Error(res.status);
          return res.text();
        })
        .then(function (text) {
          if (token !== current) return;
          var timeline = parseLrc(text);
          if (!timeline.length) { build(song, null, null, initialState); return; }

          /* 有翻译就一起拉，按时间戳合并成双语行 */
          if (!song.tlrc) { build(song, timeline, null, initialState); return; }

          window.fetch(song.tlrc)
            .then(function (res) { return res.ok ? res.text() : ''; })
            .then(function (transText) {
              if (token !== current) return;
              var map = {};
              parseLrc(transText).forEach(function (row) {
                map[Math.round(row.time * 10)] = row.text;
              });
              build(song, timeline, map, initialState);
            })
            .catch(function () {
              if (token === current) build(song, timeline, null, initialState);
            });
        })
        .catch(function () {
          if (token !== current) return;
          /* 拿不到 LRC 也不要留白：退回纯文本歌词 */
          build(song, null, null, initialState);
        });
    }

    var saved = loadLyricsState();
    var restoredIndex = -1;
    if (saved && saved.key) {
      for (var sIdx = 0; sIdx < songs.length; sIdx++) {
        if (songKey(songs[sIdx]) === saved.key) {
          restoredIndex = sIdx;
          break;
        }
      }
    }
    if (restoredIndex >= 0) {
      show(restoredIndex, true);
    } else {
      show(pickRandomIndex(-1), false);
    }
  }

  /* ==========================================================================
   * 5. 把歌词卡挪到目录下方
   * --------------------------------------------------------------------------
   * 侧栏模板把卡片分成两块：作者卡 + card_top_self 在 .sticky_layout **外面**
   * （滚动就跟着跑掉），而目录在 .sticky_layout 里面（会吸附、一直可见）。
   * 歌词卡要「随时都能在右边看到」，就只能搬进 sticky_layout，且排在目录后面。
   * 首页/归档没有目录，那就放到 sticky_layout 开头，同样能跟着吸附。
   * ========================================================================== */
  function placeLyricsCard() {
    var card = document.getElementById('card-lyrics');
    if (!card) return;   // 没配这张卡就不管

    var toc = document.querySelector('#aside-content #card-toc');
    var sticky = document.querySelector('#aside-content .sticky_layout');

    if (toc && toc.parentNode) {
      toc.parentNode.insertBefore(card, toc.nextSibling);
    } else if (sticky && sticky.firstChild !== card) {
      sticky.insertBefore(card, sticky.firstChild);
    }
  }

  /* 歌单数据：优先 window.WOOYUN_LYRICS（旧版兼容），其次复用首页预取的
     window.__homeData（避免首页重复请求 /site.json），否则自己 fetch。 */
  function initLyricsCard() {
    var songs = window.WOOYUN_LYRICS;
    if (songs && songs.length) {
      startLyricsCard(songs);
      return;
    }

    var sitePromise = (window.__homeData && typeof window.__homeData.then === 'function')
      ? window.__homeData.then(function (result) { return result && result[1]; })
      : window.fetch('/site.json').then(function (res) { return res.ok ? res.json() : null; });

    sitePromise
      .then(function (data) {
        if (data && data.lyrics && data.lyrics.length) startLyricsCard(data.lyrics);
      })
      .catch(function () { /* 没歌单就不动，保留 widget.yml 里的兜底内容 */ });
  }

  /* ---- 6. 文章里的分类 / 标签链接 → 文章库筛选 ------------------------- */
  /* 主题给文章元信息渲染了指向 /categories/ 和 /tags/ 的链接。
     现在分类和标签都统一由「文章库」承载，把这些链接改成
     /library/?cat=... 与 /library/?tag=...。

     ⚠️ 首页卡片和文章页用的是**两套不同的 class**：
       首页卡片：a.article-meta__categories（首页不显示标签）
       文章页：  a.post-meta-categories + a.post-meta__tags
     分类可能是多级的（数学分析 › 第一章），所以要按容器分组、
     逐个累加出完整路径，否则子分类链接只带自己那一级、匹配不上。 */
  function linkMetaToLibrary() {
    var i;

    /* --- 标签：一对一，直接改 --- */
    var tags = document.querySelectorAll('a.article-meta__tags, a.post-meta__tags');
    for (i = 0; i < tags.length; i++) {
      tags[i].href = '/library/?tag=' + encodeURIComponent(tags[i].textContent.trim());
    }

    /* --- 分类：按容器分组累加层级 --- */
    function upgradeCategories(linkSelector, groupSelector) {
      var groups = document.querySelectorAll(groupSelector);
      for (var g = 0; g < groups.length; g++) {
        var links = groups[g].querySelectorAll(linkSelector);
        var path = [];
        for (var k = 0; k < links.length; k++) {
          path.push(links[k].textContent.trim());
          links[k].href = '/library/?cat=' + encodeURIComponent(path.join('/'));
        }
      }
    }

    upgradeCategories('a.article-meta__categories', 'span.article-meta');
    upgradeCategories('a.post-meta-categories', 'span.post-meta-categories');

    /* --- 侧栏标签云：同样指向文章库筛选 --- */
    var cloud = document.querySelectorAll('#aside-content .card-tag-cloud a');
    for (i = 0; i < cloud.length; i++) {
      cloud[i].href = '/library/?tag=' + encodeURIComponent(cloud[i].textContent.trim());
    }
  }

  /* ---- 7. 作者卡的三格统计 → 文章库 ------------------------------------- */
  /* 主题把「文章 / 标签 / 分类」分别指向 /archives/、/tags/、/categories/。
     分类树、标签筛选、搜正文现在都由文章库承载，所以整组改指向 /library/。
     数字不用动：仍是主题服务端渲染的 site.posts / site.tags / site.categories。

     ⚠️ 同样的三格出现两处，选择器都要覆盖：
       宽屏：  #aside-content .card-info .site-data（card_author.pug）
       移动端：#sidebar-menus .site-data（sidebar.pug 侧滑栏） */
  function linkSiteDataToLibrary() {
    var links = document.querySelectorAll('#aside-content .site-data a, #sidebar-menus .site-data a');
    for (var i = 0; i < links.length; i++) {
      links[i].href = '/library/';
    }
  }

  /* ---- 8. 顶栏 & 页脚 Logo 随明暗主题切换 ------------------------------- */
  function syncNavLogo(theme) {
    var isDark = (theme || document.documentElement.getAttribute('data-theme')) === 'dark';
    var navImg = document.querySelector('#nav .site-icon');
    if (navImg) {
      var target = isDark ? '/img/logo-dark.svg' : '/img/logo-light.svg';
      if (navImg.getAttribute('src') !== target) navImg.setAttribute('src', target);
    }
    var footImg = document.querySelector('#footer .footer-logo');
    if (footImg) {
      var footTarget = isDark ? '/img/logo-full-dark.svg' : '/img/logo-full-light.svg';
      if (footImg.getAttribute('src') !== footTarget) footImg.setAttribute('src', footTarget);
    }
  }

  function initNavLogo() {
    syncNavLogo();
    if (window.btf && typeof window.btf.addGlobalFn === 'function') {
      window.btf.addGlobalFn('themeChange', syncNavLogo, 'nav-logo-theme');
    }
    if (window.MutationObserver) {
      new window.MutationObserver(function () {
        syncNavLogo();
      }).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
    }
  }

  /* ---- 9. 预加载另一套主题壁纸，避免初次切换明暗时卡顿/不同步 --------- */
  function preloadOppositeWallpaper() {
    var alt = document.documentElement.getAttribute('data-theme') === 'dark'
      ? '/images/wallpaper-light.webp'
      : '/images/wallpaper-dark.webp';
    var altLogo = document.documentElement.getAttribute('data-theme') === 'dark'
      ? '/img/logo-light.svg'
      : '/img/logo-dark.svg';
    var altFootLogo = document.documentElement.getAttribute('data-theme') === 'dark'
      ? '/img/logo-full-light.svg'
      : '/img/logo-full-dark.svg';
    window.setTimeout(function () {
      var img = new window.Image();
      img.src = alt;
      var logo = new window.Image();
      logo.src = altLogo;
      var footLogo = new window.Image();
      footLogo.src = altFootLogo;
    }, 1200);
  }

  /* ---- 10. 目录序号开关（默认隐藏，状态存 localStorage） ---------------- */
  function initTocNumberToggle() {
    var toc = document.querySelector('#aside-content #card-toc');
    if (!toc || !toc.querySelector('.toc-number')) return;
    var headline = toc.querySelector('.item-headline');
    if (!headline || headline.querySelector('.toc-number-toggle')) return;

    var KEY = 'wooyun-toc-number';
    var show = false;
    try { show = window.localStorage.getItem(KEY) === '1'; } catch (e) {}

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'toc-number-toggle';
    btn.textContent = '#';

    function apply() {
      toc.classList.toggle('show-toc-number', show);
      btn.classList.toggle('is-active', show);
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.title = show ? '隐藏目录序号' : '显示目录序号';
    }

    btn.addEventListener('click', function () {
      show = !show;
      try { window.localStorage.setItem(KEY, show ? '1' : '0'); } catch (e) {}
      apply();
    });

    apply();
    var percent = headline.querySelector('.toc-percentage');
    if (percent) headline.insertBefore(btn, percent);
    else headline.appendChild(btn);
  }

  /* ---- 入口 ------------------------------------------------------------- */
  function init() {
    linkAuthorName();
    initMotto();
    addFooterMascot();
    initLyricsCard();
    linkMetaToLibrary();
    linkSiteDataToLibrary();
    initNavLogo();
    initTocNumberToggle();
    whenReady('#aside-content', placeLyricsCard);
    preloadOppositeWallpaper();
  }

  /* 这个脚本是 defer：执行时 DOM 已经解析完，直接跑就行。
     别等 DOMContentLoaded —— 歌词卡要搬进 .sticky_layout（吸附区），
     晚一拍搬会让右栏的卡片顺序在首帧之后突然变一次（实测 CLS 里最明显的一笔）。 */
  init();
})();
