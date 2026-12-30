/* ============================================================================
 * 首页 —— 「左侧筛选 + 中栏时间流」
 * ----------------------------------------------------------------------------
 * 数据来自 /feed.json（scripts/library-data.js 生成）：
 *   文章 / 笔记 / 说说 三种条目混在一起，按时间倒序。
 *
 * 左列：作者卡（点击进 /about/）+ 四个筛选项（全部 / 文章 / 笔记 / 说说）
 * 中栏：时间流，每条按 kind 渲染成不同的卡片
 * 右列：主题侧栏（作者卡在首页隐藏，避免和左列重复）
 *
 * 只在首页生效：找不到 #recent-posts、或是文章库页面时直接返回。
 * ========================================================================= */

(function () {
  'use strict';

  var mount = document.getElementById('recent-posts');
  if (!mount) return;                                   /* 不是首页 */
  if (document.getElementById('library-root')) return;  /* 文章库页面 */

  var DATA_URL = '/feed.json';
  var SITE_URL = '/site.json';
  var AVATAR = '/img/cloud.jpg';
  var ABOUT_URL = '/about/';

  /* 首页专用样式的标记。正常由 <head> 的内联脚本最早加上（那里能让首帧就是
     最终布局），这里只是兜底 —— 类挂在 <html> 上，选择器写 html.home-mode。 */
  document.documentElement.classList.add('home-mode');

  /* 公告板文案从 /site.json 读（source/_data/site.yml），管理页可以直接改，
     不再硬编码在这里。 */
  var ANNOUNCEMENT = '';

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  /* 标签小徽章 */
  function tagList(tags) {
    if (!tags || !tags.length) return null;
    var box = el('div', 'feed-tags');
    tags.forEach(function (name) {
      var a = document.createElement('a');
      a.className = 'feed-tag';
      a.href = '/library/?tag=' + encodeURIComponent(name);
      a.textContent = name;
      box.appendChild(a);
    });
    return box;
  }

  /* ---- 首页说说 Giscus 评论（按需展开，沿用 /shuoshuo?key=xxx） -------- */
  var GISCUS_CONFIG = {
    repo: 'NitsugaoO/NitsugaoO.github.io',
    repoId: 'R_kgDOVL5ulg',
    categoryId: 'DIC_kwDOVL5uls4DJaLq',
    lightTheme: 'light',
    darkTheme: 'dark_dimmed'
  };
  var openComment = null;   /* { box, btn, key } */
  var themeHookRegistered = false;

  function giscusTheme() {
    return document.documentElement.getAttribute('data-theme') === 'dark'
      ? GISCUS_CONFIG.darkTheme
      : GISCUS_CONFIG.lightTheme;
  }

  function registerGiscusThemeSync() {
    if (themeHookRegistered) return;
    themeHookRegistered = true;
    if (window.btf && typeof window.btf.addGlobalFn === 'function') {
      window.btf.addGlobalFn('themeChange', function (theme) {
        var iframe = document.querySelector('.feed-shuoshuo-comment iframe.giscus-frame');
        if (!iframe || !iframe.contentWindow) return;
        iframe.contentWindow.postMessage({
          giscus: {
            setConfig: {
              theme: theme === 'dark' ? GISCUS_CONFIG.darkTheme : GISCUS_CONFIG.lightTheme
            }
          }
        }, 'https://giscus.app');
      }, 'home-shuoshuo-giscus');
    }
  }

  function closeOpenShuoshuoComment() {
    if (!openComment) return;
    openComment.box.innerHTML = '';
    openComment.box.hidden = true;
    if (openComment.btn) openComment.btn.classList.remove('is-open');
    openComment = null;
  }

  function toggleShuoshuoComment(item, box, btn) {
    if (openComment && openComment.box === box) {
      closeOpenShuoshuoComment();
      return;
    }

    closeOpenShuoshuoComment();
    registerGiscusThemeSync();

    box.innerHTML = '';
    box.hidden = false;
    btn.classList.add('is-open');

    /* 加载态提示：Giscus 脚本从海外拉取通常需要 1~3 秒，避免展开后先一片空白 */
    var loadingTip = el('p', 'feed-comment-loading', '正在加载评论…');
    box.appendChild(loadingTip);

    var script = document.createElement('script');
    script.src = 'https://giscus.app/client.js';
    script.setAttribute('data-repo', GISCUS_CONFIG.repo);
    script.setAttribute('data-repo-id', GISCUS_CONFIG.repoId);
    script.setAttribute('data-category-id', GISCUS_CONFIG.categoryId);
    script.setAttribute('data-mapping', 'specific');
    script.setAttribute('data-term', '/shuoshuo?key=' + item.key);
    script.setAttribute('data-strict', '0');
    script.setAttribute('data-reactions-enabled', '1');
    script.setAttribute('data-emit-metadata', '0');
    script.setAttribute('data-input-position', 'top');
    script.setAttribute('data-theme', giscusTheme());
    script.setAttribute('data-lang', 'zh-CN');
    script.setAttribute('crossorigin', 'anonymous');
    script.async = true;

    /* 监听 iframe 挂载完成后移除加载提示 */
    if (window.MutationObserver) {
      var obs = new window.MutationObserver(function () {
        var iframe = box.querySelector('iframe.giscus-frame');
        if (!iframe) return;
        obs.disconnect();
        iframe.addEventListener('load', function () {
          if (loadingTip.parentNode) loadingTip.remove();
        });
        window.setTimeout(function () {
          if (loadingTip.parentNode) loadingTip.remove();
        }, 5000);
      });
      obs.observe(box, { childList: true, subtree: true });
    }

    box.appendChild(script);
    openComment = { box: box, btn: btn, key: item.key };
  }

  /* ---- 说说卡片 ---------------------------------------------------------- */
  function shuoshuoCard(item) {
    var card = el('article', 'feed-item feed-shuoshuo');

    var head = el('header', 'feed-head');
    /* no-lightbox：头像是装饰图，不能进 fancybox 的 gallery 序列
       （主题的说说页也是这么标的，见 shuoshuo.pug） */
    var avatar = el('img', 'feed-avatar no-lightbox');
    avatar.src = AVATAR;
    avatar.alt = '';
    avatar.loading = 'lazy';
    head.appendChild(avatar);
    head.appendChild(el('span', 'feed-name', 'WooYun'));
    head.appendChild(el('time', 'feed-date', item.date));
    card.appendChild(head);

    /* html 是服务端渲染好的 Markdown，直接用 */
    var body = el('div', 'feed-body');
    body.innerHTML = item.html || '';
    card.appendChild(body);

    var tags = tagList(item.tags);

    if (tags || item.key) {
      var foot = el('div', 'feed-foot');
      if (tags) foot.appendChild(tags);

      if (item.key) {
        var commentBox = el('div', 'feed-shuoshuo-comment');
        commentBox.hidden = true;

        var commentBtn = el('button', 'feed-comment-btn');
        commentBtn.type = 'button';
        commentBtn.title = '查看 / 发表评论';
        commentBtn.setAttribute('aria-label', '评论');
        commentBtn.appendChild(el('i', 'fa-regular fa-comments'));
        commentBtn.appendChild(document.createTextNode(' 评论'));
        commentBtn.addEventListener('click', function () {
          toggleShuoshuoComment(item, commentBox, commentBtn);
        });
        foot.appendChild(commentBtn);
        card.appendChild(foot);
        card.appendChild(commentBox);
      } else {
        card.appendChild(foot);
      }
    }

    return card;
  }

  /* ---- 文章 / 笔记卡片 --------------------------------------------------- */
  function postCard(item) {
    var card = el('article', 'feed-item feed-post');

    var head = el('header', 'feed-head');
    /* 置顶标记：feed.json 里已按 top 排到最前，这里补一个可见的徽章，
       否则流里看不出哪篇是置顶的（左栏的置顶卡片只在侧边栏）。 */
    if (item.top) {
      var pin = el('span', 'feed-kind feed-kind--pin');
      pin.appendChild(el('i', 'fas fa-thumbtack'));
      pin.appendChild(document.createTextNode(' 置顶'));
      head.appendChild(pin);
    }
    head.appendChild(el('span', 'feed-kind feed-kind--' + item.kind,
      item.kind === 'note' ? '笔记' : '文章'));
    var dateText = item.date || '';
    if (item.updated && item.updated !== item.date) dateText += ' · 更新 ' + item.updated;
    head.appendChild(el('time', 'feed-date', dateText));
    card.appendChild(head);

    var title = el('h3', 'feed-title');
    var link = document.createElement('a');
    link.href = item.url;
    if (item.locked) {
      var lockIcon = el('i', 'fas fa-lock feed-lock-icon');
      lockIcon.setAttribute('aria-hidden', 'true');
      link.appendChild(lockIcon);
      link.appendChild(document.createTextNode(' '));
    }
    link.appendChild(document.createTextNode(item.title || '（无标题）'));
    title.appendChild(link);
    card.appendChild(title);

    if (item.description) {
      card.appendChild(el('p', 'feed-desc', item.description));
    }

    /* 封面缩略图（只有设了 cover 的文章才有） */
    if (item.cover) {
      var thumb = el('a', 'feed-thumb');
      thumb.href = item.url;
      var img = el('img');
      img.src = item.cover;
      img.alt = item.title || '';
      img.loading = 'lazy';
      img.decoding = 'async';
      thumb.appendChild(img);
      card.appendChild(thumb);
    }

    var tags = tagList(item.tags);
    if (tags) card.appendChild(tags);

    return card;
  }

  /* 首页动态卡片：图片灯箱 + 代码块工具栏（语言标签 / 复制按钮）。
     注：Butterfly 的 addHighlightTool 是闭包私有函数（不在 window.btf 上），
     这里直接给 figure.highlight 补齐轻量的工具栏与复制逻辑。 */
  function bindCodeTools(container) {
    var blocks = container.querySelectorAll('figure.highlight');
    blocks.forEach(function (fig) {
      if (fig.querySelector('.highlight-tools')) return;
      var cls = (fig.className || '').replace(/\bhighlight\b/g, '').trim().split(/\s+/)[0] || '';
      var langLabel = cls || 'code';

      var tools = el('div', 'highlight-tools');
      tools.appendChild(el('div', 'code-lang', langLabel));

      var notice = el('div', 'copy-notice');
      var copyBtn = el('i', 'fas fa-paste copy-button');
      copyBtn.title = '复制代码';
      copyBtn.setAttribute('aria-label', '复制代码');
      copyBtn.addEventListener('click', function () {
        var codeNode = fig.querySelector('td.code pre') || fig.querySelector('pre');
        var text = codeNode ? codeNode.textContent : '';
        function flash(msg) {
          notice.textContent = msg;
          notice.style.opacity = '1';
          window.setTimeout(function () { notice.style.opacity = '0'; }, 1200);
        }
        if (navigator.clipboard && navigator.clipboard.writeText) {
          navigator.clipboard.writeText(text).then(function () { flash('复制成功'); }, function () { flash('复制失败'); });
        } else {
          var ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          try { document.execCommand('copy'); flash('复制成功'); } catch (e) { flash('复制失败'); }
          ta.remove();
        }
      });
      tools.appendChild(notice);
      tools.appendChild(copyBtn);
      fig.insertBefore(tools, fig.firstChild);
    });
  }

  function bindLightbox(container) {
    if (window.btf && typeof window.btf.loadLightbox === 'function') {
      var imgs = container.querySelectorAll('img:not(.no-lightbox)');
      if (imgs.length) window.btf.loadLightbox(imgs);
    }
    bindCodeTools(container);
  }

  /* ---- 渲染 -------------------------------------------------------------- */
  function render(items) {
    if (!items.length) return;

    var validKinds = ['all', 'post', 'note', 'shuoshuo'];
    var initialKind = new URLSearchParams(window.location.search).get('kind') || 'all';
    if (validKinds.indexOf(initialKind) === -1) initialKind = 'all';
    if (initialKind !== 'all' && !items.some(function (it) { return it.kind === initialKind; })) {
      initialKind = 'all';
    }
    var state = { filter: initialKind };

    function syncFilterUrl() {
      var params = new URLSearchParams(window.location.search);
      if (state.filter === 'all') params.delete('kind');
      else params.set('kind', state.filter);
      var qs = params.toString();
      window.history.replaceState(null, '', window.location.pathname + (qs ? '?' + qs : ''));
    }

    mount.innerHTML = '';
    mount.classList.add('home-split');

    /* ===== 左列 ===== */
    var side = el('nav', 'home-side');

    /* 把侧栏那张作者卡（大圆头像 + 名字 + 座右铭 + 文章/标签/分类统计）
       整张搬到左列顶部：直接移动 DOM 而不是重建，这样主题的样式和
       custom.js 已经绑好的交互（名字点击 → 关于页、座右铭点击展开）都能复用。 */
    var asideInfo = document.querySelector('#aside-content .card-info');
    if (asideInfo) side.appendChild(asideInfo);

    /* ---- 公告板（留空则不渲染）---- */
    if (ANNOUNCEMENT) {
      var board = el('div', 'home-board');
      var boardHead = el('div', 'home-board-title');
      boardHead.appendChild(el('i', 'fas fa-bullhorn'));
      boardHead.appendChild(document.createTextNode(' 公告'));
      board.appendChild(boardHead);
      board.appendChild(el('p', 'home-board-text', ANNOUNCEMENT));
      side.appendChild(board);
    }

    /* ---- 置顶文章：接在公告下面，沿用旧的文章小卡片样式 ---- */
    var pinned = items.filter(function (it) { return it.top; });
    if (pinned.length) {
      var pinBox = el('div', 'home-pins');

      var pinHead = el('div', 'home-pins-title');
      pinHead.appendChild(el('i', 'fas fa-thumbtack'));
      pinHead.appendChild(document.createTextNode(' 置顶'));
      pinBox.appendChild(pinHead);

      pinned.forEach(function (it) {
        var a = document.createElement('a');
        a.className = 'home-item';
        a.href = it.url;

        a.appendChild(el('time', 'home-item-date', it.date));
        a.appendChild(el('span', 'home-item-title', it.title || '（无标题）'));

        var metaText = it.path && it.path.length ? it.path.join(' / ') : '未分类';
        if (it.tags && it.tags.length) metaText += '　' + it.tags.join(' · ');
        a.appendChild(el('span', 'home-item-meta', metaText));

        pinBox.appendChild(a);
      });

      side.appendChild(pinBox);
    }

    /* ---- 筛选：带条数（放在中栏顶部）---- */
    var filters = el('div', 'home-filters');
    var filterDefs = [
      { key: 'all', label: '全部' },
      { key: 'post', label: '文章' },
      { key: 'note', label: '笔记' },
      { key: 'shuoshuo', label: '说说' }
    ];
    var filterBtns = {};

    filterDefs.forEach(function (def) {
      var count = def.key === 'all'
        ? items.length
        : items.filter(function (it) { return it.kind === def.key; }).length;
      if (!count) return;   /* 没内容的分类不占位 */

      var btn = el('button', 'home-filter');
      btn.type = 'button';
      btn.appendChild(document.createTextNode(def.label));
      btn.appendChild(el('span', 'home-filter-count', String(count)));
      if (def.key === state.filter) btn.classList.add('is-active');

      btn.addEventListener('click', function () {
        state.filter = def.key;
        Object.keys(filterBtns).forEach(function (k) {
          filterBtns[k].classList.toggle('is-active', k === def.key);
        });
        syncFilterUrl();
        paintFeed();
      });

      filterBtns[def.key] = btn;
      filters.appendChild(btn);
    });

    /* 注：筛选条直接挂到中栏顶部，避免先挂 side 再挪到 main 的多余 DOM 操作 */

    /* ===== 中栏 ===== */
    var feed = el('div', 'home-feed');

    function paintFeed() {
      closeOpenShuoshuoComment();
      feed.innerHTML = '';

      var list = items.filter(function (item) {
        return state.filter === 'all' || item.kind === state.filter;
      });

      if (!list.length) {
        feed.appendChild(el('p', 'home-empty', '这一类还没有内容。'));
        return;
      }

      list.forEach(function (item) {
        feed.appendChild(item.kind === 'shuoshuo' ? shuoshuoCard(item) : postCard(item));
      });

      bindLightbox(feed);
    }

    mount.appendChild(side);

    /* 中栏：筛选条放最上面（它控制的就是下面这个流），再是时间流 */
    var main = el('div', 'home-main');
    main.appendChild(filters);
    main.appendChild(feed);
    mount.appendChild(main);

    /* 原来的分页器用不上了 */
    var pager = document.querySelector('#content-inner .pagination');
    if (pager) pager.style.display = 'none';

    paintFeed();
  }

  /* ---- 载入 -------------------------------------------------------------- */
  function fetchJSON(url) {
    return window.fetch(url).then(function (res) {
      if (!res.ok) throw new Error(res.status);
      return res.json();
    });
  }

  /* 两个数据源并行拉：feed 必填，site 失败时退化成没有公告。
     正常情况下 window.__homeData 已经在 <head> 里发起过了（见
     _config.butterfly.yml 的 inject.head），这里直接复用那个 promise，
     省掉一次往返；只有它不存在时（比如脚本被单独引用）才自己拉。 */
  var boot = window.__homeData || Promise.all([
    fetchJSON(DATA_URL),
    fetchJSON(SITE_URL).catch(function () { return {}; })
  ]);

  boot
    .then(function (result) {
      ANNOUNCEMENT = result[1].announcement || '';
      render(result[0]);
      /* 三栏已经出来了，防闪烁的隐藏标记没必要再留着 */
      document.documentElement.classList.remove('home-pending');
    })
    .catch(function () {
      /* 拿不到数据就别动，保留主题原有的卡片流；顺手撤掉防闪烁的隐藏，
         否则旧的卡片流还被藏着，要等 <head> 里那个 4 秒兜底才出来 */
      document.documentElement.classList.remove('home-pending');
    });
})();
