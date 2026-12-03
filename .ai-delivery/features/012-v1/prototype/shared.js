/* 小窗与导出页共用：读取主页面原型刚才的字幕；没有时使用“第 3 句翻译失败、第 5 句未能翻译成中文”的示例。 */
window.PROTO_KEY = 'proto012.captions';
window.protoCaptions = () => {
  try {
    const raw = JSON.parse(localStorage.getItem(window.PROTO_KEY) || 'null');
    if (raw && raw.items && raw.items.length) return { items: raw.items, state: raw.state, fromMain: true };
  } catch { /* 忽略，使用示例 */ }
  const D = window.PROTO_DATA;
  const times = ['14:00:12', '14:00:18', '14:00:27', '14:00:30', '14:00:39', '14:00:42'];
  return {
    fromMain: false,
    state: 'running',
    items: D.meeting.map((s, i) => {
      if (i === 2) return { status: 'failed', text: s.en, time: times[i], tag: `素材第 ${i + 1} 句` };
      if (i === 4) return { status: 'notice', text: '（此句未能翻译成中文）', time: times[i], tag: `素材第 ${i + 1} 句` };
      return { status: 'final', text: s.zh, time: times[i], tag: `素材第 ${i + 1} 句` };
    }),
  };
};
/* 一条字幕的画面（主页面、小窗共用同一写法，保证一致） */
window.renderCaption = (li, c, withTag) => {
  li.className = `caption ${c.status}`;
  li.innerHTML = '';
  li.removeAttribute('lang');
  if (withTag && c.tag) {
    const t = document.createElement('span');
    t.className = 'proto-tag';
    t.textContent = c.tag;
    li.append(t);
  }
  if (c.status === 'failed') {
    const label = document.createElement('span');
    label.className = 'failed-label';
    label.textContent = '⚠ 这句没能翻译';
    const src = document.createElement('span');
    src.className = 'failed-source';
    src.lang = 'en';
    src.textContent = c.text;
    li.append(label, src);
  } else {
    li.append(document.createTextNode(c.text));
  }
};
/* 导出文件内容（现有格式 + 本次新增的失败句子行） */
window.exportLines = (items) => {
  const rows = items.filter((c) => c.status === 'final' || c.status === 'failed');
  // 现有规则：时间不倒序——某条晚于其后各条时，写其后各条中最早的时刻
  const toSec = (t) => { const [h, m, s] = t.split(':').map(Number); return h * 3600 + m * 60 + s; };
  const out = [];
  let minAfter = Infinity;
  for (let i = rows.length - 1; i >= 0; i -= 1) {
    const sec = Math.min(toSec(rows[i].time), minAfter);
    minAfter = sec;
    const pad = (n) => String(n).padStart(2, '0');
    const time = `${pad(Math.floor(sec / 3600) % 24)}:${pad(Math.floor(sec / 60) % 60)}:${pad(sec % 60)}`;
    const text = rows[i].text.replace(/\r\n|\r|\n|\u2028|\u2029/g, ' ');
    out.unshift({ failed: rows[i].status === 'failed', line: rows[i].status === 'failed' ? `${time} 【这句没能翻译】原文：${text}` : `${time} ${text}` });
  }
  return out;
};
