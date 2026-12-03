/* 原型脚本：模拟播放 meeting 素材，展示修复后的字幕过程。静态数据，不连后端。 */
(() => {
  const D = window.PROTO_DATA;
  const $ = (s) => document.querySelector(s);
  const body = document.body;
  const scroller = $('#caption-scroll');
  const list = $('#captions');
  const jump = $('#jump-latest');
  const STATES = {
    idle: ['○', '未开始'], starting: ['◔', '正在启动…'], running: ['●', '正在听'], stopped: ['■', '已停止'], error: ['⚠', '出错'],
  };
  const NOTICE_TEXT = '（此句未能翻译成中文）';
  const STORE_KEY = 'proto011.captions';

  let captions = [];       // {el, text, status: interim|final|notice|interrupted, time, tag}
  let timers = [];
  let ticker = null;
  let run = null;          // {t0 (ms), speed, caseName, rows: [...]}
  let seq = 0;

  // ---------- 时间 ----------
  const pad = (n) => String(n).padStart(2, '0');
  const clock = (sec) => {
    const s = Math.floor(14 * 3600 + sec);
    return `${pad(Math.floor(s / 3600) % 24)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
  };
  const simNow = () => (run ? ((performance.now() - run.t0) / 1000) * run.speed : 0);
  const at = (simSec, fn) => {
    const ms = (simSec / run.speed) * 1000 - (performance.now() - run.t0);
    timers.push(setTimeout(fn, Math.max(0, ms)));
  };

  // ---------- 状态与控件（现有规则） ----------
  function setState(state) {
    body.dataset.state = state;
    $('#status-icon').textContent = STATES[state][0];
    $('#status').textContent = STATES[state][1];
    const busy = state === 'starting' || state === 'running';
    $('#start').disabled = busy;
    $('#stop').disabled = !busy;
    document.querySelectorAll('input[name="input-source"]').forEach((r) => { r.disabled = busy; });
    document.querySelectorAll('input[name="p-case"], input[name="p-speed"]').forEach((r) => { r.disabled = busy; });
    $('#p-many').disabled = busy;
    // 系统声音说明栏：正在听时折叠，其他状态（正在启动除外）展开
    if (state === 'running') $('#system-details').open = false;
    else if (state !== 'starting') $('#system-details').open = true;
  }

  document.querySelectorAll('input[name="input-source"]').forEach((r) => r.addEventListener('change', () => {
    body.dataset.source = r.value;
    $('#system-panel').hidden = r.value !== 'system';
  }));

  // ---------- 字幕区：自动跟随与“回到最新字幕 ↓”（现有规则，距底 ≤ 48 px 视为在底部） ----------
  const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 48;
  const toBottom = () => { scroller.scrollTop = scroller.scrollHeight; jump.hidden = true; };
  function afterChange(wasAtBottom) {
    if (wasAtBottom) toBottom(); else jump.hidden = false;
  }
  scroller.addEventListener('scroll', () => { if (atBottom()) jump.hidden = true; });
  jump.addEventListener('click', toBottom);

  function render(c) {
    c.el.className = `caption ${c.status}`;
    c.el.innerHTML = '';
    if (c.tag) {
      const t = document.createElement('span');
      t.className = 'proto-tag';
      t.textContent = c.tag;
      c.el.append(t);
    }
    c.el.append(document.createTextNode(c.text));
  }
  function addCaption(text, status, tag, time) {
    const wasAtBottom = atBottom();
    const c = { id: ++seq, el: document.createElement('li'), text, status, tag, time };
    captions.push(c);
    list.append(c.el);
    render(c);
    $('#caption-hint').hidden = true;
    afterChange(wasAtBottom);
    persist();
    return c;
  }
  function updateCaption(c, text, status, time) {
    const wasAtBottom = atBottom();
    c.text = text; c.status = status;
    if (time !== undefined) c.time = time;
    render(c);
    afterChange(wasAtBottom);
    persist();
  }

  // ---------- 导出按钮可用状态（现有规则：有定稿字幕即可导出） ----------
  function persist() {
    const finals = captions.filter((c) => c.status === 'final').length;
    $('#export').disabled = finals === 0;
    $('#export-hint').hidden = finals > 0;
    try {
      localStorage.setItem(STORE_KEY, JSON.stringify({
        saved: Date.now(),
        items: captions.map((c) => ({ text: c.text, status: c.status, time: c.time, tag: c.tag })),
      }));
    } catch { /* 本地打开时某些浏览器不允许，小窗与导出页会显示示例数据 */ }
  }
  $('#export-link').addEventListener('click', (e) => { if ($('#export').disabled) e.preventDefault(); });

  // ---------- 数据很多 ----------
  $('#p-many').addEventListener('click', () => {
    for (let i = 0; i < 120; i += 1) {
      addCaption(D.filler[i % D.filler.length], 'final', `此前第 ${i + 1} 条`, clock(-3600 + i * 28));
    }
    $('#p-many').disabled = true;
    $('#p-many').textContent = '已放入 120 条';
  });

  // ---------- 模拟播放 ----------
  function startRun() {
    const caseName = document.querySelector('input[name="p-case"]:checked').value;
    const speed = Number(document.querySelector('input[name="p-speed"]:checked').value);
    // 现有规则：再次开始时，上次未定稿的字幕变为“被中断”
    captions.filter((c) => c.status === 'interim').forEach((c) => updateCaption(c, c.text, 'interrupted'));
    $('#bug-banner').hidden = caseName !== 'bug';
    setState('starting');
    timers.push(setTimeout(() => {
      setState('running');
      run = { t0: performance.now(), speed, caseName, rows: D.meeting.map(() => ({ state: 'wait' })) };
      schedule();
      ticker = setInterval(drawProgress, 250);
      drawProgress();
    }, 800));
  }

  function schedule() {
    let t = 1;
    D.meeting.forEach((s, i) => {
      const start = t;
      const end = t + s.speak;
      const row = run.rows[i];
      const tag = `素材第 ${i + 1} 句`;
      const stuck = run.caseName === 'bug' && i >= 1;
      if (!(run.caseName === 'bug' && i >= 2)) {
        // 临时字幕：边说边出，逐步变长
        const steps = Math.max(3, Math.round(s.speak / 1.2));
        for (let k = 1; k <= steps; k += 1) {
          at(start + (s.speak * k) / (steps + 0.5), () => {
            let text = s.zh.slice(0, Math.max(2, Math.round((s.zh.length * k) / (steps + 0.6))));
            if (k === 1 && s.firstInterim) text = s.firstInterim;
            if (stuck && k > 1) return; // 修复前：第 2 句停在“新的…”
            if (!row.cap) { row.cap = addCaption(text, 'interim', tag); row.state = 'interim'; } else if (row.state === 'interim') updateCaption(row.cap, text, 'interim');
          });
        }
      }
      at(end, () => { row.end = end; });
      if (!stuck) {
        const notice = run.caseName === 'notice' && i === 3;
        const fin = end + (notice ? D.noticeDelay : D.finalDelay);
        at(fin, () => {
          if (notice) updateCaption(row.cap, NOTICE_TEXT, 'notice');
          else updateCaption(row.cap, s.zh, 'final', clock(fin));
          row.state = notice ? 'notice' : 'final';
          row.fin = fin;
        });
      }
      t = end + D.gap;
    });
    run.audioEnd = t - D.gap;
  }

  function stopRun() {
    timers.forEach(clearTimeout);
    timers = [];
    clearInterval(ticker);
    if (run) drawProgress();
    run = null;
    setState('stopped');
  }
  $('#start').addEventListener('click', startRun);
  $('#stop').addEventListener('click', stopRun);

  // ---------- 原型读数：每句说完到定稿的时间（AC2：30 秒内） ----------
  function drawProgress() {
    if (!run) return;
    const now = simNow();
    const tb = $('#p-progress tbody');
    tb.innerHTML = '';
    let done = 0;
    run.rows.forEach((r, i) => {
      const tr = document.createElement('tr');
      let st = '未说'; let cls = ''; let dur = '—';
      if (r.state === 'final' || r.state === 'notice') {
        st = r.state === 'final' ? '定稿' : '提示（未能翻译）';
        cls = 'ok'; done += 1;
        dur = `${(r.fin - r.end).toFixed(1)} 秒 ✓`;
      } else if (r.end !== undefined && !r.cap) {
        st = '说了但没有字幕'; cls = 'bad';
      } else if (r.end !== undefined) {
        const waited = now - r.end;
        st = '临时'; cls = waited > 30 ? 'bad' : 'wait';
        dur = waited > 30 ? '超过 30 秒仍临时 ✗' : `等待定稿 ${waited.toFixed(0)} 秒`;
      } else if (r.state === 'interim') { st = '说话中（临时）'; cls = 'wait'; }
      tr.innerHTML = `<td>${i + 1}</td><td>${r.end !== undefined ? clock(r.end) : '—'}</td><td class="${cls}">${st}</td><td class="${cls}">${dur}</td>`;
      tb.append(tr);
    });
    const sum = $('#p-summary');
    const ended = now >= run.audioEnd;
    const interimLeft = captions.some((c) => c.status === 'interim');
    if (done === run.rows.length) {
      sum.className = 'summary-line ok';
      sum.textContent = `6 / 6 句已定稿，顺序与素材一致；字幕区没有临时字幕。`;
    } else if (ended && now - run.audioEnd > 30 && interimLeft) {
      sum.className = 'summary-line bad';
      sum.textContent = `录音已结束 ${Math.floor(now - run.audioEnd)} 秒，定稿 ${done} / 6，仍有临时字幕（报告中的问题）。`;
    } else {
      sum.className = 'summary-line';
      sum.textContent = `${ended ? '录音已结束' : '播放中'}：已定稿 ${done} / 6`;
    }
  }

  $('#p-tags').addEventListener('change', (e) => body.classList.toggle('no-tags', !e.target.checked));
  $('#proto-ctl').addEventListener('toggle', (e) => body.classList.toggle('ctl-open', e.target.open));
  setState('idle');
  persist();
})();
