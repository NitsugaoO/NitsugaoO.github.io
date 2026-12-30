/* ============================================================================
 * 文章可见性（hidden）与前端轻量加密（password）
 * ----------------------------------------------------------------------------
 * 1. hidden: true
 *    - 文章页面照常生成，直接访问链接仍可打开
 *    - 从首页 / 归档 / 标签 / 分类 / 搜索索引（search.xml）以及上下篇翻页中排除
 *    - library.json 与 feed.json 由 scripts/library-data.js 同步过滤
 *    - 不会通过相关文章推荐泄漏（在 helper 里同样做一次过滤）
 *
 * 2. password: "xxx"（防君子不防小人，构建期 AES-256-GCM 加密正文）
 *    - after_post_render 阶段将正文密文化，清空 excerpt / more，不把明文写进 HTML
 *    - search.xml 排除加密文章，避免正文关键词被搜出
 *    - 可选 password_hint 字段作为提示语
 *    - 前端解密逻辑在 source/js/custom.js（initPostLock）
 *
 * ⚠️ 改完这个文件必须重启 hexo server（scripts 只在进程启动时加载）。
 * ========================================================================= */

'use strict';

const crypto = require('crypto');

const ITERATIONS = 100000;

function isHidden(post) {
  return !!(post && (post.hidden === true || post.hidden === 'true'));
}

function isHideHome(post) {
  return !!(post && (post.hide_home === true || post.hide_home === 'true'));
}

function getPassword(post) {
  if (!post || post.password === undefined || post.password === null) return '';
  return String(post.password).trim();
}

