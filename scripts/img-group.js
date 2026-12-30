/* ============================================================================
 * 正文里的「连续图片行」→ 带缩略图的图片组（支持轻巧版自定义排版）
 * ----------------------------------------------------------------------------
 * 支持的 layout（可写在说说 YAML `layout:` 或文章自定义 `<div class="ph-grid" data-layout="...">`）：
 *   1. 预设列数：single / grid1 / grid2 / grid3 / grid4
 *   2. 轻巧版自定义 DSL（空格或逗号/分号分隔键值，顺序随意）：
 *        rows:1,2,3     每行张数（如 9 张图可写 rows:2,3,4）
 *        ratio:auto     auto（默认不裁切，按真实宽高比等高对齐）| 1 | 4/3 | 3/4 | 16/9 | 3/2
 *   3. 单图上下焦点：Markdown 图片 title 里写 `top` / `bottom` / `center`，如：
 *        ![](../images/a.jpg "top")
 *      或在 Markdown alt 后带 `[focus:top]`（自动清洗展示 alt）。
 *
 * 文章里想单独自定义某一组图片的排版，可直接写：
 *   <!-- layout: rows:1,2 ratio:auto -->
 *   ![](../images/a.jpg)
 *   ![](../images/b.jpg)
 *   ![](../images/c.jpg)
 *
 * 这样 VSCode 预览完全不受影响，Hexo 渲染时会自动按注释指令分组。
 *
 * ⚠️ 改完这个文件必须重启 hexo server（scripts 只在进程启动时加载）。
 * ========================================================================= */

'use strict';

const { thumbOf, classForCount, escapeAttr, toAbsolute, readImageSize } = require('./img-thumb.js');

/* 一整行只有一张 Markdown 图片：![](../images/x.jpg)、![说明](../images/x.jpg "top") */
const IMG_LINE = /^[ \t]*!\[([^\]]*)\]\(\s*([^\s)]+)(?:\s+["']([^"']*)["'])?\s*\)[ \t]*$/;

/* 可选的前置排版注释：<!-- layout: rows:2,3 ratio:3/4 --> */
const LAYOUT_COMMENT = /^[ \t]*<!--\s*layout:\s*([^>]+?)\s*-->[ \t]*$/i;

