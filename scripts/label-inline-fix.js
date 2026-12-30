/* ============================================================================
 * 行首 label 标签 Markdown 解析修复
 * ----------------------------------------------------------------------------
 * 问题：Hexo 渲染文章时，会先把 {% label text color %} 替换成 HTML 注释
 *       占位符 <!--swig\uFFFCN-->，再把正文交给 markdown-it。
 *       按 CommonMark 规范，以 <!-- 开头的段落会被识别成「HTML 块（Type 2）」，
 *       导致整段被原样透传，后面的 [链接](url)、**加粗**、`行内代码`、公式
 *       全部失效，且没有外层 <p>。
 *
 * 解法：在 before_post_render 阶段（跳过围栏代码块和 {% raw %}），提前把
 *       {% label text color %} 转成行内标签 <mark class="hl-label color">text</mark>。
 *       <mark> 属于行内 HTML，markdown-it 会正常把它包进 <p> 并解析同段其余
 *       Markdown 语法。
 *
 * ⚠️ 改完这个文件必须重启 hexo server：scripts/ 只在进程启动时加载一次。
 * ========================================================================= */

'use strict';

function escapeHtmlText(str) {
  return String(str)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function escapeHtmlAttr(str) {
  return escapeHtmlText(str).replace(/"/g, '&quot;');
}

function replaceLabelTagsInLine(line) {
  if (line.indexOf('{%') === -1 || line.indexOf('label') === -1) return line;
  return line.replace(/\{%[ \t]*label[ \t]+([^%]+?)[ \t]*%\}/g, function (match, rawArgs) {
    /* 简单跳过行内反引号包裹的示例：交给外层按需处理，见调用方 */
    const tokens = rawArgs.trim().split(/\s+/).filter(Boolean);
    if (!tokens.length) return match;
    const text = tokens[0];
    const cls = tokens[1] || 'default';
    return '<mark class="hl-label ' + escapeHtmlAttr(cls) + '">' + escapeHtmlText(text) + '</mark>';
  });
}

function replaceOutsideInlineCode(line) {
  if (line.indexOf('{%') === -1 || line.indexOf('label') === -1) return line;
  let out = '';
  let i = 0;
  while (i < line.length) {
    if (line[i] === '`') {
      let tickLen = 1;
      while (line[i + tickLen] === '`') tickLen++;
      const delim = '`'.repeat(tickLen);
      const closeIdx = line.indexOf(delim, i + tickLen);
      if (closeIdx !== -1) {
        out += line.slice(i, closeIdx + tickLen);
        i = closeIdx + tickLen;
        continue;
      }
      out += line.slice(i, i + tickLen);
      i += tickLen;
      continue;
    }
    const nextTick = line.indexOf('`', i);
    const chunk = nextTick === -1 ? line.slice(i) : line.slice(i, nextTick);
    out += replaceLabelTagsInLine(chunk);
    i = nextTick === -1 ? line.length : nextTick;
  }
  return out;
}

hexo.extend.filter.register('before_post_render', function (data) {
  if (!data || typeof data.content !== 'string') return data;
  if (data.content.indexOf('label') === -1 || data.content.indexOf('{%') === -1) return data;

  const lines = data.content.split('\n');
  const out = [];
  let inFence = false;
  let fenceChar = '';
  let fenceLen = 0;
  let inRaw = false;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.replace(/\r$/, '');

    if (inFence) {
      out.push(line);
      const closeRe = new RegExp('^[ \\t]*' + fenceChar + '{' + fenceLen + ',}[ \\t]*$');
      if (closeRe.test(trimmed)) inFence = false;
      continue;
    }

    if (inRaw) {
      out.push(line);
      if (/\{%[ \t]*endraw[ \t]*%\}/.test(trimmed)) inRaw = false;
      continue;
    }

    const fenceMatch = /^([ \t]*)(`{3,}|~{3,})/.exec(trimmed);
    if (fenceMatch) {
      inFence = true;
      fenceChar = fenceMatch[2][0];
      fenceLen = fenceMatch[2].length;
      out.push(line);
      continue;
    }

    if (/\{%[ \t]*raw[ \t]*%\}/.test(trimmed) && !/\{%[ \t]*endraw[ \t]*%\}/.test(trimmed)) {
      inRaw = true;
      out.push(line);
      continue;
    }

    out.push(replaceOutsideInlineCode(line));
  }

  data.content = out.join('\n');
  return data;
}, 6);
