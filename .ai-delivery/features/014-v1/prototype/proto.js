// 原型脚本：静态页面，数据写死，不连后端。只演示点击“开始”后的状态与提示。
'use strict';

/** 本次新增的提示（R1 已定，第 2 轮）。 */
const MSG_CONNECT = '连不上服务，暂时无法开始翻译。请稍后再点击“开始”重试。';
/** 开始请求被按客户端限流拒绝时的提示（R4 已定，第 2 轮）：单独一条，不与“连不上服务”共用。 */
const MSG_LIMITED = '请求过于频繁，请稍候再点击“开始”。';
/** 现有提示，不变。 */
const MSG_MIC_DENIED = '无法使用麦克风：权限被拒绝。请在浏览器中允许本页面使用麦克风后，再次点击“开始”。';
const MSG_SHARE_CANCELLED = '未开始翻译：没有选择共享内容，或共享授权被拒绝。请再次点击“开始”，在弹窗中选择标签页或整个屏幕，打开共享音频后点击“分享”。';

const LABELS = { idle: '未开始', starting: '正在启动…', running: '正在听', stopped: '已停止', error: '出错' };
const ICONS = { idle: '○', starting: '◔', running: '●', stopped: '■', error: '⚠' };
const LIMIT_SECONDS = 30;

const SENTENCES = [
  { en: 'Good morning everyone, let’s get started.', partial: '大家早上好，', zh: '大家早上好，我们开始吧。' },
  { en: 'First, a quick update on the release schedule.', partial: '首先，简单更新一下', zh: '首先，简单更新一下发布计划。' },
  { en: 'The beta build is ready for internal testing this week.', partial: '测试版本已经准备好', zh: '测试版本已准备好，本周进行内部测试。' },
  { en: 'We fixed most of the issues reported last sprint.', partial: '我们修复了上个迭代', zh: '我们修复了上个迭代报告的大部分问题。' },
  { en: 'Please send me your feedback by Friday.', partial: '请在周五之前', zh: '请在周五之前把反馈发给我。' },
  { en: 'Any questions before we move on?', partial: '在继续之前', zh: '在继续之前大家有什么问题吗？' },
];

const $ = (id) => document.getElementById(id);
const el = {
  start: $('start'), stop: $('stop'), status: $('status'), icon: $('status-icon'), notice: $('notice'),
  captions: $('captions'), hint: $('caption-hint'), scroll: $('caption-scroll'),
  systemPanel: $('system-panel'), systemDetails: $('system-details'),
  prompt: $('browser-prompt'), promptText: $('browser-prompt-text'), allow: $('prompt-allow'), deny: $('prompt-deny'),
  bar: $('browser-bar'), barText: $('browser-bar-text'),
  elapsedClick: $('p-elapsed-click'), elapsedConn: $('p-elapsed-conn'), device: $('p-device'), log: $('p-log'),
};
const sourceRadios = [...document.querySelectorAll('input[name="input-source"]')];

let state = 'idle';
let run = null; // { id, timers: [], clickAt, connAt }
let runSeq = 0;

const pick = (name) => document.querySelector(`input[name="${name}"]:checked`).value;
const speed = () => Number(pick('p-speed'));
const source = () => pick('input-source');
const caseNow = () => pick('p-case');

/** realMs 为实际时长；scaled 为 true 时按“压缩演示”缩短（只缩短等待，不加快字幕）。 */
function later(current, realMs, fn, scaled = true) {
  const t = setTimeout(() => { if (run === current) fn(); }, scaled ? realMs / current.speed : realMs);
  current.timers.push(t);
}

function log(text) {
  const li = document.createElement('li');
  const r = run;
  const secs = r ? ((performance.now() - r.clickAt) * r.speed / 1000).toFixed(1) : '';
  li.textContent = (secs ? `${secs} 秒：` : '') + text;
  el.log.append(li);
  el.log.scrollTop = el.log.scrollHeight;
}

function setState(next) {
  state = next;
  document.body.dataset.state = next;
  el.status.textContent = LABELS[next];
  el.icon.textContent = ICONS[next];
  const active = next === 'starting' || next === 'running';
  el.start.disabled = active;
  el.stop.disabled = !active;
  for (const r of sourceRadios) r.disabled = active;
  if (next === 'running') el.systemDetails.open = false;
  else if (next !== 'starting') el.systemDetails.open = true;
}

function showNotice(text, kind = 'error') {
  el.notice.textContent = text ?? '';
  el.notice.dataset.kind = kind;
  el.notice.hidden = text === null;
}

function setDevice(on) {
  const what = source() === 'system' ? '共享' : '麦克风';
  el.device.innerHTML = on ? `<span class="pill on">${what}使用中</span>` : '<span class="pill off">已释放 / 未占用</span>';
  el.bar.hidden = !on;
  el.barText.textContent = source() === 'system' ? '此页面正在共享标签页及其音频' : '此页面正在使用你的麦克风';
}

function endRun() {
  if (!run) return;
  if (run.connAt === null || state === 'starting') tick(run);
  for (const t of run.timers) clearTimeout(t);
  // 原型简化：运行结束时还没定稿的临时字幕改为灰色斜体（字幕区行为本次不变，以现有页面为准）。
  for (const li of el.captions.querySelectorAll('.caption.interim')) li.className = 'caption interrupted';
  clearInterval(run.ticker);
  run = null;
  el.prompt.hidden = true;
  setDevice(false);
}

