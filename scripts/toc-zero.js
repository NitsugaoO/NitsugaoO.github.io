/* ============================================================================
 * 目录编号从 0 开始（仅一级从 0 开始：0. / 0.1. / 0.2. / 1. / 1.1.）
 * ----------------------------------------------------------------------------
 * Hexo 内置 toc helper 的 assignNumbers() 从 1 开始递增计数器，无法靠配置改。
 * 这里在 after_post_render 阶段直接改写渲染出来的文章 HTML 里的
 * `<span class="toc-number">N(.M)*\.</span>`（也可以直接改 #card-toc，
 * 但 Hexo 的 toc() 是基于 post.content 生成的，所以我们在站点脚本里用
 * after_render:html 过滤器把 #card-toc 里的 .toc-number 首段数字减 1，
 * 既覆盖所有文章页，又不改动 themes/butterfly/）。
 *
 * ⚠️ 改完这个文件必须重启 hexo server（scripts 只在进程启动时加载）。
 * ========================================================================= */

'use strict';

hexo.extend.filter.register('after_render:html', function (html) {
  if (!html || html.indexOf('toc-number') === -1) return html;

  return html.replace(/<span class="toc-number">(\d+)((?:\.\d+)*\.)<\/span>/g, function (match, first, rest) {
    var num = Number(first);
    if (!Number.isFinite(num) || num < 1) return match;
    return '<span class="toc-number">' + (num - 1) + rest + '</span>';
  });
});