function escapeAttr(str) {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/"/g, '&quot;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function encryptContent(html, password) {
  const salt = crypto.randomBytes(16);
  const iv = crypto.randomBytes(12);
  const key = crypto.pbkdf2Sync(password, salt, ITERATIONS, 32, 'sha256');
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const encrypted = Buffer.concat([cipher.update(String(html || ''), 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  /* Web Crypto AES-GCM 期望密文末尾拼上 auth tag */
  const combined = Buffer.concat([encrypted, tag]);

  return Buffer.from(JSON.stringify({
    v: 1,
    iter: ITERATIONS,
    salt: salt.toString('base64'),
    iv: iv.toString('base64'),
    data: combined.toString('base64')
  }), 'utf8').toString('base64');
}

/* ---- 1. 加密正文（after_post_render） ----------------------------------- */
hexo.extend.filter.register('after_post_render', function (data) {
  if (!data || data.layout !== 'post') return data;
  const pwd = getPassword(data);
  if (!pwd) return data;

  /* 避免重复加密（比如多次执行 filter） */
  if (data.content && data.content.indexOf('data-post-lock="1"') !== -1) return data;

  const payload = encryptContent(data.content || '', pwd);
  const hint = data.password_hint ? String(data.password_hint).trim() : '';
  const hintHtml = hint
    ? '<p class="post-lock-hint"><i class="fas fa-lightbulb fa-fw"></i> 提示：' + escapeAttr(hint) + '</p>'
    : '';

  data.content =
    '<div class="post-lock" data-post-lock="1" data-payload="' + escapeAttr(payload) + '">' +
      '<div class="post-lock-icon"><i class="fas fa-lock"></i></div>' +
      '<h3 class="post-lock-title">这篇文章已加密</h3>' +
      '<p class="post-lock-desc">输入密码即可查看正文</p>' +
      hintHtml +
      '<form class="post-lock-form" autocomplete="off">' +
        '<input class="post-lock-input" type="password" placeholder="请输入密码" aria-label="文章密码" required>' +
        '<button class="post-lock-btn" type="submit">解锁</button>' +
      '</form>' +
      '<p class="post-lock-error" role="alert" hidden></p>' +
    '</div>';

  /* 清空摘要与截断，防止明文残留进 meta description / OG / 列表 */
  data.excerpt = '';
  data.more = '';
  return data;
}, 99);

/* ---- 2. 包装 generator：隐藏文章不进列表/索引，加密文章不进搜索 --------- */
function filterOutHidden(query) {
  if (!query || typeof query.filter !== 'function') return query;
  return query.filter(function (post) { return !isHidden(post); });
}

function filterOutHiddenForHome(query) {
  if (!query || typeof query.filter !== 'function') return query;
  return query.filter(function (post) { return !isHidden(post) && !isHideHome(post); });
}

function filterOutHiddenAndLocked(query) {
  if (!query || typeof query.filter !== 'function') return query;
  return query.filter(function (post) { return !isHidden(post) && !getPassword(post); });
}

function wrapGenerator(name, transformLocals) {
  const original = hexo.extend.generator.get(name);
  if (typeof original !== 'function') return;
  hexo.extend.generator.register(name, function (locals) {
    return Promise.resolve(original.call(this, transformLocals(locals)));
  });
}

/* 等所有插件和脚本注册完，在 generateBefore 阶段包一次（保证拿到原 generator） */
let wrapped = false;
hexo.on('generateBefore', function () {
  if (wrapped) return;
  wrapped = true;

  wrapGenerator('index', function (locals) {
    return Object.assign({}, locals, { posts: filterOutHiddenForHome(locals.posts) });
  });

  wrapGenerator('archive', function (locals) {
    return Object.assign({}, locals, { posts: filterOutHidden(locals.posts) });
  });

  ['tag', 'category'].forEach(function (name) {
    wrapGenerator(name, function (locals) {
      const next = Object.assign({}, locals, { posts: filterOutHidden(locals.posts) });
      if (locals.tags && typeof locals.tags.map === 'function') {
        next.tags = locals.tags.filter(function (tag) {
          return filterOutHidden(tag.posts).length > 0;
        });
      }
      if (locals.categories && typeof locals.categories.map === 'function') {
        next.categories = locals.categories.filter(function (cat) {
          return filterOutHidden(cat.posts).length > 0;
        });
      }
      return next;
    });
  });

  wrapGenerator('xml', function (locals) {
    return Object.assign({}, locals, { posts: filterOutHiddenAndLocked(locals.posts) });
  });

  /* post generator：origPost 返回 Promise<Array<route>>（Hexo 的 generator.get() 做了 promisify）。
     直接过滤传入 origPost 的 locals.posts，并在渲染前再补一次 hidden 自己的 route（无 prev/next）。
     这样不会破坏 Warehouse Document 的 getter/prototype。 */
  const origPost = hexo.extend.generator.get('post');
  if (typeof origPost === 'function') {
    hexo.extend.generator.register('post', function (locals) {
      const ctx = this;
      const visibleLocals = Object.assign({}, locals, { posts: filterOutHidden(locals.posts) });
      const hiddenPosts = locals.posts.filter(function (p) { return isHidden(p); });
      const hiddenLocals = Object.assign({}, locals, { posts: hiddenPosts });

      return Promise.all([
        origPost.call(ctx, visibleLocals),
        origPost.call(ctx, hiddenLocals)
      ]).then(function (pair) {
        const visRoutes = Array.isArray(pair[0]) ? pair[0] : [];
        const hidRoutes = Array.isArray(pair[1]) ? pair[1] : [];
        /* hidden 文章之间也不互相上下翻页 */
        hidRoutes.forEach(function (route) {
          if (route && route.data) {
            delete route.data.prev;
            delete route.data.next;
          }
        });
        return visRoutes.concat(hidRoutes);
      });
    });
  }

  /* 相关文章推荐：过滤掉 hidden 文章 */
  const origRelated = hexo.extend.helper.get('related_posts');
  if (typeof origRelated === 'function') {
    hexo.extend.helper.register('related_posts', function (currentPost) {
      const origTags = currentPost && currentPost.tags;
      if (!origTags || !origTags.length) return origRelated.apply(this, arguments);

      const safePost = Object.create(currentPost);
      const safeTags = origTags.toArray ? origTags.toArray() : Array.from(origTags);
      safePost.tags = safeTags.map(function (tag) {
        const filteredPosts = filterOutHidden(tag.posts);
        return {
          name: tag.name,
          slug: tag.slug,
          path: tag.path,
          posts: filteredPosts
        };
      });
      return origRelated.call(this, safePost);
    });
  }
});
