/* ============================================================================
 * AnkiCards · 卡片富文本、挖空、媒体与 KaTeX 渲染器
 * ========================================================================= */

(function (global) {
  'use strict';

  var ALLOWED_TAGS = new Set([
    'div', 'span', 'p', 'br', 'hr',
    'b', 'strong', 'i', 'em', 'u', 's', 'del', 'ins', 'mark', 'sub', 'sup', 'small',
    'code', 'pre', 'kbd', 'blockquote',
    'ul', 'ol', 'li', 'dl', 'dt', 'dd',
    'table', 'thead', 'tbody', 'tfoot', 'tr', 'th', 'td',
    'h1', 'h2', 'h3', 'h4', 'h5', 'h6',
    'a', 'img', 'audio', 'video', 'source',
    'button', 'details', 'summary', 'font',
    'ruby', 'rt', 'rp', 'figure', 'figcaption', 'center'
  ]);

  var STRIP_CONTENT_TAGS = new Set(['script', 'style', 'iframe', 'object', 'embed', 'svg', 'math', 'noscript', 'template']);

  var SAFE_ATTRS = new Set([
    'id', 'class', 'title', 'alt', 'colspan', 'rowspan', 'align', 'valign',
    'controls', 'loop', 'muted', 'preload', 'playsinline', 'start', 'type',
    'hidden', 'open', 'data-flag', 'data-hint-btn', 'data-hint-label'
  ]);

  var blobUrlPool = [];
  var blobCache = new Map();
  var blankAnswerStore = new Map();
  var blankSeq = 1;
  var activeAudio = null;
  var activeAudioBtn = null;
  var katexLoader = null;

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function revokeMediaUrls() {
    stopAudio();
    blobUrlPool.forEach(function (u) {
      try { URL.revokeObjectURL(u); } catch (e) {}
    });
    blobUrlPool = [];
    blobCache.clear();
    blankAnswerStore.clear();
  }

  function stopAudio() {
    if (activeAudio) {
      try { activeAudio.pause(); } catch (e) {}
      activeAudio = null;
    }
    if (activeAudioBtn) {
      activeAudioBtn.classList.remove('playing');
      activeAudioBtn.textContent = '▶ ' + (activeAudioBtn.dataset.label || '播放音频');
      activeAudioBtn = null;
    }
  }

  function sanitizeUrl(url) {
    var u = String(url || '').trim();
    if (!u) return '';
    if (/^(javascript|vbscript):/i.test(u)) return '';
    if (/^data:text\/html/i.test(u)) return '';
    if (/^data:(image|audio|video)\//i.test(u)) return u;
    if (/^blob:/i.test(u)) return u;
    if (/^https?:\/\//i.test(u)) return u;
    if (/^[\/.]/.test(u)) return u;
    return u;
  }

  function isExternalOrDataUrl(u) {
    return /^(https?:|data:|blob:|\/)/i.test(String(u || '').trim());
  }

  function resolveStaticMediaPath(deckMeta, name) {
    var clean = String(name || '').replace(/^\.\//, '').replace(/^\/+/, '');
    if (deckMeta && deckMeta.mediaBase) {
      var base = String(deckMeta.mediaBase).replace(/\/+$/, '');
      return base + '/' + encodeURIComponent(clean).replace(/%2F/g, '/');
    }
    return '';
  }

  function getMediaUrl(deckMeta, rawName) {
    var name = String(rawName || '').trim();
    if (!name) return Promise.resolve('');
    if (isExternalOrDataUrl(name)) return Promise.resolve(name);

    var cacheKey = (deckMeta && deckMeta.id ? deckMeta.id : '_') + ':' + name;
    if (blobCache.has(cacheKey)) return Promise.resolve(blobCache.get(cacheKey));

    if (deckMeta && deckMeta.memoryMedia) {
      var mem = deckMeta.memoryMedia[name] || deckMeta.memoryMedia[name.toLowerCase()];
      if (!mem) {
        try {
          var dec = decodeURIComponent(name);
          mem = deckMeta.memoryMedia[dec] || deckMeta.memoryMedia[dec.toLowerCase()];
        } catch (e) {}
      }
      if (mem) {
        var mBlob = mem.blob instanceof Blob ? mem.blob : new Blob([mem.data], { type: mem.mime || 'application/octet-stream' });
        var mUrl = URL.createObjectURL(mBlob);
        blobUrlPool.push(mUrl);
        blobCache.set(cacheKey, mUrl);
        return Promise.resolve(mUrl);
      }
    }

    if (deckMeta && deckMeta.source === 'local' && global.AnkiDB) {
      return global.AnkiDB.idbGetMediaBlob(deckMeta.id, name).then(function (blob) {
        if (!blob) return '';
        var url = URL.createObjectURL(blob);
        blobUrlPool.push(url);
        blobCache.set(cacheKey, url);
        return url;
      });
    }

    return Promise.resolve(resolveStaticMediaPath(deckMeta, name));
  }

  function playSound(deckMeta, name, btn) {
    if (activeAudioBtn === btn && activeAudio && !activeAudio.paused) {
      stopAudio();
      return;
    }
    stopAudio();
    getMediaUrl(deckMeta, name).then(function (url) {
      if (!url) {
        btn.textContent = '⚠ 找不到音频';
        return;
      }
      var audio = new Audio(url);
      activeAudio = audio;
      activeAudioBtn = btn;
      btn.classList.add('playing');
      btn.textContent = '⏸ 播放中…';
      audio.onended = stopAudio;
      audio.onerror = function () {
        btn.classList.remove('playing');
        btn.textContent = '⚠ 无法播放';
        activeAudio = null;
        activeAudioBtn = null;
      };
      audio.play().catch(function () {
        btn.classList.remove('playing');
        btn.textContent = '▶ ' + (btn.dataset.label || name);
      });
    });
  }

  /* ---------- 按需加载 KaTeX ---------- */
  function ensureKatex() {
    if (global.katex && global.renderMathInElement) return Promise.resolve(true);
    if (katexLoader) return katexLoader;

    katexLoader = new Promise(function (resolve) {
      if (!document.getElementById('katex-css')) {
        var link = document.createElement('link');
        link.id = 'katex-css';
        link.rel = 'stylesheet';
        link.href = 'vendor/katex/katex.min.css';
        document.head.appendChild(link);
      }

      function loadScript(src) {
        return new Promise(function (res, rej) {
          var s = document.createElement('script');
          s.src = src;
          s.onload = res;
          s.onerror = rej;
          document.head.appendChild(s);
        });
      }

      loadScript('vendor/katex/katex.min.js')
        .then(function () { return loadScript('vendor/katex/auto-render.min.js'); })
        .then(function () { resolve(true); })
        .catch(function () { resolve(false); });
    });
    return katexLoader;
  }

  function hasLatex(text) {
    var s = String(text || '');
    return /\$\$[\s\S]+?\$\$|\$[^$\n]+\$|\\\([\s\S]+?\\\)|\\\[[\s\S]+?\\\]|\[latex\]|\[\/latex\]|\[\$\]|\[\$\$\]/i.test(s);
  }

  function normalizeAnkiLatexTags(html) {
    return String(html || '')
      .replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, '$$$$ $1 $$$$')
      .replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, '$$$$ $1 $$$$')
      .replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, '$$$1$$');
  }

  function renderMathIn(el) {
    if (!el || !hasLatex(el.textContent || el.innerHTML)) return;
    ensureKatex().then(function (ok) {
      if (!ok || !global.renderMathInElement || !el.isConnected) return;
      try {
        global.renderMathInElement(el, {
          delimiters: [
            { left: '$$', right: '$$', display: true },
            { left: '\\[', right: '\\]', display: true },
            { left: '$', right: '$', display: false },
            { left: '\\(', right: '\\)', display: false }
          ],
          ignoredClasses: ['blank'],
          throwOnError: false,
          strict: false
        });
      } catch (e) {}
    });
  }

  function mapColorToEverforestClass(rawColor) {
    var s = String(rawColor || '').trim().toLowerCase();
    if (!s) return '';
    if (/^(red|crimson|firebrick|darkred|indianred|tomato|coral)$/.test(s)) return 'ef-c-red';
    if (/^(blue|dodgerblue|royalblue|navy|deepskyblue|steelblue|darkblue)$/.test(s)) return 'ef-c-blue';
    if (/^(green|darkgreen|forestgreen|limegreen|seagreen)$/.test(s)) return 'ef-c-green';
    if (/^(teal|cyan|aqua|darkcyan)$/.test(s)) return 'ef-c-aqua';
    if (/^(yellow|gold|goldenrod|amber)$/.test(s)) return 'ef-c-yellow';
    if (/^(orange|darkorange|orangered)$/.test(s)) return 'ef-c-orange';
    if (/^(purple|violet|magenta|pink|orchid|plum)$/.test(s)) return 'ef-c-purple';
    var m = s.match(/^#([0-9a-f]{3}|[0-9a-f]{6})$/);
    if (!m) return '';
    var hex = m[1];
    if (hex.length === 3) hex = hex[0] + hex[0] + hex[1] + hex[1] + hex[2] + hex[2];
    var r = parseInt(hex.slice(0, 2), 16);
    var g = parseInt(hex.slice(2, 4), 16);
    var b = parseInt(hex.slice(4, 6), 16);
    var max = Math.max(r, g, b), min = Math.min(r, g, b);
    if (max - min < 28) return ''; // 黑白灰直接跟随主题正文色 --fg
    if (r >= g && r >= b) {
      if (b > g + 35) return 'ef-c-purple';
      if (g > 150) return 'ef-c-yellow';
      if (g > 90) return 'ef-c-orange';
      return 'ef-c-red';
    }
    if (g >= r && g >= b) {
      return b > r + 40 ? 'ef-c-aqua' : 'ef-c-green';
    }
    return r > g + 40 ? 'ef-c-purple' : 'ef-c-blue';
  }

  /* ---------- 安全 HTML 清洗 ---------- */
  function sanitizeHtml(rawHtml) {
    var tpl = document.createElement('template');
    tpl.innerHTML = normalizeAnkiLatexTags(rawHtml);

    function walk(parent) {
      var children = Array.prototype.slice.call(parent.childNodes);
      for (var i = 0; i < children.length; i++) {
        var node = children[i];
        if (node.nodeType === 8) {
          parent.removeChild(node);
          continue;
        }
        if (node.nodeType !== 1) continue;

        var tag = node.tagName.toLowerCase();
        if (STRIP_CONTENT_TAGS.has(tag)) {
          parent.removeChild(node);
          continue;
        }
        if (!ALLOWED_TAGS.has(tag)) {
          walk(node);
          while (node.firstChild) parent.insertBefore(node.firstChild, node);
          parent.removeChild(node);
          continue;
        }

        var rawStyle = node.getAttribute('style') || '';
        var wasHiddenBox = /display\s*:\s*none/i.test(rawStyle) && node.classList.contains('hint-box');

        var attrs = Array.prototype.slice.call(node.attributes);
        for (var j = 0; j < attrs.length; j++) {
          var an = attrs[j].name.toLowerCase();
          var av = attrs[j].value;
          if (an.indexOf('on') === 0 || an === 'style' || an === 'bgcolor') {
            node.removeAttribute(attrs[j].name);
            continue;
          }
          if (an === 'color' && tag === 'font') {
            var efCls = mapColorToEverforestClass(av);
            if (efCls) node.classList.add(efCls);
            node.removeAttribute(attrs[j].name);
            continue;
          }
          if (an === 'href' && tag === 'a') {
            var safeHref = sanitizeUrl(av);
            if (!safeHref) node.removeAttribute(attrs[j].name);
            else {
              node.setAttribute('href', safeHref);
              node.setAttribute('target', '_blank');
              node.setAttribute('rel', 'noopener noreferrer');
            }
            continue;
          }
          if (an === 'src' && (tag === 'img' || tag === 'audio' || tag === 'video' || tag === 'source')) {
            var cleanSrc = String(av || '').trim();
            if (/^(javascript|vbscript):/i.test(cleanSrc) || /^data:text\//i.test(cleanSrc)) {
              node.removeAttribute(attrs[j].name);
            } else if (!isExternalOrDataUrl(cleanSrc)) {
              node.setAttribute('data-anki-src', cleanSrc);
              node.removeAttribute('src');
            }
            continue;
          }
          if (!SAFE_ATTRS.has(an)) {
            node.removeAttribute(attrs[j].name);
          }
        }

        if (wasHiddenBox) {
          node.setAttribute('hidden', '');
        }
        if (tag === 'button') {
          node.setAttribute('type', 'button');
          if (node.classList.contains('hint-btn')) {
            node.setAttribute('data-hint-btn', '');
          }
        }
        if (node.classList.contains('flag-badge') && node.hasAttribute('data-flag')) {
          var fVal = (node.getAttribute('data-flag') || '').trim();
          node.classList.remove('flag-red', 'flag-blue', 'flag-extra');
          if (fVal === '红' || fVal === '红旗') node.classList.add('flag-red');
          else if (fVal === '蓝' || fVal === '蓝旗') node.classList.add('flag-blue');
          else if (fVal) node.classList.add('flag-extra');
        }
        if (tag === 'audio' || tag === 'video') {
          node.setAttribute('controls', '');
        }
        walk(node);
      }
    }

    walk(tpl.content);
    return tpl.innerHTML;
  }

  function extractSounds(raw) {
    var sounds = [];
    var prefix = '__AC_SND_' + Math.random().toString(36).slice(2, 7) + '_';
    var text = String(raw || '').replace(/\[sound:([^\]]+)\]/gi, function (_, fname) {
      var clean = String(fname || '').trim();
      var idx = sounds.length;
      sounds.push(clean);
      return prefix + idx + '__';
    });
    return { text: text, sounds: sounds, prefix: prefix };
  }

  function applySoundPlaceholders(html, prefix, sounds) {
    if (!sounds || !sounds.length) return html;
    var re = new RegExp(prefix + '(\\d+)__', 'g');
    return String(html || '').replace(re, function (_, idxStr) {
      var clean = sounds[Number(idxStr)] || '';
      return '<button type="button" class="anki-audio-btn" data-sound="' + esc(clean) + '" data-label="' + esc(clean) + '">▶ ' + esc(clean) + '</button>';
    });
  }

  function renderTextFormat(text, showKeys) {
    return String(text || '').split('\n').map(function (line) {
      var segs = line.split(/(\[\[[^\]]*\]\])/g);
      var html = '';
      for (var i = 0; i < segs.length; i++) {
        var s = segs[i];
        if (!s) continue;
        if (s.indexOf('[[') === 0 && s.slice(-2) === ']]') {
          var t = s.slice(2, -2);
          if (showKeys) {
            html += '<b class="key">' + esc(t) + '</b>';
          } else {
            var bid = 'b' + (blankSeq++);
            blankAnswerStore.set(bid, { html: esc(t), isRich: false });
            html += '<button type="button" class="blank" data-bid="' + bid + '">…</button>';
          }
        } else {
          html += esc(s);
        }
      }
      return '<div class="line">' + html + '</div>';
    }).join('');
  }

  function extractClozes(raw) {
    var tokens = [];
    var markerPrefix = '__AC_CLOZE_' + Math.random().toString(36).slice(2, 7) + '_';
    var s = String(raw || '');
    var out = '';
    var i = 0;

    // 括号配对扫描 {{cN::...}}，避免内含 LaTeX 公式（如 \frac{1}{\sqrt{2}}）提前闭合
    while (i < s.length) {
      if (s[i] === '{' && s[i + 1] === '{') {
        var headMatch = s.slice(i).match(/^\{\{c(\d+)::/i);
        if (headMatch) {
          var num = Number(headMatch[1]);
          var startBody = i + headMatch[0].length;
          var depth = 2;
          var j = startBody;
          while (j < s.length && depth > 0) {
            if (s[j] === '{') depth++;
            else if (s[j] === '}') depth--;
            j++;
          }
          if (depth === 0 && s[j - 1] === '}' && s[j - 2] === '}') {
            var body = s.slice(startBody, j - 2);
            var parts = body.split('::');
            var ans = parts[0] || '';
            var hint = parts.slice(1).join('::') || '';
            var idx = tokens.length;
            tokens.push({ num: num, ans: ans, hint: hint });
            out += markerPrefix + idx + '__';
            i = j;
            continue;
          }
        }
      }
      out += s[i++];
    }

    out = out.replace(/\[\[([^\]]*)\]\]/g, function (_, ans) {
      var idx = tokens.length;
      tokens.push({ num: 0, ans: ans, hint: '' });
      return markerPrefix + idx + '__';
    });

    return { text: out, tokens: tokens, markerPrefix: markerPrefix };
  }

  function applyClozePlaceholders(sanitizedHtml, markerPrefix, tokens, targetCloze, revealAll) {
    if (!tokens.length) return sanitizedHtml;
    var re = new RegExp(markerPrefix + '(\\d+)__', 'g');
    return sanitizedHtml.replace(re, function (_, idxStr) {
      var tok = tokens[Number(idxStr)];
      if (!tok) return '';
      var snd = extractSounds(tok.ans);
      var safeAnsHtml = applySoundPlaceholders(sanitizeHtml(snd.text), snd.prefix, snd.sounds);
      var hintPlain = tok.hint.replace(/<[^>]+>/g, '').trim();
      var isTarget = !targetCloze || tok.num === 0 || tok.num === targetCloze;

      if (!isTarget) {
        return '<span class="cloze-ctx">' + safeAnsHtml + '</span>';
      }
      if (revealAll) {
        return '<b class="key">' + safeAnsHtml + '</b>';
      }
      var bid = 'b' + (blankSeq++);
      blankAnswerStore.set(bid, { html: safeAnsHtml, isRich: true });
      var label = hintPlain ? '[' + hintPlain + ']' : '…';
      return '<button type="button" class="blank" data-bid="' + bid + '">' + esc(label) + '</button>';
    });
  }

  function resolveDomMedia(container, deckMeta) {
    if (!container) return;
    var imgs = container.querySelectorAll('[data-anki-src]');
    imgs.forEach(function (el) {
      var src = el.getAttribute('data-anki-src');
      getMediaUrl(deckMeta, src).then(function (url) {
        if (url && el.isConnected) {
          el.setAttribute('src', url);
          el.removeAttribute('data-anki-src');
        }
      });
    });

    var sounds = container.querySelectorAll('.anki-audio-btn[data-sound]');
    sounds.forEach(function (btn) {
      if (btn.dataset.bound) return;
      btn.dataset.bound = '1';
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        playSound(deckMeta, btn.getAttribute('data-sound'), btn);
      });
    });

    var hintBtns = container.querySelectorAll('[data-hint-btn], .hint-btn, .anki-hint-btn');
    hintBtns.forEach(function (btn) {
      if (btn.dataset.boundHint) return;
      btn.dataset.boundHint = '1';
      if (!btn.dataset.origLabel) btn.dataset.origLabel = btn.textContent.trim();
      btn.addEventListener('click', function (ev) {
        ev.stopPropagation();
        var wrap = btn.closest('.hint-wrap, .anki-hint-wrap') || btn.parentElement;
        var box = wrap ? wrap.querySelector('.hint-box, .anki-hint-box') : null;
        if (!box) return;
        var willShow = box.hasAttribute('hidden');
        if (willShow) {
          box.removeAttribute('hidden');
          btn.textContent = btn.dataset.origLabel.indexOf('例句') >= 0 ? '🙈 收起例句提示' : '🙈 收起提示';
        } else {
          box.setAttribute('hidden', '');
          btn.textContent = btn.dataset.origLabel;
        }
      });
    });
  }

  function revealBlankButton(btn, container, deckMeta) {
    if (!btn) return false;
    var bid = btn.getAttribute('data-bid');
    var info = bid ? blankAnswerStore.get(bid) : null;
    var span = document.createElement('b');
    span.className = 'key';
    if (info) {
      span.innerHTML = info.html;
      blankAnswerStore.delete(bid);
    } else {
      span.textContent = btn.getAttribute('data-t') || '';
    }
    btn.replaceWith(span);
    resolveDomMedia(span, deckMeta);
    renderMathIn(container || span);
    return true;
  }

  function hasActiveCloze(raw, targetCloze) {
    var s = String(raw || '');
    if (/\[\[[^\]]+\]\]/.test(s)) return true;
    var m;
    var re = /\{\{c(\d+)::[\s\S]+?\}\}/gi;
    while ((m = re.exec(s)) !== null) {
      if (!targetCloze || Number(m[1]) === Number(targetCloze)) return true;
    }
    return false;
  }

  function renderFieldInto(el, raw, opts) {
    opts = opts || {};
    var fmt = opts.fmt || 'text';
    var showKeys = !!opts.showKeys;
    var targetCloze = Number(opts.cloze) || 0;
    var deckMeta = opts.deckMeta || null;

    el.innerHTML = '';
    if (!raw) return;

    if (fmt === 'text' && !/\[sound:|<[a-z]/i.test(raw) && !/\{\{c\d+::/i.test(raw)) {
      el.classList.remove('rich');
      el.innerHTML = renderTextFormat(raw, showKeys);
      renderMathIn(el);
      return;
    }

    el.classList.add('rich');
    var ex = extractClozes(raw);
    var snd = extractSounds(ex.text);
    var html = snd.text;
    if (!/<[a-z][\s\S]*>/i.test(html)) {
      html = html.replace(/\n/g, '<br>');
    }
    var safe = sanitizeHtml(html);
    safe = applySoundPlaceholders(safe, snd.prefix, snd.sounds);
    var finalHtml = applyClozePlaceholders(safe, ex.markerPrefix, ex.tokens, targetCloze, showKeys);
    el.innerHTML = finalHtml;
    resolveDomMedia(el, deckMeta);
    renderMathIn(el);
  }

  global.AnkiRender = {
    esc: esc,
    revokeMediaUrls: revokeMediaUrls,
    stopAudio: stopAudio,
    hasActiveCloze: hasActiveCloze,
    revealBlankButton: revealBlankButton,
    renderFieldInto: renderFieldInto,
    sanitizeHtml: sanitizeHtml
  };
})(window);
