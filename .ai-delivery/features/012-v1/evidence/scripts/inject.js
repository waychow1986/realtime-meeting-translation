(() => {
  const RULES = window.__VT_RULES || {};
  const finals = [];
  const vt = window.__vt = { log: [], timeline: [] };
  const orig = window.fetch.bind(window);
  const nd = (lines) => new Response(lines.map(l => JSON.stringify(l)).join('\n') + '\n', { status: 200, headers: { 'content-type': 'application/x-ndjson' } });
  window.fetch = async function (input, init) {
    try {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      if (url.includes('/api/translations') && init && typeof init.body === 'string') {
        const b = JSON.parse(init.body);
        if (b.kind === 'final') {
          let idx = finals.indexOf(b.text); if (idx < 0) { finals.push(b.text); idx = finals.length - 1; }
          const n = idx + 1; const r = RULES[n] || null;
          vt.log.push({ n, text: b.text, sourceLanguage: b.sourceLanguage, inputSource: b.inputSource, retranslate: !!b.retranslate, at: Date.now(), action: r });
          if (r === 'retryfail') return nd([{ type: 'error', code: 'upstream_unavailable' }]);
          if (r === 'reject') return nd([{ type: 'error', code: 'upstream_rejected' }]);
          if (r === 'hangul') return nd([{ type: 'delta', text: '안녕하세요 여러분 회의를 시작합니다' }, { type: 'done' }]);
        }
      }
    } catch (e) { }
    return orig(input, init);
  };
  const snap = () => {
    const ol = document.getElementById('captions'); if (!ol) return;
    vt.timeline.push({ at: Date.now(), state: document.body.dataset.state, items: [...ol.children].map(li => [li.dataset.segmentId, li.dataset.status, li.dataset.kind || '', li.textContent]) });
  };
  document.addEventListener('DOMContentLoaded', () => {
    const ol = document.getElementById('captions'); if (!ol) return;
    new MutationObserver(snap).observe(ol, { subtree: true, childList: true, characterData: true, attributes: true });
    new MutationObserver(snap).observe(document.body, { attributes: true, attributeFilter: ['data-state'] });
  });
})();
