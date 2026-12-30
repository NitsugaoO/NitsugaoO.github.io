/**
 * 杨辉三角递归调用格点图（10 × 10 + r = -1 / c = -1 边界）
 * 挂载点：<div data-pascal-grid></div>
 *
 * 对应关系式：
 *   triangle(r, c) = triangle(r - 1, c - 1) + triangle(r - 1, c)
 *   if (r == -1 || c == -1) return 0;
 *   if (r == 0 && c == 0)   return 1;
 *
 * 功能：
 *   1. 点击格点锁定目标 (r, c)，悬停临时预览（移出回到锁定点）
 *   2. 三种显示模式：被调用次数热力图 / C(r, c) 数值 / 坐标 (r, c)
 *   3. 开关「去掉 r == -1」：复现只有 c == -1 边界时向上越界无限递归
 *   4. 动画演示：逐步走一遍选中格点的递归调用（目标太大时提示选小一点）
 */
(function () {
  'use strict';

  var N = 10; // r, c in [0, 9]
  var SVG_NS = 'http://www.w3.org/2000/svg';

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

  function htmlEl(tag, cls, text, parent) {
    var el = document.createElement(tag);
    if (cls) el.className = cls;
    if (text != null) el.textContent = text;
    if (parent) parent.appendChild(el);
    return el;
  }

  // 预计算 C(r, c)
  var comb = [];
  for (var r = 0; r < N; r++) {
    comb[r] = [];
    for (var c = 0; c < N; c++) {
      if (r === 0 && c === 0) comb[r][c] = 1;
      else if (c > r) comb[r][c] = 0;
      else comb[r][c] = (c > 0 ? comb[r - 1][c - 1] : 0) + (c < r ? comb[r - 1][c] : 0);
    }
  }

  // 精确计算从 (targetR, targetC) 发起朴素递归时，每个格点（含 -1 边界）的被调用次数
  // 以及整个调用树的总调用次数、使用的活跃边。
  function analyzeCalls(targetR, targetC, missingTopBound) {
    var counts = Object.create(null); // key "r,c" -> count
    var activeEdges = Object.create(null); // key "r,c->nr,nc" -> 'ul' | 'up' | 'leak'
    var total = 0;
    var leakCount = 0;
    var leakNodes = Object.create(null);

    // 自顶向下按行 DP：每个点只向 r-1 转移，完全等价于展开整棵递归树，但 O(r*c) 即可算完
    var keyOf = function (rr, cc) { return rr + ',' + cc; };
    counts[keyOf(targetR, targetC)] = 1;

    for (var rr = targetR; rr >= 0; rr--) {
      for (var cc = targetC; cc >= 0; cc--) {
        var k = keyOf(rr, cc);
        var times = counts[k] || 0;
        if (!times) continue;
        total += times;

        if (rr === 0 && cc === 0) continue; // base case 不再向下递归

        // 分支 1：左上 (rr - 1, cc - 1)
        var r1 = rr - 1;
        var c1 = cc - 1;
        var k1 = keyOf(r1, c1);
        if (r1 === -1 && missingTopBound && c1 >= 0) {
          counts[k1] = (counts[k1] || 0) + times;
          total += times;
          leakCount += times;
          leakNodes[k1] = true;
          activeEdges[k + '->' + k1] = 'leak';
        } else if (r1 === -1 || c1 === -1) {
          counts[k1] = (counts[k1] || 0) + times;
          total += times;
          activeEdges[k + '->' + k1] = 'ul';
        } else {
          counts[k1] = (counts[k1] || 0) + times;
          activeEdges[k + '->' + k1] = 'ul';
        }

        // 分支 2：正上 (rr - 1, cc)
        var r2 = rr - 1;
        var c2 = cc;
        var k2 = keyOf(r2, c2);
        if (r2 === -1 && missingTopBound && c2 >= 0) {
          counts[k2] = (counts[k2] || 0) + times;
          total += times;
          leakCount += times;
          leakNodes[k2] = true;
          activeEdges[k + '->' + k2] = 'leak';
        } else if (r2 === -1 || c2 === -1) {
          counts[k2] = (counts[k2] || 0) + times;
          total += times;
          activeEdges[k + '->' + k2] = 'up';
        } else {
          counts[k2] = (counts[k2] || 0) + times;
          activeEdges[k + '->' + k2] = 'up';
        }
      }
    }

    var distinctInGrid = 0;
    var maxCount = 1;
    for (var key in counts) {
      var parts = key.split(',');
      var pr = parseInt(parts[0], 10);
      var pc = parseInt(parts[1], 10);
      if (pr >= 0 && pc >= 0) distinctInGrid++;
      if (counts[key] > maxCount && key !== keyOf(targetR, targetC)) {
        maxCount = counts[key];
      }
    }
    if (counts[keyOf(targetR, targetC)] > maxCount) {
      maxCount = counts[keyOf(targetR, targetC)];
    }

    return {
      counts: counts,
      activeEdges: activeEdges,
      total: total,
      distinctInGrid: distinctInGrid,
      maxCount: maxCount,
      leakCount: leakCount,
      leakNodes: leakNodes
    };
  }

  // 构建有限步动画序列（仅在总步数可控时使用）
  function buildTrace(targetR, targetC, missingTopBound, limit) {
    var steps = [];
    var truncated = false;

    function dfs(rr, cc, fromKey, dir) {
      if (steps.length >= limit) {
        truncated = true;
        return;
      }
      var curKey = rr + ',' + cc;
      var edgeKey = fromKey ? (fromKey + '->' + curKey) : null;
      if (rr === -1 && missingTopBound && cc >= 0) {
        steps.push({
          node: curKey,
          edge: edgeKey,
          dir: dir,
          note: '到达 (' + rr + ', ' + cc + ')：缺少 r == -1 边界，继续往上调用 → 无限递归 (TLE / RE)！'
        });
        return;
      }
      if (rr === -1 || cc === -1) {
        steps.push({
          node: curKey,
          edge: edgeKey,
          dir: dir,
          note: '边界 (' + rr + ', ' + cc + ') → 返回 0'
        });
        return;
      }
      if (rr === 0 && cc === 0) {
        steps.push({
          node: curKey,
          edge: edgeKey,
          dir: dir,
          note: '起点 (0, 0) → 返回 1'
        });
        return;
      }
      steps.push({
        node: curKey,
        edge: edgeKey,
        dir: dir,
        note: '调用 triangle(' + rr + ', ' + cc + ')：依次往左上 (' + (rr - 1) + ', ' + (cc - 1) + ') 与正上 (' + (rr - 1) + ', ' + cc + ')'
      });
      dfs(rr - 1, cc - 1, curKey, 'ul');
      if (steps.length >= limit) { truncated = true; return; }
      dfs(rr - 1, cc, curKey, 'up');
      if (steps.length >= limit) { truncated = true; return; }
    }

    dfs(targetR, targetC, null, null);
    return { steps: steps, truncated: truncated };
  }

  function heatLevel(count, maxCount) {
    if (!count || count <= 0) return 0;
    if (count === 1) return 1;
    var ratio = Math.log(count) / Math.log(Math.max(maxCount, 2));
    if (ratio < 0.38) return 1;
    if (ratio < 0.65) return 2;
    if (ratio < 0.86) return 3;
    return 4;
  }

  function formatCount(n) {
    if (n >= 10000) return (n / 1000).toFixed(1).replace(/\.0$/, '') + 'k';
    return String(n);
  }

  function initWidget(root) {
    if (root.getAttribute('data-pg-ready') === '1') return;
    root.setAttribute('data-pg-ready', '1');
    root.classList.add('pg-widget');

    var state = {
      mode: 'calls',          // 'calls' | 'value' | 'coord'
      missingTopBound: false, // true = 去掉 r == -1 边界
      selectedR: 5,
      selectedC: 2,
      hoverR: null,
      hoverC: null,
      playing: false,
      timer: null,
      stepIdx: -1,
      trace: null
    };

    // ---- 顶栏 ----
    var header = htmlEl('div', 'pg-header', null, root);
    var title = htmlEl('div', 'pg-title', null, header);
    title.appendChild(document.createTextNode('10×10 递归调用格点图 · '));
    htmlEl('code', null, 'C(r,c) = C(r-1,c-1) + C(r-1,c)', title);

    var controls = htmlEl('div', 'pg-controls', null, header);
    var seg = htmlEl('div', 'pg-seg', null, controls);
    var modeBtns = [
      { id: 'calls', label: '调用次数' },
      { id: 'value', label: '组合数值' },
      { id: 'coord', label: '坐标' }
    ].map(function (m) {
      var b = htmlEl('button', 'pg-btn' + (m.id === state.mode ? ' is-active' : ''), m.label, seg);
      b.type = 'button';
      b.addEventListener('click', function () {
        state.mode = m.id;
        modeBtns.forEach(function (x) { x.el.classList.toggle('is-active', x.id === state.mode); });
        render();
      });
      return { id: m.id, el: b };
    });

    var boundBtn = htmlEl('button', 'pg-btn pg-btn-outline', '模拟缺少 r == -1', controls);
    boundBtn.type = 'button';
    boundBtn.title = '切换为只有 c == -1 边界的版本，观察向上越界无限递归';
    boundBtn.addEventListener('click', function () {
      stopPlay();
      state.missingTopBound = !state.missingTopBound;
      boundBtn.classList.toggle('is-active', state.missingTopBound);
      boundBtn.textContent = state.missingTopBound ? '已去掉 r == -1' : '模拟缺少 r == -1';
      render();
    });

    var playBtn = htmlEl('button', 'pg-btn pg-btn-outline pg-btn-play', '▶ 动画演示', controls);
    playBtn.type = 'button';
    playBtn.addEventListener('click', function () {
      if (state.playing) {
        stopPlay();
        render();
      } else {
        startPlay();
      }
    });

    // ---- 统计条 ----
    var stats = htmlEl('div', 'pg-stats', null, root);
    var statTarget = htmlEl('span', 'pg-stat is-accent', null, stats);
    var statValue = htmlEl('span', 'pg-stat', null, stats);
    var statTotal = htmlEl('span', 'pg-stat is-warn', null, stats);
    var statDistinct = htmlEl('span', 'pg-stat is-info', null, stats);
    var statRatio = htmlEl('span', 'pg-stat', null, stats);
    var stepNote = htmlEl('div', 'pg-step-note', '', stats);

    // ---- SVG 舞台 ----
    var stage = htmlEl('div', 'pg-stage', null, root);
    var cellW = 46;
    var cellH = 40;
    var gapX = 12;
    var gapY = 12;
    var stepX = cellW + gapX;
    var stepY = cellH + gapY;
    var padL = 42;
    var padT = 36;
    var padR = 20;
    var padB = 20;

    // 逻辑索引 r, c in [-1, 9] -> 屏幕坐标
    var colCenter = function (c) { return padL + (c + 1) * stepX + cellW / 2; };
    var rowCenter = function (r) { return padT + (r + 1) * stepY + cellH / 2; };
    var vbW = padL + (N + 1) * stepX - gapX + padR;
    var vbH = padT + (N + 1) * stepY - gapY + padB;

    var uid = 'pg-' + Math.random().toString(36).slice(2, 8);
    var svg = svgEl('svg', {
      class: 'pg-svg',
      viewBox: '0 0 ' + vbW + ' ' + vbH,
      role: 'img',
      'aria-label': '杨辉三角 10 乘 10 递归调用格点图'
    }, stage);

    var defs = svgEl('defs', null, svg);
    function makeMarker(id, color) {
      var mk = svgEl('marker', {
        id: id,
        viewBox: '0 0 8 8',
        refX: '6.8',
        refY: '4',
        markerWidth: '5.5',
        markerHeight: '5.5',
        orient: 'auto-start-reverse'
      }, defs);
      svgEl('path', { d: 'M 0 1 L 7 4 L 0 7 z', fill: color }, mk);
    }
    makeMarker(uid + '-m-dim', 'var(--ef-bg3)');
    makeMarker(uid + '-m-ul', 'var(--ef-orange)');
    makeMarker(uid + '-m-up', 'var(--ef-blue)');
    makeMarker(uid + '-m-leak', 'var(--ef-red)');
    makeMarker(uid + '-m-step', 'var(--ef-yellow)');

    // 有效区域（直角梯形 / 下三角）外框提示
    var x0 = colCenter(0) - cellW / 2 - 5;
    var y0 = rowCenter(0) - cellH / 2 - 5;
    var x9 = colCenter(N - 1) + cellW / 2 + 5;
    var y9 = rowCenter(N - 1) + cellH / 2 + 5;
    var x0r = colCenter(0) + cellW / 2 + 5;
    svgEl('polygon', {
      class: 'pg-trapezoid',
      points: [
        x0 + ',' + y0,
        x0r + ',' + y0,
        x9 + ',' + (rowCenter(N - 1) - cellH / 2 - 5),
        x9 + ',' + y9,
        x0 + ',' + y9
      ].join(' ')
    }, svg);

    // 边界分隔虚线（c = -1 | c = 0 和 r = -1 | r = 0）
    var boundLeftX = (colCenter(-1) + cellW / 2 + colCenter(0) - cellW / 2) / 2;
    var boundTopY = (rowCenter(-1) + cellH / 2 + rowCenter(0) - cellH / 2) / 2;
    svgEl('line', {
      class: 'pg-bound-line',
      x1: boundLeftX, y1: padT - 6,
      x2: boundLeftX, y2: vbH - padB + 4
    }, svg);
    var topBoundLine = svgEl('line', {
      class: 'pg-bound-line',
      x1: padL - 6, y1: boundTopY,
      x2: vbW - padR + 4, y2: boundTopY
    }, svg);

    // 轴标签
    var axTitleC = svgEl('text', { class: 'pg-axis-title', x: padL - 10, y: padT - 16, 'text-anchor': 'end' }, svg);
    axTitleC.textContent = 'r\\c';
    for (var cc = -1; cc < N; cc++) {
      var lt = svgEl('text', { class: 'pg-axis-label', x: colCenter(cc), y: padT - 16 }, svg);
      lt.textContent = String(cc);
    }
    for (var rr = -1; rr < N; rr++) {
      var rt = svgEl('text', { class: 'pg-axis-label', x: padL - 18, y: rowCenter(rr) }, svg);
      rt.textContent = String(rr);
    }

    // 边层 & 节点层
    var edgeLayer = svgEl('g', { class: 'pg-edges' }, svg);
    var nodeLayer = svgEl('g', { class: 'pg-nodes' }, svg);

    var edgeMap = Object.create(null); // "r,c->nr,nc" -> line el
    var nodeMap = Object.create(null); // "r,c" -> { g, text, r, c }

    function addEdge(r1, c1, r2, c2, isUL) {
      var sx = colCenter(c1);
      var sy = rowCenter(r1);
      var tx = colCenter(c2);
      var ty = rowCenter(r2);
      var dx = tx - sx;
      var dy = ty - sy;
      var len = Math.sqrt(dx * dx + dy * dy) || 1;
      var startTrim = isUL ? 21 : cellH / 2 + 1;
      var endTrim = isUL ? 22 : cellH / 2 + 2;
      var xStart = sx + (dx / len) * startTrim;
      var yStart = sy + (dy / len) * startTrim;
      var xEnd = tx - (dx / len) * endTrim;
      var yEnd = ty - (dy / len) * endTrim;

      var cls = 'pg-edge';
      if (r2 === -1 || c2 === -1) cls += ' is-bound';
      else if (c1 > r1) cls += ' is-outside';

      var line = svgEl('line', {
        class: cls,
        x1: xStart.toFixed(1),
        y1: yStart.toFixed(1),
        x2: xEnd.toFixed(1),
        y2: yEnd.toFixed(1),
        'marker-end': 'url(#' + uid + '-m-dim)'
      }, edgeLayer);
      edgeMap[r1 + ',' + c1 + '->' + r2 + ',' + c2] = { el: line, baseClass: cls };
    }

    // 从每个 (r, c) in [0..9]x[0..9] 往左上 (r-1,c-1) 与正上 (r-1,c) 连线
    for (var er = 0; er < N; er++) {
      for (var ec = 0; ec < N; ec++) {
        if (er === 0 && ec === 0) continue; // (0,0) 直接返回 1
        addEdge(er, ec, er - 1, ec - 1, true);
        addEdge(er, ec, er - 1, ec, false);
      }
    }

    // 绘制所有格点（含 r=-1 / c=-1 边界）
    for (var nr = -1; nr < N; nr++) {
      for (var nc = -1; nc < N; nc++) {
        (function (row, col) {
          var key = row + ',' + col;
          var isBound = (row === -1 || col === -1);
          var isOutside = (!isBound && col > row);
          var isBase = (row === 0 && col === 0);

          var cls = 'pg-node';
          if (isBound) cls += ' is-bound';
          else if (isOutside) cls += ' is-outside';
          if (isBase) cls += ' is-base';

          var g = svgEl('g', { class: cls, tabindex: isBound ? '-1' : '0' }, nodeLayer);
          svgEl('rect', {
            x: colCenter(col) - cellW / 2,
            y: rowCenter(row) - cellH / 2,
            width: cellW,
            height: cellH
          }, g);
          var text = svgEl('text', {
            x: colCenter(col),
            y: rowCenter(row)
          }, g);
          var titleEl = svgEl('title', null, g);
          titleEl.textContent = isBound
            ? '边界 (' + row + ', ' + col + ')'
            : 'triangle(' + row + ', ' + col + ') = ' + comb[row][col];

          if (!isBound) {
            g.addEventListener('click', function () {
              stopPlay();
              state.selectedR = row;
              state.selectedC = col;
              state.hoverR = null;
              state.hoverC = null;
              render();
            });
            g.addEventListener('mouseenter', function () {
              if (state.playing) return;
              state.hoverR = row;
              state.hoverC = col;
              render();
            });
            g.addEventListener('mouseleave', function () {
              if (state.playing) return;
              state.hoverR = null;
              state.hoverC = null;
              render();
            });
            g.addEventListener('keydown', function (e) {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                stopPlay();
                state.selectedR = row;
                state.selectedC = col;
                render();
              }
            });
          }

          nodeMap[key] = { g: g, text: text, baseClass: cls, r: row, c: col, isBound: isBound };
        })(nr, nc);
      }
    }

    // ---- 底部图例 ----
    var footer = htmlEl('div', 'pg-footer', null, root);
    var legend = htmlEl('div', 'pg-legend', null, footer);
    function addLegend(swatchCls, label) {
      var item = htmlEl('span', 'pg-legend-item', null, legend);
      htmlEl('span', 'pg-swatch ' + swatchCls, null, item);
      item.appendChild(document.createTextNode(label));
    }
    addLegend('pg-swatch--arrow-ul', '左上 (r-1, c-1)');
    addLegend('pg-swatch--arrow-up', '正上 (r-1, c)');
    addLegend('pg-swatch--heat', '重复调用热度');
    addLegend('pg-swatch--leak', '缺少 r==-1 越界点');
    htmlEl('div', 'pg-hint', '悬停预览 · 点击锁定任意格点（含右侧 0 区域）', footer);

    function activeTarget() {
      if (!state.playing && state.hoverR != null && state.hoverC != null) {
        return { r: state.hoverR, c: state.hoverC };
      }
      return { r: state.selectedR, c: state.selectedC };
    }

    function stopPlay() {
      if (state.timer) {
        clearInterval(state.timer);
        state.timer = null;
      }
      state.playing = false;
      state.stepIdx = -1;
      state.trace = null;
      playBtn.classList.remove('is-active');
      playBtn.textContent = '▶ 动画演示';
    }

    function startPlay() {
      stopPlay();
      var tr = state.selectedR;
      var tc = state.selectedC;
      var limit = 160;
      var built = buildTrace(tr, tc, state.missingTopBound, limit);
      state.trace = built;
      state.playing = true;
      state.stepIdx = 0;
      playBtn.classList.add('is-active');
      playBtn.textContent = '■ 停止演示';
      render();
      state.timer = setInterval(function () {
        if (!state.playing || !state.trace) return;
        state.stepIdx++;
        if (state.stepIdx >= state.trace.steps.length) {
          if (state.trace.truncated) {
            state.stepIdx = state.trace.steps.length - 1;
            clearInterval(state.timer);
            state.timer = null;
            stepNote.textContent = '已演示前 ' + limit + ' 步（总调用次数太多，已截断；可点击更靠上的格点完整看完）';
          } else {
            stopPlay();
            render();
          }
          return;
        }
        render();
      }, 420);
    }

    function render() {
      var target = activeTarget();
      var info = analyzeCalls(target.r, target.c, state.missingTopBound);
      var targetKey = target.r + ',' + target.c;

      topBoundLine.classList.toggle('is-broken', state.missingTopBound);

      // 统计信息
      statTarget.innerHTML = '目标 <strong>(' + target.r + ', ' + target.c + ')</strong>';
      statValue.innerHTML = '返回值 <strong>' + comb[target.r][target.c] + '</strong>';
      if (state.missingTopBound && info.leakCount > 0) {
        statTotal.className = 'pg-stat is-danger';
        statTotal.innerHTML = '总调用 <strong>∞（第 -1 行漏接 ' + info.leakCount + ' 条分支）</strong>';
      } else {
        statTotal.className = 'pg-stat is-warn';
        statTotal.innerHTML = '朴素递归调用 <strong>' + info.total.toLocaleString() + '</strong> 次';
      }
      statDistinct.innerHTML = '实际不同格点 <strong>' + info.distinctInGrid + '</strong> 个（记忆化上限）';
      var ratio = info.distinctInGrid > 0 ? (info.total / info.distinctInGrid).toFixed(1) : '1.0';
      statRatio.innerHTML = state.missingTopBound && info.leakCount > 0
        ? '状态 <strong>无法终止</strong>'
        : '平均重复 <strong>' + ratio + '×</strong>';

      var curStep = (state.playing && state.trace && state.stepIdx >= 0)
        ? state.trace.steps[state.stepIdx]
        : null;
      if (curStep) {
        stepNote.textContent = '第 ' + (state.stepIdx + 1) + ' / ' + state.trace.steps.length + ' 步：' + curStep.note;
      } else if (state.missingTopBound && info.leakCount > 0) {
        stepNote.textContent = '红色虚线表示少了 r == -1 边界后继续向 (-2, c), (-3, c)... 冲出屏幕的递归分支。';
      } else if (info.total > 100) {
        stepNote.textContent = '提示：只算 1 个格点，底层大量重复计算已经飙到 ' + info.total.toLocaleString() + ' 次；若按记忆化，最多只需 ' + info.distinctInGrid + ' 个不同状态。';
      } else {
        stepNote.textContent = '小提示：试试把鼠标挪到 (9, 4) 或 (9, 9)，感受一下指数级爆炸；再点「动画演示」看小格点的递归顺序。';
      }

      // 更新边样式
      for (var ek in edgeMap) {
        var entry = edgeMap[ek];
        var cls = entry.baseClass;
        var kind = info.activeEdges[ek];
        var marker = uid + '-m-dim';
        if (curStep && curStep.edge === ek) {
          cls += ' is-step';
          marker = uid + '-m-step';
        } else if (kind === 'leak') {
          cls += ' is-leak';
          marker = uid + '-m-leak';
        } else if (kind === 'ul') {
          cls += ' is-active';
          marker = uid + '-m-ul';
        } else if (kind === 'up') {
          cls += ' is-active-up';
          marker = uid + '-m-up';
        } else {
          cls += ' is-dim';
        }
        entry.el.setAttribute('class', cls);
        entry.el.setAttribute('marker-end', 'url(#' + marker + ')');
      }

      // 更新节点样式与文本
      for (var nk in nodeMap) {
        var nd = nodeMap[nk];
        var cnt = info.counts[nk] || 0;
        var ncls = nd.baseClass;

        if (nd.isBound) {
          if (info.leakNodes[nk]) {
            ncls += ' is-leak';
            nd.text.textContent = '∞';
          } else if (cnt > 0) {
            ncls += ' is-hit';
            nd.text.textContent = state.mode === 'calls' ? formatCount(cnt) : '0';
          } else {
            nd.text.textContent = state.mode === 'coord' ? (nd.r + ',' + nd.c) : '0';
          }
          if (state.mode === 'coord' && !info.leakNodes[nk]) {
            ncls += ' is-coord-text';
          }
        } else {
          if (nk === targetKey) ncls += ' is-selected';
          if (curStep && curStep.node === nk) ncls += ' is-step';

          if (cnt > 0) {
            if (state.mode === 'calls') {
              var lv = heatLevel(cnt, info.maxCount);
              if (lv > 0) ncls += ' is-heat-' + lv;
            }
          } else {
            ncls += ' is-dim';
          }

          var label = '';
          if (state.mode === 'calls') {
            label = cnt > 0 ? formatCount(cnt) : '·';
          } else if (state.mode === 'value') {
            label = String(comb[nd.r][nd.c]);
          } else {
            label = nd.r + ',' + nd.c;
            ncls += ' is-coord-text';
          }
          if (label.length >= 4 && state.mode !== 'coord') {
            ncls += ' is-small-text';
          }
          nd.text.textContent = label;
        }

        nd.g.setAttribute('class', ncls);
      }
    }

    render();
  }

  function boot() {
    var nodes = document.querySelectorAll('[data-pascal-grid]');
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
