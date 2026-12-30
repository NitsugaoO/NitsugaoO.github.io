/**
 * T3 矩阵之路（寻宝）递归演示
 * 挂载点：<div data-matrix-demo></div>
 *
 * 严格按下面这段 C 代码逐帧模拟：
 *   int solve(int i, int j, int res) {
 *       if (a[i + 1][j] == a[i][j] + 1) return solve(i + 1, j, res + 1);
 *       if (a[i - 1][j] == a[i][j] + 1) return solve(i - 1, j, res + 1);
 *       if (a[i][j + 1] == a[i][j] + 1) return solve(i, j + 1, res + 1);
 *       if (a[i][j - 1] == a[i][j] + 1) return solve(i, j - 1, res + 1);
 *       return res;
 *   }
 *
 * 特色：
 *   1. 支持预设样例（含「样例」「起点在中间」「蛇形走完」「1 一步动不了」）与随机生成合法迷宫
 *   2. 显式画出全局数组外圈的 0 哨兵边界（a[0][*], a[n+1][*], a[*][0], a[*][m+1]），
 *      直观展示为什么代码不需要手动判越界
 *   3. 严格按 下 → 上 → 右 → 左 的探测顺序逐方向画箭头并高亮代码行
 *   4. 右侧同步展示「带着结果 res 往下传」的递归调用栈
 */
