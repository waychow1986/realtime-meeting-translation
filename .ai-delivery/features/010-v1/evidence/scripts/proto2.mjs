import { chromium } from 'playwright-core';
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
await p.goto('file:///workspace/agent/repo/.ai-delivery/features/010-v1/prototype/index.html'); await new Promise(r=>setTimeout(r,800));
await p.click('#glossary-open'); await new Promise(r=>setTimeout(r,800));
await p.screenshot({ path: '/workspace/agent/repo/.ai-delivery/features/010-v1/evidence/r3/proto-panel-1440.png' });
await b.close();
