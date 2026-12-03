/* 原型脚本：模拟播放 meeting 素材，展示翻译失败的句子留在字幕区。静态数据，不连后端。 */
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
  const INTERRUPTED_TEXT = '翻译已中断，请稍后重新开始。'; // 现有提示（messages.ts interrupted）

  let captions = [];       // {el, text, status: interim|final|notice|failed|interrupted, time, tag}
  let timers = [];
  let ticker = null;
  let run = null;          // {t0, speed, plan, rows}
  let state = 'idle';
  let failStreak = 0;      // 现有规则：连续 3 句失败视为翻译不可用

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
  function setState(next) {
    state = next;
    body.dataset.state = next;
    $('#status-icon').textContent = STATES[next][0];
    $('#status').textContent = STATES[next][1];
    const busy = next === 'starting' || next === 'running';
    $('#start').disabled = busy;
    $('#stop').disabled = !busy;
    document.querySelectorAll('input[name="input-source"]').forEach((r) => { r.disabled = busy; });
    document.querySelectorAll('input[name="p-case"], input[name="p-speed"]').forEach((r) => { r.disabled = busy; });
    $('#p-many').disabled = busy || $('#p-many').dataset.done === '1';
    if (next === 'running') $('#system-details').open = false;
    else if (next !== 'starting') $('#system-details').open = true;
    persist();
  }

  document.querySelectorAll('input[name="input-source"]').forEach((r) => r.addEventListener('change', () => {
    body.dataset.source = r.value;
    $('#system-panel').hidden = r.value !== 'system';
  }));
  document.querySelectorAll('input[name="p-size"]').forEach((r) => r.addEventListener('change', () => {
    document.documentElement.style.setProperty('--cs', r.value);
  }));

  // ---------- 字幕区：自动跟随与“回到最新字幕 ↓”（现有规则，距底 ≤ 48 px 视为在底部） ----------
  const atBottom = () => scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight <= 48;
  const toBottom = () => { scroller.scrollTop = scroller.scrollHeight; jump.hidden = true; };
  const afterChange = (wasAtBottom) => { if (wasAtBottom) toBottom(); else jump.hidden = false; };
  scroller.addEventListener('scroll', () => { if (atBottom()) jump.hidden = true; });
  jump.addEventListener('click', toBottom);

  function addCaption(text, status, tag, time) {
    const wasAtBottom = atBottom();
    const c = { el: document.createElement('li'), text, status, tag, time };
    captions.push(c);
    list.append(c.el);
    window.renderCaption(c.el, c, true);
    $('#caption-hint').hidden = true;
    afterChange(wasAtBottom);
    persist();
    return c;
  }
  function updateCaption(c, text, status, time) {
    const wasAtBottom = atBottom();
    c.text = text; c.status = status;
    if (time !== undefined) c.time = time;
    window.renderCaption(c.el, c, true);
    afterChange(wasAtBottom);
    persist();
  }

  // ---------- 导出按钮可用状态：有中文定稿字幕或没能翻译的句子即可导出（本次调整，见 R3） ----------
  function persist() {
    const exportable = captions.filter((c) => c.status === 'final' || c.status === 'failed').length;
    $('#export').disabled = exportable === 0;
    $('#export-hint').hidden = exportable > 0;
    try {
      localStorage.setItem(window.PROTO_KEY, JSON.stringify({
        saved: Date.now(), state,
        items: captions.map((c) => ({ text: c.text, status: c.status, time: c.time, tag: c.tag })),
      }));
    } catch { /* 本地打开时某些浏览器不允许，小窗与导出页会显示示例数据 */ }
  }
  $('#export-link').addEventListener('click', (e) => { if ($('#export').disabled) e.preventDefault(); });

  // ---------- 数据很多 ----------
  $('#p-many').addEventListener('click', () => {
    const early = [];
    for (let i = 0; i < 120; i += 1) {
      const failed = i % 17 === 9;
      const text = failed ? D.fillerFailed[i % D.fillerFailed.length] : D.filler[i % D.filler.length];
      const c = { el: document.createElement('li'), text, status: failed ? 'failed' : 'final', tag: `此前第 ${i + 1} 条`, time: clock(-3600 + i * 28) };
      window.renderCaption(c.el, c, true);
      early.push(c);
    }
    // 放在已有字幕之前（模拟会议早些时候的内容），保持发言顺序
    captions = early.concat(captions);
    list.prepend(...early.map((c) => c.el));
    $('#caption-hint').hidden = true;
    toBottom();
    persist();
    $('#p-many').dataset.done = '1';
    $('#p-many').disabled = true;
    $('#p-many').textContent = '已放入 120 条';
  });

  // ---------- 模拟播放 ----------
  function startRun() {
    const caseName = document.querySelector('input[name="p-case"]:checked').value;
    const speed = Number(document.querySelector('input[name="p-speed"]:checked').value);
    // 现有规则：再次开始时，上次未定稿的字幕变为“被中断”
    captions.filter((c) => c.status === 'interim').forEach((c) => updateCaption(c, c.text, 'interrupted'));
    $('#notice').hidden = true;
    failStreak = 0;
    setState('starting');
    timers.push(setTimeout(() => {
      run = { t0: performance.now(), speed, plan: D.cases[caseName].plan, rows: D.meeting.map(() => ({ st: '未说' })) };
      setState('running');
      schedule();
      ticker = setInterval(drawProgress, 250);
      drawProgress();
    }, 800));
  }

  function fail(row, i, fin) {
    updateCaption(row.cap, D.meeting[i].en, 'failed', clock(fin));
    row.st = '没能翻译'; row.cls = 'bad'; row.show = '原文 + 这句没能翻译';
    failStreak += 1;
    if (failStreak >= 3) endWithError();
  }

  function schedule() {
    let t = 1;
    D.meeting.forEach((s, i) => {
      const start = t;
      const end = t + s.speak;
      const row = run.rows[i];
      const tag = `素材第 ${i + 1} 句`;
      const outcome = run.plan[i] || 'ok';
      // 临时字幕：边说边出，逐步变长（现有行为）
      const steps = Math.max(3, Math.round(s.speak / 1.2));
      for (let k = 1; k <= steps; k += 1) {
        at(start + (s.speak * k) / (steps + 0.5), () => {
          const text = s.zh.slice(0, Math.max(2, Math.round((s.zh.length * k) / (steps + 0.6))));
          if (!row.cap) row.cap = addCaption(text, 'interim', tag);
          else updateCaption(row.cap, text, 'interim');
          row.st = '说话中'; row.show = '临时字幕';
        });
      }
      at(end, () => { row.end = end; row.st = '定稿翻译中'; });
      if (outcome === 'ok') {
        const fin = end + D.finalDelay;
        at(fin, () => {
          updateCaption(row.cap, s.zh, 'final', clock(fin));
          row.st = '成功'; row.cls = 'ok'; row.show = '中文定稿';
          failStreak = 0;
        });
      } else if (outcome === 'notice') {
        const fin = end + D.noticeDelay;
        at(fin, () => {
          updateCaption(row.cap, NOTICE_TEXT, 'notice');
          row.st = '非中文（重译后仍是）'; row.cls = 'wait'; row.show = '（此句未能翻译成中文）';
          failStreak = 0;
        });
      } else if (outcome === 'reject') {
        const fin = end + D.rejectDelay;
        at(fin, () => { row.st = '被拒绝（不重试）'; fail(row, i, fin); });
      } else {
        const first = end + D.firstFailDelay;
        const fin = first + D.retryWait + D.retryFailDelay;
        at(first, () => { row.st = '首次失败，等待重试'; row.cls = 'wait'; row.show = '仍显示最后一条临时字幕'; });
        at(first + D.retryWait, () => { row.st = '重试中'; });
        at(fin, () => { row.st = '重试也失败'; fail(row, i, fin); });
      }
      t = end + D.gap;
    });
    run.audioEnd = t - D.gap;
    run.lastAt = run.audioEnd + D.noticeDelay + 1;
    at(run.lastAt, () => drawProgress(true));
  }

  function halt() {
    timers.forEach(clearTimeout);
    timers = [];
    clearInterval(ticker);
    if (run) drawProgress(true);
    run = null;
  }
  function stopRun() { halt(); setState('stopped'); }
  function endWithError() {
    // 现有规则：连续 3 句失败视为翻译不可用，结束运行，进入“出错”并显示翻译中断提示
    halt();
    $('#notice').textContent = INTERRUPTED_TEXT;
    $('#notice').hidden = false;
    setState('error');
  }
  $('#start').addEventListener('click', startRun);
  $('#stop').addEventListener('click', stopRun);

  // ---------- 原型读数 ----------
  function drawProgress(final) {
    if (!run) return;
    const tb = $('#p-progress tbody');
    tb.innerHTML = '';
    run.rows.forEach((r, i) => {
      const tr = document.createElement('tr');
      tr.innerHTML = `<td>${i + 1}</td><td>${r.end !== undefined ? clock(r.end) : '—'}</td><td class="${r.cls || ''}">${r.st}</td><td>${r.show || '—'}</td>`;
      tb.append(tr);
    });
    const failed = captions.filter((c) => c.status === 'failed' && c.tag && c.tag.startsWith('素材')).length;
    const sum = $('#p-summary');
    const now = simNow();
    sum.className = 'summary-line';
    if (state === 'error') {
      sum.className = 'summary-line bad';
      sum.textContent = `连续 3 句没能翻译，本次运行结束（出错）。这 3 句都留在字幕区。`;
    } else if (final === true || now >= run.lastAt) {
      sum.className = 'summary-line ok';
      sum.textContent = failed ? `播放结束：${failed} 句没能翻译，仍在原位置显示原文；其余照常。` : '播放结束：全部照常显示。';
    } else {
      sum.textContent = `播放中${failed ? `：已有 ${failed} 句没能翻译` : ''}`;
    }
  }

  $('#p-tags').addEventListener('change', (e) => body.classList.toggle('no-tags', !e.target.checked));
  $('#proto-ctl').addEventListener('toggle', (e) => body.classList.toggle('ctl-open', e.target.open));
  setState('idle');
})();
