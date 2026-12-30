/* ============================================================================
 * 本地管理页（无框架，原生 DOM）
 * ----------------------------------------------------------------------------
 * 视图：文章 / 说说 / 歌曲 / 图片 / 友链 / 关于 / 公告 / 字体
 * 数据全部通过 /api/* 读写，保存后提示「已保存」；
 * 「发布」= git add -A + commit + push（会自动触发两个平台部署）。
 * ========================================================================= */

(function () {
  'use strict';

  var state = {
    data: null,           /* 全部内容（/api/state） */
    view: 'posts',
    current: null,        /* 当前编辑的文章文件名 */
    currentDraft: false,  /* 当前编辑的是不是 _drafts 里的草稿 */
    dirty: false,
    saveHandler: null,    /* 当前视图的保存函数，顶栏「保存」调用它 */
    git: null,            /* 工作区/推送状态，用来区分「已保存未发布」 */
    badges: { images: null, fonts: null },
    postListScroll: 0,    /* 切视图 / 重绘时保持左列表滚动位置 */
    postFilter: 'all',
    postKeyword: '',
    metaCollapsed: false  /* front-matter 是否折叠 */
  };

  /* 尝试恢复 front-matter 折叠偏好（默认收起，首屏直接能看到正文编辑器） */
  try {
    var savedMeta = localStorage.getItem('admin-meta-collapsed');
    state.metaCollapsed = savedMeta === null ? true : savedMeta === '1';
  } catch (e) {
    state.metaCollapsed = true;
  }

  var VIEWS = ['posts', 'shuoshuo', 'lyrics', 'images', 'link', 'about', 'site', 'fonts'];
  var bootParams = new URLSearchParams(window.location.search);
  var initialView = bootParams.get('view');
  if (VIEWS.indexOf(initialView) !== -1) state.view = initialView;
  if (bootParams.get('file')) state.current = bootParams.get('file');
  state.currentDraft = bootParams.get('draft') === '1';

  function syncViewUrl() {
    var params = new URLSearchParams();
    if (state.view !== 'posts') params.set('view', state.view);
    if (state.view === 'posts' && state.current) params.set('file', state.current);
    if (state.view === 'posts' && state.currentDraft) params.set('draft', '1');
    var keep = new URLSearchParams(window.location.search);
    if (keep.get('preview') === '1') params.set('preview', '1');
    if (keep.get('fullscreen') === '1') params.set('fullscreen', '1');
    if (keep.get('q')) params.set('q', keep.get('q'));
    var qs = params.toString();
    window.history.replaceState(null, '', '/' + (qs ? '?' + qs : ''));
  }

  var app = document.getElementById('app');
  var statusEl = document.getElementById('status');
  var toastEl = document.getElementById('toast');
  var themeBtn = document.getElementById('btn-theme');
  var sitesBtn = document.getElementById('btn-sites');
  var sitesMenu = document.getElementById('sites-menu');

  /* ---- 轻量 SVG 图标 ----------------------------------------------------- */

  var ICONS = {
    sun: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="8" cy="8" r="3"/><path d="M8 1.5v1.6M8 12.9v1.6M1.5 8h1.6M12.9 8h1.6M3.4 3.4l1.1 1.1M11.5 11.5l1.1 1.1M12.6 3.4l-1.1 1.1M4.5 11.5l-1.1 1.1"/></svg>',
    moon: '<svg class="ico" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M13.2 9.8A5.5 5.5 0 0 1 6.2 2.8a5.5 5.5 0 1 0 7 7z"/></svg>',
    close: '<svg class="ico ico-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" aria-hidden="true"><path d="M4 4l8 8M12 4l-8 8"/></svg>',
    up: '<svg class="ico ico-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 10l4-4 4 4"/></svg>',
    down: '<svg class="ico ico-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 6l4 4 4-4"/></svg>',
    trash: '<svg class="ico ico-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M2.5 4h11M6 4V2.8a.8.8 0 0 1 .8-.8h2.4a.8.8 0 0 1 .8.8V4M4.5 4l.6 9.2a.8.8 0 0 0 .8.8h4.2a.8.8 0 0 0 .8-.8L11.5 4"/></svg>',
    image: '<svg class="ico ico-sm" viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><rect x="2" y="2.8" width="12" height="10.4" rx="1.6"/><circle cx="5.6" cy="6.2" r="1.1"/><path d="M2.5 11.4l3.2-3 2.6 2.5 2.2-2 3 2.7"/></svg>'
  };

  function iconEl(name) {
    var span = document.createElement('span');
    span.innerHTML = ICONS[name] || '';
    return span.firstChild || document.createTextNode('');
  }

  /* ---- 主题切换（对齐主站 Everforest 暗 / 亮） --------------------------- */

  function currentTheme() {
    return document.documentElement.getAttribute('data-theme') === 'light' ? 'light' : 'dark';
  }

  function applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    try { localStorage.setItem('admin-theme', theme); } catch (e) {}
    if (themeBtn) {
      themeBtn.innerHTML = theme === 'dark' ? ICONS.sun : ICONS.moon;
      themeBtn.title = theme === 'dark' ? '切到亮色模式' : '切到暗色模式';
    }
  }

  applyTheme(currentTheme());
  if (themeBtn) {
    themeBtn.addEventListener('click', function () {
      applyTheme(currentTheme() === 'dark' ? 'light' : 'dark');
    });
  }

  /* ---- 顶栏「站点」下拉菜单 ---------------------------------------------- */

  function closeSitesMenu() {
    if (!sitesMenu || sitesMenu.hidden) return;
    sitesMenu.hidden = true;
    sitesBtn.setAttribute('aria-expanded', 'false');
    document.removeEventListener('click', onSitesOutsideClick, true);
    document.removeEventListener('keydown', onSitesKey);
  }

  function onSitesOutsideClick(e) {
    if (sitesMenu.contains(e.target) || sitesBtn.contains(e.target)) return;
    closeSitesMenu();
  }

  function onSitesKey(e) {
    if (e.key === 'Escape') closeSitesMenu();
  }

  if (sitesBtn && sitesMenu) {
    sitesBtn.addEventListener('click', function () {
      var opening = sitesMenu.hidden;
      sitesMenu.hidden = !opening;
      sitesBtn.setAttribute('aria-expanded', opening ? 'true' : 'false');
      if (opening) {
        document.addEventListener('click', onSitesOutsideClick, true);
        document.addEventListener('keydown', onSitesKey);
      } else {
        closeSitesMenu();
      }
    });
    sitesMenu.addEventListener('click', function (e) {
      if (e.target.closest('a.menu-item') || e.target.closest('button.menu-item')) {
        closeSitesMenu();
      }
    });
  }

  /* ---- 通用 -------------------------------------------------------------- */

  function api(path, options) {
    options = options || {};
    return fetch(path, {
      method: options.method || 'GET',
      headers: options.body ? { 'Content-Type': 'application/json' } : {},
      body: options.body ? JSON.stringify(options.body) : undefined
    }).then(function (res) {
      return res.json().then(function (data) {
        if (!res.ok) {
          throw new Error(data.error || (data.step ? data.step + '：' + (data.output || '') : 'HTTP ' + res.status));
        }
        return data;
      });
    });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== undefined && text !== null) node.textContent = text;
    return node;
  }

  function toast(message, isError) {
    toastEl.textContent = message;
    toastEl.classList.toggle('is-error', !!isError);
    toastEl.classList.add('is-show');
    window.clearTimeout(toast.timer);
    toast.timer = window.setTimeout(function () {
      toastEl.classList.remove('is-show');
    }, isError ? 6000 : 2600);
  }

  /* ---- 自定义弹窗（替代原生 prompt / confirm） --------------------------- */

  function openModal(opts) {
    return new Promise(function (resolve) {
      var backdrop = el('div', 'modal-backdrop');
      var dialog = el('div', 'modal');
      dialog.setAttribute('role', 'dialog');
      dialog.setAttribute('aria-modal', 'true');
      dialog.appendChild(el('h3', 'modal-title', opts.title || '确认'));

      if (opts.message) {
        dialog.appendChild(el('p', 'modal-desc', opts.message));
      }

      if (opts.files && opts.files.length) {
        var fileList = el('ul', 'modal-files');
        opts.files.forEach(function (f) {
          fileList.appendChild(el('li', null, f));
        });
        dialog.appendChild(fileList);
      }

      var input = null;
      if (opts.input) {
        input = el('input', 'modal-input');
        input.type = 'text';
        input.value = opts.defaultValue || '';
        input.placeholder = opts.placeholder || '';
        dialog.appendChild(input);
      }

      var actions = el('div', 'modal-actions');
      var cancelBtn = el('button', 'btn', opts.cancelText || '取消');
      cancelBtn.type = 'button';
      var okBtn = el('button', 'btn ' + (opts.danger ? 'danger' : 'primary'), opts.okText || '确定');
      okBtn.type = 'button';
      actions.appendChild(cancelBtn);
      actions.appendChild(okBtn);
      dialog.appendChild(actions);
      backdrop.appendChild(dialog);
      document.body.appendChild(backdrop);

      function close(result) {
        document.removeEventListener('keydown', onKey, true);
        backdrop.remove();
        resolve(result);
      }

      function submit() {
        if (input) {
          var val = input.value;
          if (opts.required && !val.trim()) {
            input.focus();
            return;
          }
          close(val);
        } else {
          close(true);
        }
      }

      function onKey(e) {
        if (e.key === 'Escape') {
          e.stopPropagation();
          close(input ? null : false);
        } else if (e.key === 'Enter' && !e.isComposing) {
          if (input || document.activeElement === okBtn || document.activeElement === document.body) {
            e.preventDefault();
            submit();
          }
        }
      }

      cancelBtn.addEventListener('click', function () { close(input ? null : false); });
      okBtn.addEventListener('click', submit);
      backdrop.addEventListener('click', function (e) {
        if (e.target === backdrop) close(input ? null : false);
      });
      document.addEventListener('keydown', onKey, true);

      if (input) {
        input.focus();
        input.select();
      } else {
        okBtn.focus();
      }
    });
  }

  function uiConfirm(message, opts) {
    opts = opts || {};
    return openModal({
      title: opts.title || '请确认',
      message: message,
      okText: opts.okText || '确定',
      cancelText: opts.cancelText || '取消',
      danger: !!opts.danger
    });
  }

  function uiPrompt(message, defaultValue, opts) {
    opts = opts || {};
    return openModal({
      title: opts.title || '输入',
      message: message,
      input: true,
      defaultValue: defaultValue || '',
      placeholder: opts.placeholder || '',
      okText: opts.okText || '确定',
      cancelText: opts.cancelText || '取消',
      required: !!opts.required,
      files: opts.files
    });
  }

  /* ---- 顶栏导航徽章（草稿数 / 未引用图 / 缺字数） ------------------------ */

  function setBadge(name, count, tone, title) {
    var node = document.querySelector('[data-badge="' + name + '"]');
    if (!node) return;
    if (count > 0) {
      node.textContent = count > 99 ? '99+' : String(count);
      node.className = 'nav-badge is-show is-' + (tone || 'muted');
      node.title = title || '';
    } else {
      node.textContent = '';
      node.className = 'nav-badge';
      node.title = '';
    }
  }

  function updateNavBadges() {
    var posts = (state.data && state.data.posts) || [];
    var draftCount = posts.filter(function (p) { return p.status === 'draft'; }).length;
    setBadge('posts', draftCount, 'warn', draftCount + ' 篇草稿');
    setBadge('images', state.badges.images || 0, 'danger', (state.badges.images || 0) + ' 张未引用图片');
    setBadge('fonts', state.badges.fonts || 0, 'warn', (state.badges.fonts || 0) + ' 个缺字');
  }

  function refreshBadges() {
    api('/api/images').then(function (data) {
      var list = data.images || [];
      state.badges.images = list.filter(function (img) {
        return !img.refs || !img.refs.length;
      }).length;
      updateNavBadges();
    }).catch(function () {});

    api('/api/fonts/status').then(function (data) {
      state.badges.fonts = (data.chars && data.chars.missingCount) || 0;
      updateNavBadges();
    }).catch(function () {});
  }

  /* ---- 脏状态与 Git 状态 ------------------------------------------------ */

  function setDirty(value) {
    state.dirty = !!value;
    if (state.dirty && !state.git) refreshGit();
    updateStatusUI();
  }

  function refreshGit() {
    return api('/api/git-status')
      .then(function (git) {
        state.git = git;
        updateStatusUI();
        return git;
      })
      .catch(function () {});
  }

  function updateStatusUI() {
    var git = state.git || { unpublished: false, ahead: 0, fileCount: 0 };
    var saveBtn = document.getElementById('btn-save');
    var pubBtn = document.getElementById('btn-publish');

    var dirty = state.dirty;
    var unpublished = git.unpublished && !dirty;

    saveBtn.classList.toggle('primary', dirty);
    pubBtn.classList.toggle('primary', unpublished);
    pubBtn.disabled = dirty;

    if (dirty) {
      statusEl.textContent = '有未保存改动';
      statusEl.className = 'status is-dirty';
    } else if (git.unpublished) {
      var bits = [];
      if (git.fileCount) bits.push(git.fileCount + ' 文件');
      if (git.ahead) bits.push(git.ahead + ' 提交');
      statusEl.textContent = '未发布 · ' + (bits.join(' / ') || '有改动');
      statusEl.className = 'status is-unpublished';
    } else {
      statusEl.textContent = '已同步';
      statusEl.className = 'status is-synced';
    }
    statusEl.style.cursor = git.unpublished ? 'pointer' : 'default';
    renderStatusFiles();
  }

  /* ---- 点击顶栏状态：列出未发布的文件 ---------------------------------- */

  var statusPopover = null;

  function closeStatusPopover() {
    if (!statusPopover) return;
    statusPopover.remove();
    statusPopover = null;
    document.removeEventListener('click', onStatusOutsideClick, true);
    document.removeEventListener('keydown', onStatusKey);
  }

  function onStatusOutsideClick(e) {
    if (!statusPopover) return;
    if (statusPopover.contains(e.target) || statusEl.contains(e.target)) return;
    closeStatusPopover();
  }

  function onStatusKey(e) {
    if (e.key === 'Escape') closeStatusPopover();
  }

  function renderStatusFiles() {
    if (!statusPopover) return;
    statusPopover.innerHTML = '';

    var git = state.git || {};
    var files = git.files || [];

    statusPopover.appendChild(el('div', 'status-popover-head',
      '已保存但未发布' + (files.length ? '（' + files.length + ' 个文件）' : '')));

    if (files.length) {
      var list = el('ul', 'status-file-list');
      files.forEach(function (file) {
        list.appendChild(el('li', null, file));
      });
      statusPopover.appendChild(list);
    } else {
      statusPopover.appendChild(el('p', 'status-popover-empty', '工作区是干净的'));
    }

    if (git.ahead) {
      statusPopover.appendChild(el('p', 'status-popover-note',
        git.ahead + ' 个本地提交还没推送'));
    }
  }

  function toggleStatusPopover() {
    if (statusPopover) {
      closeStatusPopover();
      return;
    }
    if (!state.git || !state.git.unpublished) return;

    statusPopover = el('div', 'status-popover');
    document.body.appendChild(statusPopover);
    renderStatusFiles();

    var rect = statusEl.getBoundingClientRect();
    statusPopover.style.top = (rect.bottom + 8) + 'px';
    statusPopover.style.right = Math.max(12, window.innerWidth - rect.right) + 'px';

    document.addEventListener('click', onStatusOutsideClick, true);
    document.addEventListener('keydown', onStatusKey);
  }

  statusEl.addEventListener('click', toggleStatusPopover);

  function confirmLeave() {
    if (!state.dirty) return Promise.resolve(true);
    return uiConfirm('当前修改还没保存，确定离开吗？', {
      title: '有未保存的改动',
      okText: '放弃并离开',
      danger: true
    });
  }

  function parseList(value) {
    return String(value || '')
      .split(/[,，]/)
      .map(function (s) { return s.trim(); })
      .filter(Boolean);
  }

  function joinList(value) {
    return Array.isArray(value) ? value.join(', ') : (value || '');
  }

  function countWords(text) {
    var clean = String(text || '').replace(/\s+/g, '');
    return clean.length;
  }

  /* 居中壳容器（说说 / 歌曲 / 图片 / 友链 / 关于 / 公告 / 字体） */
  function makeShell(wide) {
    var shell = el('div', 'page-shell' + (wide ? ' is-wide' : ''));
    app.appendChild(shell);
    return shell;
  }

  /* 图片字段的实时预览 */
  function makeImagePreview(getSrc) {
    var img = el('img', 'img-preview');
    img.alt = '';
    img.loading = 'lazy';
    img.addEventListener('error', function () { img.classList.add('is-broken'); });
    img.addEventListener('load', function () { img.classList.remove('is-broken'); });

    function sync() {
      var src = String(getSrc() || '').trim();
      if (src) {
        if (img.getAttribute('src') !== src) {
          img.classList.remove('is-broken');
          img.src = src;
        }
        img.classList.add('is-open');
      } else {
        img.removeAttribute('src');
        img.classList.remove('is-open', 'is-broken');
      }
    }

    img.addEventListener('click', function () {
      var src = img.getAttribute('src');
      if (src) openLightbox(src);
    });

    sync();
    return { el: img, sync: sync };
  }

  function localizeImage(input, preview, btn) {
    var url = input.value.trim();
    if (!/^https?:\/\//i.test(url)) return toast('先填一个 http(s) 图片地址', true);

    var oldText = btn.textContent;
    btn.disabled = true;
    btn.textContent = '下载中…';
    api('/api/download-image', { method: 'POST', body: { url: url } })
      .then(function (res) {
        input.value = res.path;
        input.dispatchEvent(new Event('input', { bubbles: true }));
        if (preview) preview.sync();
        setDirty(true);
        toast('已下载到 ' + res.path);
      })
      .catch(function (err) { toast('下载失败：' + err.message, true); })
      .then(function () {
        btn.disabled = false;
        btn.textContent = oldText;
      });
  }

  /* ---- 图片大图预览 ------------------------------------------------------ */

  function openLightbox(src) {
    if (!src) return;

    var overlay = el('div', 'lightbox');
    var img = el('img', 'lightbox-img');
    img.src = src;
    img.alt = '';

    var bar = el('div', 'lightbox-bar');
    bar.appendChild(el('span', 'lightbox-path', src));

    if (/^\/(images|img)\//.test(src)) {
      var openBtn = el('button', 'btn small', '用系统查看器打开');
      openBtn.type = 'button';
      openBtn.addEventListener('click', function () {
        api('/api/open-image', { method: 'POST', body: { src: src } })
          .then(function () { toast('已用系统查看器打开'); })
          .catch(function (err) { toast('打开失败：' + err.message, true); });
      });
      bar.appendChild(openBtn);
    }

    var closeBtn = el('button', 'btn small', '关闭');
    closeBtn.type = 'button';
    bar.appendChild(closeBtn);

    overlay.appendChild(img);
    overlay.appendChild(bar);
    document.body.appendChild(overlay);

    function close() {
      overlay.remove();
      document.removeEventListener('keydown', onKey);
    }
    function onKey(e) {
      if (e.key === 'Escape') close();
    }

    closeBtn.addEventListener('click', close);
    overlay.addEventListener('click', function (e) {
      if (e.target === overlay) close();
    });
    document.addEventListener('keydown', onKey);
  }

  /* ---- 文章 -------------------------------------------------------------- */

  function postSort(a, b) {
    return String(b.fm.date || '').localeCompare(String(a.fm.date || ''));
  }

  function renderPosts() {
    var posts = (state.data.posts || []).slice().sort(postSort);

    var exists = posts.some(function (p) {
      return p.file === state.current && (p.status === 'draft') === !!state.currentDraft;
    });
    if (!exists) {
      state.current = null;
      state.currentDraft = false;
    }
    if (!state.current && posts.length) {
      state.current = posts[0].file;
      state.currentDraft = posts[0].status === 'draft';
    }

    app.innerHTML = '';
    var wrap = el('div', 'posts-wrap');

    /* --- 左列表（固定高度独立滚动） --- */
    var aside = el('aside', 'post-list');
    var head = el('div', 'list-head');
    head.appendChild(el('h2', null, '文章 / 笔记'));

    var headActions = el('div', 'head-actions');
    var addPost = el('button', 'btn small', '+ 文章');
    addPost.type = 'button';
    addPost.addEventListener('click', function () { createPost(false); });
    headActions.appendChild(addPost);

    var addDraft = el('button', 'btn small', '+ 草稿');
    addDraft.type = 'button';
    addDraft.addEventListener('click', function () { createPost(true); });
    headActions.appendChild(addDraft);

    var importBtn = el('button', 'btn small', '导入 md');
    importBtn.type = 'button';
    importBtn.title = '导入本地 Markdown 文件及其中引用的本地图片';
    importBtn.addEventListener('click', function () { openImportMdModal(); });
    headActions.appendChild(importBtn);
    head.appendChild(headActions);
    aside.appendChild(head);

    var search = el('input', 'search');
    search.type = 'search';
    search.value = state.postKeyword || '';
    search.placeholder = '搜索标题、分类、标签…';
    aside.appendChild(search);

    var filterBar = el('div', 'status-filter');
    var pubCount = posts.filter(function (p) { return p.status !== 'draft'; }).length;
    var draftCount = posts.length - pubCount;
    [['all', '全部 ' + posts.length], ['published', '已发布 ' + pubCount], ['draft', '草稿 ' + draftCount]].forEach(function (pair) {
      var chip = el('button', 'status-chip' + (state.postFilter === pair[0] ? ' is-active' : ''), pair[1]);
      chip.type = 'button';
      chip.dataset.filter = pair[0];
      chip.addEventListener('click', function () {
        state.postFilter = pair[0];
        Array.prototype.forEach.call(filterBar.children, function (node) {
          node.classList.toggle('is-active', node === chip);
        });
        paintList(search.value);
      });
      filterBar.appendChild(chip);
    });
    aside.appendChild(filterBar);

    var listBox = el('div', 'list-items');
    listBox.addEventListener('scroll', function () {
      state.postListScroll = listBox.scrollTop;
    });
    aside.appendChild(listBox);

    function paintList(keyword) {
      var kw = String(keyword || '').toLowerCase();
      state.postKeyword = keyword || '';
      listBox.innerHTML = '';
      var matched = posts.filter(function (post) {
        if (state.postFilter !== 'all' && post.status !== state.postFilter) return false;
        if (!kw) return true;
        var fm = post.fm;
        var hay = [fm.title, joinList(fm.categories), joinList(fm.tags), fm.description].join(' ');
        return hay.toLowerCase().indexOf(kw) !== -1;
      });
      if (!matched.length) {
        listBox.appendChild(el('p', 'empty', '没有匹配的文章'));
        return;
      }
      matched.forEach(function (post) {
        var isDraft = post.status === 'draft';
        var btn = el('button', 'list-item');
        btn.type = 'button';
        if (post.file === state.current && isDraft === !!state.currentDraft) {
          btn.classList.add('is-active');
        }

        var line = el('span', 'list-title');
        line.appendChild(el('span', 'status-dot ' + (isDraft ? 'draft' : 'published')));
        if (isDraft) line.appendChild(el('i', 'mini-tag draft', '草稿'));
        if (post.fm.top) line.appendChild(el('i', 'mini-tag pin', '置顶'));
        if (post.fm.hidden) line.appendChild(el('i', 'mini-tag hidden', '隐藏'));
        if (post.fm.hide_home) line.appendChild(el('i', 'mini-tag hide-home', '不入首页'));
        if (post.fm.password) line.appendChild(el('i', 'mini-tag locked', '加密'));
        if (post.fm.type === 'note') line.appendChild(el('i', 'mini-tag note', '笔记'));
        line.appendChild(el('span', 'list-title-text', post.fm.title || post.file));
        btn.appendChild(line);

        var shortDate = String(post.fm.date || '').slice(0, 10);
        var words = countWords(post.body);
        btn.appendChild(el('span', 'list-meta',
          [shortDate, joinList(post.fm.categories), words ? words + ' 字' : ''].filter(Boolean).join(' · ')));

        btn.addEventListener('click', function () {
          if (post.file === state.current && isDraft === !!state.currentDraft) return;
          confirmLeave().then(function (ok) {
            if (!ok) return;
            setDirty(false);
            state.current = post.file;
            state.currentDraft = isDraft;
            paintList(search.value);
            renderEditor();
            syncViewUrl();
          });
        });
        listBox.appendChild(btn);
      });
    }

    search.addEventListener('input', function () { paintList(search.value); });
    paintList(state.postKeyword);
    listBox.scrollTop = state.postListScroll;

    var editor = el('section', 'editor');
    wrap.appendChild(aside);
    wrap.appendChild(editor);
    app.appendChild(wrap);

    function renderEditor() {
      var post = posts.filter(function (p) {
        return p.file === state.current && (p.status === 'draft') === !!state.currentDraft;
      })[0];
      if (!post) {
        editor.innerHTML = '<p class="empty">左边还没有文章，点「+ 文章」或「+ 草稿」开始。</p>';
        return;
      }
      buildEditor(editor, post);
    }

    renderEditor();
  }

  function buildEditor(container, post) {
    var fm = Object.assign({}, post.fm);
    var isDraft = post.status === 'draft';

    container.innerHTML = '';

    var head = el('div', 'editor-head');
    var titleBox = el('div', 'editor-title');
    var headline = el('div', 'editor-headline');
    var h2 = el('h2', null, fm.title || post.file);
    headline.appendChild(h2);
    headline.appendChild(el('span', 'status-badge ' + (isDraft ? 'draft' : 'published'),
      isDraft ? '草稿' : '已发布'));
    titleBox.appendChild(headline);
    titleBox.appendChild(el('span', 'editor-meta',
      '文件 ' + post.file + ' · 创建 ' + (fm.date || '未知') + ' · 更新 ' + (post.updated || fm.date || '未知')));
    head.appendChild(titleBox);

    var tools = el('div', 'editor-tools');

    var codeBtn = el('button', 'btn small', 'VSCode');
    codeBtn.type = 'button';
    codeBtn.title = '在 VSCode 中打开这个文件';
    codeBtn.addEventListener('click', function () { openInVSCode(post); });
    tools.appendChild(codeBtn);

    var renameTitleBtn = el('button', 'btn small', '改标题');
    renameTitleBtn.type = 'button';
    renameTitleBtn.title = '只改 front-matter 里的 title（不影响 .md 文件名和文章 URL）';
    renameTitleBtn.addEventListener('click', function () { renamePostTitle(post, titleInput, h2); });
    tools.appendChild(renameTitleBtn);

    var renameBtn = el('button', 'btn small', '改文件名');
    renameBtn.type = 'button';
    renameBtn.title = '只改 .md 文件名（不影响 title；无 slug 时文章 URL 会跟着变）';
    renameBtn.addEventListener('click', function () { renamePostFile(post); });
    tools.appendChild(renameBtn);

    var siteBtn = el('button', 'btn small', '站点预览');
    siteBtn.type = 'button';
    siteBtn.title = '打开本地 hexo server 上这篇文章的页面';
    siteBtn.addEventListener('click', function () { openSitePreview(); });
    tools.appendChild(siteBtn);

    state.saveHandler = function () { saveCurrentPost(container, post); };

    if (isDraft) {
      var publishBtn = el('button', 'btn small primary', '转为已发布');
      publishBtn.type = 'button';
      publishBtn.title = '把文件从 _drafts 移到 _posts';
      publishBtn.addEventListener('click', function () { publishDraft(post); });
      tools.appendChild(publishBtn);
    }

    var delBtn = el('button', 'btn small danger', '删除');
    delBtn.type = 'button';
    delBtn.addEventListener('click', function () { removePost(post); });
    tools.appendChild(delBtn);

    head.appendChild(tools);
    container.appendChild(head);

    /* 可折叠 Front-matter 面板 */
    var metaBox = el('div', 'meta-box' + (state.metaCollapsed ? ' is-collapsed' : ''));
    var metaToggle = el('button', 'meta-toggle');
    metaToggle.type = 'button';
    var metaSummary = el('span', 'meta-summary');
    var metaLabel = el('span', 'meta-toggle-label', state.metaCollapsed ? '展开元信息 ▾' : '收起元信息 ▴');
    metaToggle.appendChild(el('span', 'meta-toggle-label', '元信息'));
    metaToggle.appendChild(metaSummary);
    metaToggle.appendChild(metaLabel);
    metaBox.appendChild(metaToggle);

    var grid = el('div', 'form-grid');
    metaBox.appendChild(grid);
    container.appendChild(metaBox);

    function field(label, input, hint, extraClass) {
      var box = el('label', 'field' + (extraClass ? ' ' + extraClass : ''));
      box.appendChild(el('span', 'field-label', label));
      box.appendChild(input);
      if (hint) box.appendChild(el('span', 'field-hint', hint));
      return box;
    }

    function suggestField(label, value, fieldKey, hint) {
      var box = el('div', 'field');
      box.appendChild(el('span', 'field-label', label));

      var input = el('input');
      input.type = 'text';
      input.value = joinList(value);
      input.addEventListener('input', function () { setDirty(true); syncMetaSummary(); });
      box.appendChild(input);

      var seen = {};
      (state.data.posts || []).forEach(function (p) {
        var list = p.fm[fieldKey];
        if (Array.isArray(list)) {
          list.forEach(function (name) { seen[name] = true; });
        }
      });
      var candidates = Object.keys(seen).sort(function (a, b) {
        return a.localeCompare(b, 'zh');
      });

      if (candidates.length) {
        var chips = el('div', 'suggest');
        candidates.forEach(function (name) {
          var chip = el('button', 'suggest-chip', name);
          chip.type = 'button';
          chip.title = '添加到' + label;
          chip.addEventListener('click', function () {
            var list = parseList(input.value);
            if (list.indexOf(name) === -1) list.push(name);
            input.value = list.join(', ');
            setDirty(true);
            syncMetaSummary();
            input.focus();
          });
          chips.appendChild(chip);
        });
        box.appendChild(chips);
      }

      if (hint) box.appendChild(el('span', 'field-hint', hint));
      return { box: box, input: input };
    }

    var titleInput = el('input');
    titleInput.type = 'text';
    titleInput.value = fm.title || '';
    titleInput.addEventListener('input', function () {
      h2.textContent = titleInput.value.trim() || post.file;
      setDirty(true);
      syncMetaSummary();
    });
    grid.appendChild(field('标题', titleInput));

    var dateInput = el('input');
    dateInput.type = 'text';
    dateInput.value = fm.date || '';
    dateInput.placeholder = 'YYYY-MM-DD HH:mm:ss';
    dateInput.addEventListener('input', function () { setDirty(true); syncMetaSummary(); });
    grid.appendChild(field('日期', dateInput));

    var descInput = el('textarea');
    descInput.rows = 2;
    descInput.value = fm.description || '';
    descInput.addEventListener('input', function () { setDirty(true); });
    grid.appendChild(field('简介', descInput, '首页卡片和文章头部的描述', 'is-span2'));

    var cats = suggestField('分类', fm.categories, 'categories', '多个用逗号分隔，如：数学分析, 第一章');
    var catsInput = cats.input;
    grid.appendChild(cats.box);

    var tags = suggestField('标签', fm.tags, 'tags', '多个用逗号分隔');
    var tagsInput = tags.input;
    grid.appendChild(tags.box);

    var typeSelect = el('select');
    [['', '文章'], ['note', '笔记']].forEach(function (pair) {
      var opt = document.createElement('option');
      opt.value = pair[0];
      opt.textContent = pair[1];
      if ((fm.type || '') === pair[0]) opt.selected = true;
      typeSelect.appendChild(opt);
    });
    grid.appendChild(field('类型', typeSelect));

    var checks = el('div', 'field checks');
    checks.appendChild(el('span', 'field-label', '选项'));
    var checkRow = el('div', 'check-row');

    function checkbox(name, label, checked) {
      var lab = el('label', 'check');
      var cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.checked = !!checked;
      cb.dataset.field = name;
      cb.addEventListener('change', function () { setDirty(true); syncMetaSummary(); });
      lab.appendChild(cb);
      lab.appendChild(document.createTextNode(label));
      checkRow.appendChild(lab);
      return cb;
    }

    var topCb = checkbox('top', '置顶', fm.top);
    var hideHomeCb = checkbox('hide_home', '不显示在首页', fm.hide_home);
    var hiddenCb = checkbox('hidden', '隐藏（仅链接可见）', fm.hidden);
    var katexCb = checkbox('katex', '数学公式', fm.katex);
    var topImgCb = checkbox('top_img', '文章横幅', fm.top_img === true);
    checks.appendChild(checkRow);
    grid.appendChild(checks);

    var pwdInput = el('input');
    pwdInput.type = 'text';
    pwdInput.value = fm.password !== undefined && fm.password !== null ? String(fm.password) : '';
    pwdInput.placeholder = '留空不加密（防君子不防小人）';
    pwdInput.addEventListener('input', function () { setDirty(true); syncMetaSummary(); });
    grid.appendChild(field('阅读密码', pwdInput, '构建期加密正文，列表不泄漏正文'));

    var pwdHintInput = el('input');
    pwdHintInput.type = 'text';
    pwdHintInput.value = fm.password_hint || '';
    pwdHintInput.placeholder = '可选：展示给访客的密码提示';
    pwdHintInput.addEventListener('input', function () { setDirty(true); });
    grid.appendChild(field('密码提示', pwdHintInput, '留空则不显示提示'));

    var coverInput = el('input');
    coverInput.type = 'text';
    coverInput.value = fm.cover || '';
    coverInput.placeholder = '/images/xxx.png';
    var coverPreview = makeImagePreview(function () { return coverInput.value; });
    coverInput.addEventListener('input', function () {
      coverPreview.sync();
      setDirty(true);
    });
    var coverRow = el('div', 'input-row');
    coverRow.appendChild(coverInput);
    var coverLocalBtn = el('button', 'btn small', '下载到本地');
    coverLocalBtn.type = 'button';
    coverLocalBtn.title = '外部图片下载到 source/img/，改用本地路径';
    coverLocalBtn.addEventListener('click', function () {
      localizeImage(coverInput, coverPreview, coverLocalBtn);
    });
    coverRow.appendChild(coverLocalBtn);

    var coverField = el('div', 'field is-span2');
    coverField.appendChild(el('span', 'field-label', '封面'));
    coverField.appendChild(coverRow);
    coverField.appendChild(coverPreview.el);
    coverField.appendChild(el('span', 'field-hint', 'front-matter 必须写绝对路径 /images/xxx；外部地址可点「下载到本地」'));
    grid.appendChild(coverField);

    /* 笔记专用字段：仅当类型为笔记或原本有值时显示，不挤占普通文章空间 */
    var courseInput = el('input');
    courseInput.type = 'text';
    courseInput.value = fm.course || '';
    courseInput.placeholder = '如：工科数学分析（上）';
    courseInput.addEventListener('input', function () { setDirty(true); });
    var courseField = field('课程（笔记）', courseInput, '保存时留空会自动去掉');
    grid.appendChild(courseField);

    var sourceInput = el('textarea');
    sourceInput.rows = 2;
    sourceInput.value = fm.source || '';
    sourceInput.placeholder = '课件 / 教材章节页';
    sourceInput.addEventListener('input', function () { setDirty(true); });
    var sourceField = field('来源（笔记）', sourceInput, '保存时留空会自动去掉');
    grid.appendChild(sourceField);

    function syncNoteFields() {
      var show = typeSelect.value === 'note' || !!courseInput.value.trim() || !!sourceInput.value.trim();
      courseField.classList.toggle('is-hidden', !show);
      sourceField.classList.toggle('is-hidden', !show);
    }
    typeSelect.addEventListener('change', function () {
      syncNoteFields();
      syncMetaSummary();
      setDirty(true);
    });
    syncNoteFields();

    function syncMetaSummary() {
      var parts = [];
      parts.push(typeSelect.value === 'note' ? '笔记' : '文章');
      if (dateInput.value.trim()) parts.push(dateInput.value.trim().slice(0, 10));
      if (catsInput.value.trim()) parts.push('分类：' + catsInput.value.trim());
      if (tagsInput.value.trim()) parts.push('标签：' + tagsInput.value.trim());
      if (topCb.checked) parts.push('置顶');
      if (katexCb.checked) parts.push('KaTeX');
      metaSummary.textContent = parts.join(' · ');
    }
    syncMetaSummary();

    metaToggle.addEventListener('click', function () {
      state.metaCollapsed = !state.metaCollapsed;
      metaBox.classList.toggle('is-collapsed', state.metaCollapsed);
      metaLabel.textContent = state.metaCollapsed ? '展开元信息 ▾' : '收起元信息 ▴';
      try { localStorage.setItem('admin-meta-collapsed', state.metaCollapsed ? '1' : '0'); } catch (e) {}
    });

    /* 文章内嵌图库面板（从工具条点「插入图片」展开） */
    var editorPicker = el('div', 'thumb-picker editor-picker');
    editorPicker.style.display = 'none';

    /* 标题行 */
    var bodyWrap = el('div', 'body-wrap');
    var bodyBar = el('div', 'editor-bar');
    var barLeft = el('div', 'editor-bar-left');
    var barRight = el('div', 'editor-bar-right');

    var insertImgBtn = el('button', 'btn small ghost', '');
    insertImgBtn.type = 'button';
    insertImgBtn.appendChild(iconEl('image'));
    insertImgBtn.appendChild(document.createTextNode('插入图片'));
    insertImgBtn.title = '从图库选择图片并插到正文光标处';
    barLeft.appendChild(insertImgBtn);

    var arrangePostBtn = el('button', 'btn small ghost', '排图器');
    arrangePostBtn.type = 'button';
    arrangePostBtn.title = '把选中（或光标所在）连续图片块用可视化排图器重新排序/分排';
    barLeft.appendChild(arrangePostBtn);

    var insertLinkBtn = el('button', 'btn small ghost', '链接');
    insertLinkBtn.type = 'button';
    insertLinkBtn.title = '在光标处插入 Markdown 链接';
    barLeft.appendChild(insertLinkBtn);

    var insertCodeBtn = el('button', 'btn small ghost', '代码块');
    insertCodeBtn.type = 'button';
    insertCodeBtn.title = '在光标处插入代码块';
    barLeft.appendChild(insertCodeBtn);

    var wordCountEl = el('span', 'word-count');
    barRight.appendChild(wordCountEl);

    var splitBtn = el('button', 'btn small', '分屏预览');
    splitBtn.type = 'button';
    splitBtn.title = '在编辑器右侧实时预览 Markdown';
    barRight.appendChild(splitBtn);

    var fullBtn = el('button', 'btn small', '全屏预览');
    fullBtn.type = 'button';
    fullBtn.title = '全屏查看：左边原文，右边渲染效果（Esc 退出）';
    barRight.appendChild(fullBtn);

    bodyBar.appendChild(barLeft);
    bodyBar.appendChild(barRight);

    var bodyFlex = el('div', 'body-flex');
    var bodyArea = el('textarea', 'body');
    bodyArea.value = post.body || '';
    bodyArea.spellcheck = false;
    bodyFlex.appendChild(bodyArea);

    var preview = el('div', 'preview');
    bodyFlex.appendChild(preview);

    function syncWordCount() {
      wordCountEl.textContent = countWords(bodyArea.value) + ' 字';
    }
    syncWordCount();

    /* 全屏预览的头部 */
    var fullHead = el('div', 'fullscreen-head');
    var fullInfo = el('div', 'fullscreen-info');
    var fullTitle = el('h2', 'fullscreen-title', fm.title || post.file);
    var fullBadge = el('span', 'status-badge ' + (isDraft ? 'draft' : 'published'),
      isDraft ? '草稿' : '已发布');
    var fullMeta = el('span', 'fullscreen-meta', '');
    fullInfo.appendChild(fullTitle);
    fullInfo.appendChild(fullBadge);
    fullInfo.appendChild(fullMeta);
    fullHead.appendChild(fullInfo);

    var exitBtn = el('button', 'btn small', '退出全屏 (Esc)');
    exitBtn.type = 'button';
    exitBtn.addEventListener('click', exitFullscreen);
    fullHead.appendChild(exitBtn);

    bodyWrap.appendChild(fullHead);
    bodyWrap.appendChild(editorPicker);
    bodyWrap.appendChild(bodyBar);
    bodyWrap.appendChild(bodyFlex);
    container.appendChild(bodyWrap);

    /* 工具条快捷插入 */
    function insertSnippet(text, selectOffset, selectLen) {
      var start = typeof bodyArea.selectionStart === 'number' ? bodyArea.selectionStart : bodyArea.value.length;
      var end = typeof bodyArea.selectionEnd === 'number' ? bodyArea.selectionEnd : start;
      bodyArea.value = bodyArea.value.slice(0, start) + text + bodyArea.value.slice(end);
      bodyArea.selectionStart = start + (selectOffset || text.length);
      bodyArea.selectionEnd = start + (selectOffset || text.length) + (selectLen || 0);
      bodyArea.dispatchEvent(new Event('input'));
      bodyArea.focus();
    }

    insertImgBtn.addEventListener('click', function () {
      var opened = editorPicker.style.display !== 'none';
      if (opened) {
        editorPicker.style.display = 'none';
        insertImgBtn.classList.remove('is-active');
        return;
      }
      editorPicker.style.display = '';
      insertImgBtn.classList.add('is-active');
      if (!editorPicker.dataset.ready) {
        editorPicker.dataset.ready = '1';
        buildImagePicker(editorPicker, bodyArea);
      }
    });

    arrangePostBtn.addEventListener('click', function () {
      openPostGroupArranger(bodyArea);
    });

    insertLinkBtn.addEventListener('click', function () {
      insertSnippet('[链接文本](https://)', 1, 4);
    });
    insertCodeBtn.addEventListener('click', function () {
      insertSnippet('\n```\n\n```\n', 5, 0);
    });

    /* 分屏预览 & 全屏预览 */
    var previewTimer = null;

    function refreshPreview() {
      api('/api/preview', { method: 'POST', body: { text: bodyArea.value } })
        .then(function (result) { preview.innerHTML = result.html; })
        .catch(function (err) { preview.textContent = '预览失败：' + err.message; });
    }

    function setPreviewOpen(open) {
      preview.classList.toggle('is-open', open);
      bodyFlex.classList.toggle('is-split', open);
      bodyArea.classList.toggle('is-half', open);
      splitBtn.classList.toggle('is-active', open && !bodyWrap.classList.contains('is-fullscreen'));
      splitBtn.textContent = open && !bodyWrap.classList.contains('is-fullscreen') ? '收起预览' : '分屏预览';
      if (open) refreshPreview();
    }

    function togglePreview() {
      setPreviewOpen(!preview.classList.contains('is-open'));
    }

    function enterFullscreenPreview() {
      fullTitle.textContent = titleInput.value.trim() || fm.title || post.file;
      fullMeta.textContent = '创建 ' + (dateInput.value || '未知') +
        ' · 更新 ' + (post.updated || dateInput.value || '未知');
      bodyWrap.classList.add('is-fullscreen');
      setPreviewOpen(true);
    }

    function exitFullscreen() {
      bodyWrap.classList.remove('is-fullscreen');
      setPreviewOpen(false);
    }

    splitBtn.addEventListener('click', togglePreview);
    fullBtn.addEventListener('click', enterFullscreenPreview);

    bodyArea.addEventListener('input', function () {
      setDirty(true);
      syncWordCount();
      if (!preview.classList.contains('is-open')) return;
      window.clearTimeout(previewTimer);
      previewTimer = window.setTimeout(refreshPreview, 420);
    });

    /* 保存采集 */
    container._collect = function () {
      var next = Object.assign({}, fm);
      next.title = titleInput.value.trim();
      next.date = dateInput.value.trim();
      next.description = descInput.value.trim();
      next.categories = parseList(catsInput.value);
      next.tags = parseList(tagsInput.value);
      next.cover = coverInput.value.trim();
      next.type = typeSelect.value;
      next.top = topCb.checked;
      next.hide_home = hideHomeCb.checked;
      next.hidden = hiddenCb.checked;
      next.password = pwdInput.value.trim();
      next.password_hint = pwdHintInput.value.trim();
      next.katex = katexCb.checked;
      if (topImgCb.checked) next.top_img = true; else delete next.top_img;
      next.course = courseInput.value.trim();
      next.source = sourceInput.value.trim();

      ['cover', 'type', 'course', 'source', 'password', 'password_hint'].forEach(function (key) {
        if (!next[key]) delete next[key];
      });
      if (!next.top) delete next.top;
      if (!next.hide_home) delete next.hide_home;
      if (!next.hidden) delete next.hidden;
      if (!next.katex) delete next.katex;

      return { fm: next, body: bodyArea.value };
    };

    var bootParams2 = new URLSearchParams(window.location.search);
    if (bootParams2.get('preview') === '1' || bootParams2.get('fullscreen') === '1') {
      enterFullscreenPreview();
    }
  }

  function postApiPath(post) {
    return '/api/posts/' + encodeURIComponent(post.file) +
      (post.status === 'draft' ? '?draft=1' : '');
  }

  function saveCurrentPost(container, post) {
    if (!container._collect) return;
    var payload = container._collect();
    api(postApiPath(post), { method: 'PUT', body: payload })
      .then(function () { return reload(); })
      .then(function () { toast('已保存'); })
      .catch(function (err) { toast('保存失败：' + err.message, true); });
  }

  /* ---- 导入本地 Markdown（自动解析并导入其中的本地图片） ---------------- */
  function extractLocalImageRefs(mdText) {
    var refs = [];
    var seen = {};
    function add(raw) {
      var s = String(raw || '').trim();
      if (!s) return;
      if (/^(https?:)?\/\//i.test(s) || /^data:/i.test(s) || /^\/(?:images|img)\//i.test(s)) return;
      var clean = s.split('#')[0].split('?')[0];
      if (!clean || seen[clean]) return;
      seen[clean] = true;
      refs.push(clean);
    }

    var text = String(mdText || '').replace(/\r\n/g, '\n');
    /* front-matter cover */
    var fmMatch = /^---\n([\s\S]*?)\n---/.exec(text);
    if (fmMatch) {
      var coverMatch = /^cover\s*:\s*["']?([^"'\n]+)["']?/m.exec(fmMatch[1]);
      if (coverMatch) add(coverMatch[1]);
    }
    /* 跳过代码块 */
    var body = fmMatch ? text.slice(fmMatch[0].length) : text;
    body = body.replace(/(```[\s\S]*?```|~~~[\s\S]*?~~~)/g, '');

    var mdImg = /!\[[^\]]*\]\(\s*(<[^>]+>|[^)\s]+)(?:[^)]*)\)/g;
    var m;
    while ((m = mdImg.exec(body)) !== null) {
      var target = m[1];
      if (target.charAt(0) === '<' && target.charAt(target.length - 1) === '>') {
        target = target.slice(1, -1);
      }
      add(target);
    }
    var htmlImg = /<img\b[^>]*?\bsrc=(["'])([^"']+)\1/gi;
    while ((m = htmlImg.exec(body)) !== null) {
      add(m[2]);
    }
    return refs;
  }

  function decodeRefSafe(ref) {
    try { return decodeURIComponent(ref); } catch (e) { return ref; }
  }

  function fileBaseName(p) {
    var s = String(p || '').replace(/\\/g, '/');
    return s.split('/').pop().toLowerCase();
  }

  function normalizeRel(p) {
    return decodeRefSafe(String(p || '').trim())
      .replace(/\\/g, '/')
      .replace(/^\.\//, '')
      .replace(/^\/+/, '')
      .toLowerCase();
  }

  function readFileAsBase64(file) {
    return new Promise(function (resolve, reject) {
      var reader = new FileReader();
      reader.onload = function () {
        var result = String(reader.result || '');
        var idx = result.indexOf(',');
        resolve(idx >= 0 ? result.slice(idx + 1) : result);
      };
      reader.onerror = function () { reject(new Error('读取文件失败：' + file.name)); };
      reader.readAsDataURL(file);
    });
  }

  function openImportMdModal() {
    confirmLeave().then(function (ok) {
      if (!ok) return;

      var backdrop = el('div', 'modal-backdrop');
      var modal = el('div', 'modal import-md-modal');
      modal.appendChild(el('h3', 'modal-title', '导入 Markdown 文章'));
      modal.appendChild(el('p', 'modal-desc',
        '选择 .md 文件（可同时多选图片，或直接选整个文件夹），会自动将本地图片写入 source/images/ 并改写为站点路径。'));

      var pickRow = el('div', 'import-pick-row');

      var mdInput = document.createElement('input');
      mdInput.type = 'file';
      mdInput.accept = '.md,.markdown,text/markdown';
      mdInput.hidden = true;

      var imgsInput = document.createElement('input');
      imgsInput.type = 'file';
      imgsInput.accept = 'image/*';
      imgsInput.multiple = true;
      imgsInput.hidden = true;

      var dirInput = document.createElement('input');
      dirInput.type = 'file';
      dirInput.webkitdirectory = true;
      dirInput.multiple = true;
      dirInput.hidden = true;

      var pickMdBtn = el('button', 'btn', '选择 .md 文件');
      pickMdBtn.type = 'button';
      pickMdBtn.addEventListener('click', function () { mdInput.click(); });

      var pickImgsBtn = el('button', 'btn', '补充本地图片');
      pickImgsBtn.type = 'button';
      pickImgsBtn.addEventListener('click', function () { imgsInput.click(); });

      var pickDirBtn = el('button', 'btn', '选择文件夹');
      pickDirBtn.type = 'button';
      pickDirBtn.addEventListener('click', function () { dirInput.click(); });

      pickRow.appendChild(pickMdBtn);
      pickRow.appendChild(pickImgsBtn);
      pickRow.appendChild(pickDirBtn);
      pickRow.appendChild(mdInput);
      pickRow.appendChild(imgsInput);
      pickRow.appendChild(dirInput);
      modal.appendChild(pickRow);

      var draftLabel = el('label', 'check import-draft-check');
      var draftCb = document.createElement('input');
      draftCb.type = 'checkbox';
      draftLabel.appendChild(draftCb);
      draftLabel.appendChild(document.createTextNode('导入为草稿（保存到 source/_drafts/）'));
      modal.appendChild(draftLabel);

      var summary = el('div', 'import-summary');
      summary.textContent = '尚未选择 .md 文件';
      modal.appendChild(summary);

      var actions = el('div', 'modal-actions');
      var cancelBtn = el('button', 'btn', '取消');
      cancelBtn.type = 'button';
      var submitBtn = el('button', 'btn primary', '开始导入');
      submitBtn.type = 'button';
      submitBtn.disabled = true;
      actions.appendChild(cancelBtn);
      actions.appendChild(submitBtn);
      modal.appendChild(actions);

      backdrop.appendChild(modal);
      document.body.appendChild(backdrop);

      var selectedMd = null;
      var mdText = '';
      var refs = [];
      var filePool = [];

      function matchFileForRef(ref) {
        var normRef = normalizeRel(ref).replace(/^(\.\.\/)+/, '');
        var base = fileBaseName(normRef);
        /* 优先按后缀路径匹配，再按文件名匹配 */
        for (var i = 0; i < filePool.length; i++) {
          var f = filePool[i];
          var rel = normalizeRel(f.webkitRelativePath || f.name);
          if (rel === normRef || (normRef && rel.endsWith('/' + normRef))) return f;
        }
        for (var j = 0; j < filePool.length; j++) {
          if (fileBaseName(filePool[j].name) === base) return filePool[j];
        }
        return null;
      }

      function renderSummary() {
        summary.innerHTML = '';
        if (!selectedMd) {
          summary.textContent = '尚未选择 .md 文件';
          submitBtn.disabled = true;
          return;
        }
        summary.appendChild(el('div', 'import-file-name', '文章：' + selectedMd.name));
        if (!refs.length) {
          summary.appendChild(el('div', 'import-ok', '未检测到本地图片引用，可直接导入。'));
        } else {
          var list = el('ul', 'import-ref-list');
          var matchedCount = 0;
          refs.forEach(function (ref) {
            var hit = matchFileForRef(ref);
            if (hit) matchedCount++;
            var li = el('li', hit ? 'is-matched' : 'is-missing');
            li.textContent = (hit ? '✓ ' : '✗ 缺失：') + ref + (hit ? ' → ' + hit.name : '');
            list.appendChild(li);
          });
          summary.appendChild(el('div', matchedCount === refs.length ? 'import-ok' : 'import-warn',
            '本地图片：已匹配 ' + matchedCount + ' / ' + refs.length + ' 张' +
            (matchedCount < refs.length ? '（可继续点「补充本地图片」或「选择文件夹」，或直接跳过缺失图导入）' : '')));
          summary.appendChild(list);
        }
        submitBtn.disabled = false;
      }

      function loadMdFile(file) {
        selectedMd = file;
        var reader = new FileReader();
        reader.onload = function () {
          mdText = String(reader.result || '');
          refs = extractLocalImageRefs(mdText);
          renderSummary();
        };
        reader.readAsText(file, 'utf-8');
      }

      mdInput.addEventListener('change', function () {
        if (mdInput.files && mdInput.files[0]) loadMdFile(mdInput.files[0]);
      });

      imgsInput.addEventListener('change', function () {
        if (imgsInput.files && imgsInput.files.length) {
          Array.prototype.forEach.call(imgsInput.files, function (f) { filePool.push(f); });
          renderSummary();
        }
      });

      dirInput.addEventListener('change', function () {
        if (!dirInput.files || !dirInput.files.length) return;
        var mds = [];
        Array.prototype.forEach.call(dirInput.files, function (f) {
          if (/\.(md|markdown)$/i.test(f.name)) mds.push(f);
          else if (/^image\//i.test(f.type) || /\.(png|jpe?g|gif|webp|svg|avif|bmp)$/i.test(f.name)) {
            filePool.push(f);
          }
        });
        if (!selectedMd && mds.length) loadMdFile(mds[0]);
        else renderSummary();
      });

      function closeModal() { backdrop.remove(); }
      cancelBtn.addEventListener('click', closeModal);
      backdrop.addEventListener('click', function (e) { if (e.target === backdrop) closeModal(); });

      submitBtn.addEventListener('click', function () {
        if (!selectedMd) return;
        submitBtn.disabled = true;
        submitBtn.textContent = '导入中…';

        var matchedRefs = [];
        refs.forEach(function (ref) {
          var hit = matchFileForRef(ref);
          if (hit) matchedRefs.push({ ref: ref, file: hit });
        });

        Promise.all(matchedRefs.map(function (item) {
          return readFileAsBase64(item.file).then(function (data) {
            return {
              ref: item.ref,
              name: item.file.name,
              mime: item.file.type || '',
              data: data
            };
          });
        })).then(function (images) {
          return api('/api/import-post', {
            method: 'POST',
            body: {
              filename: selectedMd.name,
              content: mdText,
              draft: draftCb.checked,
              images: images
            }
          });
        }).then(function (res) {
          closeModal();
          state.current = res.file;
          state.currentDraft = res.status === 'draft';
          setDirty(false);
          return reload().then(function () {
            var msg = '已导入《' + (res.fm.title || res.file) + '》';
            if (res.savedImages && res.savedImages.length) {
              msg += '，导入图片 ' + res.savedImages.length + ' 张';
            }
            var miss = refs.length - (res.savedImages ? res.savedImages.length : 0);
            if (miss > 0) msg += '（跳过缺失/无效 ' + miss + ' 张）';
            toast(msg);
          });
        }).catch(function (err) {
          submitBtn.disabled = false;
          submitBtn.textContent = '开始导入';
          toast('导入失败：' + err.message, true);
        });
      });
    });
  }

  function createPost(draft) {
    confirmLeave().then(function (ok) {
      if (!ok) return;
      uiPrompt(
        draft ? '新文件将保存到 source/_drafts/' : '新文件将保存到 source/_posts/',
        '',
        { title: draft ? '新建草稿' : '新建文章', placeholder: '输入标题…', okText: '创建', required: true }
      ).then(function (title) {
        if (!title || !title.trim()) return;
        return api('/api/posts', { method: 'POST', body: { title: title.trim(), draft: draft } })
          .then(function (created) {
            state.current = created.file;
            state.currentDraft = created.status === 'draft';
            return reload();
          })
          .then(function () { toast(draft ? '已新建草稿' : '已新建文章'); })
          .catch(function (err) { toast('新建失败：' + err.message, true); });
      });
    });
  }

  function openInVSCode(post) {
    api('/api/open-vscode', {
      method: 'POST',
      body: { file: post.file, draft: post.status === 'draft' }
    })
      .then(function () { toast('已在 VSCode 中打开'); })
      .catch(function (err) { toast('打开失败：' + err.message, true); });
  }

  function publishDraft(post) {
    uiConfirm(
      '把《' + (post.fm.title || post.file) + '》从 _drafts 移到 _posts？',
      { title: '转为已发布', okText: '发布' }
    ).then(function (ok) {
      if (!ok) return;
      api('/api/posts/' + encodeURIComponent(post.file) + '/publish', { method: 'POST' })
        .then(function (result) {
          state.current = result.file;
          state.currentDraft = false;
          setDirty(false);
          return reload();
        })
        .then(function () { toast('已转为已发布'); })
        .catch(function (err) { toast('发布失败：' + err.message, true); });
    });
  }

  function renamePostTitle(post, titleInput, h2) {
    var currentTitle = titleInput.value.trim() || post.fm.title || '';
    uiPrompt(
      '只修改文章标题（front-matter 的 title），不改变 .md 文件名和文章 URL。',
      currentTitle,
      { title: '修改标题', okText: '保存标题', required: true }
    ).then(function (next) {
      if (next === null) return;
      next = String(next).trim();
      if (!next || next === currentTitle) return;

      /* 若当前有未保存的正文/元信息改动，只把 title 同步进表单与标题栏，不丢弃其它未保存改动 */
      if (state.dirty) {
        titleInput.value = next;
        h2.textContent = next;
        toast('已更新编辑框标题，记得点顶栏「保存」落盘');
        return;
      }

      var nextFm = Object.assign({}, post.fm, { title: next });
      return api(postApiPath(post), { method: 'PUT', body: { fm: nextFm, body: post.body } })
        .then(function () {
          return reload();
        })
        .then(function () {
          toast('已将标题改为《' + next + '》');
        })
        .catch(function (err) { toast('改标题失败：' + err.message, true); });
    });
  }

  function renamePostFile(post) {
    var proceed = state.dirty
      ? uiConfirm('有未保存的改动，改文件名后它们会丢失。继续？', { title: '改文件名确认', okText: '继续改名', danger: true })
      : Promise.resolve(true);

    proceed.then(function (ok) {
      if (!ok) return;
      var current = post.file.replace(/\.md$/i, '');
      return uiPrompt(
        '只修改 .md 文件名（.md 可省略），不影响标题 title。注意：未设置 slug 时文章 URL 由文件名决定，改名后旧链接会 404。',
        current,
        { title: '修改文件名', okText: '改文件名', required: true }
      ).then(function (next) {
        if (next === null) return;
        next = String(next).trim();
        if (!next || next === current) return;

        return api(postApiPath(post) + '/rename', { method: 'POST', body: { name: next } })
          .then(function (data) {
            state.current = data.file;
            state.currentDraft = data.status === 'draft';
            setDirty(false);
            return reload().then(function () { return data; });
          })
          .then(function (data) {
            var msg = '已将文件名改为 ' + data.file;
            msg += data.keptUrl
              ? '（front-matter 里有 slug，URL 没变）'
              : '，URL 已跟着变';
            if (data.refs && data.refs.length) {
              msg += '；发现 ' + data.refs.length + ' 处引用旧路径';
              console.log('引用了旧文件名的地方：', data.refs);
            }
            toast(msg);
          })
          .catch(function (err) { toast('改文件名失败：' + err.message, true); });
      });
    });
  }

  function removePost(post) {
    uiConfirm(
      '把《' + (post.fm.title || post.file) + '》移入 Windows 回收站？',
      { title: '删除文章', okText: '移入回收站', danger: true }
    ).then(function (ok) {
      if (!ok) return;
      api(postApiPath(post), { method: 'DELETE' })
        .then(function () {
          state.current = null;
          setDirty(false);
          return reload();
        })
        .then(function () { toast('已移入回收站'); })
        .catch(function (err) { toast('删除失败：' + err.message, true); });
    });
  }

  /* ---- 说说 -------------------------------------------------------------- */

  var shuoshuoImageCache = null;

  function thumbUrl(sitePath) {
    return String(sitePath)
      .replace(/^\/images\//, '/images/thumbs/')
      .replace(/\.[^.\/]+$/, '.webp');
  }

  function insertImageRef(textarea, sitePath) {
    var snippet = imageMarkdown(sitePath);
    var start = typeof textarea.selectionStart === 'number'
      ? textarea.selectionStart : textarea.value.length;
    var end = typeof textarea.selectionEnd === 'number' ? textarea.selectionEnd : start;

    var beforeRaw = textarea.value.slice(0, start);
    var afterRaw = textarea.value.slice(end);

    var beforeTrim = beforeRaw.replace(/\s+$/, '');
    var lastLine = beforeTrim.slice(beforeTrim.lastIndexOf('\n') + 1).trim();
    var continuing = /^!\[[^\]]*\]\([^)]*\)/.test(lastLine);

    var before = beforeRaw;
    var after = afterRaw;
    if (beforeTrim) before = beforeTrim + (continuing ? '\n' : '\n\n');
    if (afterRaw.trim()) {
      after = afterRaw.replace(/^\s+/, '');
      snippet += '\n\n';
    }

    textarea.value = before + snippet + after;
    var pos = before.length + snippet.length - (afterRaw.trim() ? 2 : 0);
    textarea.selectionStart = textarea.selectionEnd = pos;
    textarea.dispatchEvent(new Event('input'));
    textarea.focus();
  }

  function countImageRefs(text) {
    var matches = String(text || '').match(/!\[[^\]]*\]\([^)]+\)/g);
    return matches ? matches.length : 0;
  }

  /* ---- 轻巧版可视化排图器（拖拽排序 + 按行分排 + 比例 + 焦点） ----------- */

  var IMG_LINE_RE = /^[ \t]*!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+["']([^"']*)["'])?\s*\)[ \t]*$/;
  var LAYOUT_CMT_RE = /^[ \t]*<!--\s*layout:\s*([^>]+?)\s*-->[ \t]*$/i;

  function parseImgMeta(altRaw, titleRaw) {
    var alt = String(altRaw || '');
    var focus = 'center';
    var t = String(titleRaw || '').trim().toLowerCase();
    if (t === 'top' || t === 'bottom' || t === 'center') focus = t;
    var am = /\s*\[focus:\s*(top|center|bottom)\s*\]\s*/i.exec(alt);
    if (am) {
      focus = am[1].toLowerCase();
      alt = alt.replace(am[0], ' ').trim();
    }
    return { alt: alt, focus: focus };
  }

  function formatImgLine(item) {
    var titlePart = item.focus && item.focus !== 'center' ? ' "' + item.focus + '"' : '';
    return '![' + (item.alt || '') + '](' + item.src + titlePart + ')';
  }

  function parseLayoutToRows(rawLayout, total) {
    var text = String(rawLayout || '').trim();
    var ratio = 'auto';
    var rows = null;

    var rm = /\bratio\s*[:=]\s*([a-z0-9:/]+)/i.exec(text);
    if (rm) ratio = rm[1].toLowerCase().replace(':', '/');

    var rowm = /\brows?\s*[:=]\s*([\d,]+)/i.exec(text);
    if (rowm) {
      rows = rowm[1].split(',').map(function (n) { return parseInt(n, 10); }).filter(function (n) { return n > 0; });
    } else if (/^\d+(,\d+)+$/.test(text)) {
      rows = text.split(',').map(function (n) { return parseInt(n, 10); }).filter(function (n) { return n > 0; });
    } else if (text === 'grid2') {
      ratio = '4/3';
    } else if (text === 'grid3') {
      ratio = '1/1';
    } else if (text === 'grid4') {
      ratio = '1/1';
    }

    if (!rows || !rows.length) {
      rows = [];
      if (total === 1) rows = [1];
      else if (total === 2) rows = [2];
      else if (total === 3) rows = [3];
      else if (total === 4) rows = [2, 2];
      else {
        var left = total;
        while (left > 0) {
          var take = left === 4 ? 2 : Math.min(3, left);
          rows.push(take);
          left -= take;
        }
      }
    }
    return { rows: rows, ratio: ratio };
  }

  function normalizeSrcForPreview(src) {
    return String(src || '').replace(/^\.\.\//, '/');
  }

  function openImageArranger(textarea, initialLayout, onApply) {
    var lines = String(textarea.value || '').split('\n');
    var items = [];
    var slots = [];

    lines.forEach(function (line, idx) {
      var m = IMG_LINE_RE.exec(line);
      if (m) {
        var meta = parseImgMeta(m[1], m[3]);
        items.push({ src: m[2], alt: meta.alt, focus: meta.focus });
        slots.push(idx);
      }
    });

    if (!items.length) {
      return toast('当前内容里还没有图片行 ![...](...)', true);
    }

    var parsed = parseLayoutToRows(initialLayout, items.length);
    var ratio = parsed.ratio || 'auto';
    var rowGroups = [];
    var cur = 0;
    parsed.rows.forEach(function (cnt) {
      if (cur >= items.length) return;
      rowGroups.push(items.slice(cur, cur + cnt));
      cur += cnt;
    });
    if (cur < items.length) {
      rowGroups.push(items.slice(cur));
    }

    var backdrop = el('div', 'modal-backdrop');
    var dialog = el('div', 'modal modal-wide arranger');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');

    var head = el('div', 'arranger-head');
    head.appendChild(el('h3', 'modal-title', '自由排图器（' + items.length + ' 张）'));
    var ratioSel = document.createElement('select');
    ratioSel.className = 'shuoshuo-layout';
    [['auto', '比例：自适应不裁切'], ['1/1', '比例：1:1 正方'], ['4/3', '比例：4:3 横图'],
      ['3/4', '比例：3:4 竖图'], ['16/9', '比例：16:9 宽屏'], ['3/2', '比例：3:2']].forEach(function (pair) {
      var opt = document.createElement('option');
      opt.value = pair[0];
      opt.textContent = pair[1];
      ratioSel.appendChild(opt);
    });
    ratioSel.value = ['auto', '1/1', '4/3', '3/4', '16/9', '3/2'].indexOf(ratio) !== -1 ? ratio : 'auto';
    ratioSel.addEventListener('change', function () {
      ratio = ratioSel.value;
      paint();
    });
    head.appendChild(ratioSel);

    var addRowBtn = el('button', 'btn small', '+ 新空行');
    addRowBtn.type = 'button';
    addRowBtn.addEventListener('click', function () {
      rowGroups.push([]);
      paint();
    });
    head.appendChild(addRowBtn);
    dialog.appendChild(head);

    dialog.appendChild(el('p', 'arranger-tip', '拖拉图片可在同一行内调序，或直接拖进其他行；点图左下角按钮切换裁剪焦点（上 / 中 / 下）。'));

    var rowsBox = el('div', 'arranger-rows');
    dialog.appendChild(rowsBox);

    var dslPreview = el('div', 'arranger-dsl');
    dialog.appendChild(dslPreview);

    var dragPayload = null;

    function buildDsl() {
      var nonEmpty = rowGroups.filter(function (g) { return g.length > 0; });
      var counts = nonEmpty.map(function (g) { return g.length; }).join(',');
      return 'rows:' + counts + ' ratio:' + ratio;
    }

    function moveItem(fromR, fromI, toR, toI) {
      if (fromR === toR && fromI === toI) return;
      var moved = rowGroups[fromR].splice(fromI, 1)[0];
      if (!moved) return;
      if (fromR === toR && fromI < toI) toI--;
      if (toI < 0 || toI > rowGroups[toR].length) rowGroups[toR].push(moved);
      else rowGroups[toR].splice(toI, 0, moved);
      paint();
    }

    function paint() {
      rowsBox.innerHTML = '';
      rowGroups.forEach(function (group, rIdx) {
        var rowEl = el('div', 'arranger-row');
        var rowHead = el('div', 'arranger-row-head');
        rowHead.appendChild(el('span', 'arranger-row-label', '第 ' + (rIdx + 1) + ' 行（' + group.length + ' 张）'));
        if (rowGroups.length > 1 && group.length === 0) {
          var rmRow = el('button', 'btn small ghost danger', '移除空行');
          rmRow.type = 'button';
          rmRow.addEventListener('click', function () {
            rowGroups.splice(rIdx, 1);
            paint();
          });
          rowHead.appendChild(rmRow);
        }
        rowEl.appendChild(rowHead);

        var track = el('div', 'arranger-track');
        track.addEventListener('dragover', function (e) {
          e.preventDefault();
          track.classList.add('is-over');
        });
        track.addEventListener('dragleave', function () { track.classList.remove('is-over'); });
        track.addEventListener('drop', function (e) {
          e.preventDefault();
          track.classList.remove('is-over');
          if (!dragPayload) return;
          moveItem(dragPayload.r, dragPayload.i, rIdx, group.length);
          dragPayload = null;
        });

        if (!group.length) {
          track.appendChild(el('span', 'arranger-empty', '把图片拖到这里'));
        }

        group.forEach(function (img, iIdx) {
          var card = el('div', 'arranger-card');
          card.draggable = true;
          card.addEventListener('dragstart', function (e) {
            dragPayload = { r: rIdx, i: iIdx };
            card.classList.add('is-dragging');
            e.dataTransfer.effectAllowed = 'move';
          });
          card.addEventListener('dragend', function () {
            card.classList.remove('is-dragging');
            dragPayload = null;
          });
          card.addEventListener('dragover', function (e) {
            e.preventDefault();
            e.stopPropagation();
            card.classList.add('is-over');
          });
          card.addEventListener('dragleave', function () { card.classList.remove('is-over'); });
          card.addEventListener('drop', function (e) {
            e.preventDefault();
            e.stopPropagation();
            card.classList.remove('is-over');
            if (!dragPayload) return;
            moveItem(dragPayload.r, dragPayload.i, rIdx, iIdx);
            dragPayload = null;
          });

          var previewImg = el('img');
          var abs = normalizeSrcForPreview(img.src);
          previewImg.src = thumbUrl(abs);
          previewImg.addEventListener('error', function onErr() {
            previewImg.removeEventListener('error', onErr);
            previewImg.src = abs;
          });
          previewImg.style.objectPosition = img.focus || 'center';
          previewImg.style.aspectRatio = ratio === 'auto' ? '4 / 3' : ratio.replace('/', ' / ');
          card.appendChild(previewImg);

          var focusBtn = el('button', 'arranger-focus', img.focus === 'top' ? '上' : (img.focus === 'bottom' ? '下' : '中'));
          focusBtn.type = 'button';
          focusBtn.title = '切换裁剪焦点（上 / 中 / 下）';
          focusBtn.addEventListener('click', function (e) {
            e.stopPropagation();
            var next = img.focus === 'center' ? 'top' : (img.focus === 'top' ? 'bottom' : 'center');
            img.focus = next;
            paint();
          });
          card.appendChild(focusBtn);
          track.appendChild(card);
        });

        rowEl.appendChild(track);
        rowsBox.appendChild(rowEl);
      });

      dslPreview.textContent = 'layout: ' + buildDsl();
    }

    paint();

    var actions = el('div', 'modal-actions');
    var resetBtn = el('button', 'btn ghost', '恢复自动');
    resetBtn.type = 'button';
    var cancelBtn = el('button', 'btn', '取消');
    cancelBtn.type = 'button';
    var okBtn = el('button', 'btn primary', '应用排版');
    okBtn.type = 'button';
    actions.appendChild(resetBtn);
    actions.appendChild(cancelBtn);
    actions.appendChild(okBtn);
    dialog.appendChild(actions);
    backdrop.appendChild(dialog);
    document.body.appendChild(backdrop);

    function close() {
      document.removeEventListener('keydown', onKey, true);
      backdrop.remove();
    }
    function onKey(e) {
      if (e.key === 'Escape') { e.stopPropagation(); close(); }
    }
    document.addEventListener('keydown', onKey, true);
    cancelBtn.addEventListener('click', close);
    backdrop.addEventListener('click', function (e) { if (e.target === backdrop) close(); });

    resetBtn.addEventListener('click', function () {
      var flat = [];
      rowGroups.forEach(function (g) { g.forEach(function (it) { flat.push(it); }); });
      var nextLines = lines.slice();
      slots.forEach(function (lineIdx, i) { nextLines[lineIdx] = formatImgLine(flat[i]); });
      onApply({ text: nextLines.join('\n'), layout: '' });
      close();
    });

    okBtn.addEventListener('click', function () {
      var flat = [];
      rowGroups.forEach(function (g) { g.forEach(function (it) { flat.push(it); }); });
      var nextLines = lines.slice();
      /* 把重新排好序的图片写回原本的位置（如果原本分散，按连续顺序写回） */
      slots.forEach(function (lineIdx, i) {
        nextLines[lineIdx] = formatImgLine(flat[i]);
      });
      onApply({ text: nextLines.join('\n'), layout: buildDsl() });
      close();
    });
  }

  /* 文章编辑器的排图器：把光标所在（或第一组）连续图片块切出来编辑，并插入/更新 <!-- layout: ... --> */
  function openPostGroupArranger(textarea) {
    var lines = String(textarea.value || '').split('\n');
    var cursorPos = typeof textarea.selectionStart === 'number' ? textarea.selectionStart : 0;
    var cursorLine = textarea.value.slice(0, cursorPos).split('\n').length - 1;

    var groups = [];
    var start = -1;
    var end = -1;
    lines.forEach(function (line, idx) {
      if (IMG_LINE_RE.test(line)) {
        if (start === -1) start = idx;
        end = idx;
      } else if (start !== -1) {
        groups.push({ start: start, end: end });
        start = -1;
      }
    });
    if (start !== -1) groups.push({ start: start, end: end });

    if (!groups.length) return toast('正文里还没有可排版的图片行 ![...](...)', true);

    var target = groups.filter(function (g) { return cursorLine >= g.start - 1 && cursorLine <= g.end + 1; })[0] || groups[0];
    var commentLine = -1;
    var existingLayout = '';
    if (target.start > 0) {
      var cm = LAYOUT_CMT_RE.exec(lines[target.start - 1]);
      if (cm) {
        commentLine = target.start - 1;
        existingLayout = cm[1].trim();
      }
    }

    var fakeArea = { value: lines.slice(target.start, target.end + 1).join('\n') };
    openImageArranger(fakeArea, existingLayout, function (res) {
      var replaceStart = commentLine >= 0 ? commentLine : target.start;
      var blockLines = res.text.split('\n');
      if (res.layout) blockLines.unshift('<!-- layout: ' + res.layout + ' -->');
      lines.splice.apply(lines, [replaceStart, target.end - replaceStart + 1].concat(blockLines));
      textarea.value = lines.join('\n');
      textarea.dispatchEvent(new Event('input'));
      toast(res.layout ? '已应用图片排版' : '已恢复自动排版');
    });
  }

  function buildImagePicker(box, textarea) {
    box.innerHTML = '';

    var inserted = 0;
    var filter = 'all';
    var keyword = '';

    var bar = el('div', 'thumb-picker-bar');

    var search = el('input', 'thumb-picker-search');
    search.type = 'search';
    search.placeholder = '搜图片路径…';
    search.addEventListener('input', function () {
      keyword = search.value.trim().toLowerCase();
      paintGrid();
    });
    bar.appendChild(search);

    var chips = el('div', 'thumb-picker-chips');
    [['all', '全部'], ['used', '已引用'], ['unused', '未引用']].forEach(function (pair) {
      var chip = el('button', 'status-chip' + (pair[0] === 'all' ? ' is-active' : ''), pair[1]);
      chip.type = 'button';
      chip.addEventListener('click', function () {
        filter = pair[0];
        Array.prototype.forEach.call(chips.children, function (node) {
          node.classList.toggle('is-active', node === chip);
        });
        paintGrid();
      });
      chips.appendChild(chip);
    });
    bar.appendChild(chips);

    var hint = el('span', 'thumb-picker-hint', '点缩略图插入引用');
    bar.appendChild(hint);
    box.appendChild(bar);

    var grid = el('div', 'thumb-picker-grid');
    box.appendChild(grid);

    function buildCell(image) {
      var cell = el('button', 'thumb-picker-cell');
      cell.type = 'button';
      cell.title = image.path
        + (image.refs && image.refs.length ? '（' + image.refs.length + ' 处引用）' : '');

      var thumb = el('img');
      thumb.loading = 'lazy';
      thumb.alt = '';
      thumb.src = thumbUrl(image.path)
        + (image.mtime ? '?v=' + encodeURIComponent(image.mtime) : '');
      thumb.addEventListener('error', function onError() {
        thumb.removeEventListener('error', onError);
        thumb.src = image.path;
      });
      cell.appendChild(thumb);

      cell.addEventListener('click', function () {
        insertImageRef(textarea, image.path);
        cell.classList.add('is-picked');
        inserted++;
        hint.textContent = '已插入 ' + inserted + ' 张（可继续点）';
      });
      return cell;
    }

    function paintGrid() {
      var list = (shuoshuoImageCache || []).filter(function (image) {
        var refs = image.refs || [];
        if (filter === 'used' && !refs.length) return false;
        if (filter === 'unused' && refs.length) return false;
        if (keyword && image.path.toLowerCase().indexOf(keyword) === -1) return false;
        return true;
      });

      grid.innerHTML = '';
      if (!list.length) {
        grid.appendChild(el('p', 'empty', '没有符合条件的图片。'));
        return;
      }
      list.forEach(function (image) { grid.appendChild(buildCell(image)); });
    }

    if (shuoshuoImageCache) {
      paintGrid();
      return;
    }

    grid.innerHTML = '<p class="empty">加载中…</p>';
    api('/api/images')
      .then(function (data) {
        shuoshuoImageCache = data.images || [];
        paintGrid();
      })
      .catch(function (err) {
        grid.innerHTML = '';
        grid.appendChild(el('p', 'empty', '加载失败：' + err.message));
      });
  }

  function renderShuoshuo() {
    app.innerHTML = '';
    var shell = makeShell(false);
    var items = (state.data.shuoshuo || []).slice();

    var head = el('div', 'page-head');
    var headLeft = el('div', 'head-left');
    headLeft.appendChild(el('h2', null, '说说'));
    headLeft.appendChild(el('span', 'head-sub', '共 ' + items.length + ' 条'));
    head.appendChild(headLeft);

    var add = el('button', 'btn small primary', '+ 新增说说');
    add.type = 'button';
    add.addEventListener('click', function () {
      items.unshift({
        date: nowString(),
        key: 'shuoshuo-' + Date.now().toString(36),
        content: '',
        tags: []
      });
      state.data.shuoshuo = items;
      paint(true);
      setDirty(true);
    });
    head.appendChild(add);
    shell.appendChild(head);

    var listBox = el('div', 'stack');
    shell.appendChild(listBox);

    function paint(focusFirst) {
      listBox.innerHTML = '';
      items.forEach(function (item, index) {
        var card = el('article', 'card');

        var top = el('div', 'card-head');
        var date = el('input');
        date.type = 'text';
        date.value = item.date || '';
        date.placeholder = 'YYYY-MM-DD HH:mm:ss';
        date.addEventListener('input', function () { item.date = date.value; setDirty(true); });
        top.appendChild(date);

        var tags = el('input');
        tags.type = 'text';
        tags.value = joinList(item.tags);
        tags.placeholder = '标签（逗号分隔）';
        tags.addEventListener('input', function () { item.tags = parseList(tags.value); setDirty(true); });
        top.appendChild(tags);

        var del = el('button', 'btn danger small icon-btn');
        del.type = 'button';
        del.title = '删除这条说说';
        del.appendChild(iconEl('trash'));
        del.addEventListener('click', function () {
          uiConfirm('删除这条说说？（保存后生效）', { title: '删除说说', okText: '删除', danger: true })
            .then(function (ok) {
              if (!ok) return;
              items.splice(index, 1);
              state.data.shuoshuo = items;
              paint(false);
              setDirty(true);
            });
        });
        top.appendChild(del);
        card.appendChild(top);

        var content = el('textarea', 'content');
        content.rows = 5;
        content.value = item.content || '';
        content.placeholder = '写点什么… 支持 Markdown 和连续多图排版';
        card.appendChild(content);

        var metaSpan = el('span', 'card-tools-meta');
        function syncCardMeta() {
          var imgs = countImageRefs(content.value);
          var chars = countWords(content.value);
          metaSpan.textContent = (imgs ? imgs + ' 张图 · ' : '') + chars + ' 字';
        }
        syncCardMeta();
        content.addEventListener('input', function () {
          item.content = content.value;
          syncCardMeta();
          setDirty(true);
        });

        var tools = el('div', 'card-tools');

        var vscodeBtn = el('button', 'btn small', 'VSCode');
        vscodeBtn.type = 'button';
        vscodeBtn.title = '在 VSCode 中打开 shuoshuo.yml 的这一条';
        vscodeBtn.addEventListener('click', function () {
          api('/api/open-vscode', {
            method: 'POST',
            body: { type: 'data', key: 'shuoshuo', line: item.line }
          })
            .then(function () { toast('已在 VSCode 中打开'); })
            .catch(function (err) { toast('打开失败：' + err.message, true); });
        });
        tools.appendChild(vscodeBtn);

        var preview = el('div', 'shuoshuo-preview');
        var previewBtn = el('button', 'btn small', '预览');
        previewBtn.type = 'button';
        previewBtn.addEventListener('click', function () {
          if (preview.classList.contains('is-open')) {
            preview.classList.remove('is-open');
            previewBtn.classList.remove('is-active');
            return;
          }
          api('/api/preview', { method: 'POST', body: { text: content.value } })
            .then(function (result) {
              preview.innerHTML = result.html;
              preview.classList.add('is-open');
              previewBtn.classList.add('is-active');
            })
            .catch(function (err) { toast('预览失败：' + err.message, true); });
        });
        tools.appendChild(previewBtn);

        var layoutSel = document.createElement('select');
        layoutSel.className = 'shuoshuo-layout';
        layoutSel.title = '图片组预设列数（复杂排布请点右侧「排图器」）';
        [['', '图片：自动'], ['single', '单图'], ['grid2', '两列'],
          ['grid3', '三列'], ['grid4', '四列']].forEach(function (pair) {
          var opt = document.createElement('option');
          opt.value = pair[0];
          opt.textContent = pair[1];
          layoutSel.appendChild(opt);
        });
        /* 若当前是自定义 DSL（如 rows:2,3 ratio:auto），保留成单独选项以免覆盖 */
        function syncLayoutSel() {
          var cur = String(item.layout || '').trim();
          var prevCustom = layoutSel.querySelector('option[data-custom="1"]');
          if (prevCustom) prevCustom.remove();
          var isPreset = ['', 'single', 'grid2', 'grid3', 'grid4'].indexOf(cur) !== -1;
          if (!isPreset && cur) {
            var opt = document.createElement('option');
            opt.value = cur;
            opt.textContent = '自定义：' + cur;
            opt.dataset.custom = '1';
            layoutSel.appendChild(opt);
          }
          layoutSel.value = cur;
        }
        syncLayoutSel();
        layoutSel.addEventListener('change', function () {
          if (layoutSel.value) item.layout = layoutSel.value;
          else delete item.layout;
          setDirty(true);
        });
        tools.appendChild(layoutSel);

        var arrangeBtn = el('button', 'btn small', '排图器');
        arrangeBtn.type = 'button';
        arrangeBtn.title = '可视化拖拽排序、自由分排（如 1+2+3）、设置比例与裁剪焦点';
        arrangeBtn.addEventListener('click', function () {
          openImageArranger(content, item.layout || '', function (res) {
            content.value = res.text;
            item.content = res.text;
            if (res.layout) item.layout = res.layout;
            else delete item.layout;
            syncLayoutSel();
            syncCardMeta();
            setDirty(true);
          });
        });
        tools.appendChild(arrangeBtn);

        var picker = el('div', 'thumb-picker');
        picker.style.display = 'none';

        var pickerBtn = el('button', 'btn small', '');
        pickerBtn.type = 'button';
        pickerBtn.appendChild(iconEl('image'));
        pickerBtn.appendChild(document.createTextNode('插入图片'));
        pickerBtn.title = '从图库里选图，插到光标处（可连点多张）';
        pickerBtn.addEventListener('click', function () {
          var opened = picker.style.display !== 'none';
          picker.style.display = opened ? 'none' : '';
          pickerBtn.classList.toggle('is-active', !opened);
          if (!opened && !picker.dataset.ready) {
            picker.dataset.ready = '1';
            buildImagePicker(picker, content);
          }
        });
        tools.appendChild(pickerBtn);
        tools.appendChild(metaSpan);

        card.appendChild(tools);
        card.appendChild(picker);
        card.appendChild(preview);

        listBox.appendChild(card);

        if (focusFirst && index === 0) {
          app.scrollTop = 0;
          content.focus();
        }
      });
    }

    paint(false);

    state.saveHandler = function () {
      saveData('shuoshuo', items.map(function (item) {
        var copy = Object.assign({}, item);
        delete copy.line;
        return copy;
      }));
    };
  }

  /* ---- 图片管理 ---------------------------------------------------------- */

  var imagePasteHandler = null;

  function cleanupImageView() {
    if (imagePasteHandler) {
      document.removeEventListener('paste', imagePasteHandler);
      imagePasteHandler = null;
    }
  }

  function fmtSize(bytes) {
    if (bytes < 1024) return bytes + ' B';
    if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
    return (bytes / 1024 / 1024).toFixed(1) + ' MB';
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(text)
        .then(function () { toast('已复制 ' + text); })
        .catch(function () { toast('复制失败', true); });
    } else {
      toast(text);
    }
  }

  function imageMarkdown(sitePath) {
    return '![](../' + String(sitePath).replace(/^\/+/, '') + ')';
  }

  function renameImageFile(image, reloadImages) {
    var current = image.path.split('/').pop();
    uiPrompt(
      '重命名（扩展名不能改，引用它的文章会一起更新）',
      current,
      { title: '重命名图片', okText: '重命名', required: true }
    ).then(function (next) {
      if (next === null) return;
      next = String(next).trim();
      if (!next || next === current) return;
      api('/api/rename-image', { method: 'POST', body: { path: image.path, name: next } })
        .then(function (data) {
          var msg = '已重命名为 ' + data.path.split('/').pop();
          if (data.updatedFiles) msg += '，同步更新了 ' + data.updatedFiles + ' 个文件';
          else if (data.refs) msg += '（有 ' + data.refs + ' 处引用但没找到可改的文本）';
          toast(msg);
          shuoshuoImageCache = null;
          reloadImages();
        })
        .catch(function (err) { toast('重命名失败：' + err.message, true); });
    });
  }

  function replaceImageFile(image, file, reloadImages) {
    var reader = new FileReader();
    reader.onload = function () {
      var base64 = String(reader.result).split(',')[1];
      api('/api/replace-image', {
        method: 'POST',
        body: { path: image.path, data: base64, mime: file.type }
      })
        .then(function () {
          toast('已替换 ' + image.path);
          shuoshuoImageCache = null;
          reloadImages();
        })
        .catch(function (err) { toast('替换失败：' + err.message, true); });
    };
    reader.readAsDataURL(file);
  }

  function buildImageCard(image, reloadImages) {
    var card = el('div', 'image-card');

    var thumbWrap = el('div', 'image-thumb-wrap');
    var img = el('img');
    img.src = thumbUrl(image.path)
      + (image.mtime ? '?v=' + encodeURIComponent(image.mtime) : '');
    img.addEventListener('error', function onError() {
      img.removeEventListener('error', onError);
      img.src = image.path + (image.mtime ? '?v=' + encodeURIComponent(image.mtime) : '');
    });
    img.alt = '';
    img.loading = 'lazy';
    img.title = '点击查看大图';
    img.addEventListener('click', function () {
      openLightbox(image.path + (image.mtime ? '?v=' + encodeURIComponent(image.mtime) : ''));
    });
    thumbWrap.appendChild(img);
    card.appendChild(thumbWrap);

    var info = el('div', 'image-info');
    var nameEl = el('div', 'image-name', image.path.replace(/^\/images\//, ''));
    nameEl.title = image.path;
    info.appendChild(nameEl);

    var metaRow = el('div', 'image-meta-row');
    metaRow.appendChild(el('span', 'image-size', fmtSize(image.size)));

    var refs = image.refs || [];
    var refList = null;
    if (refs.length) {
      var refBtn = el('button', 'image-ref-btn', refs.length + ' 处引用');
      refBtn.type = 'button';
      refBtn.title = '点击展开/收起引用列表';
      refList = el('ul', 'image-ref-list');
      refList.hidden = true;
      refs.forEach(function (ref) {
        refList.appendChild(el('li', null, ref.file + ':' + ref.line));
      });
      refBtn.addEventListener('click', function () {
        refList.hidden = !refList.hidden;
      });
      metaRow.appendChild(refBtn);
    } else {
      metaRow.appendChild(el('span', 'image-ref-btn is-unused', '未引用'));
    }
    info.appendChild(metaRow);
    if (refList) info.appendChild(refList);

    var actions = el('div', 'image-actions');

    var copyBtn = el('button', 'btn small', '引用');
    copyBtn.type = 'button';
    copyBtn.title = '复制 Markdown 引用 ' + imageMarkdown(image.path);
    copyBtn.addEventListener('click', function () { copyText(imageMarkdown(image.path)); });
    actions.appendChild(copyBtn);

    var renameBtn = el('button', 'btn small', '改名');
    renameBtn.type = 'button';
    renameBtn.title = '改文件名，引用它的文章会一起更新';
    renameBtn.addEventListener('click', function () { renameImageFile(image, reloadImages); });
    actions.appendChild(renameBtn);

    var replaceBtn = el('button', 'btn small', '替换');
    replaceBtn.type = 'button';
    replaceBtn.title = '用新图覆盖这张图（路径不变，引用处自动生效）';
    var replaceInput = document.createElement('input');
    replaceInput.type = 'file';
    replaceInput.accept = 'image/*';
    replaceInput.style.display = 'none';
    replaceBtn.addEventListener('click', function () { replaceInput.click(); });
    replaceInput.addEventListener('change', function () {
      var file = replaceInput.files[0];
      if (file) replaceImageFile(image, file, reloadImages);
      replaceInput.value = '';
    });
    actions.appendChild(replaceBtn);
    actions.appendChild(replaceInput);

    var del = el('button', 'btn danger small icon-btn');
    del.type = 'button';
    del.title = '移到回收站';
    del.appendChild(iconEl('trash'));
    del.addEventListener('click', function () {
      uiConfirm(
        '把 ' + image.path + ' 移到回收站？引用它的页面会变成坏图。',
        { title: '删除图片', okText: '移入回收站', danger: true }
      ).then(function (ok) {
        if (!ok) return;
        api('/api/delete-image', { method: 'POST', body: { path: image.path } })
          .then(function () {
            card.remove();
            shuoshuoImageCache = null;
            toast('已移入回收站（可在回收站还原）');
            reloadImages();
          })
          .catch(function (err) { toast('删除失败：' + err.message, true); });
      });
    });
    actions.appendChild(del);
    info.appendChild(actions);

    card.appendChild(info);
    return card;
  }

  function renderImages() {
    app.innerHTML = '';
    var shell = makeShell(true);

    var allImages = [];
    var statusFilter = 'all';
    var sourceFilter = '';
    var keyword = '';

    var head = el('div', 'page-head');
    var headLeft = el('div', 'head-left');
    headLeft.appendChild(el('h2', null, '图片'));
    var summarySub = el('span', 'head-sub');
    headLeft.appendChild(summarySub);
    head.appendChild(headLeft);

    var headActions = el('div', 'head-actions');
    var reloadBtn = el('button', 'btn small', '刷新列表');
    reloadBtn.type = 'button';
    reloadBtn.addEventListener('click', loadImages);
    headActions.appendChild(reloadBtn);

    var thumbBtn = el('button', 'btn small', '重建缩略图');
    thumbBtn.type = 'button';
    thumbBtn.title = '扫描 source/images/，补齐所有列表缩略图（tools/make-thumbs.py）';
    thumbBtn.addEventListener('click', function () {
      thumbBtn.disabled = true;
      thumbBtn.textContent = '生成中…';
      api('/api/build-thumbs', { method: 'POST', body: {} })
        .then(function (res) {
          toast('缩略图已更新 ' + (res.message || ''));
          loadImages();
        })
        .catch(function (err) { toast('生成失败：' + err.message, true); })
        .then(function () {
          thumbBtn.disabled = false;
          thumbBtn.textContent = '重建缩略图';
        });
    });
    headActions.appendChild(thumbBtn);
    head.appendChild(headActions);
    shell.appendChild(head);

    var drop = el('div', 'image-drop', '把图片拖到这里，或点击选择 / Ctrl+V 粘贴上传（source/images/，单张上限 17 MB）');
    var fileInput = document.createElement('input');
    fileInput.type = 'file';
    fileInput.accept = 'image/*';
    fileInput.multiple = true;
    fileInput.style.display = 'none';
    fileInput.addEventListener('change', function () {
      uploadFiles(fileInput.files);
      fileInput.value = '';
    });
    drop.addEventListener('click', function () { fileInput.click(); });
    drop.addEventListener('dragover', function (e) { e.preventDefault(); drop.classList.add('is-over'); });
    drop.addEventListener('dragleave', function () { drop.classList.remove('is-over'); });
    drop.addEventListener('drop', function (e) {
      e.preventDefault();
      drop.classList.remove('is-over');
      uploadFiles(e.dataTransfer.files);
    });
    shell.appendChild(drop);
    shell.appendChild(fileInput);

    var filters = el('div', 'image-filters');

    var statusChips = el('div', 'status-filter');
    [['all', '全部'], ['used', '已引用'], ['unused', '未引用']].forEach(function (pair) {
      var chip = el('button', 'status-chip' + (pair[0] === 'all' ? ' is-active' : ''), pair[1]);
      chip.type = 'button';
      chip.addEventListener('click', function () {
        statusFilter = pair[0];
        Array.prototype.forEach.call(statusChips.children, function (node) {
          node.classList.toggle('is-active', node === chip);
        });
        applyFilter();
      });
      statusChips.appendChild(chip);
    });
    filters.appendChild(statusChips);

    var sourceSelect = document.createElement('select');
    sourceSelect.className = 'image-source';
    sourceSelect.addEventListener('change', function () {
      sourceFilter = sourceSelect.value;
      applyFilter();
    });
    filters.appendChild(sourceSelect);

    var search = el('input', 'image-search');
    search.type = 'search';
    search.placeholder = '搜索路径…';
    search.addEventListener('input', function () {
      keyword = search.value;
      applyFilter();
    });
    filters.appendChild(search);

    var count = el('span', 'image-count');
    filters.appendChild(count);
    shell.appendChild(filters);

    var grid = el('div', 'image-grid');
    shell.appendChild(grid);
    shell.appendChild(el('p', 'image-hint', '点击缩略图查看大图；点「引用」复制 Markdown 相对路径 ![](../images/xxx)；点「N 处引用」展开位置；「改名」会同步更新文章里的引用。'));

    function uploadFiles(files) {
      Array.prototype.forEach.call(files || [], function (file) {
        if (!/^image\//.test(file.type)) return;
        var reader = new FileReader();
        reader.onload = function () {
          var base64 = String(reader.result).split(',')[1];
          api('/api/upload-image', {
            method: 'POST',
            body: { data: base64, mime: file.type, dir: 'images' }
          })
            .then(function (res) {
              shuoshuoImageCache = null;
              toast('已上传 ' + res.path);
              loadImages();
            })
            .catch(function (err) { toast('上传失败：' + err.message, true); });
        };
        reader.readAsDataURL(file);
      });
    }

    imagePasteHandler = function (e) {
      var items = (e.clipboardData || {}).items || [];
      var files = [];
      for (var i = 0; i < items.length; i++) {
        if (items[i].kind === 'file') files.push(items[i].getAsFile());
      }
      if (files.length) {
        e.preventDefault();
        uploadFiles(files);
      }
    };
    document.addEventListener('paste', imagePasteHandler);

    function rebuildSourceOptions() {
      var files = {};
      allImages.forEach(function (img) {
        (img.refs || []).forEach(function (ref) { files[ref.file] = true; });
      });
      var list = Object.keys(files).sort();

      sourceSelect.innerHTML = '';
      var allOpt = document.createElement('option');
      allOpt.value = '';
      allOpt.textContent = '全部引用来源';
      sourceSelect.appendChild(allOpt);

      list.forEach(function (file) {
        var opt = document.createElement('option');
        opt.value = file;
        opt.textContent = file;
        sourceSelect.appendChild(opt);
      });

      if (sourceFilter && list.indexOf(sourceFilter) === -1) sourceFilter = '';
      sourceSelect.value = sourceFilter;
    }

    function applyFilter() {
      var kw = keyword.trim().toLowerCase();
      var list = allImages.filter(function (img) {
        var refs = img.refs || [];
        if (statusFilter === 'used' && !refs.length) return false;
        if (statusFilter === 'unused' && refs.length) return false;
        if (sourceFilter && !refs.some(function (ref) { return ref.file === sourceFilter; })) return false;
        if (kw && img.path.toLowerCase().indexOf(kw) === -1) return false;
        return true;
      });

      count.textContent = '显示 ' + list.length + ' / ' + allImages.length + ' 张';
      grid.innerHTML = '';
      if (!list.length) {
        grid.appendChild(el('p', 'empty', '没有符合条件的图片。'));
        return;
      }
      list.forEach(function (image) {
        grid.appendChild(buildImageCard(image, loadImages));
      });
    }

    function loadImages() {
      grid.innerHTML = '<p class="empty">加载中…</p>';
      api('/api/images')
        .then(function (data) {
          allImages = data.images || [];
          shuoshuoImageCache = allImages;
          var totalBytes = allImages.reduce(function (s, img) { return s + (img.size || 0); }, 0);
          var unusedCount = allImages.filter(function (img) { return !img.refs || !img.refs.length; }).length;
          summarySub.textContent = allImages.length + ' 张 · ' + fmtSize(totalBytes)
            + (unusedCount ? ' · 未引用 ' + unusedCount + ' 张' : '');
          state.badges.images = unusedCount;
          updateNavBadges();
          rebuildSourceOptions();
          applyFilter();
        })
        .catch(function (err) {
          grid.innerHTML = '';
          grid.appendChild(el('p', 'empty', '加载失败：' + err.message));
        });
    }

    loadImages();
  }

  /* ---- 歌曲（紧凑行 + 按需展开编辑） ------------------------------------ */

  function renderLyrics() {
    app.innerHTML = '';
    var shell = makeShell(false);
    var items = (state.data.lyrics || []).slice();
    var expanded = {};

    var head = el('div', 'page-head');
    var headLeft = el('div', 'head-left');
    headLeft.appendChild(el('h2', null, '歌曲'));
    headLeft.appendChild(el('span', 'head-sub', '共 ' + items.length + ' 首'));
    head.appendChild(headLeft);

    var add = el('button', 'btn small', '+ 手动添加');
    add.type = 'button';
    add.addEventListener('click', function () {
      var id = String(Date.now());
      var song = {
        title: '新歌',
        artist: '',
        url: '',
        lrc: '/lrc/' + id + '.lrc',
        duration: 240,
        lines: [],
        added: todayString(),
        note: '',
        shuffle: true
      };
      items.unshift(song);
      expanded[0] = true;
      state.data.lyrics = items;
      paint();
      setDirty(true);
    });
    head.appendChild(add);
    shell.appendChild(head);

    var searchBar = el('div', 'song-search');
    var searchInput = el('input');
    searchInput.type = 'search';
    searchInput.placeholder = '搜歌名 / 歌手，或粘贴网易云链接 / 歌曲 id';
    var searchBtn = el('button', 'btn small primary', '搜索');
    searchBtn.type = 'button';
    searchBar.appendChild(searchInput);
    searchBar.appendChild(searchBtn);
    shell.appendChild(searchBar);

    var resultsBox = el('div', 'song-results');
    shell.appendChild(resultsBox);

    function formatDuration(sec) {
      sec = Number(sec) || 0;
      var m = Math.floor(sec / 60);
      var s = sec % 60;
      return m + ':' + String(s).padStart(2, '0');
    }

    function paintResults(results) {
      resultsBox.innerHTML = '';
      if (!results.length) {
        resultsBox.appendChild(el('p', 'empty', '没有找到，试试别的关键词。'));
        return;
      }
      results.forEach(function (result) {
        var row = el('div', 'song-result');
        var info = el('div', 'song-result-info');
        info.appendChild(el('strong', null, result.title));
        info.appendChild(el('span', 'song-result-meta',
          [result.artist, result.album, result.duration ? formatDuration(result.duration) : '']
            .filter(Boolean).join(' · ')));
        row.appendChild(info);

        var addBtn = el('button', 'btn small primary', '添加');
        addBtn.type = 'button';
        addBtn.addEventListener('click', function () { addSong(result, addBtn); });
        row.appendChild(addBtn);
        resultsBox.appendChild(row);
      });
    }

    function addSong(result, btn) {
      btn.disabled = true;
      btn.textContent = '添加中…';
      var tlrc = '';

      api('/api/netease/lyric?id=' + encodeURIComponent(result.id))
        .then(function (res) {
          if (!res.lyric) throw new Error('这首歌没有歌词，可以手动粘贴');
          var tasks = [
            api('/api/lrc/' + encodeURIComponent(result.id + '.lrc'), {
              method: 'PUT',
              body: { text: res.lyric }
            })
          ];
          if (res.tlyric) {
            tlrc = '/lrc/' + result.id + '.tlyric.lrc';
            tasks.push(api('/api/lrc/' + encodeURIComponent(result.id + '.tlyric.lrc'), {
              method: 'PUT',
              body: { text: res.tlyric }
            }));
          }
          return Promise.all(tasks);
        })
        .then(function () {
          items.unshift({
            title: result.title,
            artist: result.artist,
            url: 'https://music.163.com/#/song?id=' + result.id,
            lrc: '/lrc/' + result.id + '.lrc',
            tlrc: tlrc || undefined,
            duration: result.duration || 240,
            lines: [],
            added: todayString(),
            note: '',
            shuffle: true
          });
          state.data.lyrics = items;
          return saveData('lyrics', items);
        })
        .then(function () {
          resultsBox.innerHTML = '';
          searchInput.value = '';
          toast('已添加《' + result.title + '》');
        })
        .catch(function (err) {
          btn.disabled = false;
          btn.textContent = '添加';
          toast('添加失败：' + err.message, true);
        });
    }

    function doSearch() {
      var q = searchInput.value.trim();
      if (!q) return;
      searchBtn.disabled = true;
      searchBtn.textContent = '搜索中…';
      api('/api/netease/search?q=' + encodeURIComponent(q))
        .then(function (res) { paintResults(res.results || []); })
        .catch(function (err) { toast('搜索失败：' + err.message, true); })
        .then(function () {
          searchBtn.disabled = false;
          searchBtn.textContent = '搜索';
        });
    }

    searchBtn.addEventListener('click', doSearch);
    searchInput.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') doSearch();
    });

    var bootQuery = new URLSearchParams(window.location.search).get('q');
    if (bootQuery) {
      searchInput.value = bootQuery;
      doSearch();
    }

    var listBox = el('div', 'stack');
    shell.appendChild(listBox);

    function lrcName(song) {
      return String(song.lrc || '').split('/').pop();
    }

    function paint() {
      listBox.innerHTML = '';
      items.forEach(function (song, index) {
        var card = el('article', 'card song-card');
        var isOpen = !!expanded[index];

        /* 紧凑头部行 */
        var row = el('div', 'song-row');
        var main = el('div', 'song-row-main');
        var titleLine = el('div', 'song-row-title');
        var titleText = el('span', null, song.title || '未命名');
        var artistText = el('span', 'song-row-artist', song.artist || '');
        titleLine.appendChild(titleText);
        if (song.artist) titleLine.appendChild(artistText);
        if (song.tlrc) titleLine.appendChild(el('i', 'mini-tag pin', '双语'));
        if (song.shuffle === false) titleLine.appendChild(el('i', 'mini-tag draft', '不随机'));
        main.appendChild(titleLine);

        var metaLine = el('div', 'song-row-meta');
        var durText = el('span', null, song.duration ? formatDuration(song.duration) : '--:--');
        var dateText = el('span', null, song.added || '无日期');
        var noteFlag = el('span', null, song.note ? '有感想' : '');
        metaLine.appendChild(durText);
        metaLine.appendChild(dateText);
        if (song.note) metaLine.appendChild(noteFlag);
        main.appendChild(metaLine);
        row.appendChild(main);

        var rowActions = el('div', 'song-row-actions');
        var toggleBtn = el('button', 'btn small', isOpen ? '收起' : '编辑');
        toggleBtn.type = 'button';

        var del = el('button', 'btn danger small icon-btn');
        del.type = 'button';
        del.title = '从歌单移除（LRC 文件保留）';
        del.appendChild(iconEl('trash'));
        del.addEventListener('click', function () {
          uiConfirm('从歌单移除《' + (song.title || '未命名') + '》？（LRC 文件会保留）',
            { title: '移除歌曲', okText: '移除', danger: true }
          ).then(function (ok) {
            if (!ok) return;
            items.splice(index, 1);
            delete expanded[index];
            state.data.lyrics = items;
            paint();
            setDirty(true);
          });
        });
        rowActions.appendChild(toggleBtn);
        rowActions.appendChild(del);
        row.appendChild(rowActions);
        card.appendChild(row);

        /* 展开编辑区 */
        var detail = el('div', 'song-detail');
        detail.hidden = !isOpen;
        toggleBtn.addEventListener('click', function () {
          expanded[index] = detail.hidden;
          detail.hidden = !detail.hidden;
          toggleBtn.textContent = detail.hidden ? '编辑' : '收起';
          toggleBtn.classList.toggle('is-active', !detail.hidden);
        });
        if (isOpen) toggleBtn.classList.add('is-active');

        var top = el('div', 'card-head');
        var title = el('input');
        title.type = 'text';
        title.value = song.title || '';
        title.placeholder = '歌名';
        title.addEventListener('input', function () {
          song.title = title.value;
          titleText.textContent = title.value || '未命名';
          setDirty(true);
        });
        top.appendChild(title);

        var artist = el('input');
        artist.type = 'text';
        artist.value = song.artist || '';
        artist.placeholder = '歌手';
        artist.addEventListener('input', function () {
          song.artist = artist.value;
          artistText.textContent = artist.value;
          setDirty(true);
        });
        top.appendChild(artist);

        var durInput = el('input');
        durInput.type = 'text';
        durInput.value = song.duration === undefined ? '' : song.duration;
        durInput.placeholder = '时长（秒）';
        durInput.style.width = '110px';
        durInput.addEventListener('input', function () {
          song.duration = parseInt(durInput.value, 10) || 0;
          durText.textContent = song.duration ? formatDuration(song.duration) : '--:--';
          setDirty(true);
        });
        top.appendChild(durInput);
        detail.appendChild(top);

        var meta = el('div', 'song-meta');
        [['url', '网易云链接'], ['lrc', 'LRC 路径'], ['tlrc', '翻译 LRC 路径（可选）']].forEach(function (pair) {
          var input = el('input');
          input.type = 'text';
          input.value = song[pair[0]] === undefined ? '' : song[pair[0]];
          input.placeholder = pair[1];
          input.addEventListener('input', function () {
            if (pair[0] === 'tlrc' && !input.value.trim()) delete song.tlrc;
            else song[pair[0]] = input.value;
            setDirty(true);
          });
          meta.appendChild(input);
        });
        detail.appendChild(meta);

        var extra = el('div', 'song-extra');
        var addedInput = el('input');
        addedInput.type = 'date';
        addedInput.value = song.added || '';
        addedInput.title = '添加时间（显示在歌曲页面）';
        addedInput.addEventListener('change', function () {
          song.added = addedInput.value;
          dateText.textContent = addedInput.value || '无日期';
          setDirty(true);
        });
        extra.appendChild(addedInput);

        var shuffleWrap = el('label', 'check');
        var shuffleCb = document.createElement('input');
        shuffleCb.type = 'checkbox';
        shuffleCb.checked = song.shuffle !== false;
        shuffleCb.addEventListener('change', function () {
          song.shuffle = shuffleCb.checked;
          setDirty(true);
        });
        shuffleWrap.appendChild(shuffleCb);
        shuffleWrap.appendChild(document.createTextNode('参与随机播放'));
        extra.appendChild(shuffleWrap);

        var note = el('textarea', 'content');
        note.rows = 3;
        note.placeholder = '感想（支持 Markdown，会显示在 /songs/ 页面）';
        note.value = song.note || '';
        note.addEventListener('input', function () {
          song.note = note.value;
          setDirty(true);
        });
        extra.appendChild(note);
        detail.appendChild(extra);

        var lines = el('textarea', 'content');
        lines.rows = 2;
        lines.placeholder = '纯文本歌词（LRC 加载失败时兜底，每行一句）';
        lines.value = (song.lines || []).join('\n');
        lines.addEventListener('input', function () {
          song.lines = lines.value.split('\n').map(function (x) { return x.trim(); }).filter(Boolean);
          setDirty(true);
        });
        detail.appendChild(lines);

        var tools = el('div', 'card-tools');
        var lrcBtn = el('button', 'btn small', '编辑歌词');
        lrcBtn.type = 'button';
        tools.appendChild(lrcBtn);

        var tlrcBtn = el('button', 'btn small', '拉取翻译');
        tlrcBtn.type = 'button';
        tlrcBtn.title = '从网易云拉取翻译歌词，保存为 <id>.tlyric.lrc';
        tlrcBtn.addEventListener('click', function () {
          var file = lrcName(song);
          var id = String(file).replace(/\.lrc$/i, '');
          if (!id) return toast('先填 LRC 路径', true);

          tlrcBtn.disabled = true;
          tlrcBtn.textContent = '拉取中…';
          api('/api/netease/lyric?id=' + encodeURIComponent(id))
            .then(function (res) {
              if (!res.tlyric) throw new Error('这首歌没有翻译');
              return api('/api/lrc/' + encodeURIComponent(id + '.tlyric.lrc'), {
                method: 'PUT',
                body: { text: res.tlyric }
              }).then(function () {
                song.tlrc = '/lrc/' + id + '.tlyric.lrc';
              });
            })
            .then(function () { return saveData('lyrics', items); })
            .then(function () { toast('已拉取翻译'); })
            .catch(function (err) {
              tlrcBtn.disabled = false;
              tlrcBtn.textContent = '拉取翻译';
              toast('拉取失败：' + err.message, true);
            });
        });
        tools.appendChild(tlrcBtn);

        var lrcBox = el('div', 'lrc-editor');
        var lrcArea = el('textarea', 'content lrc-content');
        lrcArea.rows = 12;
        lrcArea.spellcheck = false;
        lrcArea.placeholder = '[00:48.20]在我的怀里 在你的眼里……';
        var saveLrc = el('button', 'btn small primary', '保存歌词');
        saveLrc.type = 'button';
        saveLrc.addEventListener('click', function () {
          var file = lrcName(song);
          if (!file) return toast('先填 LRC 路径', true);
          api('/api/lrc/' + encodeURIComponent(file), {
            method: 'PUT',
            body: { text: lrcArea.value }
          })
            .then(function () { toast('歌词已保存'); })
            .catch(function (err) { toast('保存失败：' + err.message, true); });
        });

        lrcBtn.addEventListener('click', function () {
          if (lrcBox.classList.contains('is-open')) {
            lrcBox.classList.remove('is-open');
            lrcBtn.classList.remove('is-active');
            return;
          }
          var file = lrcName(song);
          if (!file) return toast('先填 LRC 路径', true);
          api('/api/lrc/' + encodeURIComponent(file))
            .then(function (result) {
              lrcArea.value = result.text || '';
              lrcBox.classList.add('is-open');
              lrcBtn.classList.add('is-active');
            })
            .catch(function (err) { toast('读取失败：' + err.message, true); });
        });

        lrcBox.appendChild(lrcArea);
        lrcBox.appendChild(saveLrc);
        detail.appendChild(tools);
        detail.appendChild(lrcBox);
        card.appendChild(detail);

        listBox.appendChild(card);
      });
    }

    paint();
    state.saveHandler = function () { saveData('lyrics', items); };
  }

  /* ---- 友链（两行宽敞卡片 + 上下调序） ---------------------------------- */

  function renderLinks() {
    app.innerHTML = '';
    var shell = makeShell(false);
    var groups = (state.data.link || []).slice();

    var head = el('div', 'page-head');
    var headLeft = el('div', 'head-left');
    headLeft.appendChild(el('h2', null, '友链'));
    headLeft.appendChild(el('span', 'head-sub', groups.length + ' 个分组'));
    head.appendChild(headLeft);

    var addGroup = el('button', 'btn small', '+ 分组');
    addGroup.type = 'button';
    addGroup.addEventListener('click', function () {
      groups.push({ class_name: '新分组', class_desc: '', link_list: [] });
      state.data.link = groups;
      paint();
      setDirty(true);
    });
    head.appendChild(addGroup);
    shell.appendChild(head);

    var listBox = el('div', 'stack');
    shell.appendChild(listBox);

    function paint() {
      listBox.innerHTML = '';
      groups.forEach(function (group, gIndex) {
        var card = el('article', 'card');

        var top = el('div', 'card-head');
        var name = el('input');
        name.type = 'text';
        name.value = group.class_name || '';
        name.placeholder = '分组名';
        name.addEventListener('input', function () { group.class_name = name.value; setDirty(true); });
        top.appendChild(name);

        var desc = el('input');
        desc.type = 'text';
        desc.value = group.class_desc || '';
        desc.placeholder = '分组说明（可选）';
        desc.addEventListener('input', function () { group.class_desc = desc.value; setDirty(true); });
        top.appendChild(desc);

        var delGroup = el('button', 'btn danger small', '删除分组');
        delGroup.type = 'button';
        delGroup.addEventListener('click', function () {
          uiConfirm('删除分组「' + (group.class_name || '未命名') + '」和它下面的所有站点？',
            { title: '删除分组', okText: '删除', danger: true }
          ).then(function (ok) {
            if (!ok) return;
            groups.splice(gIndex, 1);
            state.data.link = groups;
            paint();
            setDirty(true);
          });
        });
        top.appendChild(delGroup);
        card.appendChild(top);

        var sites = el('div', 'sites');
        var list = group.link_list || [];
        list.forEach(function (site, sIndex) {
          var row = el('div', 'site-card');

          var avatarCol = el('div', 'site-avatar-col');
          var avatarInput = el('input');
          avatarInput.type = 'text';
          avatarInput.value = site.avatar || '';
          avatarInput.placeholder = '头像路径（/img/... 或 URL）';
          var preview = makeImagePreview(function () { return avatarInput.value; });
          avatarCol.appendChild(preview.el);
          row.appendChild(avatarCol);

          var fields = el('div', 'site-fields');
          var nameInput = el('input');
          nameInput.type = 'text';
          nameInput.value = site.name || '';
          nameInput.placeholder = '站点名';
          nameInput.addEventListener('input', function () { site.name = nameInput.value; setDirty(true); });
          fields.appendChild(nameInput);

          var linkInput = el('input');
          linkInput.type = 'text';
          linkInput.value = site.link || '';
          linkInput.placeholder = '链接（https://...）';
          linkInput.addEventListener('input', function () { site.link = linkInput.value; setDirty(true); });
          fields.appendChild(linkInput);

          var avatarRow = el('div', 'input-row');
          avatarInput.addEventListener('input', function () {
            site.avatar = avatarInput.value;
            preview.sync();
            setDirty(true);
          });
          avatarRow.appendChild(avatarInput);
          var localBtn = el('button', 'btn small', '本地化');
          localBtn.type = 'button';
          localBtn.title = '外部图片下载到 source/img/，改用本地路径';
          localBtn.addEventListener('click', function () {
            localizeImage(avatarInput, preview, localBtn);
          });
          avatarRow.appendChild(localBtn);
          fields.appendChild(avatarRow);

          var descrInput = el('input', 'site-descr');
          descrInput.type = 'text';
          descrInput.value = site.descr || '';
          descrInput.placeholder = '一句话描述';
          descrInput.addEventListener('input', function () { site.descr = descrInput.value; setDirty(true); });
          fields.appendChild(descrInput);
          row.appendChild(fields);

          var actions = el('div', 'site-actions');
          var upBtn = el('button', 'btn small icon-btn');
          upBtn.type = 'button';
          upBtn.title = '上移';
          upBtn.disabled = sIndex === 0;
          upBtn.appendChild(iconEl('up'));
          upBtn.addEventListener('click', function () {
            if (sIndex <= 0) return;
            var tmp = list[sIndex - 1];
            list[sIndex - 1] = list[sIndex];
            list[sIndex] = tmp;
            paint();
            setDirty(true);
          });
          actions.appendChild(upBtn);

          var downBtn = el('button', 'btn small icon-btn');
          downBtn.type = 'button';
          downBtn.title = '下移';
          downBtn.disabled = sIndex === list.length - 1;
          downBtn.appendChild(iconEl('down'));
          downBtn.addEventListener('click', function () {
            if (sIndex >= list.length - 1) return;
            var tmp = list[sIndex + 1];
            list[sIndex + 1] = list[sIndex];
            list[sIndex] = tmp;
            paint();
            setDirty(true);
          });
          actions.appendChild(downBtn);

          var delSite = el('button', 'btn danger small icon-btn');
          delSite.type = 'button';
          delSite.title = '删除这个站点';
          delSite.appendChild(iconEl('trash'));
          delSite.addEventListener('click', function () {
            list.splice(sIndex, 1);
            paint();
            setDirty(true);
          });
          actions.appendChild(delSite);
          row.appendChild(actions);

          sites.appendChild(row);
        });
        card.appendChild(sites);

        var addSite = el('button', 'btn small', '+ 站点');
        addSite.type = 'button';
        addSite.addEventListener('click', function () {
          group.link_list = group.link_list || [];
          group.link_list.push({ name: '', link: '', avatar: '/img/cloud.jpg', descr: '' });
          paint();
          setDirty(true);
        });
        card.appendChild(addSite);

        listBox.appendChild(card);
      });
    }

    paint();
    state.saveHandler = function () { saveData('link', groups); };
  }

  /* ---- 关于 / 公告 -------------------------------------------------------- */

  function renderAbout() {
    var about = state.data.about || { fm: {}, body: '' };
    app.innerHTML = '';
    var shell = makeShell(false);

    var head = el('div', 'page-head');
    var headLeft = el('div', 'head-left');
    headLeft.appendChild(el('h2', null, '关于'));
    var wordEl = el('span', 'head-sub', countWords(about.body) + ' 字');
    headLeft.appendChild(wordEl);
    head.appendChild(headLeft);
    shell.appendChild(head);

    var card = el('article', 'card');
    var area = el('textarea', 'content about');
    area.rows = 24;
    area.value = about.body || '';
    area.addEventListener('input', function () {
      wordEl.textContent = countWords(area.value) + ' 字';
      setDirty(true);
    });
    card.appendChild(area);
    shell.appendChild(card);

    state.saveHandler = function () {
      api('/api/about', {
        method: 'PUT',
        body: { fm: about.fm, body: area.value }
      }).then(function () {
        setDirty(false);
        return reload();
      }).then(function () { toast('已保存'); })
        .catch(function (err) { toast('保存失败：' + err.message, true); });
    };
  }

  function renderSite() {
    var site = state.data.site || {};
    app.innerHTML = '';
    var shell = makeShell(false);

    var head = el('div', 'page-head');
    head.appendChild(el('h2', null, '公告'));
    shell.appendChild(head);

    var card = el('article', 'card');
    var area = el('textarea', 'content');
    area.rows = 6;
    area.value = site.announcement || '';
    area.placeholder = '首页左栏公告栏文字，支持换行';
    area.addEventListener('input', function () { setDirty(true); });
    card.appendChild(area);
    shell.appendChild(card);

    state.saveHandler = function () {
      saveData('site', { announcement: area.value.trim() });
    };
  }

  function saveData(key, data) {
    api('/api/data/' + key, { method: 'PUT', body: { data: data } })
      .then(function () {
        setDirty(false);
        return reload();
      })
      .then(function () { toast('已保存'); })
      .catch(function (err) { toast('保存失败：' + err.message, true); });
  }

  /* ---- 字体维护 ---------------------------------------------------------- */

  function renderFonts() {
    app.innerHTML = '';
    var shell = makeShell(false);

    var head = el('div', 'page-head');
    head.appendChild(el('h2', null, '网页字体'));
    var actions = el('div', 'font-actions');
    var reloadBtn = el('button', 'btn small', '刷新状态');
    reloadBtn.type = 'button';
    var rebuildBtn = el('button', 'btn small primary', '重新生成子集');
    rebuildBtn.type = 'button';
    actions.appendChild(reloadBtn);
    actions.appendChild(rebuildBtn);
    head.appendChild(actions);
    shell.appendChild(head);

    var statsBox = el('div', 'font-stats');
    statsBox.textContent = '读取中…';
    shell.appendChild(statsBox);

    var cover = el('div', 'font-cover');
    shell.appendChild(cover);

    var tableBox = el('div', 'font-slices');
    shell.appendChild(tableBox);

    var output = el('pre', 'font-output', '');
    output.style.display = 'none';
    shell.appendChild(output);

    function showOutput(text) {
      output.textContent = text || '';
      output.style.display = text ? '' : 'none';
    }

    shell.appendChild(el('p', 'image-hint',
      '字体是 JetBrains Maple Mono 的子集分片：只含站点实际用到的字，加上 GB2312 一二级兜底。' +
      '文章里出现新的生僻字/符号后，点「重新生成子集」重跑一次（约 1~2 分钟）。'));

    function formatSize(bytes) {
      if (bytes >= 1024 * 1024) return (bytes / 1024 / 1024).toFixed(2) + ' MB';
      return Math.max(1, Math.round(bytes / 1024)) + ' KB';
    }

    function loadStatus() {
      api('/api/fonts/status')
        .then(function (data) {
          var slices = data.slices || [];
          state.badges.fonts = (data.chars && data.chars.missingCount) || 0;
          updateNavBadges();

          statsBox.innerHTML = '';
          [
            ['字体族', data.fontFamily],
            ['分片 / 体积', slices.length + ' 个 · ' + formatSize(data.totalSize)],
            ['站点字符', data.chars.total + '（汉字 ' + data.chars.cjk + '）'],
            ['CSS', data.css ? formatSize(data.css.size) + ' · ' + data.css.faces + ' 规则' : '缺失']
          ].forEach(function (pair) {
            var card = el('div', 'stat-card');
            card.appendChild(el('div', 'stat-label', pair[0]));
            card.appendChild(el('div', 'stat-value', String(pair[1])));
            statsBox.appendChild(card);
          });

          tableBox.innerHTML = '';
          if (!slices.length) {
            tableBox.appendChild(el('p', 'empty', 'source/fonts/JetBrainsMapleMono/ 里没有分片，先点「重新生成子集」。'));
          } else {
            var table = el('table', 'font-table');
            var thead = el('tr');
            ['字重', '分片', '大小', '修改时间'].forEach(function (label) {
              thead.appendChild(el('th', null, label));
            });
            table.appendChild(thead);
            slices.forEach(function (slice) {
              var tr = el('tr');
              tr.appendChild(el('td', null, slice.weight));
              tr.appendChild(el('td', null, slice.slice));
              tr.appendChild(el('td', null, formatSize(slice.size)));
              tr.appendChild(el('td', null, slice.mtime.slice(0, 16).replace('T', ' ')));
              table.appendChild(tr);
            });
            tableBox.appendChild(table);
          }

          cover.innerHTML = '';
          if (data.chars.missingCount) {
            cover.appendChild(el('p', 'font-warn',
              '有 ' + data.chars.missingCount + ' 个字符不在字体子集里（会回退到系统字体）：'));
            cover.appendChild(el('p', 'font-missing', data.chars.missing.join(' ')));
          } else {
            cover.appendChild(el('p', 'font-ok', '✓ 站点用到的字符全部被字体覆盖。'));
          }
        })
        .catch(function (err) {
          statsBox.textContent = '读取失败：' + err.message;
        });
    }

    reloadBtn.addEventListener('click', loadStatus);

    rebuildBtn.addEventListener('click', function () {
      uiConfirm(
        '重跑 tools/build-fonts.py，会重写 source/fonts/ 与 source/css/fonts.css（约 1~2 分钟）。',
        { title: '重新生成字体子集', okText: '开始生成' }
      ).then(function (ok) {
        if (!ok) return;
        var label = rebuildBtn.textContent;
        rebuildBtn.disabled = true;
        reloadBtn.disabled = true;
        rebuildBtn.textContent = '生成中…';
        showOutput('正在重建字体子集，请稍等…');
        api('/api/fonts/rebuild', { method: 'POST' })
          .then(function (result) {
            showOutput(result.output || '(无输出)');
            toast(result.ok
              ? '字体已重新生成（' + result.seconds + ' 秒），记得再点顶栏「生成站点」'
              : '生成失败，看下面的输出', !result.ok);
            loadStatus();
          })
          .catch(function (err) {
            showOutput('失败：' + err.message);
            toast('生成失败：' + err.message, true);
          })
          .then(function () {
            rebuildBtn.disabled = false;
            reloadBtn.disabled = false;
            rebuildBtn.textContent = label;
          });
      });
    });

    loadStatus();
  }

  /* ---- 视图切换 / 自动刷新 / 发布 --------------------------------------- */

  function render() {
    cleanupImageView();
    app.classList.toggle('is-posts-view', state.view === 'posts');
    updateNavBadges();
    if (state.view === 'posts') return renderPosts();
    if (state.view === 'shuoshuo') return renderShuoshuo();
    if (state.view === 'lyrics') return renderLyrics();
    if (state.view === 'images') return renderImages();
    if (state.view === 'link') return renderLinks();
    if (state.view === 'about') return renderAbout();
    if (state.view === 'site') return renderSite();
    if (state.view === 'fonts') return renderFonts();
  }

  var lastStateJSON = '';

  function reload() {
    return api('/api/state').then(function (data) {
      state.data = data;
      lastStateJSON = JSON.stringify(data);
      setDirty(false);
      render();
      refreshGit();
      refreshBadges();
    });
  }

  function refreshIfChanged() {
    refreshGit();
    if (state.dirty) return;
    api('/api/state').then(function (data) {
      var json = JSON.stringify(data);
      if (json === lastStateJSON) return;
      state.data = data;
      lastStateJSON = json;
      render();
    }).catch(function () {});
  }

  window.setInterval(refreshIfChanged, 3000);
  window.addEventListener('focus', refreshIfChanged);

  function todayString() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate());
  }

  function nowString() {
    var d = new Date();
    function p(n) { return String(n).padStart(2, '0'); }
    return d.getFullYear() + '-' + p(d.getMonth() + 1) + '-' + p(d.getDate()) +
      ' ' + p(d.getHours()) + ':' + p(d.getMinutes()) + ':' + p(d.getSeconds());
  }

  /* 修复：同时匹配 file 与 status，防止 _posts 与 _drafts 同名时拼错 URL */
  function currentPostUrl() {
    if (state.view !== 'posts' || !state.current) return '';
    var post = (state.data.posts || []).filter(function (p) {
      return p.file === state.current && (p.status === 'draft') === !!state.currentDraft;
    })[0];
    if (!post) return '';
    var m = String(post.fm.date || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (!m) return '';
    var name = post.file.replace(/\.md$/i, '');
    return 'http://localhost:4000/' + m[1] + '/' + m[2] + '/' + m[3] + '/' +
      encodeURIComponent(name) + '/';
  }

  document.getElementById('btn-refresh').addEventListener('click', function () {
    var proceed = state.dirty
      ? uiConfirm('有未保存的改动，重新读取会丢弃，继续？', { title: '重新读取', okText: '丢弃并刷新', danger: true })
      : Promise.resolve(true);
    proceed.then(function (ok) {
      if (!ok) return;
      setDirty(false);
      reload()
        .then(function () { toast('已重新读取'); })
        .catch(function (err) { toast('读取失败：' + err.message, true); });
    });
  });

  function openSitePreview() {
    api('/api/site-status')
      .then(function (status) {
        if (status.running) return status;
        toast('启动本地 hexo server…');
        return api('/api/site-start', { method: 'POST' });
      })
      .then(function (result) {
        if (result && result.ok === false) throw new Error(result.error || '启动失败');
        var target = currentPostUrl() || (result && result.url) || 'http://localhost:4000/';
        window.open(target, '_blank', 'noopener');
      })
      .catch(function (err) {
        toast('预览启动失败：' + err.message, true);
      });
  }

  document.getElementById('views').addEventListener('click', function (e) {
    var btn = e.target.closest('button[data-view]');
    if (!btn) return;
    var next = btn.dataset.view;
    if (next === state.view) return;
    var nav = this;
    confirmLeave().then(function (ok) {
      if (!ok) return;
      state.view = next;
      state.current = null;
      state.currentDraft = false;
      state.saveHandler = null;
      Array.prototype.forEach.call(nav.querySelectorAll('button'), function (b) {
        b.classList.toggle('is-active', b === btn);
      });
      syncViewUrl();
      setDirty(false);
      render();
    });
  });

  document.getElementById('btn-generate').addEventListener('click', function () {
    var btn = this;
    var label = btn.textContent;
    btn.disabled = true;
    btn.textContent = '生成中…';
    api('/api/generate', { method: 'POST' })
      .then(function (result) {
        toast(result.ok ? '生成完成' : '生成失败，看控制台输出', !result.ok);
        if (!result.ok) console.log(result.output);
      })
      .catch(function (err) { toast('生成失败：' + err.message, true); })
      .then(function () {
        btn.disabled = false;
        btn.textContent = label;
      });
  });

  document.getElementById('btn-local').addEventListener('click', function () {
    openSitePreview();
  });

  document.getElementById('btn-save').addEventListener('click', function () {
    if (!state.saveHandler) return toast('当前页面没有可保存的内容', true);
    state.saveHandler();
  });

  document.getElementById('btn-publish').addEventListener('click', function () {
    var btn = this;
    var files = (state.git && state.git.files) || [];
    var ahead = (state.git && state.git.ahead) || 0;
    var desc = '将执行 git add -A + commit + push，触发 GitHub Pages 与 Cloudflare 自动部署。';
    if (ahead && !files.length) desc = '当前有 ' + ahead + ' 个本地提交待推送（工作区干净），确认后将直接 push。';

    uiPrompt(desc, '更新博客内容', {
      title: '发布到线上',
      placeholder: '提交说明（留空用默认）',
      okText: '确认发布',
      files: files
    }).then(function (message) {
      if (message === null) return;
      btn.disabled = true;
      btn.textContent = '发布中…';
      api('/api/publish', { method: 'POST', body: { message: message } })
        .then(function (result) {
          if (result.pushed) toast('已推送，1~2 分钟后上线', false);
          else toast('没有需要提交的改动，已是最新', false);
          console.log(result.output);
          refreshGit();
        })
        .catch(function (err) {
          toast('发布失败：' + err.message, true);
          console.error('发布失败：', err);
          refreshGit();
        })
        .then(function () {
          btn.disabled = false;
          btn.textContent = '发布';
        });
    });
  });

  document.addEventListener('keydown', function (e) {
    if ((e.ctrlKey || e.metaKey) && e.key === 's') {
      e.preventDefault();
      var saveBtn = document.getElementById('btn-save');
      if (saveBtn) saveBtn.click();
      return;
    }

    if (e.key === 'Escape') {
      var wrap = document.querySelector('.body-wrap.is-fullscreen');
      if (!wrap) return;
      wrap.classList.remove('is-fullscreen');
      var bf = wrap.querySelector('.body-flex');
      if (bf) bf.classList.remove('is-split');
      var pv = wrap.querySelector('.preview');
      if (pv) pv.classList.remove('is-open');
      var body = wrap.querySelector('.body');
      if (body) body.classList.remove('is-half');
      var splitBtn = wrap.querySelector('.editor-bar-right .btn');
      if (splitBtn) {
        splitBtn.classList.remove('is-active');
        splitBtn.textContent = '分屏预览';
      }
    }
  });

  window.addEventListener('beforeunload', function (e) {
    if (!state.dirty) return;
    e.preventDefault();
    e.returnValue = '';
  });

  /* ---- 启动 -------------------------------------------------------------- */

  var bootLightbox = new URLSearchParams(window.location.search).get('lightbox');
  if (bootLightbox) openLightbox(bootLightbox);

  Array.prototype.forEach.call(document.querySelectorAll('#views button'), function (btn) {
    btn.classList.toggle('is-active', btn.dataset.view === state.view);
  });
  syncViewUrl();

  reload().catch(function (err) {
    app.innerHTML = '<p class="empty">加载失败：' + err.message + '</p>';
  });
})();
