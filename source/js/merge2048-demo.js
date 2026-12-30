/**
 * T4 类 2048 频次数组 s[] 合并演示
 * 挂载点：<div data-merge2048-demo></div>
 *
 * 展示“合并两个 x 得到一个 x+1”在频次数组 s[] 上等价于二进制进位：
 *   carry = s[i] / 2
 *   s[i + 1] += carry
 *   (实际合并后第 i 格剩余 s[i] % 2 个；原文代码只关心往上进位，
 *    因为找最大非零下标时低位不影响高位，所以省略了 s[i] %= 2)
 */
(function () {
  'use strict';

  var MAX_COUNT = 30;
  var MAX_VAL = 12;
  var MAX_STACK_SHOW = 6;

  var CODE_LINES = [
    'for (int i = 1; i < a_max + 20; i++) {',
    '    s[i + 1] += s[i] / 2;  // 若同步留余，则 s[i] %= 2',
    '}',
    'for (ans = a_max + 20; s[ans] == 0; ans--) {;}'
  ];

  var PRESETS = [
    { value: '1 1 2 3 3', label: '样例：1 1 2 3 3' },
    { value: '1 1 1 1 1 1 1 1', label: '连锁进位：8 个 1' },
    { value: '3 1 3 1 2 1 1', label: '乱序：3 1 3 1 2 1 1' },
    { value: '2 2 2 5 5', label: '断点：2 2 2 5 5' }
  ];

  function htmlEl(tag, cls, text, parent) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    if (parent) parent.appendChild(el);
    return el;
  }

  // 计算不变量：总能量 sum(s[i] * 2^(i-1))
  function totalWeight(arr, maxIdx) {
    var sum = 0;
    for (var i = 1; i <= maxIdx; i++) {
      sum += (arr[i] || 0) * Math.pow(2, i - 1);
    }
    return sum;
  }

  function buildSteps(nums) {
    var aMax = 1;
    var sumW = 0;
    for (var k = 0; k < nums.length; k++) {
      if (nums[k] > aMax) aMax = nums[k];
      sumW += Math.pow(2, nums[k] - 1);
    }
    // 精确算出最高可能到达的下标，再多留 1 格给演示看末尾 0
    var maxReach = 1;
    var tmp = sumW;
    while (tmp > 1) {
      tmp = Math.floor(tmp / 2);
      maxReach++;
    }
    var displayMax = Math.max(aMax, maxReach) + 1;

    var s = new Array(displayMax + 2).fill(0);
    for (var m = 0; m < nums.length; m++) s[nums[m]]++;

    var steps = [];
    var totalMerges = 0;

    function push(data) {
      steps.push({
        s: s.slice(0, displayMax + 1),
        displayMax: displayMax,
        aMax: aMax,
        weight: totalWeight(s, displayMax),
        totalMerges: totalMerges,
        kind: data.kind,
        i: data.i != null ? data.i : null,
        carry: data.carry || 0,
        rem: data.rem || 0,
        ans: data.ans != null ? data.ans : null,
        lines: data.lines || [],
        note: data.note || ''
      });
    }

    push({
      kind: 'init',
      lines: [0],
      note: '统计每个数在 a[] 里出现的次数，得到初始频次数组 s[]。此时总权重 W = Σ s[i]·2^(i-1) = ' + sumW + '（每次合并都保持 W 不变）。'
    });

    var lastIdx = Math.max(aMax, maxReach);
    for (var i = 1; i <= lastIdx; i++) {
      var cnt = s[i];
      var carry = Math.floor(cnt / 2);
      var rem = cnt % 2;

      if (carry > 0) {
        push({
          kind: 'preview',
          i: i,
          carry: carry,
          rem: rem,
          lines: [0, 1],
          note: '扫到 s[' + i + '] = ' + cnt + '：可以凑出 ' + carry + ' 对（' + (carry * 2) + ' 个 ' + i + '），准备合并成 ' + carry + ' 个 ' + (i + 1) + (rem ? '，原地留 1 个 ' + i + '。' : '，原地清空为 0。')
        });

        s[i] = rem;
        s[i + 1] += carry;
        totalMerges += carry;

        push({
          kind: 'apply',
          i: i,
          carry: carry,
          rem: rem,
          lines: [1],
          note: '合并完成！s[' + (i + 1) + '] 增加 ' + carry + '（变为 ' + s[i + 1] + '），s[' + i + '] 剩 ' + rem + '。总权重 W 依然是 ' + totalWeight(s, displayMax) + '！'
        });
      } else {
        push({
          kind: 'skip',
          i: i,
          carry: 0,
          rem: rem,
          lines: [0, 1],
          note: cnt === 0
            ? '扫到 s[' + i + '] = 0：没有 ' + i + '，s[' + i + '] / 2 = 0，直接跳过。'
            : '扫到 s[' + i + '] = 1：不够凑一对，s[' + i + '] / 2 = 0，原地保留 1 个 ' + i + '。'
        });
      }
    }

    var ans = displayMax;
    while (ans > 0 && s[ans] === 0) ans--;

    push({
      kind: 'done',
      ans: ans,
      lines: [3],
      note: '全部合并完毕！从右往左找第一个 s[i] ≠ 0 的位置，得到最大数字 ans = ' + ans + '。（注：题解代码省略了 s[i] %= 2，因为只找最右边的非零位，低位残余不影响答案。）'
    });

    return steps;
  }

  function initWidget(root) {
    if (root.getAttribute('data-m2-ready') === '1') return;
    root.setAttribute('data-m2-ready', '1');
    root.classList.add('m2-widget');

    var state = {
      input: '1 1 2 3 3',
      steps: [],
      idx: 0,
      playing: false,
      timer: null,
      speed: 780
    };

    // ---- 顶栏 ----
    var header = htmlEl('div', 'm2-header', null, root);
    var title = htmlEl('div', 'm2-title', null, header);
    title.appendChild(document.createTextNode('T4 合并操作在 '));
    htmlEl('code', null, 's[]', title);
    title.appendChild(document.createTextNode(' 上的演示 · 等价于二进制进位'));

    // ---- 输入栏 ----
    var inputBar = htmlEl('div', 'm2-input-bar', null, root);
    var inputEl = htmlEl('input', 'm2-input', null, inputBar);
    inputEl.type = 'text';
    inputEl.value = state.input;
    inputEl.placeholder = '空格分隔正整数（1~' + MAX_VAL + '）';
    inputEl.setAttribute('aria-label', '输入空格分隔的正整数序列');

    var applyBtn = htmlEl('button', 'm2-btn is-primary', '应用', inputBar);
    applyBtn.type = 'button';

    var presetsWrap = htmlEl('div', 'm2-presets', null, inputBar);
    htmlEl('span', 'm2-presets-label', '样例：', presetsWrap);
    PRESETS.forEach(function (p) {
      var b = htmlEl('button', 'm2-btn', p.label, presetsWrap);
      b.type = 'button';
      b.addEventListener('click', function () {
        inputEl.value = p.value;
        loadInput(p.value);
      });
    });

    // ---- 播放控制 ----
    var controls = htmlEl('div', 'm2-controls', null, root);
    var ctrlLeft = htmlEl('div', 'm2-ctrl-group', null, controls);
    var prevBtn = htmlEl('button', 'm2-btn', '← 上一步', ctrlLeft);
    var playBtn = htmlEl('button', 'm2-btn is-primary', '▶ 播放', ctrlLeft);
    var nextBtn = htmlEl('button', 'm2-btn', '下一步 →', ctrlLeft);
    var resetBtn = htmlEl('button', 'm2-btn', '重置', ctrlLeft);
    [prevBtn, playBtn, nextBtn, resetBtn].forEach(function (b) { b.type = 'button'; });

    var ctrlRight = htmlEl('div', 'm2-ctrl-group', null, controls);
    var speedSeg = htmlEl('div', 'm2-seg', null, ctrlRight);
    var speedBtns = [
      { label: '慢', ms: 1200 },
      { label: '中', ms: 780 },
      { label: '快', ms: 340 }
    ].map(function (sp) {
      var b = htmlEl('button', 'm2-btn' + (sp.ms === state.speed ? ' is-active' : ''), sp.label, speedSeg);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.speed = sp.ms;
        speedBtns.forEach(function (x) { x.el.classList.toggle('is-active', x.ms === state.speed); });
        if (state.playing) {
          stopPlay();
          startPlay();
        }
      });
      return { ms: sp.ms, el: b };
    });
    var progressEl = htmlEl('span', 'm2-progress', '', ctrlRight);

    // ---- 统计条 ----
    var stats = htmlEl('div', 'm2-stats', null, root);
    var statIdx = htmlEl('span', 'm2-stat is-info', null, stats);
    var statMerge = htmlEl('span', 'm2-stat is-warn', null, stats);
    var statWeight = htmlEl('span', 'm2-stat is-accent', null, stats);
    var statAns = htmlEl('span', 'm2-stat is-yellow', null, stats);

    // ---- s[] 舞台 ----
    var stage = htmlEl('div', 'm2-stage', null, root);
    htmlEl('div', 'm2-row-label', '每个位置上方是实际方块（最多叠放 ' + MAX_STACK_SHOW + ' 个），中间方块是 s[i]，底部标注它代表的权值 2^(i-1)：', stage);
    var colsWrap = htmlEl('div', 'm2-cols', null, stage);

    var noteEl = htmlEl('div', 'm2-note', '', root);

    // ---- 代码高亮 ----
    var codeWrap = htmlEl('pre', 'm2-code', null, root);
    var codeLineEls = CODE_LINES.map(function (line) {
      return htmlEl('span', 'm2-code-line', line, codeWrap);
    });

    // ---- 底部图例 ----
    var footer = htmlEl('div', 'm2-footer', null, root);
    var legend = htmlEl('div', 'm2-legend', null, footer);
    function addLegend(cls, text) {
      var item = htmlEl('span', 'm2-legend-item', null, legend);
      htmlEl('span', 'm2-swatch ' + cls, null, item);
      item.appendChild(document.createTextNode(text));
    }
    addLegend('m2-swatch--pair', '待合并的 2k 个');
    addLegend('m2-swatch--new', '进位新增的 k 个');
    addLegend('m2-swatch--keep', '余下 1 个 / 扫描中');
    addLegend('m2-swatch--ans', '最大数字 ans');
    htmlEl('div', null, '支持 1~' + MAX_COUNT + ' 个数字，值域 1~' + MAX_VAL, footer);

    function stopPlay() {
      if (state.timer) {
        clearInterval(state.timer);
        state.timer = null;
      }
      state.playing = false;
      playBtn.textContent = '▶ 播放';
    }

    function startPlay() {
      if (state.idx >= state.steps.length - 1) state.idx = 0;
      stopPlay();
      state.playing = true;
      playBtn.textContent = '⏸ 暂停';
      render();
      state.timer = setInterval(function () {
        if (!state.playing) return;
        if (state.idx < state.steps.length - 1) {
          state.idx++;
          render();
        } else {
          stopPlay();
          render();
        }
      }, state.speed);
    }

    function parseInput(raw) {
      var trimmed = raw.trim();
      if (!trimmed) return { error: '请输入至少 1 个正整数（用空格或逗号分隔）。' };
      var parts = trimmed.split(/[\s,，]+/);
      if (parts.length > MAX_COUNT) {
        return { error: '为了方便展示，最多支持输入 ' + MAX_COUNT + ' 个数字。' };
      }
      var nums = [];
      for (var k = 0; k < parts.length; k++) {
        if (!/^\d+$/.test(parts[k])) {
          return { error: '发现非法输入 "' + parts[k] + '"，请只输入正整数。' };
        }
        var v = parseInt(parts[k], 10);
        if (v < 1 || v > MAX_VAL) {
          return { error: '数值 ' + v + ' 超出展示范围，请输入 1 ~ ' + MAX_VAL + ' 之间的整数。' };
        }
        nums.push(v);
      }
      return { nums: nums };
    }

    function loadInput(raw) {
      var parsed = parseInput(raw);
      if (parsed.error) {
        noteEl.className = 'm2-note is-error';
        noteEl.textContent = parsed.error;
        return;
      }
      stopPlay();
      state.input = parsed.nums.join(' ');
      inputEl.value = state.input;
      state.steps = buildSteps(parsed.nums);
      state.idx = 0;
      render();
    }

    applyBtn.addEventListener('click', function () { loadInput(inputEl.value); });
    inputEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        loadInput(inputEl.value);
      }
    });

    prevBtn.addEventListener('click', function () {
      stopPlay();
      if (state.idx > 0) state.idx--;
      render();
    });
    nextBtn.addEventListener('click', function () {
      stopPlay();
      if (state.idx < state.steps.length - 1) state.idx++;
      render();
    });
    resetBtn.addEventListener('click', function () {
      stopPlay();
      state.idx = 0;
      render();
    });
    playBtn.addEventListener('click', function () {
      if (state.playing) {
        stopPlay();
        render();
      } else {
        startPlay();
      }
    });

    function render() {
      var st = state.steps[state.idx];
      if (!st) return;

      progressEl.textContent = '步骤 ' + (state.idx + 1) + ' / ' + state.steps.length;
      prevBtn.disabled = state.idx <= 0;
      nextBtn.disabled = state.idx >= state.steps.length - 1;

      statIdx.innerHTML = st.i != null
        ? '当前下标 <strong>i = ' + st.i + '</strong>'
        : (st.kind === 'done' ? '当前 <strong>扫描完毕</strong>' : '当前 <strong>初始状态</strong>');
      statMerge.innerHTML = '累计合并 <strong>' + st.totalMerges + '</strong> 对';
      statWeight.innerHTML = '不变量 W <strong>' + st.weight + '</strong>';
      statAns.innerHTML = st.kind === 'done'
        ? '答案 ans = <strong>' + st.ans + '</strong>'
        : '答案 ans = <strong>?</strong>';

      colsWrap.innerHTML = '';
      for (var i = 1; i <= st.displayMax; i++) {
        var cnt = st.s[i];
        var col = htmlEl('div', 'm2-col', null, colsWrap);
        if (cnt === 0) col.classList.add('is-zero');

        var isSrc = (st.kind === 'preview' && i === st.i);
        var isDst = (st.kind === 'apply' && i === st.i + 1);
        var isApplySrc = (st.kind === 'apply' && i === st.i);
        var isSkip = (st.kind === 'skip' && i === st.i);
        var isAns = (st.kind === 'done' && i === st.ans);

        if (isSrc) {
          col.classList.add('is-src');
          htmlEl('span', 'm2-badge is-out', '-' + (st.carry * 2), col);
        } else if (st.kind === 'preview' && i === st.i + 1) {
          col.classList.add('is-dst');
          htmlEl('span', 'm2-badge is-in', '+' + st.carry, col);
        } else if (isDst) {
          col.classList.add('is-dst');
          htmlEl('span', 'm2-badge is-in', '收到 +' + st.carry, col);
        } else if (isApplySrc) {
          col.classList.add('is-scan');
          htmlEl('span', 'm2-badge is-scan', '余 ' + st.rem, col);
        } else if (isSkip) {
          col.classList.add('is-scan');
          htmlEl('span', 'm2-badge is-scan', '跳过', col);
        } else if (isAns) {
          col.classList.add('is-ans');
          htmlEl('span', 'm2-badge is-ans', '最大!', col);
        } else if (st.kind === 'done' && cnt > 0) {
          col.classList.add('is-done');
        }

        // 方块堆叠预览
        var tokens = htmlEl('div', 'm2-tokens', null, col);
        var showN = Math.min(cnt, MAX_STACK_SHOW);
        for (var t = 0; t < showN; t++) {
          var tk = htmlEl('div', 'm2-token', String(i), tokens);
          if (isSrc) {
            // 最底下一个若是奇数余数，标蓝保留；其余 2k 个标橙待合并
            if (st.rem === 1 && t === 0) tk.classList.add('is-keep');
            else tk.classList.add('is-pair');
          } else if (isDst && t >= showN - Math.min(st.carry, showN)) {
            tk.classList.add('is-new');
          } else if ((isApplySrc || isSkip) && cnt === 1) {
            tk.classList.add('is-keep');
          } else if (isAns) {
            tk.classList.add('is-ans');
          }
        }
        if (cnt > MAX_STACK_SHOW) {
          htmlEl('div', 'm2-more', '…共 ' + cnt, tokens);
        }

        htmlEl('div', 'm2-box', String(cnt), col);
        htmlEl('div', 'm2-idx', 's[' + i + ']', col);
        htmlEl('div', 'm2-bit', '×2^' + (i - 1), col);
      }

      noteEl.className = 'm2-note';
      if (st.kind === 'preview' || st.kind === 'apply') noteEl.classList.add('is-carry');
      else if (st.kind === 'done') noteEl.classList.add('is-done');
      noteEl.textContent = st.note;

      var lineCls = 'is-active';
      if (st.kind === 'preview' || st.kind === 'apply') lineCls = 'is-active-carry';
      else if (st.kind === 'done') lineCls = 'is-active-done';
      codeLineEls.forEach(function (el, idx) {
        el.className = 'm2-code-line';
        if (st.lines.indexOf(idx) !== -1) el.classList.add(lineCls);
      });
    }

    loadInput(state.input);
  }

  function boot() {
    var nodes = document.querySelectorAll('[data-merge2048-demo]');
    for (var i = 0; i < nodes.length; i++) {
      initWidget(nodes[i]);
    }
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', boot);
  } else {
    boot();
  }
})();
