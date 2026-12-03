const { chromium } = require('/usr/lib/node_modules/playwright');
(async () => { const b = await chromium.launch(); const P='/workspace/agent/repo/.ai-delivery/features/012-v1/prototype/';
 for (const [f,w,h] of [['index.html',1440,900],['pip.html',1440,900],['export-sample.html',1440,900]]) { const p = await b.newPage({viewport:{width:w,height:h}}); await p.goto('file://'+P+f); await p.waitForTimeout(800); await p.screenshot({path:'/tmp/vt/out/proto-'+f.replace('.html','')+'.png'}); }
 await b.close(); })();