function start() {
  if (state === 'starting' || state === 'running') return;
  showNotice(null);
  setState('starting');
  el.log.replaceChildren();
  const current = { id: ++runSeq, timers: [], clickAt: performance.now(), connAt: null, speed: speed(), kase: caseNow() };
  run = current;
  current.ticker = setInterval(() => tick(current), 100);
  log('点击“开始”，状态变为“正在启动…”');
  if ($('p-autogrant').checked) {
    later(current, 400, () => granted(current));
  } else {
    el.promptText.textContent = source() === 'system'
      ? 'localhost 想要共享你的屏幕内容（选择标签页并打开“同时分享标签页中的音频”）'
      : 'localhost 想要使用你的麦克风';
    el.allow.textContent = source() === 'system' ? '分享' : '允许';
    el.deny.textContent = source() === 'system' ? '取消' : '拒绝';
    el.prompt.hidden = false;
    log('浏览器弹出授权窗口（在窗口里停留的时间不计入 30 秒）');
  }
}

function granted(current) {
  el.prompt.hidden = true;
  current.connAt = performance.now();
  setDevice(true);
  log(source() === 'system' ? '已选好共享内容，开始连接服务（30 秒时限从这里起算）' : '已允许麦克风，开始连接服务（30 秒时限从这里起算）');
  log('浏览器 → 服务端：请求语音令牌');
  switch (current.kase) {
    case 'ok':
    case 'load':
    case 'overflow':
      if (current.kase === 'load') log('服务端：另有 20 场会议在翻译；连接被复用，本场不排队');
      if (current.kase === 'overflow') log('服务端：会议多到连接已全部占用（超过 20 场），仍允许开始');
      later(current, 800, () => log('服务端返回语音令牌'));
      later(current, 1800, () => listening(current));
      break;
    case 'token':
      later(current, 2000, () => { log('服务端回复：连不上语音服务，取不到令牌'); failConnect(current); });
      break;
    case 'limited':
      later(current, 300, () => { log('服务端回复：请求过于频繁（按客户端限流）'); failLimited(current); });
      break;
    case 'noresp':
      later(current, LIMIT_SECONDS * 1000, () => { log('等满 30 秒仍没有回复，放弃这次开始'); failConnect(current); });
      break;
    case 'session':
      later(current, 800, () => log('服务端返回语音令牌；开始建立识别会话'));
      later(current, LIMIT_SECONDS * 1000, () => { log('识别会话等满 30 秒仍没有建立起来，放弃这次开始'); failConnect(current); });
      break;
  }
}

function denied(current) {
  log(source() === 'system' ? '取消了共享（现有提示，不变）' : '拒绝了麦克风（现有提示，不变）');
  endRun();
  setState('error');
  showNotice(source() === 'system' ? MSG_SHARE_CANCELLED : MSG_MIC_DENIED);
}

function failConnect(current) {
  log('状态变为“出错”，显示连不上服务的提示；麦克风 / 共享已释放；“开始”重新可用');
  endRun();
  setState('error');
  showNotice(MSG_CONNECT);
}

function failLimited(current) {
  log('状态变为“出错”，显示“请求过于频繁”的提示；麦克风 / 共享已释放；“开始”重新可用');
  endRun();
  setState('error');
  showNotice(MSG_LIMITED);
}

function listening(current) {
  setState('running');
  log('识别会话已建立，状态变为“正在听”');
  clearInterval(current.ticker);
  el.hint.hidden = true;
  let at = 600;
  SENTENCES.forEach((s, i) => {
    const li = document.createElement('li');
    later(current, at, () => {
      li.className = 'caption interim';
      li.textContent = s.partial;
      el.captions.append(li);
      el.scroll.scrollTop = el.scroll.scrollHeight;
    }, false);
    const slow = current.kase === 'overflow' && i === 2;
    const wait = slow ? 20000 / current.speed : 1400;
    if (slow) later(current, at + 300, () => log('第 3 句定稿：等空闲连接……'), false);
    later(current, at + wait, () => {
      if (slow) {
        li.className = 'caption failed';
        li.innerHTML = '<span class="failed-label">⚠ 这句没能翻译</span>';
        const src = document.createElement('span');
        src.lang = 'en';
        src.textContent = s.en;
        li.append(src);
        log('第 3 句定稿等空闲连接超过 20 秒，按现有翻译失败处理');
      } else {
        li.className = 'caption';
        li.textContent = s.zh;
      }
      el.scroll.scrollTop = el.scroll.scrollHeight;
    }, false);
    at += wait + 900;
  });
}

function stop() {
  if (state !== 'starting' && state !== 'running') return;
  log('点击“停止”');
  endRun();
  setState('stopped');
}

function tick(current) {
  if (run !== current) return;
  const now = performance.now();
  el.elapsedClick.textContent = `${((now - current.clickAt) * current.speed / 1000).toFixed(1)} 秒`;
  el.elapsedConn.textContent = current.connAt === null ? '等待授权，未计时'
    : `${((now - current.connAt) * current.speed / 1000).toFixed(1)} / ${LIMIT_SECONDS} 秒`;
}

el.start.addEventListener('click', start);
el.stop.addEventListener('click', stop);
el.allow.addEventListener('click', () => run && granted(run));
el.deny.addEventListener('click', () => run && denied(run));
for (const r of sourceRadios) r.addEventListener('change', () => {
  document.body.dataset.source = source();
  el.systemPanel.hidden = source() !== 'system';
});
$('p-msg-connect').textContent = MSG_CONNECT;
$('p-msg-limited').textContent = MSG_LIMITED;
setState('idle');
