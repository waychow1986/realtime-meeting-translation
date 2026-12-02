import { writeFileSync } from 'node:fs';
const esc = (s) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
export async function synth(out, parts, gap = 1500) {
  const host = process.env.AIDH_DEP_SPEECH_TTS_HOST, key = process.env.AIDH_DEP_SPEECH_KEY;
  const body = parts.map(([voice, lang, s]) => `<voice name="${voice}"><lang xml:lang="${lang}"><prosody rate="-5%">${esc(s)}</prosody></lang><break time="${gap}ms"/></voice>`).join('');
  const ssml = `<speak version="1.0" xml:lang="en-US" xmlns="http://www.w3.org/2001/10/synthesis" xmlns:mstts="http://www.w3.org/2001/mstts">${body}<voice name="en-US-GuyNeural"><break time="2500ms"/></voice></speak>`;
  const res = await fetch(`https://${host.replace(/:443$/, '')}/cognitiveservices/v1`, { method: 'POST', headers: { 'Ocp-Apim-Subscription-Key': key, 'Content-Type': 'application/ssml+xml', 'X-Microsoft-OutputFormat': 'riff-16khz-16bit-mono-pcm', 'User-Agent': 'rtmt-independent-test' }, body: ssml });
  if (!res.ok) throw new Error('TTS HTTP ' + res.status + ' ' + (await res.text()).slice(0, 200));
  const buf = Buffer.from(await res.arrayBuffer()); writeFileSync(out, buf);
  console.log(out, buf.length, 'bytes', (buf.length - 44) / 32000, 's');
}
const EN = 'en-US-GuyNeural';
if (process.argv[2] === 'gen') {
  await synth('/tmp/vt/en.wav', [
    [EN, 'en-US', 'Good morning everyone, today we will talk about the Apollo project.'],
    [EN, 'en-US', 'The Apollo team finished the first test, and Apollo is now ready for the next stage.'],
    [EN, 'en-US', 'We deployed all of our services on Kubernetes yesterday.'],
    [EN, 'en-US', 'The Helix dashboard is ready for review.'],
    [EN, 'en-US', 'We also tested the Helixa prototype from our partner.'],
    [EN, 'en-US', 'Please send the Apollo report to me before Friday.'],
  ]);
  await synth('/tmp/vt/jk.wav', [
    ['ja-JP-NanamiNeural', 'ja-JP', 'Apolloのチームは来週新しいバージョンをリリースします。'],
    ['ko-KR-SunHiNeural', 'ko-KR', 'Apollo는 다음 주에 새 버전을 출시합니다.'],
    [EN, 'en-US', 'The Apollo team will release a new version next week.'],
  ], 2000);
}
