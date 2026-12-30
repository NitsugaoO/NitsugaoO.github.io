/**
 * 有效路径（T2）递归抵消互动演示
 * 挂载点：<div data-getpath-demo></div>
 *
 * 严格按下面这段 C 代码逐帧模拟：
 *   void getPath(char s[]) {
 *       for (int i = 0, j; s[i + 1] != '\0'; i++) {
 *           if (opposite(s[i], s[i + 1])) {
 *               for (j = i; s[j + 2] != '\0'; j++)
 *                   s[j] = s[j + 2];
 *               s[j] = s[j + 1] = '\0';
 *               return getPath(s);
 *           }
 *       }
 *   }
 */
(function () {
  'use strict';

  var MAX_INPUT_LEN = 20;

  var CODE_LINES = [
    'void getPath(char s[]) {',
    '    for (int i = 0, j; s[i + 1] != \'\\0\'; i++) {',
    '        if ((s[i]==\'F\' && s[i+1]==\'B\') || (s[i]==\'B\' && s[i+1]==\'F\')',
    '         || (s[i]==\'L\' && s[i+1]==\'R\') || (s[i]==\'R\' && s[i+1]==\'L\')) {',
    '            for (j = i; s[j + 2] != \'\\0\'; j++)',
    '                s[j] = s[j + 2];',
    '            s[j] = s[j + 1] = \'\\0\';',
    '            return getPath(s);',
    '        }',
    '    }',
    '}'
  ];

  var PRESETS = [
    { value: 'FBLRFF', label: 'FBLRFF（样例）' },
    { value: 'FLRBF', label: 'FLRBF（连锁）' },
    { value: 'FFLRBBR', label: 'FFLRBBR（多层）' },
    { value: 'FFBB', label: 'FFBB（全消）' }
  ];

  function htmlEl(tag, cls, text, parent) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    if (parent) parent.appendChild(el);
    return el;
  }

  function isOpposite(a, b) {
    return (a === 'F' && b === 'B') ||
      (a === 'B' && b === 'F') ||
      (a === 'L' && b === 'R') ||
      (a === 'R' && b === 'L');
  }

  function currentStr(arr) {
    var out = '';
    for (var k = 0; k < arr.length; k++) {
      if (arr[k] === '\0') break;
      out += arr[k];
    }
    return out;
  }

  // 生成完整执行步骤快照
  function buildSteps(input) {
    // 多留一格 '\0'，确保任何情况下显示逻辑和 C 字符数组结尾一致
    var arr = input.split('');
    arr.push('\0');
    var steps = [];
    var depth = 0;
    var comparisons = 0;
    var shifts = 0;
    var cancels = 0;

    function push(data) {
      steps.push({
        arr: arr.slice(),
        depth: depth,
        comparisons: comparisons,
        shifts: shifts,
        cancels: cancels,
        valid: currentStr(arr),
        kind: data.kind || 'scan',
        lines: data.lines || [],
        i: data.i != null ? data.i : null,
        j: data.j != null ? data.j : null,
        clearIdx: data.clearIdx || null,
        note: data.note || ''
      });
    }

    function sim() {
      depth++;
      push({
        kind: depth === 1 ? 'start' : 'rec',
        lines: [0, 1],
        note: depth === 1
          ? '第 1 次进入 getPath("' + currentStr(arr) + '")，准备从 i = 0 开始扫描相邻字符。'
          : '第 ' + depth + ' 次递归进入 getPath("' + currentStr(arr) + '")，重新从 i = 0 开始扫描。'
      });

      var i = 0;
      while (arr[i + 1] !== '\0') {
        var a = arr[i];
        var b = arr[i + 1];
        comparisons++;
        if (isOpposite(a, b)) {
          cancels++;
          push({
            kind: 'match',
            lines: [2, 3],
            i: i,
            note: '命中相反对！s[' + i + '] = \'' + a + '\'，s[' + (i + 1) + '] = \'' + b + '\'，准备把后面的字符整体前移 2 格覆盖它们。'
          });

          var j = i;
          while (arr[j + 2] !== '\0') {
            var moved = arr[j + 2];
            arr[j] = moved;
            shifts++;
            push({
              kind: 'shift',
              lines: [4, 5],
              i: i,
              j: j,
              note: '搬移：执行 s[' + j + '] = s[' + (j + 2) + ']（把 \'' + moved + '\' 向左挪 2 格）。'
            });
            j++;
          }

          arr[j] = '\0';
          arr[j + 1] = '\0';
          push({
            kind: 'clear',
            lines: [6],
            i: i,
            j: j,
            clearIdx: [j, j + 1],
            note: '截断：s[' + (j + 2) + '] 已是 \'\\0\'，执行 s[' + j + '] = s[' + (j + 1) + '] = \'\\0\'（双置零），当前有效串为 "' + currentStr(arr) + '"。'
          });

          push({
            kind: 'rec',
            lines: [7],
            note: '执行 return getPath(s); — 不再继续往后扫，直接重新从 i = 0 递归调用！'
          });

          sim();
          return;
        } else {
          push({
            kind: 'scan',
            lines: [1, 2, 3],
            i: i,
            note: '检查 s[' + i + '] = \'' + a + '\' 与 s[' + (i + 1) + '] = \'' + b + '\'：不互为相反，继续 i++。'
          });
        }
        i++;
      }

      var finalStr = currentStr(arr);
      push({
        kind: 'done',
        lines: [1, 10],
        i: i,
        note: finalStr.length > 0
          ? '检测到 s[' + (i + 1) + '] == \'\\0\'，循环结束，未再发现可抵消对。最终有效路径："' + finalStr + '"。'
          : '检测到 s[' + (i + 1) + '] == \'\\0\'（多亏前面 s[j+1] = \'\\0\' 双置零兜住了！），最终为空串 ""。题面保证测试点最终非空。'
      });
    }

    sim();
    return steps;
  }

  function initWidget(root) {
    if (root.getAttribute('data-gp-ready') === '1') return;
    root.setAttribute('data-gp-ready', '1');
    root.classList.add('gp-widget');

    var state = {
      input: 'FBLRFF',
      steps: [],
      idx: 0,
      playing: false,
      timer: null,
      speed: 750 // ms
    };

    // ---- 顶栏 ----
    var header = htmlEl('div', 'gp-header', null, root);
    var title = htmlEl('div', 'gp-title', null, header);
    title.appendChild(document.createTextNode('T2 递归抵消执行演示 · '));
    htmlEl('code', null, 'getPath(char s[])', title);

    // ---- 输入栏 ----
    var inputBar = htmlEl('div', 'gp-input-bar', null, root);
    var inputEl = htmlEl('input', 'gp-input', null, inputBar);
    inputEl.type = 'text';
    inputEl.value = state.input;
    inputEl.maxLength = MAX_INPUT_LEN;
    inputEl.placeholder = '输入 F/B/L/R';
    inputEl.setAttribute('aria-label', '输入仅包含 F、B、L、R 的指令字符串');

    var applyBtn = htmlEl('button', 'gp-btn is-primary', '应用', inputBar);
    applyBtn.type = 'button';

    var presetsWrap = htmlEl('div', 'gp-presets', null, inputBar);
    htmlEl('span', 'gp-presets-label', '样例：', presetsWrap);
    PRESETS.forEach(function (p) {
      var b = htmlEl('button', 'gp-btn', p.label, presetsWrap);
      b.type = 'button';
      b.addEventListener('click', function () {
        inputEl.value = p.value;
        loadInput(p.value, true);
      });
    });

    // ---- 控制栏 ----
    var controls = htmlEl('div', 'gp-controls', null, root);
    var ctrlLeft = htmlEl('div', 'gp-ctrl-group', null, controls);
    var prevBtn = htmlEl('button', 'gp-btn', '← 上一步', ctrlLeft);
    var playBtn = htmlEl('button', 'gp-btn is-primary', '▶ 播放', ctrlLeft);
    var nextBtn = htmlEl('button', 'gp-btn', '下一步 →', ctrlLeft);
    var resetBtn = htmlEl('button', 'gp-btn', '重置', ctrlLeft);
    [prevBtn, playBtn, nextBtn, resetBtn].forEach(function (b) { b.type = 'button'; });

    var ctrlRight = htmlEl('div', 'gp-ctrl-group', null, controls);
    var speedSeg = htmlEl('div', 'gp-seg', null, ctrlRight);
    var speedBtns = [
      { label: '慢', ms: 1200 },
      { label: '中', ms: 750 },
      { label: '快', ms: 320 }
    ].map(function (sp) {
      var b = htmlEl('button', 'gp-btn' + (sp.ms === state.speed ? ' is-active' : ''), sp.label, speedSeg);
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
    var progressEl = htmlEl('span', 'gp-progress', '', ctrlRight);

    // ---- 统计条 ----
    var stats = htmlEl('div', 'gp-stats', null, root);
    var statDepth = htmlEl('span', 'gp-stat is-info', null, stats);
    var statCmp = htmlEl('span', 'gp-stat', null, stats);
    var statShift = htmlEl('span', 'gp-stat is-warn', null, stats);
    var statCancel = htmlEl('span', 'gp-stat is-purple', null, stats);
    var statStr = htmlEl('span', 'gp-stat is-accent', null, stats);

    // ---- 字符数组舞台 ----
    var stage = htmlEl('div', 'gp-stage', null, root);
    var cellsWrap = htmlEl('div', 'gp-cells', null, stage);
    var noteEl = htmlEl('div', 'gp-note', '', root);

    // ---- 同步高亮代码 ----
    var codeWrap = htmlEl('pre', 'gp-code', null, root);
    var codeLineEls = CODE_LINES.map(function (line) {
      return htmlEl('span', 'gp-code-line', line, codeWrap);
    });

    // ---- 底部图例 ----
    var footer = htmlEl('div', 'gp-footer', null, root);
    var legend = htmlEl('div', 'gp-legend', null, footer);
    function addLegend(cls, text) {
      var item = htmlEl('span', 'gp-legend-item', null, legend);
      htmlEl('span', 'gp-swatch ' + cls, null, item);
      item.appendChild(document.createTextNode(text));
    }
    addLegend('gp-swatch--scan', '扫描 (i, i+1)');
    addLegend('gp-swatch--match', '命中相反对');
    addLegend('gp-swatch--shift', '搬移 s[j]←s[j+2]');
    addLegend('gp-swatch--clear', '补 \\0 截断');
    addLegend('gp-swatch--done', '最终有效串');
    htmlEl('div', null, '最多支持 ' + MAX_INPUT_LEN + ' 个字符（F/B/L/R）', footer);

    function stopPlay() {
      if (state.timer) {
        clearInterval(state.timer);
        state.timer = null;
      }
      state.playing = false;
      playBtn.textContent = '▶ 播放';
    }

    function startPlay() {
      if (state.idx >= state.steps.length - 1) {
        state.idx = 0;
      }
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

    function sanitize(raw) {
      return raw.toUpperCase().replace(/\s+/g, '');
    }

    function loadInput(raw, autoReset) {
      var s = sanitize(raw);
      if (!s) {
        noteEl.className = 'gp-note is-error';
        noteEl.textContent = '请输入至少 1 个指令字符（仅支持 F、B、L、R）。';
        return;
      }
      if (/[^FBLR]/.test(s)) {
        noteEl.className = 'gp-note is-error';
        noteEl.textContent = '发现非法字符！指令序列只能包含 F、B、L、R。';
        return;
      }
      if (s.length > MAX_INPUT_LEN) {
        s = s.slice(0, MAX_INPUT_LEN);
      }
      stopPlay();
      state.input = s;
      inputEl.value = s;
      state.steps = buildSteps(s);
      if (autoReset !== false) state.idx = 0;
      render();
    }

    applyBtn.addEventListener('click', function () {
      loadInput(inputEl.value, true);
    });
    inputEl.addEventListener('keydown', function (e) {
      if (e.key === 'Enter') {
        e.preventDefault();
        loadInput(inputEl.value, true);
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

      statDepth.innerHTML = '递归调用 <strong>' + st.depth + '</strong> 次';
      statCmp.innerHTML = '相邻比较 <strong>' + st.comparisons + '</strong> 次';
      statShift.innerHTML = '字符搬移 <strong>' + st.shifts + '</strong> 次';
      statCancel.innerHTML = '抵消对数 <strong>' + st.cancels + '</strong>';
      statStr.innerHTML = '当前有效串 <strong>"' + st.valid + '"</strong>';

      // 找到第一个 '\0' 位置
      var firstNull = st.arr.indexOf('\0');
      if (firstNull === -1) firstNull = st.arr.length;

      // 是否为“已全消且 s[0] == '\0'”的空串结束态：此时循环在进入前就会检查 s[1]，
      // 因为双置零保证了 s[1] == '\0'，但实际上在 C 里若只置 s[j] = '\0'，
      // while (s[i+1] != '\0') 就会越过 s[0] 读到残留字符！
      var isEmptyDone = (st.kind === 'done' && st.valid.length === 0);

      cellsWrap.innerHTML = '';
      for (var k = 0; k < st.arr.length; k++) {
        var ch = st.arr[k];
        var slot = htmlEl('div', 'gp-slot', null, cellsWrap);

        if (ch === '\0') slot.classList.add('is-null');
        if (k > firstNull) slot.classList.add('is-after-null');

        if (st.kind === 'scan' && (k === st.i || k === st.i + 1)) {
          slot.classList.add('is-pair-ok');
        } else if (st.kind === 'match' && (k === st.i || k === st.i + 1)) {
          slot.classList.add('is-pair-match');
        } else if (st.kind === 'shift') {
          if (k === st.j) slot.classList.add('is-shift-dst');
          if (k === st.j + 2) slot.classList.add('is-shift-src');
        } else if (st.kind === 'clear' && st.clearIdx && (k === st.clearIdx[0] || k === st.clearIdx[1])) {
          slot.classList.add('is-cleared');
        } else if (st.kind === 'done') {
          slot.classList.add('is-done');
        }

        // 顶部/底部指针标签
        if (st.kind === 'scan' || st.kind === 'match') {
          if (k === st.i) htmlEl('span', 'gp-ptr-top gp-ptr-i', 'i', slot);
          if (k === st.i + 1) htmlEl('span', 'gp-ptr-top gp-ptr-i1', 'i+1', slot);
        } else if (st.kind === 'shift') {
          if (k === st.j) htmlEl('span', 'gp-ptr-bot gp-ptr-j', 'j', slot);
          if (k === st.j + 2) htmlEl('span', 'gp-ptr-bot gp-ptr-j2', 'j+2', slot);
        } else if (st.kind === 'clear') {
          if (k === st.j) htmlEl('span', 'gp-ptr-bot gp-ptr-j', 'j', slot);
          if (k === st.j + 1) htmlEl('span', 'gp-ptr-bot gp-ptr-j2', 'j+1', slot);
        } else if (st.kind === 'done' && k === st.i + 1) {
          htmlEl('span', 'gp-ptr-top gp-ptr-i1', 'i+1', slot);
        }

        if (isEmptyDone && k === 0) {
          htmlEl('span', 'gp-ptr-bot gp-ptr-i', 'i', slot);
        }

        htmlEl('div', 'gp-box', ch === '\0' ? '\\0' : ch, slot);
        htmlEl('div', 'gp-idx', String(k), slot);
      }

      // 解说文字
      noteEl.className = 'gp-note';
      if (st.kind === 'match') noteEl.classList.add('is-match');
      else if (st.kind === 'shift') noteEl.classList.add('is-shift');
      else if (st.kind === 'done') noteEl.classList.add('is-done');
      noteEl.textContent = st.note;

      // 高亮对应 C 代码行
      var lineCls = 'is-active';
      if (st.kind === 'match') lineCls = 'is-active-warn';
      else if (st.kind === 'shift' || st.kind === 'clear') lineCls = 'is-active-shift';
      else if (st.kind === 'rec') lineCls = 'is-active-rec';
      codeLineEls.forEach(function (el, idx) {
        el.className = 'gp-code-line';
        if (st.lines.indexOf(idx) !== -1) el.classList.add(lineCls);
      });
    }

    loadInput(state.input, true);
  }

  function boot() {
    var nodes = document.querySelectorAll('[data-getpath-demo]');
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
