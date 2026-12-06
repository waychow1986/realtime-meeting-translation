const { chromium } = require('playwright'); const EV = require('./lib').EV;
const P = 'file:///workspace/agent/repo/.ai-delivery/features/014-v1/prototype/index.html';
(async () => {
  const b = await chromium.launch(); 
  for (const [cas, wait, name] of [['token', 1500, 'token'], ['noresp', 800, 'noresp-starting'], ['limited', 1500, 'limited'], ['overflow', 40000, 'overflow']]) {
    const p = await b.newPage({ viewport: { width: 1440, height: 900 } });
    await p.goto(P);
    await p.check(`input[name=p-case][value=${cas}]`); await p.check('#p-autogrant');
    await p.click('#start'); await p.waitForTimeout(wait);
    await p.screenshot({ path: `${EV}/proto-${name}-1440.png` });
    console.log(name, await p.$eval('#status', e => e.innerText), await p.$eval('#notice', e => e.hidden ? '(hidden)' : e.innerText));
    await p.close();
  }
  await b.close();
})();
