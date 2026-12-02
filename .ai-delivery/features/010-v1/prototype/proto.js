// 原型脚本：数据全部写死在本文件中，不连后端、不保存任何东西，刷新页面即恢复。
(function () {
  'use strict';

  var LIMIT_COUNT = 500; // 意图假设：最多 500 条
  var LIMIT_LEN = 100; // 意图假设：原文、译法各最多 100 个字符

  var SAMPLE = [
    ['Apollo', '阿波罗计划'],
    ['Kestrel', '红隼平台'],
    ['Nimbus', '云雀'],
    ['Satoshi Tanaka', '田中聪'],
    ['Priya Raman', '普丽娅'],
    ['Orion Pay', '猎户支付'],
    ['Project Lumen', '流明项目'],
    ['Kubernetes', 'Kubernetes'],
    ['FY27', '2027 财年'],
    ['Jira', 'Jira'],
    ['Helix', '螺旋'],
    ['QBR', '季度业务回顾']
  ];

  function sampleData() {
    return SAMPLE.map(function (p) { return { src: p[0], dst: p[1] }; });
  }
  function manyData() {
    var list = sampleData();
    var n = 1;
    while (list.length < LIMIT_COUNT) {
      var id = String(n).padStart(3, '0');
      list.push({ src: 'Codename-' + id, dst: '代号 ' + id + ' 项目' });
      n++;
    }
    return list;
  }

  var $ = function (id) { return document.getElementById(id); };
  var esc = function (s) {
    return String(s).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  };
  var norm = function (s) { return s.trim().toLowerCase(); };

  var state = {
    mode: 'normal', // normal | empty | many | loadError
    terms: sampleData(),
    editing: null, // null | {index:-1 (新增) 或 条目序号, src, dst, errors:{}, saveError:''}
    search: '',
    banner: null, // {kind, text}
    justSaved: null,
    refreshedOnce: false,
    nextSave: 'ok'
  };

  // ---------- 排序（已定 R2：按原文字母顺序，不区分大小写） ----------
  function sorted() {
    return state.terms
      .map(function (t, i) { return { t: t, i: i }; })
      .sort(function (a, b) { return a.t.src.localeCompare(b.t.src, 'en', { sensitivity: 'base', numeric: true }); });
  }

  // ---------- 校验（意图假设：空白、重复、长度） ----------
  function validate(src, dst, selfIndex) {
    var e = {};
    var s = src.trim();
    var d = dst.trim();
    if (!s) e.src = '请填写原文（不能为空或只有空格）';
    else if (s.length > LIMIT_LEN) e.src = '原文最多 ' + LIMIT_LEN + ' 个字符，现在是 ' + s.length + ' 个';
    else {
      var dup = state.terms.filter(function (t, i) { return i !== selfIndex && norm(t.src) === s.toLowerCase(); })[0];
      if (dup) e.src = '该原文已存在：“' + dup.src + ' → ' + dup.dst + '”（英文字母不区分大小写），同一原文只能有一条';
    }
    if (!d) e.dst = '请填写中文译法（不能为空或只有空格）';
    else if (d.length > LIMIT_LEN) e.dst = '中文译法最多 ' + LIMIT_LEN + ' 个字符，现在是 ' + d.length + ' 个';
    return e;
  }

  // ---------- 渲染术语表 ----------
  function fieldHtml(name, label, value, err) {
    var len = value.trim().length;
    return '<div class="field"><input id="f-' + name + '" value="' + esc(value) + '" aria-label="' + label + '"' +
      (err ? ' aria-invalid="true"' : '') + ' placeholder="' + label + '" />' +
      '<div class="meta"><span class="err">' + (err ? esc(err) : '') + '</span>' +
      '<span class="len' + (len > LIMIT_LEN ? ' over' : '') + '">' + len + ' / ' + LIMIT_LEN + '</span></div></div>';
  }

  function editRowsHtml(cls) {
    var ed = state.editing;
    var err = ed.errors || {};
    var html = '<tr class="' + cls + '"><td class="src">' + fieldHtml('src', '外语原文', ed.src, err.src) + '</td>' +
      '<td colspan="2">' + fieldHtml('dst', '希望的中文译法', ed.dst, err.dst) +
      '<div class="edit-actions"><button type="button" class="small" data-act="cancel">取消</button>' +
      '<button type="button" class="small primary" data-act="save">保存</button></div>';
    if (ed.saveError) html += '<div class="banner error" style="margin:8px 0 0">' + esc(ed.saveError) + '</div>';
    html += '</td></tr>';
    html += '<tr class="form-help ' + cls + '"><td colspan="3">' +
      '英文等字母不区分大小写（apollo 与 Apollo 视为同一原文）。' +
      '按完整的词匹配，例如 “Helix” 不会匹配 “Helixa” 中的一部分 <span class="tbd done" title="已定规则 R4（第 2 轮，产品负责人：按推荐）：原文按完整的词匹配，不匹配单词中的一部分">已定 R4</span>。' +
      '想让某个词保持原样不翻，把译法写成原文即可（如 Kubernetes → Kubernetes） <span class="tbd done" title="已定规则 R5（第 2 轮，产品负责人：按推荐）：中文译法允许是英文或含英文（保留原名）">已定 R5</span>。' +
      '</td></tr>';
    return html;
  }

  function renderGlossary() {
    var body = $('glossary-body');
    var tools = $('glossary-tools');
    var count = $('glossary-count');
    var addBtn = $('glossary-add');
    var editingNow = !!state.editing;

    if (state.mode === 'loadError') {
      tools.hidden = true;
      body.innerHTML = '<div class="load-error"><h3>术语表读取失败</h3>' +
        '<p>网络或服务暂时不可用。字幕照常翻译，不受影响。</p>' +
        '<button type="button" class="primary" data-act="retry-load">重试</button></div>';
      return;
    }
    tools.hidden = false;

    $('glossary-search').hidden = state.terms.length === 0;
    tools.querySelector('.tbd').hidden = state.terms.length === 0;
    var full = state.terms.length >= LIMIT_COUNT;
    addBtn.disabled = full || editingNow;
    var total = state.terms.length;
    var rows = sorted();
    var q = state.search.trim().toLowerCase();
    if (q) rows = rows.filter(function (r) { return r.t.src.toLowerCase().indexOf(q) >= 0 || r.t.dst.toLowerCase().indexOf(q) >= 0; });

    count.className = 'count' + (full ? ' full' : '');
    count.textContent = (q ? '找到 ' + rows.length + ' 条，' : '') + '共 ' + total + ' 条（最多 ' + LIMIT_COUNT + ' 条）' +
      (full ? '。已达上限，不能再新增；请先删除不再使用的术语。' : '');

    var html = '';
    if (state.banner) html += '<div class="banner ' + state.banner.kind + '">' + state.banner.html + '</div>';

    if (total === 0 && !editingNow) {
      html += '<div class="empty"><h3>术语表还没有术语</h3>' +
        '<p>把会上常出现的产品名、项目代号、人名等加进来，<br />翻译时会固定使用你填写的中文译法。</p>' +
        '<button type="button" class="primary" data-act="add">＋ 新增第一条术语</button></div>';
      body.innerHTML = html;
      return;
    }

    html += '<table class="term-table"><thead><tr><th>原文 ↑ <span class="tbd done" title="已定规则 R2（第 2 轮，产品负责人：按推荐）：按原文字母顺序排列（不区分大小写）">已定 R2</span></th><th>中文译法</th><th><span class="sr">操作</span></th></tr></thead><tbody>';
    if (editingNow && state.editing.index === -1) html += editRowsHtml('adding');
    rows.forEach(function (r) {
      if (editingNow && state.editing.index === r.i) { html += editRowsHtml('editing'); return; }
      html += '<tr' + (state.justSaved === r.t ? ' class="just-saved"' : '') + '><td class="src">' + esc(r.t.src) + '</td><td>' + esc(r.t.dst) + '</td>' +
        '<td class="ops"><button type="button" class="link" data-act="edit" data-i="' + r.i + '"' + (editingNow ? ' disabled' : '') + '>修改</button>' +
        '<button type="button" class="link danger-text" data-act="del" data-i="' + r.i + '"' + (editingNow ? ' disabled' : '') + '>删除</button></td></tr>';
    });
    html += '</tbody></table>';
    if (q && rows.length === 0) html += '<div class="no-result">没有找到包含“' + esc(state.search.trim()) + '”的术语。</div>';
    body.innerHTML = html;

    if (editingNow) {
      var f = $('f-src');
      if (f && !state.editing.focused) { f.focus(); state.editing.focused = true; }
    }
  }

  // ---------- 提示条 ----------
  var toastTimer;
  function toast(html) {
    var t = $('toast');
    t.innerHTML = html;
    t.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { t.hidden = true; }, 5000);
  }
  function savedMessage(prefix) {
    var running = document.body.dataset.state === 'running';
    return '<b>✓</b> ' + prefix + (running ? '<br />识别提示词从下次点击“开始”起按最新术语表设置。' : '');
  }

  // ---------- 保存（模拟服务端结果） ----------
  function takeNextSave() {
    var r = state.nextSave;
    if (r !== 'ok') {
      state.nextSave = 'ok';
      document.querySelector('input[name="p-save"][value="ok"]').checked = true;
    }
    return r;
  }

  function goneBanner() {
    state.banner = { kind: 'info', html: '这条术语已被别人删除，你的修改没有保存。术语表已刷新为最新内容。<span class="tbd done" title="已定规则 R6（第 2 轮，产品负责人：按推荐）：编辑中的条目已被别人删除时，不保存并提示">已定 R6</span>' };
  }

  function save() {
    var ed = state.editing;
    ed.src = $('f-src').value;
    ed.dst = $('f-dst').value;
    ed.errors = validate(ed.src, ed.dst, ed.index);
    ed.saveError = '';
    if (ed.errors.src || ed.errors.dst) { renderGlossary(); return; }
    var result = takeNextSave();
    if (result === 'fail') {
      ed.saveError = '保存失败：网络或服务暂时不可用。填写的内容已保留，请再点“保存”重试。';
      renderGlossary();
      return;
    }
    if (result === 'gone' && ed.index >= 0) {
      state.terms.splice(ed.index, 1);
      state.editing = null;
      goneBanner();
      renderGlossary();
      return;
    }
    var item = { src: ed.src.trim(), dst: ed.dst.trim() };
    if (ed.index === -1) state.terms.push(item);
    else state.terms[ed.index] = item;
    state.editing = null;
    state.banner = null;
    state.justSaved = item;
    renderGlossary();
    toast(savedMessage('已保存“' + esc(item.src) + ' → ' + esc(item.dst) + '”。之后新出现的字幕按此译法翻译，已显示的字幕不变。'));
  }

  // ---------- 删除 ----------
  var pendingDelete = null;
  function askDelete(i) {
    pendingDelete = state.terms[i];
    $('confirm-text').textContent = '“' + pendingDelete.src + ' → ' + pendingDelete.dst + '”';
    $('confirm-delete').showModal();
  }
  function doDelete() {
    $('confirm-delete').close();
    var i = state.terms.indexOf(pendingDelete);
    var item = pendingDelete;
    pendingDelete = null;
    if (i < 0) return;
    var result = takeNextSave();
    if (result === 'fail') {
      state.banner = { kind: 'error', html: '删除“' + esc(item.src) + '”失败：网络或服务暂时不可用，请重试。' };
      renderGlossary();
      return;
    }
    state.terms.splice(i, 1);
    state.banner = result === 'gone' ? { kind: 'info', html: '“' + esc(item.src) + '”已被别人删除。术语表已刷新为最新内容。' } : null;
    renderGlossary();
    if (result !== 'gone') toast(savedMessage('已删除“' + esc(item.src) + '”。之后的新字幕不再按此译法翻译，已显示的字幕不变。'));
  }

  // ---------- 面板开关 ----------
  function isDirty() {
    var ed = state.editing;
    if (!ed) return false;
    var s = $('f-src') ? $('f-src').value : ed.src;
    var d = $('f-dst') ? $('f-dst').value : ed.dst;
    var orig = ed.index >= 0 ? state.terms[ed.index] : { src: '', dst: '' };
    return s !== orig.src || d !== orig.dst;
  }
  function setOpen(open) {
    $('glossary').hidden = !open;
    $('glossary-open').setAttribute('aria-expanded', String(open));
    if (open) renderGlossary();
  }
  function closePanel() {
    if (isDirty()) { $('confirm-discard').showModal(); return; }
    state.editing = null;
    setOpen(false);
  }

  // ---------- 事件：术语表 ----------
  $('glossary-open').addEventListener('click', function () {
    if ($('glossary').hidden) setOpen(true); else closePanel();
  });
  $('glossary-close').addEventListener('click', closePanel);
  $('discard-cancel').addEventListener('click', function () { $('confirm-discard').close(); });
  $('discard-ok').addEventListener('click', function () { $('confirm-discard').close(); state.editing = null; setOpen(false); });
  $('confirm-cancel').addEventListener('click', function () { pendingDelete = null; $('confirm-delete').close(); });
  $('confirm-ok').addEventListener('click', doDelete);
  $('glossary-add').addEventListener('click', function () { startAdd(); });
  $('glossary-search').addEventListener('input', function (e) { state.search = e.target.value; renderGlossary(); });
  $('glossary-refresh').addEventListener('click', function () {
    if (state.mode === 'loadError') { toast('术语表仍然读取失败，请稍后重试。'); return; }
    // 演示：别人刚新增了一条，刷新后可见（意图假设：别人做的修改在重新打开或刷新后可见）
    if (!state.refreshedOnce && state.mode === 'normal') {
      state.refreshedOnce = true;
      var item = { src: 'Zephyr', dst: '和风' };
      state.terms.push(item);
      state.justSaved = item;
      renderGlossary();
      toast('已刷新。同事刚新增的“Zephyr → 和风”已显示。');
      return;
    }
    renderGlossary();
    toast('已刷新，术语表已是最新内容。');
  });

  function startAdd() {
    state.banner = null;
    state.justSaved = null;
    state.search = '';
    $('glossary-search').value = '';
    state.editing = { index: -1, src: '', dst: '', errors: {} };
    renderGlossary();
  }

  $('glossary-body').addEventListener('click', function (e) {
    var b = e.target.closest('button[data-act]');
    if (!b) return;
    var act = b.dataset.act;
    var i = Number(b.dataset.i);
    if (act === 'add') startAdd();
    else if (act === 'edit') {
      state.banner = null;
      state.justSaved = null;
      state.editing = { index: i, src: state.terms[i].src, dst: state.terms[i].dst, errors: {} };
      renderGlossary();
    } else if (act === 'del') askDelete(i);
    else if (act === 'cancel') { state.editing = null; renderGlossary(); }
    else if (act === 'save') save();
    else if (act === 'retry-load') setMode('normal');
  });
  $('glossary-body').addEventListener('input', function (e) {
    if (!state.editing || !e.target.id) return;
    var name = e.target.id === 'f-src' ? 'src' : e.target.id === 'f-dst' ? 'dst' : null;
    if (!name) return;
    state.editing[name] = e.target.value;
    var len = e.target.value.trim().length;
    var lenEl = e.target.parentNode.querySelector('.len');
    lenEl.textContent = len + ' / ' + LIMIT_LEN;
    lenEl.classList.toggle('over', len > LIMIT_LEN);
  });
  $('glossary-body').addEventListener('keydown', function (e) {
    if (!state.editing) return;
    if (e.key === 'Enter' && e.target.tagName === 'INPUT') { e.preventDefault(); save(); }
    if (e.key === 'Escape') { e.preventDefault(); state.editing = null; renderGlossary(); }
  });

  // ---------- 原型控制 ----------
  function setMode(mode) {
    state.mode = mode;
    state.editing = null;
    state.banner = null;
    state.search = '';
    state.justSaved = null;
    $('glossary-search').value = '';
    state.terms = mode === 'many' ? manyData() : mode === 'empty' ? [] : mode === 'loadError' ? [] : sampleData();
    document.querySelector('input[name="p-data"][value="' + mode + '"]').checked = true;
    setOpen(true);
  }
  document.querySelectorAll('input[name="p-data"]').forEach(function (r) {
    r.addEventListener('change', function () { setMode(r.value); });
  });
  document.querySelectorAll('input[name="p-save"]').forEach(function (r) {
    r.addEventListener('change', function () { state.nextSave = r.value; });
  });

  // ---------- 字幕演示（定稿时按当时的术语表确定译文，之后不再改写） ----------
  var STATUS = { idle: ['○', '未开始'], starting: ['◔', '正在启动…'], running: ['●', '正在听'], stopped: ['■', '已停止'] };
  function setState(s) {
    document.body.dataset.state = s;
    $('status-icon').textContent = STATUS[s][0];
    $('status').textContent = STATUS[s][1];
    $('start').disabled = s === 'starting' || s === 'running';
    $('stop').disabled = !(s === 'starting' || s === 'running');
    $('p-say').disabled = s !== 'running';
  }

  // 未在术语表中时的“正常翻译”（模型自行决定，前后可能不一致）
  var FALLBACK = { apollo: '阿波罗', 'satoshi tanaka': '田中聪', kestrel: 'Kestrel' };
  function termText(src) {
    var hit = state.terms.filter(function (t) { return norm(t.src) === src.toLowerCase(); })[0];
    return hit ? { text: hit.dst, term: true } : { text: FALLBACK[src.toLowerCase()] || src, term: false };
  }
  function partsHtml(parts) {
    return parts.map(function (p) {
      if (typeof p === 'string') return esc(p);
      return p.term ? '<span class="term" title="按术语表翻译">' + esc(p.text) + '</span>' : esc(p.text);
    }).join('');
  }

  var SCRIPT = [
    ['我们先看一下', 'Apollo', '这周的进度。'],
    ['', 'Satoshi Tanaka', '说', 'Kestrel', '的接口下周可以联调。'],
    ['', 'Apollo', '的发布时间不变，还是月底。']
  ];
  var MORE = [
    ['关于', 'Apollo', '的预算，我们下次会上再讨论。'],
    ['', 'Apollo', '的测试环境已经准备好了。'],
    ['请大家会后把', 'Apollo', '的问题清单发给我。']
  ];
  var TERM_WORDS = ['Apollo', 'Satoshi Tanaka', 'Kestrel'];
  var transcriptCount = 0;
  var moreIndex = 0;

  function resolve(line) {
    return line.map(function (seg) { return TERM_WORDS.indexOf(seg) >= 0 ? termText(seg) : seg; });
  }
  function addCaption(line) {
    var li = document.createElement('li');
    li.className = 'caption interim';
    li.innerHTML = partsHtml(resolve(line)).replace(/。$/, '');
    $('captions').appendChild(li);
    $('caption-hint').hidden = true;
    $('term-legend').hidden = false;
    scrollDown();
    setTimeout(function () {
      // 定稿：此刻按当时的术语表确定译文；之后改术语表也不会回头改这一条
      li.className = 'caption fresh';
      li.innerHTML = partsHtml(resolve(line));
      transcriptCount++;
      $('export-hint').hidden = true;
      scrollDown();
    }, 900);
  }
  function scrollDown() { var s = $('caption-scroll'); s.scrollTop = s.scrollHeight; }

  var timers = [];
  $('start').addEventListener('click', function () {
    setState('starting');
    timers.push(setTimeout(function () {
      setState('running');
      SCRIPT.forEach(function (line, k) {
        timers.push(setTimeout(function () { addCaption(line); }, 400 + k * 1600));
      });
    }, 700));
  });
  $('stop').addEventListener('click', function () {
    timers.forEach(clearTimeout);
    timers = [];
    setState('stopped');
  });
  $('p-say').addEventListener('click', function () {
    addCaption(MORE[moreIndex % MORE.length]);
    moreIndex++;
  });

  setState('idle');
  renderGlossary();
})();
