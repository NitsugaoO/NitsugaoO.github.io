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
        logo.alt = '呜云';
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

    /* 参与随机播放的索引池（shuffle: false 的旧歌排除）；空时退回全歌单。
       写了感想（note 非空）的歌曲按 3 倍权重加入池子，提高被随机选中的概率。 */
    var NOTE_SHUFFLE_WEIGHT = 3;
    var shufflePool = [];
    var shuffleUniqueCount = 0;
    songs.forEach(function (item, index) {
      if (item.shuffle !== false) {
        shuffleUniqueCount++;
        var weight = (item.note && String(item.note).trim()) ? NOTE_SHUFFLE_WEIGHT : 1;
        for (var w = 0; w < weight; w++) shufflePool.push(index);
      }
    });
    if (!shufflePool.length) {
      songs.forEach(function (_, index) {
        shuffleUniqueCount++;
        shufflePool.push(index);
      });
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

      if (shuffleUniqueCount > 1) {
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
      setMarqueeText(navRefs.line, mainText || '');
      navRefs.line.title = mainText || '';
      var hasSub = !!subText;
      setMarqueeText(navRefs.sub, subText || '');
      navRefs.sub.title = subText || '';
      navRefs.sub.style.display = hasSub ? '' : 'none';
      navRefs.slot.classList.toggle('has-sub', hasSub);
    }

    /* ---- 超长歌词循环左右滚动（跑马灯） --------------------------------- */
    var activeMarqueeNodes = [];

    function setMarqueeText(el, text) {
      if (!el) return;
      el.classList.remove('is-marquee');
      el.style.removeProperty('--marquee-shift');
      el.style.removeProperty('--marquee-duration');
      el.innerHTML = '';
      var value = String(text || '');
      if (!value) return;
      var inner = document.createElement('span');
      inner.className = 'marquee-inner';
      inner.textContent = value;
      el.appendChild(inner);
      /* 异步等布局完成后再测宽度，避免 DOM 尚未挂载/尺寸为 0 */
      window.requestAnimationFrame(function () {
        measureMarquee(el);
      });
    }

    function measureMarquee(el) {
      if (!el || !el.isConnected) return;
      var inner = el.querySelector('.marquee-inner');
      if (!inner) return;
      /* 若已有副本先移除，测真实单份宽度 */
      var dup = inner.querySelector('.marquee-dup');
      if (dup) dup.remove();
      el.classList.remove('is-marquee');
      var containerW = el.clientWidth;
      var textW = inner.scrollWidth;
      if (containerW > 0 && textW > containerW + 2) {
        var gap = 40;
        var baseText = inner.textContent;
        var first = document.createElement('span');
        first.className = 'marquee-copy';
        first.textContent = baseText;
        first.style.paddingRight = gap + 'px';
        var clone = document.createElement('span');
        clone.className = 'marquee-copy marquee-dup';
        clone.setAttribute('aria-hidden', 'true');
        clone.textContent = baseText;
        clone.style.paddingRight = gap + 'px';
        inner.textContent = '';
        inner.appendChild(first);
        inner.appendChild(clone);
        var shift = Math.ceil(first.getBoundingClientRect().width || (textW + gap));
        var duration = Math.max(6, Math.min(28, shift / 36));
        el.style.setProperty('--marquee-shift', '-' + shift + 'px');
        el.style.setProperty('--marquee-duration', duration.toFixed(2) + 's');
        el.classList.add('is-marquee');
      } else {
        /* 确保退回纯文本单节点 */
        var txt = inner.querySelector('.marquee-copy');
        if (txt) inner.textContent = txt.textContent;
        el.style.removeProperty('--marquee-shift');
        el.style.removeProperty('--marquee-duration');
      }
    }

    function refreshAllMarquees() {
      activeMarqueeNodes = activeMarqueeNodes.filter(function (n) { return n && n.isConnected; });
      activeMarqueeNodes.forEach(measureMarquee);
      if (navRefs) {
        measureMarquee(navRefs.line);
        measureMarquee(navRefs.sub);
      }
    }

    var marqueeResizeTimer = null;
    window.addEventListener('resize', function () {
      window.clearTimeout(marqueeResizeTimer);
      marqueeResizeTimer = window.setTimeout(refreshAllMarquees, 200);
    }, { passive: true });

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
          var isActive = k === i;
          rows[k].classList.toggle('is-active', isActive);
          var mainSpan = rows[k].querySelector('.lyric-main');
          var subSpan = rows[k].querySelector('.lyric-sub');
          if (isActive) {
            if (mainSpan) {
              setMarqueeText(mainSpan, mainSpan.dataset.text || mainSpan.textContent);
              activeMarqueeNodes.push(mainSpan);
            }
            if (subSpan) {
              setMarqueeText(subSpan, subSpan.dataset.text || subSpan.textContent);
              activeMarqueeNodes.push(subSpan);
            }
          } else {
            if (mainSpan && mainSpan.classList.contains('is-marquee')) {
              mainSpan.classList.remove('is-marquee');
              mainSpan.style.removeProperty('--marquee-shift');
              mainSpan.style.removeProperty('--marquee-duration');
              mainSpan.textContent = mainSpan.dataset.text || mainSpan.textContent;
            }
            if (subSpan && subSpan.classList.contains('is-marquee')) {
              subSpan.classList.remove('is-marquee');
              subSpan.style.removeProperty('--marquee-shift');
              subSpan.style.removeProperty('--marquee-duration');
              subSpan.textContent = subSpan.dataset.text || subSpan.textContent;
            }
          }
        }
        activeMarqueeNodes = activeMarqueeNodes.filter(function (n) {
          return n && n.isConnected && n.closest('.lyric-line.is-active');
        });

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
          if (shuffleUniqueCount > 1) {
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
          main.dataset.text = row.main;
          main.textContent = row.main;
          p.appendChild(main);

          if (row.sub) {
            var sub = document.createElement('span');
            sub.className = 'lyric-sub';
            sub.dataset.text = row.sub;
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
        if (shuffleUniqueCount > 1) {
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

    getSiteDataPromise()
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

  /* ---- 7. 作者卡统计改造 + 友链增强 ------------------------------------- */
  /* 统一口径：
       非文章页（有 .card-webinfo）：
         三格：文章（→ /library/）| 字数（纯展示）| 浏览 PV（搬移唯一 #busuanzi_value_site_pv）
         底行：访客 UV（搬移唯一 #busuanzi_value_site_uv）· 更新 <相对时间>
       文章页（无 .card-webinfo）：
         右侧作者卡隐藏统计格与底行，只留头像 + 名字 + 座右铭（顶部 #post-info 已有本文数据）；
         手机侧滑栏仍把原「文章/标签/分类」三格链接统一改指 /library/。
       手机侧滑栏 #sidebar-menus .site-data：
         非文章页镜像 文章 | 字数 | 浏览，绝不创建重复 id。 */
  function formatRelativeDate(isoStr) {
    if (!isoStr) return '';
    if (window.btf && typeof window.btf.diffDate === 'function') {
      return window.btf.diffDate(isoStr, true);
    }
    var ms = Date.now() - Date.parse(isoStr);
    if (!isFinite(ms) || ms < 0) return '';
    var days = Math.floor(ms / 86400000);
    if (days >= 365) return Math.floor(days / 365) + ' 年前';
    if (days >= 30) return Math.floor(days / 30) + ' 个月前';
    if (days >= 1) return days + ' 天前';
    var hours = Math.floor(ms / 3600000);
    if (hours >= 1) return hours + ' 小时前';
    return '刚刚';
  }

  function makeStatCell(label, valueContent, href, title) {
    var cell = document.createElement(href ? 'a' : 'div');
    if (href) cell.href = href;
    else cell.className = 'site-data-static';
    if (title) cell.title = title;

    var head = document.createElement('div');
    head.className = 'headline';
    head.textContent = label;

    var num = document.createElement('div');
    num.className = 'length-num';
    if (typeof valueContent === 'string') {
      num.textContent = valueContent;
    } else if (valueContent) {
      num.appendChild(valueContent);
    }

    cell.appendChild(head);
    cell.appendChild(num);
    return { cell: cell, num: num };
  }

  function mirrorTextFrom(srcEl, targetEl, fallback) {
    if (!srcEl || !targetEl) return;
    function sync() {
      var txt = (srcEl.textContent || '').trim();
      targetEl.textContent = txt || fallback || '-';
    }
    sync();
    if (window.MutationObserver) {
      new window.MutationObserver(sync).observe(srcEl, {
        childList: true,
        subtree: true,
        characterData: true
      });
    }
  }

  function upgradeSidebarStats(items, thirdSrcEl) {
    var sideData = document.querySelector('#sidebar-menus .site-data');
    if (!sideData || sideData.dataset.upgraded === '1') return;
    sideData.dataset.upgraded = '1';

    sideData.innerHTML = '';
    items.forEach(function (it) {
      var c = makeStatCell(it.label, it.value, it.href || null, it.title || '');
      sideData.appendChild(c.cell);
      if (it.mirror && thirdSrcEl) mirrorTextFrom(thirdSrcEl, c.num, '-');
    });
  }

  function appendAuthorMeta(cardInfo, uvNode, lastPushDate) {
    if (!cardInfo || cardInfo.querySelector('.author-site-meta')) return;
    var parts = [];
    if (uvNode) {
      var uvItem = document.createElement('span');
      uvItem.className = 'meta-item';
      uvItem.appendChild(document.createTextNode('访客 '));
      uvNode.classList.add('meta-val');
      uvItem.appendChild(uvNode);
      parts.push(uvItem);
    }
    var rel = formatRelativeDate(lastPushDate);
    if (rel) {
      var updItem = document.createElement('span');
      updItem.className = 'meta-item';
      updItem.title = '最后更新于 ' + lastPushDate;
      updItem.appendChild(document.createTextNode('更新 '));
      var updVal = document.createElement('span');
      updVal.className = 'meta-val';
      updVal.textContent = rel;
      updItem.appendChild(updVal);
      parts.push(updItem);
    }
    if (!parts.length) return;

    var meta = document.createElement('div');
    meta.className = 'author-site-meta';
    parts.forEach(function (part, idx) {
      if (idx > 0) {
        var sep = document.createElement('span');
        sep.className = 'meta-sep';
        sep.textContent = '·';
        meta.appendChild(sep);
      }
      meta.appendChild(part);
    });
    cardInfo.appendChild(meta);
  }

  function getSiteDataPromise() {
    if (window.__homeData && typeof window.__homeData.then === 'function') {
      return window.__homeData.then(function (result) { return result && result[1]; });
    }
    return window.fetch('/site.json').then(function (res) { return res.ok ? res.json() : null; });
  }

  function linkSiteDataToLibrary() {
    var cardInfo = document.querySelector('#aside-content .card-info, .home-side .card-info');
    var siteData = cardInfo && cardInfo.querySelector('.site-data');
    if (!siteData) {
      /* 兜底：若页面只有移动端侧栏 */
      var links = document.querySelectorAll('#sidebar-menus .site-data a');
      for (var i = 0; i < links.length; i++) links[i].href = '/library/';
      return;
    }
    if (siteData.dataset.upgraded === '1') return;
    siteData.dataset.upgraded = '1';

    var firstNum = siteData.querySelector('.length-num');
    var postCount = firstNum ? firstNum.textContent.trim() : '-';
    var webinfo = document.querySelector('#aside-content .card-webinfo');
    var isPostPage = !!document.getElementById('post-info');

    if (webinfo) {
      /* 非文章页：直接从隐藏的 .card-webinfo 读取字数与更新时间，搬移唯一的不蒜子节点 */
      var wordsText = '-';
      var items = webinfo.querySelectorAll('.webinfo-item');
      for (var k = 0; k < items.length; k++) {
        var nameEl = items[k].querySelector('.item-name');
        var countEl = items[k].querySelector('.item-count');
        if (nameEl && countEl && nameEl.textContent.indexOf('字数') !== -1) {
          wordsText = countEl.textContent.trim();
        }
      }
      var pvEl = webinfo.querySelector('#busuanzi_value_site_pv');
      var uvEl = webinfo.querySelector('#busuanzi_value_site_uv');
      var pushEl = webinfo.querySelector('#last-push-date');
      var lastPushDate = pushEl ? pushEl.getAttribute('data-lastPushDate') : '';

      var pvSpan = null;
      if (pvEl) {
        pvSpan = document.createElement('span');
        pvSpan.id = pvEl.id;
        pvSpan.innerHTML = pvEl.innerHTML;
        pvEl.removeAttribute('id');
      }
      var uvSpan = null;
      if (uvEl) {
        uvSpan = document.createElement('span');
        uvSpan.id = uvEl.id;
        uvSpan.innerHTML = uvEl.innerHTML;
        uvEl.removeAttribute('id');
      }

      siteData.innerHTML = '';
      var c1 = makeStatCell('文章', postCount, '/library/', '浏览全部文章');
      var c2 = makeStatCell('字数', wordsText, null, '本站总字数');
      var c3 = makeStatCell('浏览', pvSpan || '-', null, '本站总浏览量');
      siteData.appendChild(c1.cell);
      siteData.appendChild(c2.cell);
      siteData.appendChild(c3.cell);

      appendAuthorMeta(cardInfo, uvSpan, lastPushDate);
      upgradeSidebarStats([
        { label: '文章', value: postCount, href: '/library/', title: '浏览全部文章' },
        { label: '字数', value: wordsText, title: '本站总字数' },
        { label: '浏览', value: '-', title: '本站总浏览量', mirror: true }
      ], pvSpan);
    } else if (isPostPage) {
      /* 文章详情页：作者卡只留头像 + 名字 + 座右铭（统计格已由 CSS 隐藏） */
      siteData.style.display = 'none';
      var sideLinks = document.querySelectorAll('#sidebar-menus .site-data a');
      for (var s = 0; s < sideLinks.length; s++) sideLinks[s].href = '/library/';
    } else {
      var fallbackLinks = document.querySelectorAll('#aside-content .site-data a, .home-side .site-data a, #sidebar-menus .site-data a');
      for (var j = 0; j < fallbackLinks.length; j++) {
        fallbackLinks[j].href = '/library/';
      }
    }
  }

  /* ---- 7.1 自制友链卡片增强：提取干净域名 + 右上角 ↗ 图标 ------------- */
  function enhanceFriendLinks() {
    var anchors = document.querySelectorAll('#page .flink .flink-list > .flink-list-item > a');
    if (!anchors.length) return;
    for (var i = 0; i < anchors.length; i++) {
      var a = anchors[i];
      if (a.dataset.enhanced === '1') continue;
      a.dataset.enhanced = '1';

      var host = '';
      try {
        var u = new window.URL(a.getAttribute('href') || '', window.location.origin);
        host = u.hostname.replace(/^www\./, '');
      } catch (e) {
        host = '';
      }

      if (host) {
        var hostEl = document.createElement('div');
        hostEl.className = 'flink-item-host';
        hostEl.textContent = host;
        a.appendChild(hostEl);
        a.classList.add('has-host');
      }

      var arrow = document.createElement('span');
      arrow.className = 'flink-item-arrow';
      arrow.setAttribute('aria-hidden', 'true');
      arrow.textContent = '↗';
      a.appendChild(arrow);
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

  /* ---- 11. 右下角主题按钮三态循环（跟随系统 / 深色 / 浅色） ------------ */
  function initThemeTriState() {
    var btn = document.getElementById('darkmode');
    if (!btn || btn.dataset.triBound === '1') return;
    btn.dataset.triBound = '1';

    var mq = window.matchMedia ? window.matchMedia('(prefers-color-scheme: dark)') : null;

    function getSavedMode() {
      var saved = window.btf && window.btf.saveToLocal
        ? window.btf.saveToLocal.get('theme')
        : undefined;
      if (saved === 'dark' || saved === 'light') return saved;
      return 'auto';
    }

    function clearSavedMode() {
      try { window.localStorage.removeItem('theme'); } catch (e) {}
    }

    function notifyThemeChange(resolved) {
      var gfn = window.globalFn && window.globalFn.themeChange;
      if (!gfn) return;
      Object.keys(gfn).forEach(function (k) {
        if (typeof gfn[k] === 'function') gfn[k](resolved);
      });
    }

    function applyResolved(resolved) {
      if (resolved === 'dark') {
        if (window.btf && window.btf.activateDarkMode) window.btf.activateDarkMode();
        else document.documentElement.dataset.theme = 'dark';
      } else {
        if (window.btf && window.btf.activateLightMode) window.btf.activateLightMode();
        else document.documentElement.dataset.theme = 'light';
      }
      notifyThemeChange(resolved);
    }

    function paintIcon(mode) {
      var icon = btn.querySelector('i');
      var meta = {
        auto: { cls: 'fas fa-desktop', title: '主题：跟随系统（点击切换为浅色）' },
        light: { cls: 'fas fa-sun', title: '主题：浅色（点击切换为深色）' },
        dark: { cls: 'fas fa-moon', title: '主题：深色（点击切换为跟随系统）' }
      }[mode];
      if (icon) icon.className = meta.cls;
      btn.title = meta.title;
      btn.setAttribute('aria-label', meta.title);
      btn.dataset.themeMode = mode;
    }

    var order = ['auto', 'light', 'dark'];
    paintIcon(getSavedMode());

    /* 捕获阶段接管点击，阻止 Butterfly 原先的二态切换 */
    btn.addEventListener('click', function (e) {
      e.preventDefault();
      e.stopPropagation();
      var current = getSavedMode();
      var next = order[(order.indexOf(current) + 1) % order.length];
      if (next === 'auto') {
        clearSavedMode();
        var sysDark = mq ? mq.matches : true;
        applyResolved(sysDark ? 'dark' : 'light');
      } else {
        if (window.btf && window.btf.saveToLocal) {
          window.btf.saveToLocal.set('theme', next, 365);
        } else {
          try { window.localStorage.setItem('theme', JSON.stringify({ value: next, expiry: Date.now() + 365 * 864e5 })); } catch (err) {}
        }
        applyResolved(next);
      }
      paintIcon(next);
    }, true);

    /* 跟随系统模式下实时同步系统深浅变化（含 Logo / 壁纸 / Giscus） */
    if (mq && typeof mq.addEventListener === 'function') {
      mq.addEventListener('change', function (e) {
        if (getSavedMode() !== 'auto') return;
        applyResolved(e.matches ? 'dark' : 'light');
      });
    }
  }

  /* ---- 11b. 右下角「回到顶部」按滚动显示（齿轮常驻，顶部不显示 go-up） ---- */
  function initGoUpVisibility() {
    var rightside = document.getElementById('rightside');
    if (!rightside) return;
    var ticking = false;

    function sync() {
      ticking = false;
      var y = window.scrollY || document.documentElement.scrollTop || 0;
      rightside.classList.toggle('is-scrolled', y > 56);
    }

    sync();
    window.addEventListener('scroll', function () {
      if (ticking) return;
      ticking = true;
      window.requestAnimationFrame(sync);
    }, { passive: true });
  }

  /* ---- 12. 加密文章前端解密（AES-256-GCM + PBKDF2） ---------------------- */
  function base64ToBytes(b64) {
    var bin = window.atob(b64);
    var out = new Uint8Array(bin.length);
    for (var i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }

  function decryptPayload(payloadB64, password) {
    var meta = JSON.parse(window.atob(payloadB64));
    var enc = new window.TextEncoder();
    return window.crypto.subtle.importKey(
      'raw',
      enc.encode(password),
      { name: 'PBKDF2' },
      false,
      ['deriveKey']
    ).then(function (baseKey) {
      return window.crypto.subtle.deriveKey(
        {
          name: 'PBKDF2',
          salt: base64ToBytes(meta.salt),
          iterations: meta.iter || 100000,
          hash: 'SHA-256'
        },
        baseKey,
        { name: 'AES-GCM', length: 256 },
        false,
        ['decrypt']
      );
    }).then(function (key) {
      return window.crypto.subtle.decrypt(
        { name: 'AES-GCM', iv: base64ToBytes(meta.iv) },
        key,
        base64ToBytes(meta.data)
      );
    }).then(function (plainBuf) {
      return new window.TextDecoder().decode(plainBuf);
    });
  }

  function initPostLock() {
    var box = document.querySelector('#article-container .post-lock[data-post-lock="1"]');
    if (!box) return;
    var payload = box.getAttribute('data-payload');
    var form = box.querySelector('.post-lock-form');
    var input = box.querySelector('.post-lock-input');
    var errEl = box.querySelector('.post-lock-error');
    var submitBtn = box.querySelector('.post-lock-btn');
    if (!payload || !form || !input) return;

    var storeKey = 'wooyun-post-pwd:' + location.pathname;

    function unlockSuccess(html, pwd) {
      try { window.localStorage.setItem(storeKey, pwd); } catch (e) {}
      var article = box.closest('#article-container') || box.parentNode;
      var temp = document.createElement('div');
      temp.innerHTML = html;
      while (temp.firstChild) article.insertBefore(temp.firstChild, box);
      box.remove();
      /* 解密后补挂灯箱与代码块复制 */
      if (window.btf && typeof window.btf.loadLightbox === 'function') {
        var imgs = article.querySelectorAll('img:not(.no-lightbox)');
        if (imgs.length) window.btf.loadLightbox(imgs);
      }
      if (window.btf && typeof window.btf.addTableWrap === 'function') {
        window.btf.addTableWrap();
      }
      var codeBlocks = article.querySelectorAll('figure.highlight');
      codeBlocks.forEach(function (fig) {
        if (fig.querySelector('.highlight-tools')) return;
        var cls = (fig.className || '').replace(/\bhighlight\b/g, '').trim().split(/\s+/)[0] || '';
        var tools = document.createElement('div');
        tools.className = 'highlight-tools';
        var lang = document.createElement('div');
        lang.className = 'code-lang';
        lang.textContent = cls || 'code';
        var notice = document.createElement('div');
        notice.className = 'copy-notice';
        var copy = document.createElement('i');
        copy.className = 'fas fa-paste copy-button';
        copy.title = '复制代码';
        copy.addEventListener('click', function () {
          var codeNode = fig.querySelector('td.code pre') || fig.querySelector('pre');
          var txt = codeNode ? codeNode.textContent : '';
          if (navigator.clipboard && navigator.clipboard.writeText) {
            navigator.clipboard.writeText(txt).then(function () {
              notice.textContent = '复制成功';
              notice.style.opacity = '1';
              window.setTimeout(function () { notice.style.opacity = '0'; }, 1200);
            });
          }
        });
        tools.appendChild(lang);
        tools.appendChild(notice);
        tools.appendChild(copy);
        fig.insertBefore(tools, fig.firstChild);
      });
    }

    function tryUnlock(pwd, silent) {
      if (!window.crypto || !window.crypto.subtle) {
        errEl.textContent = '当前环境不支持解密（请使用 HTTPS 或 localhost）';
        errEl.hidden = false;
        return;
      }
      if (submitBtn) submitBtn.disabled = true;
      decryptPayload(payload, pwd)
        .then(function (html) {
          unlockSuccess(html, pwd);
        })
        .catch(function () {
          if (submitBtn) submitBtn.disabled = false;
          if (!silent) {
            errEl.textContent = '密码错误，请重试';
            errEl.hidden = false;
            input.focus();
            input.select();
          } else {
            try { window.localStorage.removeItem(storeKey); } catch (e) {}
          }
        });
    }

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var pwd = input.value.trim();
      if (!pwd) return;
      errEl.hidden = true;
      tryUnlock(pwd, false);
    });

    try {
      var cached = window.localStorage.getItem(storeKey);
      if (cached) tryUnlock(cached, true);
    } catch (e) {}
  }

  /* ---- 13. 快速滚动接管、正文锚点对齐与刷新位置记忆稳定 ---------------- */
  function initSmoothScrollAndAnchor() {
    var OFFSET = 76; /* 固定顶栏 60px + 16px 呼吸间距 */
    var rafId = 0;
    var tocUnlockTimer = 0;

    /* 补间滚动期间保护右侧目录不随中间路径疯狂展开/跳动 */
    var tocState = {
      el: null,
      content: null,
      locked: false,
      targetId: ''
    };

    function getTocNodes() {
      if (!tocState.el || !tocState.el.isConnected) {
        tocState.el = document.getElementById('card-toc');
        tocState.content = tocState.el ? tocState.el.querySelector('.toc-content') : null;
      }
      return tocState;
    }

    /* 仅在有实际内容变化时才写 DOM，避免 MutationObserver 自激 */
    function isAlreadyActiveToc(targetLink, st) {
      if (!targetLink.classList.contains('active')) return false;
      var activeLinks = st.content.querySelectorAll('.toc-link.active');
      if (activeLinks.length !== 1 || activeLinks[0] !== targetLink) return false;
      var isExpand = st.content.classList.contains('is-expand');
      if (!isExpand) {
        var expected = [];
        var p = targetLink.parentNode;
        while (p && p !== st.content && !(p.matches && p.matches('.toc'))) {
          if (p.matches && p.matches('li')) expected.push(p);
          p = p.parentNode;
        }
        var activeLis = st.content.querySelectorAll('li.active');
        if (activeLis.length !== expected.length) return false;
        for (var k = 0; k < expected.length; k++) {
          if (!expected[k].classList.contains('active')) return false;
        }
      }
      return true;
    }

    function syncTocActiveById(targetId) {
      var st = getTocNodes();
      if (!st.content || !targetId) return;
      /* 释放锁定前确保 active 收口，且跳过 '__TOP__' 无额外操作 */
      if (targetId === '__TOP__') {
        var olds = st.content.querySelectorAll('.active');
        if (!olds.length && st.content.scrollTop === 0) return;
        for (var c = 0; c < olds.length; c++) olds[c].classList.remove('active');
        if (st.content.scrollTop !== 0) st.content.scrollTop = 0;
        return;
      }
      var links = st.content.querySelectorAll('.toc-link');
      var targetLink = null;
      var decodedTarget = targetId;
      try { decodedTarget = decodeURIComponent(targetId); } catch (e) {}

      for (var i = 0; i < links.length; i++) {
        var href = links[i].getAttribute('href') || '';
        var decodedHref = href.replace(/^#/, '');
        try { decodedHref = decodeURIComponent(decodedHref); } catch (e) {}
        if (decodedHref === decodedTarget) {
          targetLink = links[i];
          break;
        }
      }

      if (!targetLink) return;

      if (!isAlreadyActiveToc(targetLink, st)) {
        /* 清空旧高亮与展开态 */
        var oldActive = st.content.querySelectorAll('.active');
        for (var j = 0; j < oldActive.length; j++) {
          oldActive[j].classList.remove('active');
        }

        targetLink.classList.add('active');
        var isExpand = st.content.classList.contains('is-expand');
        if (!isExpand) {
          var p = targetLink.parentNode;
          while (p && p !== st.content && !(p.matches && p.matches('.toc'))) {
            if (p.matches && p.matches('li')) p.classList.add('active');
            p = p.parentNode;
          }
        }
      }

      /* 仅做一次居中滚动，不沿途跳变 */
      var sidebarH = st.content.clientHeight;
      var itemTop = targetLink.offsetTop;
      var itemH = targetLink.clientHeight;
      if (sidebarH > 0) {
        var desired = Math.max(0, itemTop - (sidebarH - itemH) / 2);
        if (Math.abs(st.content.scrollTop - desired) > 1) {
          st.content.scrollTop = desired;
        }
      }
    }

    function lockTocForJump(targetId) {
      if (tocUnlockTimer) {
        window.clearTimeout(tocUnlockTimer);
        tocUnlockTimer = 0;
      }
      var st = getTocNodes();
      tocState.locked = true;
      tocState.targetId = targetId || '';
      document.documentElement.classList.add('is-fast-scrolling');
      if (targetId && st.content) {
        syncTocActiveById(targetId);
      }
    }

    function unlockTocAfterJump() {
      if (!tocState.locked) return;
      var tid = tocState.targetId;
      if (tocUnlockTimer) {
        window.clearTimeout(tocUnlockTimer);
        tocUnlockTimer = 0;
      }
      /* 延迟一小段（~120ms）再解除锁定：等滚动结束后的那帧 IntersectionObserver 与
         main.js 的 setTimeout(autoScrollToc, 0) 完全消退后再解锁，彻底杜绝目录闪烁/跳动 */
      tocUnlockTimer = window.setTimeout(function () {
        tocUnlockTimer = 0;
        tocState.locked = false;
        tocState.targetId = '';
        document.documentElement.classList.remove('is-fast-scrolling');
        if (tid) syncTocActiveById(tid);
      }, 120);
    }

    function forceUnlockToc() {
      if (tocUnlockTimer) {
        window.clearTimeout(tocUnlockTimer);
        tocUnlockTimer = 0;
      }
      tocState.locked = false;
      tocState.targetId = '';
      document.documentElement.classList.remove('is-fast-scrolling');
    }

    /* 劫持 .toc-content.scrollTop：在补间跳跃期间阻止 main.js 的 autoScrollToc 中途乱滚目录 */
    (function guardTocScroll() {
      var st = getTocNodes();
      if (!st.content || st.content.dataset.scrollGuarded === '1') return;
      var proto = Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop');
      if (!proto || !proto.set || !proto.get) return;
      st.content.dataset.scrollGuarded = '1';
      var allowDirect = false;
      var origSync = syncTocActiveById;
      syncTocActiveById = function (tid) {
        allowDirect = true;
        try { origSync(tid); } finally { allowDirect = false; }
      };
      /* 通过 MutationObserver 在锁定期间同步压住中间路径触发的 .active 变化 */
      var mo = new window.MutationObserver(function () {
        if (!tocState.locked || !tocState.targetId || allowDirect) return;
        syncTocActiveById(tocState.targetId);
      });
      mo.observe(st.content, { subtree: true, attributes: true, attributeFilter: ['class'] });
      Object.defineProperty(st.content, 'scrollTop', {
        configurable: true,
        get: function () { return proto.get.call(this); },
        set: function (val) {
          if (tocState.locked && !allowDirect) return;
          proto.set.call(this, val);
        }
      });
    })();

    function prefersReducedMotion() {
      return !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    }

    function cancelScrollAnim() {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      forceUnlockToc();
    }

    function clampDest(y) {
      var maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
      return Math.max(0, Math.min(maxY, Math.round(y)));
    }

    function instantScrollTo(y) {
      cancelScrollAnim();
      window.scrollTo({ top: clampDest(y), left: 0, behavior: 'instant' });
    }

    function fastScrollTo(targetY, preferredMs, targetId) {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      var dest = clampDest(targetY);
      var start = window.scrollY || document.documentElement.scrollTop || 0;
      var diff = dest - start;
      if (targetId) lockTocForJump(targetId);
      else forceUnlockToc();
      if (Math.abs(diff) < 2 || prefersReducedMotion()) {
        window.scrollTo({ top: dest, left: 0, behavior: 'instant' });
        unlockTocAfterJump();
        return;
      }
      /* 按距离自适应短促时长：小距离 ~120ms，跨万字长文封顶 200ms */
      var base = preferredMs ? Math.min(preferredMs, 220) : (110 + Math.min(Math.abs(diff) * 0.03, 90));
      var duration = Math.max(110, Math.min(220, base));
      var startTime = window.performance ? window.performance.now() : Date.now();

      function step(now) {
        var cur = typeof now === 'number' ? now : Date.now();
        var t = Math.min(1, (cur - startTime) / duration);
        /* easeOutCubic：起步干脆、收尾利落 */
        var eased = 1 - Math.pow(1 - t, 3);
        window.scrollTo(0, start + diff * eased);
        if (t < 1) {
          rafId = window.requestAnimationFrame(step);
        } else {
          rafId = 0;
          /* 兜底确保落点精确 */
          window.scrollTo(0, clampDest(dest));
          unlockTocAfterJump();
        }
      }

      rafId = window.requestAnimationFrame(step);
    }

    /* 用户手动滚动 / 按键时立即取消未完成的补间并解除目录锁定，避免抢滚轮 */
    window.addEventListener('wheel', function () {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      forceUnlockToc();
    }, { passive: true });
    window.addEventListener('touchstart', function () {
      if (rafId) {
        window.cancelAnimationFrame(rafId);
        rafId = 0;
      }
      forceUnlockToc();
    }, { passive: true });
    window.addEventListener('keydown', function (e) {
      if (['ArrowUp', 'ArrowDown', 'PageUp', 'PageDown', 'Home', 'End', ' '].indexOf(e.key) !== -1) {
        if (rafId) {
          window.cancelAnimationFrame(rafId);
          rafId = 0;
        }
        forceUnlockToc();
      }
    }, { passive: true });

    function findAnchorTarget(hash) {
      if (!hash || hash === '#') return null;
      var raw = hash.charAt(0) === '#' ? hash.slice(1) : hash;
      if (!raw) return null;
      var el = document.getElementById(raw);
      if (el) return el;
      try {
        el = document.getElementById(decodeURIComponent(raw));
      } catch (e) {
        return null;
      }
      return el;
    }

    function targetTop(el) {
      return el.getBoundingClientRect().top + (window.scrollY || document.documentElement.scrollTop || 0) - OFFSET;
    }

    /* 覆盖 Butterfly 的 btf.scrollToDest：
       目录（main.js）、回到顶部、scroll-down、tabs 都会统一走这里，
       不再被 window.scrollTo({ behavior: 'smooth' }) 拖成超长原生动画。 */
    if (window.btf && typeof window.btf.scrollToDest === 'function') {
      window.btf.scrollToDest = function (pos, time) {
        userInteracted = true;
        var header = document.getElementById('page-header');
        var isNavFixed = header && header.classList.contains('fixed');
        var currentPos = window.scrollY || document.documentElement.scrollTop || 0;
        var dest = pos;
        if (dest > 0 && (currentPos > dest || isNavFixed)) {
          /* main.js 传入的是元素顶部坐标，统一按顶栏 60px + 16px 呼吸偏移 */
          dest = dest - OFFSET;
        }
        var targetId = pendingTocTargetId;
        pendingTocTargetId = '';
        fastScrollTo(dest, time ? Math.min(time, 200) : 180, targetId || (dest <= 0 ? '__TOP__' : ''));
      };
    }

    var pendingTocTargetId = '';

    /* 捕获阶段记录目录点击的目标 id，并接管正文与评论锚点点击 */
    document.addEventListener('click', function (e) {
      if (e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      var a = e.target && e.target.closest ? e.target.closest('a[href^="#"]') : null;
      if (!a) return;
      var href = a.getAttribute('href');
      if (!href || href === '#') return;
      if (a.classList.contains('toc-link')) {
        var tocTarget = findAnchorTarget(href);
        pendingTocTargetId = tocTarget ? tocTarget.id : '';
        return;
      }
      /* 忽略由灯箱/选项卡/弹窗等控件使用的锚点 */
      if (a.hasAttribute('data-fancybox') || a.closest('.tabs')) return;
      var target = findAnchorTarget(href);
      if (!target) return;
      e.preventDefault();
      userInteracted = true;
      if (window.history && window.history.pushState) {
        var curDecoded = '';
        var nextDecoded = href;
        try { curDecoded = decodeURIComponent(window.location.hash || ''); } catch (err) {}
        try { nextDecoded = decodeURIComponent(href); } catch (err) {}
        if (curDecoded !== nextDecoded) {
          try {
            window.history.pushState(null, '', href);
          } catch (err) {}
        }
      }
      fastScrollTo(targetTop(target), undefined, target.id);
    }, true);

    /* 刷新与带 hash 直开时的位置记忆稳定：
       改用「最近可见锚点（元素 + 相对视口 top 偏移）」+ scrollY 双重兜底，
       即使刷新前后上方折叠块/图片/字体高度有变化，也能精准回到原来的阅读行。 */
    var SCROLL_KEY = 'wooyun-scroll:' + window.location.pathname;
    var HASH_KEY = 'wooyun-scroll-hash:' + window.location.pathname;
    var ANCHOR_KEY = 'wooyun-scroll-anchor:' + window.location.pathname;
    var userInteracted = false;

    function markInteracted() {
      userInteracted = true;
    }
    window.addEventListener('wheel', markInteracted, { passive: true, once: true });
    window.addEventListener('touchstart', markInteracted, { passive: true, once: true });
    window.addEventListener('pointerdown', markInteracted, { passive: true, once: true });

    var navType = '';
    try {
      var entries = window.performance && window.performance.getEntriesByType
        ? window.performance.getEntriesByType('navigation')
        : null;
      if (entries && entries.length) navType = entries[0].type || '';
      else if (window.performance && window.performance.navigation) {
        navType = window.performance.navigation.type === 1 ? 'reload' : '';
      }
    } catch (e) {}

    function captureReadingAnchor() {
      var article = document.getElementById('article-container');
      if (!article) return null;
      var els = article.querySelectorAll('h1[id], h2[id], h3[id], h4[id], h5[id], h6[id]');
      if (!els.length) return null;
      var chosen = null;
      for (var i = 0; i < els.length; i++) {
        /* 跳过折叠在关闭状态 <details> 里的标题，避免恢复时坐标错乱 */
        if (els[i].closest('details:not([open])')) continue;
        var r = els[i].getBoundingClientRect();
        if (r.top <= OFFSET + 12) {
          chosen = { id: els[i].id, offset: Math.round(r.top) };
        } else {
          if (!chosen) chosen = { id: els[i].id, offset: Math.round(r.top) };
          break;
        }
      }
      return chosen;
    }

    /* 保存离开/刷新前的滚动位置、hash 与最近标题锚点 */
    function saveScrollPos() {
      try {
        var y = window.scrollY || document.documentElement.scrollTop || 0;
        window.sessionStorage.setItem(SCROLL_KEY, String(Math.round(y)));
        window.sessionStorage.setItem(HASH_KEY, window.location.hash || '');
        var anchor = captureReadingAnchor();
        if (anchor && anchor.id && y > 80) {
          window.sessionStorage.setItem(ANCHOR_KEY, JSON.stringify(anchor));
        } else {
          window.sessionStorage.removeItem(ANCHOR_KEY);
        }
      } catch (e) {}
    }
    /* 仅在用户交互且已离开初始化阶段后保存，避免刷新瞬态覆盖旧值；
       若用户在页面停稳前快速再刷新，则沿用已保存的 sessionStorage。 */
    var initComplete = false;
    window.addEventListener('load', function () {
      window.setTimeout(function () { initComplete = true; }, 350);
    }, { once: true });
    function isSafeToSave() {
      return userInteracted || (initComplete && document.readyState === 'complete');
    }
    function safeSaveScrollPos() {
      if (!isSafeToSave()) return;
      saveScrollPos();
    }
    window.addEventListener('pagehide', safeSaveScrollPos);
    window.addEventListener('beforeunload', safeSaveScrollPos);

    /* 在滚动期间做防抖保存，避免 Chrome/Edge 在刷新时才读到瞬态坐标 */
    var saveScrollTimer = 0;
    window.addEventListener('scroll', function () {
      if (saveScrollTimer) return;
      saveScrollTimer = window.setTimeout(function () {
        saveScrollTimer = 0;
        if (userInteracted) saveScrollPos();
      }, 150);
    }, { passive: true });

    /* 刷新与带 hash 直开期间持续锁定目录高亮到目标锚点，
       防止字体替换 / 异步渲染引起布局变化时 IntersectionObserver 把目录刷到 T1 再跳回 */
    function getExpectedReloadAnchorId() {
      if (navType === 'reload') {
        try {
          var savedY = parseInt(window.sessionStorage.getItem(SCROLL_KEY) || '', 10);
          var savedHash = window.sessionStorage.getItem(HASH_KEY) || '';
          var rawAnchor = window.sessionStorage.getItem(ANCHOR_KEY);
          if (savedHash === (window.location.hash || '') && rawAnchor && savedY > 80) {
            var anchor = JSON.parse(rawAnchor);
            if (anchor && anchor.id) return anchor.id;
          }
        } catch (e) {}
      }
      if (window.location.hash) {
        var el = findAnchorTarget(window.location.hash);
        if (el) return el.id;
      }
      return '';
    }

    function reconcilePositionAfterLayout(keepTocLock) {
      if (userInteracted) return;
      if (navType === 'reload') {
        try {
          var savedY = parseInt(window.sessionStorage.getItem(SCROLL_KEY) || '', 10);
          var savedHash = window.sessionStorage.getItem(HASH_KEY) || '';
          var rawAnchor = window.sessionStorage.getItem(ANCHOR_KEY);
          if (savedHash === (window.location.hash || '')) {
            if (rawAnchor && savedY > 80) {
              var anchor = JSON.parse(rawAnchor);
              var anchorEl = anchor && anchor.id ? document.getElementById(anchor.id) : null;
              if (anchorEl && !anchorEl.closest('details:not([open])')) {
                var targetY = anchorEl.getBoundingClientRect().top + (window.scrollY || document.documentElement.scrollTop || 0) - anchor.offset;
                if (keepTocLock) {
                  lockTocForJump(anchor.id);
                  if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
                  window.scrollTo({ top: clampDest(targetY), left: 0, behavior: 'instant' });
                  syncTocActiveById(anchor.id);
                } else {
                  instantScrollTo(targetY);
                  syncTocActiveById(anchor.id);
                }
                return;
              }
            }
            if (!isNaN(savedY) && savedY >= 0) {
              if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
              window.scrollTo({ top: clampDest(savedY), left: 0, behavior: 'instant' });
              return;
            }
          }
        } catch (e) {}
      }
      if (window.location.hash) {
        var el = findAnchorTarget(window.location.hash);
        if (el) {
          if (keepTocLock) {
            lockTocForJump(el.id);
            if (rafId) { window.cancelAnimationFrame(rafId); rafId = 0; }
            window.scrollTo({ top: clampDest(targetTop(el)), left: 0, behavior: 'instant' });
            syncTocActiveById(el.id);
          } else {
            instantScrollTo(targetTop(el));
            syncTocActiveById(el.id);
          }
        }
      }
    }

    /* 首轮（演示组件 defer 挂载后）立即校准一次；字体就绪、load 后再校准一次，
       期间保持目录锁在目标锚点，直到 load+250ms 后才放开 IntersectionObserver，
       避免刷新瞬间目录「先正常 → 跳到 T1 → 再跳回来」。 */
    if (window.location.hash || navType === 'reload') {
      if (navType === 'reload' && window.history && 'scrollRestoration' in window.history) {
        window.history.scrollRestoration = 'manual';
      }
      var initLockId = getExpectedReloadAnchorId();
      if (initLockId) lockTocForJump(initLockId);

      reconcilePositionAfterLayout(true);
      window.requestAnimationFrame(function () { reconcilePositionAfterLayout(true); });
      if (document.fonts && document.fonts.ready && typeof document.fonts.ready.then === 'function') {
        document.fonts.ready.then(function () { reconcilePositionAfterLayout(true); });
      }
      window.addEventListener('load', function () {
        reconcilePositionAfterLayout(true);
        window.setTimeout(function () {
          reconcilePositionAfterLayout(true);
          unlockTocAfterJump();
        }, 250);
      }, { once: true });
      /* 兜底：万一外部慢资源（如 Giscus/不蒜子）拖住 load，1.5s 后也释放目录锁 */
      window.setTimeout(function () {
        if (tocState.locked && !userInteracted && !rafId) {
          reconcilePositionAfterLayout(false);
          unlockTocAfterJump();
        }
      }, 1500);
    }

    /* 浏览器前进/后退切换 hash 时瞬时精准对齐 */
    window.addEventListener('hashchange', function () {
      var el = findAnchorTarget(window.location.hash);
      if (el) {
        instantScrollTo(targetTop(el));
        syncTocActiveById(el.id);
      }
    });

    /* 解密后的文章或带 hash 访问，保证首次加载完后对齐 */
    window.addEventListener('pageshow', function (ev) {
      if (ev && ev.persisted) return;
      if (window.location.hash && !userInteracted) {
        reconcilePositionAfterLayout(true);
      }
    });
  }

  /* ---- 行内隐藏（hideInline）点击内容复原 ------------------------------ */
  function initHideInlineToggle() {
    var article = document.getElementById('article-container');
    if (!article) return;

    /* 补上无障碍提示 */
    article.querySelectorAll('.hide-inline > .hide-content').forEach(function (el) {
      if (!el.getAttribute('title')) el.setAttribute('title', '点击收起');
    });

    article.addEventListener('click', function (e) {
      var content = e.target.closest('.hide-inline > .hide-content');
      if (!content) return;
      /* 点到内部链接时不拦截，正常跳转 */
      if (e.target.closest('a')) return;
      /* 用户在拖选文字复制时不收起 */
      var sel = window.getSelection && window.getSelection();
      if (sel && String(sel).length > 0) return;

      var wrap = content.parentElement;
      if (!wrap) return;
      var btn = wrap.querySelector('.hide-button');
      if (btn && btn.classList.contains('open')) {
        btn.classList.remove('open');
      }
    });
  }

  /* ---- 入口 ------------------------------------------------------------- */
  function init() {
    linkAuthorName();
    initMotto();
    addFooterMascot();
    linkMetaToLibrary();
    linkSiteDataToLibrary();
    enhanceFriendLinks();
    initLyricsCard();
    initNavLogo();
    initTocNumberToggle();
    initThemeTriState();
    initGoUpVisibility();
    initPostLock();
    initSmoothScrollAndAnchor();
    initHideInlineToggle();
    whenReady('#aside-content', placeLyricsCard);
    preloadOppositeWallpaper();
  }

  /* 这个脚本是 defer：执行时 DOM 已经解析完，直接跑就行。
     别等 DOMContentLoaded —— 歌词卡要搬进 .sticky_layout（吸附区），
     晚一拍搬会让右栏的卡片顺序在首帧之后突然变一次（实测 CLS 里最明显的一笔）。 */
  init();
})();
