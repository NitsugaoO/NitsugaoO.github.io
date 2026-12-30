/* ============================================================================
 * 行内隐藏（hideInline）增强：
 *   1. 支持渲染内容里的 Markdown 与 LaTeX（如 $n$ / **加粗** / `代码`）
 *      Butterfly 原版 hideInline 直接拼原始字符串，既不走 markdown 也不走 KaTeX；
 *      这里复用 Hexo 当前配置的 markdown 引擎（已挂载 @renbaoshuo/markdown-it-katex），
 *      去掉外层 <p>...</p> 后填进 <span class="hide-content">。
 *   2. 避免行内隐藏内容出现在右侧目录 #card-toc 里
 *      Hexo 生成目录时会把 heading 里的 .hide-inline 按钮文字与隐藏内容一起抓进
 *      <span class="toc-text">；在 after_render:html 阶段从目录文本中剔除隐藏块。
 *
 * ⚠️ 改完这个文件必须重启 hexo server（scripts 只在进程启动时加载）。
 * ========================================================================= */

'use strict';

function parseArgs(args) {
  return args.join(' ').split(',').map(function (s) { return s.trim(); });
}

function generateStyle(bg, color) {
  var style = 'style="';
  if (bg) style += 'background-color: ' + bg + ';';
  if (color) style += 'color: ' + color;
  style += '"';
  return style;
}

function renderInlineMarkdown(raw) {
  if (!raw) return '';
  var rendered = hexo.render.renderSync({ text: String(raw), engine: 'markdown' });
  /* 单段内容去掉 markdown-it 包的 <p>...</p>，保持行内 span 结构合法 */
  return rendered.trim().replace(/^<p>([\s\S]*)<\/p>$/, '$1');
}

function hideInlineEnhanced(args) {
  var parts = parseArgs(args);
  var content = parts[0] || '';
  var display = parts[1] || 'Click';
  var bg = parts[2] || false;
  var color = parts[3] || false;
  var style = generateStyle(bg, color);
  var html = renderInlineMarkdown(content);
  return '<span class="hide-inline"><button type="button" class="hide-button" ' +
    style + '>' + display + '</button><span class="hide-content">' + html + '</span></span>';
}

/* 等所有插件和主题脚本加载完毕，在 generateBefore 覆盖主题的 hideInline */
let registered = false;
hexo.on('generateBefore', function () {
  if (registered) return;
  registered = true;
  hexo.extend.tag.register('hideInline', hideInlineEnhanced);
});

/* 从文章标题生成的目录文本中移除 hideInline 的按钮文案与隐藏内容 */
hexo.extend.filter.register('after_render:html', function (html) {
  if (!html || html.indexOf('toc-text') === -1 || html.indexOf('hide-inline') === -1) {
    return html;
  }

  /* 收集文章里出现过的 hide-inline 纯文本签名（display + content） */
  var articleMatch = html.match(/<article[^>]*id="article-container"[^>]*>([\s\S]*?)<\/article>/);
  if (!articleMatch) return html;

  var headings = articleMatch[1].match(/<h[1-6]\b[^>]*>[\s\S]*?<\/h[1-6]>/gi);
  if (!headings || !headings.length) return html;

  function stripTags(s) {
    return String(s || '').replace(/<[^>]+>/g, '');
  }

  var replacements = [];
  headings.forEach(function (h) {
    if (h.indexOf('hide-inline') === -1) return;
    var cleanHeading = stripTags(h.replace(/<span class="hide-inline">[\s\S]*?<\/span><\/span>/g, '')).replace(/\s+/g, ' ').trim();
    var fullHeading = stripTags(h).replace(/\s+/g, ' ').trim();
    if (fullHeading && cleanHeading !== fullHeading) {
      replacements.push({ from: fullHeading, to: cleanHeading });
    }
  });

  if (!replacements.length) return html;

  return html.replace(/(<div[^>]*id="card-toc"[\s\S]*?<\/div>\s*<\/div>)/, function (tocBlock) {
    return tocBlock.replace(/(<span class="toc-text">)([\s\S]*?)(<\/span>)/g, function (m, pre, text, post) {
      var trimmed = text.replace(/\s+/g, ' ').trim();
      for (var i = 0; i < replacements.length; i++) {
        if (trimmed === replacements[i].from) {
          return pre + replacements[i].to + post;
        }
      }
      return m;
    });
  });
});