/* 不参与改写的区域（与 scripts/img-path.js 保持一致） */
const SKIP = /(```[\s\S]*?```|~~~[\s\S]*?~~~|\{%-?\s*raw\s*-?%\}[\s\S]*?\{%-?\s*endraw\s*-?%\}|`[^`\n]*`)/;

const PRESET_LAYOUTS = {
  single: 'ph-imgs--1',
  grid1: 'ph-imgs--1',
  grid2: 'ph-imgs--2',
  grid3: 'ph-imgs--3',
  grid4: 'ph-imgs--4'
};

const VALID_RATIOS = {
  auto: 'auto',
  '1': '1 / 1',
  '1:1': '1 / 1',
  '1/1': '1 / 1',
  '4:3': '4 / 3',
  '4/3': '4 / 3',
  '3:4': '3 / 4',
  '3/4': '3 / 4',
  '16:9': '16 / 9',
  '16/9': '16 / 9',
  '3:2': '3 / 2',
  '3/2': '3 / 2',
  '4:5': '4 / 5',
  '4/5': '4 / 5'
};

const VALID_FOCUS = {
  top: 'top',
  center: 'center',
  bottom: 'bottom',
  left: 'left',
  right: 'right'
};

function parseLayoutSpec(raw) {
  const spec = { preset: '', rows: null, ratio: '' };
  const text = String(raw || '').trim();
  if (!text) return spec;

  const lower = text.toLowerCase();
  if (PRESET_LAYOUTS[lower]) {
    spec.preset = PRESET_LAYOUTS[lower];
    return spec;
  }

  /* 解析 `rows:2,3 ratio:auto` 或纯 `2,3,4` 简写 */
  const tokens = text.split(/[\s;]+/).filter(Boolean);
  tokens.forEach(function (tok) {
    const m = /^([a-z]+)\s*[:=]\s*(.+)$/i.exec(tok);
    if (m) {
      const k = m[1].toLowerCase();
      const v = m[2].trim().toLowerCase();
      if (k === 'rows' || k === 'row') {
        const nums = v.split(',').map(function (n) { return parseInt(n, 10); }).filter(function (n) { return n > 0 && n <= 12; });
        if (nums.length) spec.rows = nums;
      } else if (k === 'ratio' && VALID_RATIOS[v]) {
        spec.ratio = VALID_RATIOS[v];
      } else if (k === 'preset' && PRESET_LAYOUTS[v]) {
        spec.preset = PRESET_LAYOUTS[v];
      }
    } else if (/^\d+(,\d+)+$/.test(tok)) {
      const nums = tok.split(',').map(function (n) { return parseInt(n, 10); }).filter(function (n) { return n > 0 && n <= 12; });
      if (nums.length) spec.rows = nums;
    } else if (VALID_RATIOS[tok.toLowerCase()]) {
      spec.ratio = VALID_RATIOS[tok.toLowerCase()];
    } else if (PRESET_LAYOUTS[tok.toLowerCase()]) {
      spec.preset = PRESET_LAYOUTS[tok.toLowerCase()];
    }
  });

  return spec;
}

function parseFocusAndAlt(rawAlt, rawTitle) {
  let alt = String(rawAlt || '');
  let focus = '';

  const titleLower = String(rawTitle || '').trim().toLowerCase();
  if (VALID_FOCUS[titleLower]) focus = VALID_FOCUS[titleLower];

  const altMatch = /\s*\[focus:\s*(top|center|bottom|left|right)\s*\]\s*/i.exec(alt);
  if (altMatch) {
    if (!focus) focus = altMatch[1].toLowerCase();
    alt = alt.replace(altMatch[0], ' ').trim();
  }

  return { alt: alt, focus: focus };
}

function renderAnchor(img, opts) {
  const caption = img.alt ? ' data-caption="' + escapeAttr(img.alt) + '"' : '';
  const alt = img.alt ? ' alt="' + escapeAttr(img.alt) + '"' : '';
  const styles = [];
  if (img.focus) styles.push('object-position:' + img.focus);
  if (opts && opts.ratio && opts.ratio !== 'auto') {
    styles.push('aspect-ratio:' + opts.ratio);
  }
  /* 给 img-group 直接输出的 <img> 补 width/height 及 --img-w/--img-ar，
     让单图组在 loading="lazy" 未解码前就能精确占住真实高度，避免刷新漂移 */
  const dim = img.size;
  if (dim && dim.w && dim.h) {
    styles.push('--img-w:' + dim.w + 'px');
    styles.push('--img-ar:' + (dim.w / dim.h).toFixed(6));
  }
  const styleAttr = styles.length ? ' style="' + styles.join(';') + '"' : '';
  let linkStyle = '';
  if (opts && opts.justified) {
    const ar = (dim && dim.w && dim.h) ? (dim.w / dim.h) : 1;
    linkStyle = ' style="flex:' + ar.toFixed(4) + ' 1 0%;aspect-ratio:' + ar.toFixed(4) + '"';
  }
  const dimAttr = (dim && dim.w && dim.h) ? (' width="' + dim.w + '" height="' + dim.h + '"') : '';
  return '<a href="' + img.abs + '" data-fancybox="gallery"' + caption + linkStyle + '>'
    + '<img loading="lazy" decoding="async" src="' + (img.thumb || img.abs) + '"' + alt + dimAttr + styleAttr + '>'
    + '</a>';
}

function imageGroup(images, layoutRaw) {
  const spec = parseLayoutSpec(layoutRaw);
  const useCustomRows = spec.rows && spec.rows.length > 0;
  const useAutoRatio = spec.ratio === 'auto';

  /* 如果指定了 rows（如 rows:1,2,3）或 ratio，走 .ph-rows 自由行容器 */
  if (useCustomRows || spec.ratio) {
    let counts;
    if (useCustomRows) {
      counts = spec.rows.slice();
    } else if (images.length === 1) {
      counts = [1];
    } else if (images.length === 2) {
      counts = [2];
    } else if (images.length === 3) {
      counts = [3];
    } else if (images.length === 4) {
      counts = [2, 2];
    } else {
      counts = [];
      let remain = images.length;
      while (remain > 0) {
        const take = remain === 4 ? 2 : Math.min(3, remain);
        counts.push(take);
        remain -= take;
      }
    }

    const rowHtml = [];
    let cursor = 0;
    counts.forEach(function (cnt) {
      if (cursor >= images.length) return;
      const slice = images.slice(cursor, cursor + cnt);
      cursor += cnt;
      rowHtml.push(buildRow(slice));
    });
    /* 超出 rows 总数的剩余图片按每行 3 张补在最后 */
    while (cursor < images.length) {
      const remain = images.length - cursor;
      const take = remain === 4 ? 2 : Math.min(3, remain);
      rowHtml.push(buildRow(images.slice(cursor, cursor + take)));
      cursor += take;
    }

    function buildRow(slice) {
      if (useAutoRatio && slice.length > 1) {
        const anchors = slice.map(function (img) {
          return renderAnchor(img, { justified: true });
        }).join('\n');
        return '<div class="ph-row ph-row--auto">\n' + anchors + '\n</div>';
      }
      if (slice.length === 1 && (!spec.ratio || useAutoRatio)) {
        return '<div class="ph-row ph-row--1">\n' + renderAnchor(slice[0], {}) + '\n</div>';
      }
      const anchors = slice.map(function (img) {
        return renderAnchor(img, { ratio: spec.ratio && !useAutoRatio ? spec.ratio : '' });
      }).join('\n');
      return '<div class="ph-row" style="grid-template-columns:repeat(' + slice.length + ',minmax(0,1fr))">\n' + anchors + '\n</div>';
    }

    return '<div class="ph-imgs ph-rows' + (useAutoRatio ? ' ph-rows--auto' : '') + '">\n' + rowHtml.join('\n') + '\n</div>';
  }

  /* 默认路径：预设 preset 或按张数自动分档 */
  const cls = spec.preset || classForCount(images.length);
  const inner = images.map(function (img) {
    return renderAnchor(img, {});
  }).join('\n');

  return '<div class="ph-imgs ' + cls + '">\n' + inner + '\n</div>';
}

/* 把一段普通 Markdown 里连续的纯图片行换成图片组 HTML 块。
   HTML block 的结束条件是空行，所以 div 前后各留一个空行。 */
function groupImageLines(content, defaultLayout) {
  const lines = String(content || '').split('\n');
  const out = [];

  let pending = [];
  let pendingLayout = '';

  function flush() {
    if (!pending.length) {
      pendingLayout = '';
      return;
    }
    if (out.length && out[out.length - 1].trim() !== '') out.push('');
    out.push(imageGroup(pending, pendingLayout || defaultLayout));
    out.push('');
    pending = [];
    pendingLayout = '';
  }

  lines.forEach(function (line) {
    const lm = LAYOUT_COMMENT.exec(line);
    if (lm) {
      flush();
      pendingLayout = lm[1].trim();
      return;
    }
    const m = IMG_LINE.exec(line);
    if (m) {
      const abs = toAbsolute(m[2]);
      if (abs) {
        const meta = parseFocusAndAlt(m[1], m[3]);
        pending.push({
          alt: meta.alt,
          focus: meta.focus,
          abs: abs,
          thumb: thumbOf(abs),
          size: readImageSize(abs)
        });
        return;
      }
    }
    flush();
    out.push(line);
  });
  flush();

  return out.join('\n');
}

/* 跳过代码块等区域：split 带捕获组，偶数下标是普通正文 */
function groupSections(content, layout) {
  const parts = String(content || '').split(SKIP);
  for (let i = 0; i < parts.length; i += 2) {
    if (parts[i].indexOf('![') !== -1) parts[i] = groupImageLines(parts[i], layout);
  }
  return parts.join('');
}

if (typeof hexo !== 'undefined' && hexo.extend) {
  /* 优先级 10：跟在 scripts/img-path.js（9）后面，路径已经归一化过一遍 */
  hexo.extend.filter.register('before_post_render', function (data) {
    if (!data || typeof data.content !== 'string') return data;
    if (data.content.indexOf('![') === -1) return data;
    data.content = groupSections(data.content, data.layout);
    return data;
  }, 10);
}

module.exports = { groupImageLines, groupSections, parseLayoutSpec, readImageSize };
