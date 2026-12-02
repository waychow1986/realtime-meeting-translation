import { synth } from './tts.mjs';
const JA = 'ja-JP-NanamiNeural', KO = 'ko-KR-SunHiNeural', EN = 'en-US-GuyNeural';
await synth('/tmp/vt2/jke.wav', [
  [JA, 'ja-JP', 'Apolloのチームは来週新しいバージョンをリリースします。'],
  [KO, 'ko-KR', 'Apollo는 다음 주에 새 버전을 출시합니다.'],
  [EN, 'en-US', 'The Apollo team finished the first test, and Apollo is now ready for the next stage.'],
  [JA, 'ja-JP', '金曜日までにApolloの報告書を送ってください。'],
  [EN, 'en-US', 'Please send the Apollo report to me before Friday.'],
], 2000);
