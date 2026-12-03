import json,sys
r=json.load(open(sys.argv[1]+'/result.json'))
print('initialHint',r.get('initialHint'));print('firstFail',r.get('firstFail'));print('state',r['state1'])
for i in r['main']: print(' M',i['id'],i['status'],i['kind'],i['text'][:90],i['lang'])
if 'pip' in r: print('pip==main at end:',r['pip']==r['main'],' pipAfterStop==afterStop main:',r.get('pipAfterStop')==r['afterStop']['main'])
print('afterStop',r['afterStop']['state'],' main unchanged by stop:',r['afterStop']['main']==r['main'],' scrollBackSeen',r.get('scrollBackSeen'))
print('styles',json.dumps(r['styles'],ensure_ascii=False))
if 'pipStyles' in r: s=dict(r['pipStyles']);s.pop('text',None);print('pipStyles',s)
print('hintAtEnd',r.get('hintAtEnd'))
for q in r['requests']: print(' R',q['n'],q['retranslate'],q['action'],q['at'],q['inputSource'],q['text'][:70])
for k in ['exportRunning','exportAfter']:
  if r.get(k): print('==',k,r[k]['name']);print(r[k]['text'])
