import json,sys
d=sys.argv[1]; tl=json.load(open(d+'/timeline.json'))
states=sorted(set(s['state'] for s in tl)); print('states seen in timeline:',states)
fi=next(i for i,s in enumerate(tl) if any(it[1]=='failed' for it in s['items']))
fs=tl[fi]; fid=next(it[0] for it in fs['items'] if it[1]=='failed')
before={it[0]:it for it in fs['items'] if int(it[0])<int(fid) and it[1]=='final'}
print('failed id',fid,'at snapshot',fi,'; finals before it at that moment:',list(before.values()))
changed=[(s['at'],it) for s in tl[fi:] for it in s['items'] if it[0] in before and it!=before[it[0]]]
print('changes to earlier finals after failure:',changed)
missing=[s['at'] for s in tl[fi:] if not set(before)<=set(it[0] for it in s['items'])]
print('snapshots missing earlier finals:',len(missing))
fstates=[ (s['at'],s['state']) for s in tl[fi:]]
print('states after failure (distinct, in order):',[x for i,x in enumerate([b for a,b in fstates]) if i==0 or x!=[b for a,b in fstates][i-1]])
# failed item stable after judged
fchg=set(tuple(it) for s in tl[fi:] for it in s['items'] if it[0]==fid); print('distinct renderings of failed item after judged:',fchg)
# rendering of that segment before failure
pre=[tuple(it) for s in tl[:fi] for it in s['items'] if it[0]==fid]; print('renderings before failure (last 3 distinct):',list(dict.fromkeys(pre))[-3:])
after=[it for it in tl[-1]['items'] if int(it[0])>int(fid)]; print('after failed id at end:',after)