(function () {
  'use strict';

  var SVG_NS = 'http://www.w3.org/2000/svg';

  var CODE_LINES = [
    'int solve(int i, int j, int res) {',
    '    if (a[i+1][j] == a[i][j] + 1) return solve(i+1, j, res+1);',
    '    if (a[i-1][j] == a[i][j] + 1) return solve(i-1, j, res+1);',
    '    if (a[i][j+1] == a[i][j] + 1) return solve(i, j+1, res+1);',
    '    if (a[i][j-1] == a[i][j] + 1) return solve(i, j-1, res+1);',
    '    return res;',
    '}'
  ];

  // 与代码顺序严格一致：下、上、右、左
  var DIRS = [
    { di: 1, dj: 0, label: '下 (i+1, j)', line: 1 },
    { di: -1, dj: 0, label: '上 (i-1, j)', line: 2 },
    { di: 0, dj: 1, label: '右 (i, j+1)', line: 3 },
    { di: 0, dj: -1, label: '左 (i, j-1)', line: 4 }
  ];

  var PRESETS = [
    {
      id: 'sample',
      label: '题面样例 3×3',
      grid: [
        [1, 2, 3],
        [8, 5, 4],
        [7, 6, 9]
      ]
    },
    {
      id: 'midstart',
      label: '起点不在左上 3×4',
      grid: [
        [8, 9, 10, 11],
        [7, 2, 1, 12],
        [6, 3, 4, 5]
      ]
    },
    {
      id: 'snake',
      label: '一路走满 4×4',
      grid: [
        [13, 14, 15, 16],
        [12, 11, 10, 9],
        [5, 6, 7, 8],
        [4, 3, 2, 1]
      ]
    },
    {
      id: 'stuck',
      label: '原地结束 3×3',
      grid: [
        [5, 3, 7],
        [4, 1, 6],
        [8, 9, 2]
      ]
    }
  ];

  function htmlEl(tag, cls, text, parent) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    if (parent) parent.appendChild(el);
    return el;
  }

  function svgEl(tag, attrs, parent) {
    var el = document.createElementNS(SVG_NS, tag);
    if (attrs) {
      for (var k in attrs) {
        if (Object.prototype.hasOwnProperty.call(attrs, k)) {
          el.setAttribute(k, attrs[k]);
        }
      }
    }
    if (parent) parent.appendChild(el);
    return el;
  }

  // 把 n×m 迷宫包进 (n+2)×(m+2) 的 0 填充数组（模拟全局 int a[MAX_N][MAX_N]）
  function padGrid(grid) {
    var n = grid.length;
    var m = grid[0].length;
    var a = [];
    for (var i = 0; i <= n + 1; i++) {
      a[i] = [];
      for (var j = 0; j <= m + 1; j++) {
        if (i >= 1 && i <= n && j >= 1 && j <= m) a[i][j] = grid[i - 1][j - 1];
        else a[i][j] = 0;
      }
    }
    return { a: a, n: n, m: m };
  }

  // 随机生成一个合法的 n×m（1..n*m 全排列）迷宫
  function randomGrid(n, m) {
    var nums = [];
    for (var k = 1; k <= n * m; k++) nums.push(k);
    for (var x = nums.length - 1; x > 0; x--) {
      var y = Math.floor(Math.random() * (x + 1));
      var tmp = nums[x];
      nums[x] = nums[y];
      nums[y] = tmp;
    }
    var g = [];
    var idx = 0;
    for (var i = 0; i < n; i++) {
      g[i] = [];
      for (var j = 0; j < m; j++) g[i][j] = nums[idx++];
    }
    return g;
  }

  function cloneStack(stack) {
    return stack.map(function (f) {
      return { i: f.i, j: f.j, res: f.res, val: f.val };
    });
  }

  // 生成完整执行步骤
  function buildSteps(grid) {
    var padded = padGrid(grid);
    var a = padded.a;
    var n = padded.n;
    var m = padded.m;

    var si = 1, sj = 1;
    for (var r = 1; r <= n; r++) {
      for (var c = 1; c <= m; c++) {
        if (a[r][c] === 1) {
          si = r;
          sj = c;
        }
      }
    }

    var steps = [];
    var stack = [];
    var visited = [];
    var path = [];
    var probes = 0;

    function push(data) {
      steps.push({
        a: a,
        n: n,
        m: m,
        start: { i: si, j: sj },
        cur: data.cur ? { i: data.cur.i, j: data.cur.j } : null,
        probe: data.probe || null,
        visited: visited.slice(),
        path: path.slice(),
        stack: cloneStack(stack),
        depth: stack.length,
        res: data.res,
        probes: probes,
        kind: data.kind,
        line: data.line,
        note: data.note
      });
    }

    push({
      cur: { i: si, j: sj },
      res: 1,
      kind: 'scan',
      line: -1,
      note: '先双层循环扫一遍矩阵，找到起点 1 在 (' + si + ', ' + sj + ')（不是固定在 (1, 1)！），准备调用 solve(' + si + ', ' + sj + ', 1)。'
    });

    function solve(i, j, res) {
      var val = a[i][j];
      visited.push(i + ',' + j);
      path.push({ i: i, j: j });
      stack.push({ i: i, j: j, res: res, val: val });

      push({
        cur: { i: i, j: j },
        res: res,
        kind: 'enter',
        line: 0,
        note: '进入 solve(' + i + ', ' + j + ', ' + res + ')：当前格子 a[' + i + '][' + j + '] = ' + val + '，下一步想找 ' + (val + 1) + '。'
      });

      for (var d = 0; d < DIRS.length; d++) {
        var dir = DIRS[d];
        var ni = i + dir.di;
        var nj = j + dir.dj;
        var nval = a[ni][nj];
        var isPad = (ni === 0 || ni === n + 1 || nj === 0 || nj === m + 1);
        probes++;

        if (nval === val + 1) {
          push({
            cur: { i: i, j: j },
            probe: { i: ni, j: nj, hit: true, isPad: isPad, val: nval, dirLabel: dir.label },
            res: res,
            kind: 'hit',
            line: dir.line,
            note: '探测' + dir.label + '：a[' + ni + '][' + nj + '] = ' + nval + '，刚好等于 ' + val + ' + 1！带着 res + 1 = ' + (res + 1) + ' 递归走过去。'
          });
          return solve(ni, nj, res + 1);
        } else {
          push({
            cur: { i: i, j: j },
            probe: { i: ni, j: nj, hit: false, isPad: isPad, val: nval, dirLabel: dir.label },
            res: res,
            kind: 'miss',
            line: dir.line,
            note: isPad
              ? '探测' + dir.label + '：越界落到外圈哨兵 a[' + ni + '][' + nj + '] = 0（全局数组默认填 0），0 ≠ ' + (val + 1) + '，直接跳过！'
              : '探测' + dir.label + '：a[' + ni + '][' + nj + '] = ' + nval + ' ≠ ' + (val + 1) + '，换下一个方向。'
          });
        }
      }

      push({
        cur: { i: i, j: j },
        res: res,
        kind: 'done',
        line: 5,
        note: '上下左右 4 个方向都没找到 ' + (val + 1) + '，抵达宝藏所在格 (' + i + ', ' + j + ')！执行 return res，一层层原样把 ' + res + ' 传回 main。'
      });
      return res;
    }

    solve(si, sj, 1);
    return steps;
  }

  function initWidget(root) {
    if (root.getAttribute('data-mx-ready') === '1') return;
    root.setAttribute('data-mx-ready', '1');
    root.classList.add('mx-widget');

    var state = {
      presetId: 'sample',
      grid: PRESETS[0].grid,
      showPad: true,
      steps: [],
      idx: 0,
      playing: false,
      timer: null,
      speed: 680
    };

    // ---- 顶栏 ----
    var header = htmlEl('div', 'mx-header', null, root);
    var title = htmlEl('div', 'mx-title', null, header);
    title.appendChild(document.createTextNode('T3 矩阵之路递归演示 · '));
    htmlEl('code', null, 'solve(i, j, res)', title);

    // ---- 样例与选项 ----
    var toolbar = htmlEl('div', 'mx-toolbar', null, root);
    htmlEl('span', 'mx-toolbar-label', '地图：', toolbar);
    var presetBtns = PRESETS.map(function (p) {
      var b = htmlEl('button', 'mx-btn' + (p.id === state.presetId ? ' is-active' : ''), p.label, toolbar);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.presetId = p.id;
        syncPresetBtns();
        loadGrid(p.grid);
      });
      return { id: p.id, el: b };
    });

    var randBtn = htmlEl('button', 'mx-btn', '随机 3×3', toolbar);
    randBtn.type = 'button';
    randBtn.addEventListener('click', function () {
      state.presetId = 'random';
      syncPresetBtns();
      loadGrid(randomGrid(3, 3));
    });

    var padBtn = htmlEl('button', 'mx-btn is-active', '显示外圈 0 哨兵', toolbar);
    padBtn.type = 'button';
    padBtn.title = '显示全局数组 a[MAX_N][MAX_N] 外围默认的 0，直观理解为什么不用写边界判断';
    padBtn.addEventListener('click', function () {
      state.showPad = !state.showPad;
      padBtn.classList.toggle('is-active', state.showPad);
      padBtn.textContent = state.showPad ? '显示外圈 0 哨兵' : '隐藏外圈 0 哨兵';
      render();
    });

    function syncPresetBtns() {
      presetBtns.forEach(function (x) {
        x.el.classList.toggle('is-active', x.id === state.presetId);
      });
    }

    // ---- 播放控制 ----
    var controls = htmlEl('div', 'mx-controls', null, root);
    var ctrlLeft = htmlEl('div', 'mx-ctrl-group', null, controls);
    var prevBtn = htmlEl('button', 'mx-btn', '← 上一步', ctrlLeft);
    var playBtn = htmlEl('button', 'mx-btn is-primary', '▶ 播放', ctrlLeft);
    var nextBtn = htmlEl('button', 'mx-btn', '下一步 →', ctrlLeft);
    var resetBtn = htmlEl('button', 'mx-btn', '重置', ctrlLeft);
    [prevBtn, playBtn, nextBtn, resetBtn].forEach(function (b) { b.type = 'button'; });

    var ctrlRight = htmlEl('div', 'mx-ctrl-group', null, controls);
    var speedSeg = htmlEl('div', 'mx-seg', null, ctrlRight);
    var speedBtns = [
      { label: '慢', ms: 1100 },
      { label: '中', ms: 680 },
      { label: '快', ms: 280 }
    ].map(function (sp) {
      var b = htmlEl('button', 'mx-btn' + (sp.ms === state.speed ? ' is-active' : ''), sp.label, speedSeg);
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
    var progressEl = htmlEl('span', 'mx-progress', '', ctrlRight);

    // ---- 统计条 ----
    var stats = htmlEl('div', 'mx-stats', null, root);
    var statStart = htmlEl('span', 'mx-stat is-info', null, stats);
    var statCur = htmlEl('span', 'mx-stat', null, stats);
    var statRes = htmlEl('span', 'mx-stat is-accent', null, stats);
    var statProbe = htmlEl('span', 'mx-stat is-warn', null, stats);
    var statDepth = htmlEl('span', 'mx-stat is-purple', null, stats);

    // ---- 主体：左 SVG 迷宫 / 右 代码+调用栈 ----
    var body = htmlEl('div', 'mx-body', null, root);
    var stage = htmlEl('div', 'mx-stage', null, body);
    var side = htmlEl('div', 'mx-side', null, body);

    var codeWrap = htmlEl('pre', 'mx-code', null, side);
    var codeLineEls = CODE_LINES.map(function (line) {
      return htmlEl('span', 'mx-code-line', line, codeWrap);
    });

    var stackBox = htmlEl('div', 'mx-stack-box', null, side);
    htmlEl('div', 'mx-stack-title', '调用栈（从下往上压栈，res 随参数带下去）', stackBox);
    var stackList = htmlEl('div', 'mx-stack-list', null, stackBox);

    var noteEl = htmlEl('div', 'mx-note', '', root);

    // ---- 底部图例 ----
    var footer = htmlEl('div', 'mx-footer', null, root);
    var legend = htmlEl('div', 'mx-legend', null, footer);
    function addLegend(cls, text) {
      var item = htmlEl('span', 'mx-legend-item', null, legend);
      htmlEl('span', 'mx-swatch ' + cls, null, item);
      item.appendChild(document.createTextNode(text));
    }
    addLegend('mx-swatch--cur', '当前格 (i, j)');
    addLegend('mx-swatch--visit', '已踩过');
    addLegend('mx-swatch--hit', '命中 +1');
    addLegend('mx-swatch--miss', '不匹配 / 撞 0');
    addLegend('mx-swatch--pad', '外圈 0 哨兵');
    htmlEl('div', null, '探测顺序：下 → 上 → 右 → 左', footer);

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

    function loadGrid(grid) {
      stopPlay();
      state.grid = grid;
      state.steps = buildSteps(grid);
      state.idx = 0;
      render();
    }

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

    function renderGridSVG(st) {
      var minIdx = state.showPad ? 0 : 1;
      var maxR = state.showPad ? st.n + 1 : st.n;
      var maxC = state.showPad ? st.m + 1 : st.m;
      var rows = maxR - minIdx + 1;
      var cols = maxC - minIdx + 1;

      var cell = 52;
      var gap = 8;
      var step = cell + gap;
      var padL = 26;
      var padT = 24;
      var padR = 12;
      var padB = 12;
      var vbW = padL + cols * step - gap + padR;
      var vbH = padT + rows * step - gap + padB;

      var cx = function (j) { return padL + (j - minIdx) * step + cell / 2; };
      var cy = function (i) { return padT + (i - minIdx) * step + cell / 2; };

      var uid = 'mx-' + Math.random().toString(36).slice(2, 7);
      stage.innerHTML = '';
      var svg = svgEl('svg', {
        class: 'mx-svg',
        viewBox: '0 0 ' + vbW + ' ' + vbH,
        role: 'img',
        'aria-label': 'T3 矩阵之路寻宝递归演示'
      }, stage);

      var defs = svgEl('defs', null, svg);
      function makeMarker(id, color) {
        var mk = svgEl('marker', {
          id: id,
          viewBox: '0 0 8 8',
          refX: '6.5',
          refY: '4',
          markerWidth: '5.5',
          markerHeight: '5.5',
          orient: 'auto-start-reverse'
        }, defs);
        svgEl('path', { d: 'M 0 1 L 7 4 L 0 7 z', fill: color }, mk);
      }
      makeMarker(uid + '-hit', 'var(--ef-blue)');
      makeMarker(uid + '-miss', 'var(--ef-red)');

      // 行列下标（1..n / 1..m；开启哨兵时多出 0 与 n+1/m+1）
      for (var hc = minIdx; hc <= maxC; hc++) {
        var tx = svgEl('text', { class: 'mx-axis', x: cx(hc), y: padT - 12 }, svg);
        tx.textContent = String(hc);
      }
      for (var hr = minIdx; hr <= maxR; hr++) {
        var ty = svgEl('text', { class: 'mx-axis', x: padL - 14, y: cy(hr) }, svg);
        ty.textContent = String(hr);
      }

      var visitedSet = Object.create(null);
      for (var vi = 0; vi < st.visited.length; vi++) visitedSet[st.visited[vi]] = true;

      // 单元格
      for (var i = minIdx; i <= maxR; i++) {
        for (var j = minIdx; j <= maxC; j++) {
          var isPad = (i === 0 || i === st.n + 1 || j === 0 || j === st.m + 1);
          var key = i + ',' + j;
          var cls = 'mx-cell';
          if (isPad) cls += ' is-pad';
          if (visitedSet[key]) cls += ' is-visited';
          if (st.start.i === i && st.start.j === j) cls += ' is-start';
          if (st.cur && st.cur.i === i && st.cur.j === j) {
            cls += (st.kind === 'done') ? ' is-done-end' : ' is-cur';
          }
          if (st.probe && st.probe.i === i && st.probe.j === j) {
            cls += st.probe.hit ? ' is-probe-hit' : ' is-probe-miss';
          }

          var g = svgEl('g', { class: cls }, svg);
          svgEl('rect', {
            x: cx(j) - cell / 2,
            y: cy(i) - cell / 2,
            width: cell,
            height: cell
          }, g);
          var t = svgEl('text', { x: cx(j), y: cy(i) }, g);
          t.textContent = String(st.a[i][j]);
        }
      }

      // 已走路径折线（画在格子中心层上方一点，半透明不挡数字）
      if (st.path.length >= 2) {
        var pts = st.path.map(function (p) { return cx(p.j) + ',' + cy(p.i); }).join(' ');
        svgEl('polyline', { class: 'mx-path', points: pts }, svg);
      }

      // 当前方向探测箭头
      if (st.cur && st.probe) {
        var visible = (st.probe.i >= minIdx && st.probe.i <= maxR && st.probe.j >= minIdx && st.probe.j <= maxC);
        var sx = cx(st.cur.j);
        var sy = cy(st.cur.i);
        var tx = visible ? cx(st.probe.j) : (sx + (st.probe.j - st.cur.j) * 34);
        var ty = visible ? cy(st.probe.i) : (sy + (st.probe.i - st.cur.i) * 34);
        var dx = tx - sx;
        var dy = ty - sy;
        var len = Math.sqrt(dx * dx + dy * dy) || 1;
        var x1 = sx + (dx / len) * 20;
        var y1 = sy + (dy / len) * 20;
        var x2 = visible ? (tx - (dx / len) * 21) : tx;
        var y2 = visible ? (ty - (dy / len) * 21) : ty;
        svgEl('line', {
          class: 'mx-probe-line ' + (st.probe.hit ? 'is-hit' : 'is-miss'),
          x1: x1.toFixed(1),
          y1: y1.toFixed(1),
          x2: x2.toFixed(1),
          y2: y2.toFixed(1),
          'marker-end': 'url(#' + uid + (st.probe.hit ? '-hit' : '-miss') + ')'
        }, svg);
      }
    }

    function render() {
      var st = state.steps[state.idx];
      if (!st) return;

      progressEl.textContent = '步骤 ' + (state.idx + 1) + ' / ' + state.steps.length;
      prevBtn.disabled = state.idx <= 0;
      nextBtn.disabled = state.idx >= state.steps.length - 1;

      statStart.innerHTML = '起点 <strong>(' + st.start.i + ', ' + st.start.j + ')</strong>';
      statCur.innerHTML = st.cur
        ? '当前 <strong>(' + st.cur.i + ', ' + st.cur.j + ') = ' + st.a[st.cur.i][st.cur.j] + '</strong>'
        : '当前 <strong>-</strong>';
      statRes.innerHTML = '当前 res <strong>' + st.res + '</strong>';
      statProbe.innerHTML = '方向探测 <strong>' + st.probes + '</strong> 次';
      statDepth.innerHTML = '栈深度 <strong>' + st.depth + '</strong>';

      renderGridSVG(st);

      // 代码高亮
      var lineCls = 'is-active';
      if (st.kind === 'miss') lineCls = 'is-active-miss';
      else if (st.kind === 'hit') lineCls = 'is-active-hit';
      else if (st.kind === 'enter') lineCls = 'is-active-scan';
      codeLineEls.forEach(function (el, idx) {
        el.className = 'mx-code-line';
        if (idx === st.line) el.classList.add(lineCls);
      });

      // 调用栈
      stackList.innerHTML = '';
      if (st.stack.length === 0) {
        htmlEl('div', 'mx-frame', 'main() 等待调用 solve(' + st.start.i + ', ' + st.start.j + ', 1)', stackList);
      } else {
        st.stack.forEach(function (f, idx) {
          var isTop = idx === st.stack.length - 1;
          var cls = 'mx-frame';
          if (isTop) cls += (st.kind === 'done' ? ' is-ret' : ' is-top');
          var row = htmlEl('div', cls, null, stackList);
          htmlEl('span', null, 'solve(' + f.i + ', ' + f.j + ', ' + f.res + ')', row);
          htmlEl('span', null, isTop && st.kind === 'done' ? 'return ' + f.res : '格值=' + f.val, row);
        });
      }

      noteEl.className = 'mx-note';
      if (st.kind === 'miss') noteEl.classList.add('is-miss');
      else if (st.kind === 'hit') noteEl.classList.add('is-hit');
      else if (st.kind === 'done') noteEl.classList.add('is-done');
      noteEl.textContent = st.note;
    }

    loadGrid(state.grid);
  }

  function boot() {
    var nodes = document.querySelectorAll('[data-matrix-demo]');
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
