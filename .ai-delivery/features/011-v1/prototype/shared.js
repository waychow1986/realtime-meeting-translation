/* 小窗与导出页共用：读取主页面原型刚才的字幕；没有时使用“修复后、6 句全部定稿”的示例。 */
window.protoCaptions = () => {
  try {
    const raw = JSON.parse(localStorage.getItem('proto011.captions') || 'null');
    if (raw && raw.items && raw.items.length) return { items: raw.items, fromMain: true };
  } catch { /* 忽略，使用示例 */ }
  const times = ['14:00:12', '14:00:18', '14:00:24', '14:00:30', '14:00:36', '14:00:42'];
  return {
    fromMain: false,
    items: window.PROTO_DATA.meeting.map((s, i) => ({ text: s.zh, status: 'final', time: times[i], tag: `素材第 ${i + 1} 句` })),
  };
};
