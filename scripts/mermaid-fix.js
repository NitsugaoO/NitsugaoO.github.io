/* ============================================================================
 * Mermaid 渲染兼容修复
 * ----------------------------------------------------------------------------
 * 解决两个实际踩到的坑：
 *   1. 写 ```mermaid 代码块时，Hexo 的 backtick_code_block（默认优先级 10）
 *      会把 ```mermaid 当成未知语言高亮成 <figure class="highlight plaintext">，
 *      Butterfly 的 code_write 找的是 pre > code.mermaid，根本匹配不到。
 *      这里在 before_post_render 优先级 5 先拦截 ```mermaid（跳过外层更长围栏
 *      和 HTML 注释），直接转成 Butterfly 的 .mermaid-wrap 结构并用
 *      <hexoPostRenderCodeBlock> 包起来，防止 markdown-it 二次处理。
 *   2. 写 {% mermaid %} 且嵌在 {% hideToggle %} / {% hideBlock %} 等会再跑
 *      一遍 markdown-it 的标签里时，原版 mermaid.js 用了
 *        <div class="mermaid-wrap"><pre ...>\n    ${escapeHTML(content)}\n  </pre></div>
 *      其中的空行 + 4 空格缩进会被外层 markdown-it 当成缩进代码块再套一层
 *      <pre><code>...</code></pre> 并把 &gt;/&quot; 双重转义。
 *      这里覆盖 {% mermaid %} 标签，把源码放到单行/无缩进 <pre class="mermaid-src">
 *      中，并在外层不留会触发缩进代码块的空行结构；同时去掉会破坏 markdown-it
 *      HTML 块结束判断的空行。
 *
 * ⚠️ 改完这个文件必须重启 hexo server：scripts/ 只在进程启动时加载一次。
 * ========================================================================= */

'use strict';

const { escapeHTML } = require('hexo-util');

function escapeSwigTag(str) {
  return String(str).replace(/\{/g, '&#123;').replace(/\}/g, '&#125;');
}

function buildMermaidHtml(rawCode, configStr) {
  const cfg = configStr || '{}';
  /* 把换行编码为 &#10;，让整个 .mermaid-wrap 保持单行 HTML：
     1. 嵌在 {% hideToggle %} / {% hideBlock %} 里过 markdown-it 时，
        不会被空行打断 HTML 块，也不会触发 4 空格缩进代码块双重转义；
     2. 浏览器解析后 pre.textContent 会原样还原出真正的换行，不引入多余字符。 */
  const cleaned = String(rawCode || '')
    .replace(/\r\n/g, '\n')
    .replace(/^\n+|\n+$/g, '');
  const encoded = escapeHTML(cleaned).replace(/\n/g, '&#10;');
  return '<div class="mermaid-wrap"><pre class="mermaid-src" data-config="' +
    escapeHTML(cfg) + '" hidden>' + encoded + '</pre></div>';
}

/* 1. 拦截 ```mermaid / ~~~mermaid 代码块（优先级 5，早于 Hexo 默认 10） */
const rMermaidFence = /^([ \t]*)(`{3,}|~{3,})[ \t]*mermaid(?:[ \t]+([^\r\n]*))?[ \t]*\r?\n([\s\S]*?)\r?\n[ \t]*\2[ \t]*(?=\r?\n|$)/gm;

hexo.extend.filter.register('before_post_render', function (data) {
  if (!data || typeof data.content !== 'string') return data;
  if (data.content.indexOf('mermaid') === -1) return data;

  const content = data.content;
  /* 避开被更长围栏包裹的示例代码（如文档里用 ```` 包裹 ```mermaid 示例） */
  const lines = content.split('\n');
  const out = [];
  let inOuterFence = false;
  let outerMarkerChar = '';
  let outerMarkerLen = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/\r$/, '');

    if (inOuterFence) {
      out.push(line);
      const closeRe = new RegExp('^[ \\t]*' + outerMarkerChar + '{' + outerMarkerLen + ',}[ \\t]*$');
      if (closeRe.test(trimmed)) {
        inOuterFence = false;
      }
      continue;
    }

    const openMatch = /^([ \t]*)(`{3,}|~{3,})[ \t]*([^\r\n]*)$/.exec(trimmed);
    if (openMatch) {
      const indent = openMatch[1];
      const fence = openMatch[2];
      const info = openMatch[3].trim();
      const ch = fence[0];
      const len = fence.length;

      if (/^mermaid(?:\s|$)/i.test(info)) {
        /* 找闭合围栏 */
        const closeRe = new RegExp('^[ \\t]*' + ch + '{' + len + ',}[ \\t]*$');
        let endIdx = -1;
        for (let j = i + 1; j < lines.length; j++) {
          if (closeRe.test(lines[j].replace(/\r$/, ''))) {
            endIdx = j;
            break;
          }
        }
        if (endIdx !== -1) {
          const code = lines.slice(i + 1, endIdx).join('\n');
          const cfg = info.slice('mermaid'.length).trim() || '{}';
          const html = buildMermaidHtml(code, cfg);
          out.push(indent + '<hexoPostRenderCodeBlock>' + escapeSwigTag(html) + '</hexoPostRenderCodeBlock>');
          i = endIdx;
          continue;
        }
      }

      /* 非 mermaid 围栏：进入外层围栏保护，不拦截里面嵌套的 ```mermaid 示例 */
      inOuterFence = true;
      outerMarkerChar = ch;
      outerMarkerLen = len;
      out.push(line);
      continue;
    }

    out.push(line);
  }

  data.content = out.join('\n');
  return data;
}, 5);

/* 2. 覆盖 Butterfly 原版 {% mermaid %} 标签，修复嵌套在 hideToggle/hideBlock 内时的双重转义 */
let registered = false;
hexo.on('generateBefore', function () {
  if (registered) return;
  registered = true;
  hexo.extend.tag.register('mermaid', function (args, content) {
    const config = (args && args[0]) || '{}';
    return buildMermaidHtml(content, config);
  }, { ends: true });
});
