import json, statistics as st, math
E='/workspace/agent/repo/.ai-delivery/features/014-v1/evidence/load/'
d=json.load(open(E+'raw.json'))
def pct(a,p):
    a=sorted(a); 
    return a[min(len(a)-1,int(math.ceil(p/100*len(a)))-1)] if a else None
def stats(rs):
    ok=[r for r in rs if r['ok']]
    fails=[r for r in rs if not r['ok']]
    first_fail=[r for r in rs if r['firstAttempt'].get('end')!='done']
    ttfd=[r['firstAttempt']['ttfd'] for r in rs if r['firstAttempt'].get('ttfd') is not None]
    tot=[r['firstAttempt']['ms'] for r in rs if r['firstAttempt'].get('end')=='done']
    codes={}
    for r in rs:
        k=r['firstAttempt'].get('end') or ('http%s'%r['firstAttempt'].get('http') if r['firstAttempt'].get('http') else r['firstAttempt'].get('neterr'))
        codes[k]=codes.get(k,0)+1
    return dict(finals=len(rs), ok=len(ok), failedAfterRetry=len(fails), firstAttemptNotDone=len(first_fail),
        timeoutsFirstAttempt=sum(1 for r in rs if r['firstAttempt'].get('end')=='timeout'),
        firstAttemptOutcomes=codes,
        ttfdMs=dict(median=st.median(ttfd) if ttfd else None, p95=pct(ttfd,95), max=max(ttfd) if ttfd else None),
        totalMs=dict(median=st.median(tot) if tot else None, p95=pct(tot,95), max=max(tot) if tot else None))
def fisher_one_sided(a_fail,a_n,b_fail,b_n):
    # P(load failures >= observed | margins) hypergeometric
    K=a_fail+b_fail; N=a_n+b_n
    def C(n,k): return math.comb(n,k) if 0<=k<=n else 0
    tot=C(N,K)
    return sum(C(b_n,x)*C(a_n,K-x) for x in range(b_fail,min(K,b_n)+1))/tot
recs=d['recs']; base=[r for r in recs if r['phase']=='baseline']; load=[r for r in recs if r['phase']=='load']
LT=d.get('LOAD_T'); LE=d.get('LOAD_END')
out=dict(window=dict(startedAt=d['startedAt'], baselineStartOffsetMs=d.get('BASE_T'), loadStartOffsetMs=LT, loadEndOffsetMs=LE))
out['baseline']=stats(base); out['load']=stats(load)
if LT:
    mid=LT+300000
    out['loadFirstHalf']=stats([r for r in load if r['at']<mid]); out['loadSecondHalf']=stats([r for r in load if r['at']>=mid])
out['fisherFailureP']=fisher_one_sided(len(base)-sum(r['ok'] for r in base),len(base),len(load)-sum(r['ok'] for r in load),len(load))
out['fisherTimeoutP']=fisher_one_sided(out['baseline']['timeoutsFirstAttempt'],len(base),out['load']['timeoutsFirstAttempt'],len(load))
# per meeting 2-min windows
win={}
for m in range(20):
    rs=sorted([r for r in load if r['meeting']==m], key=lambda r:r['at'])
    if not rs: win[m]='no finals'; continue
    s0=rs[0]['at']; w=[0]*5
    for r in rs:
        i=int((r['at']-s0)//120000)
        if i<5 and r['ok']: w[i]+=1
    win[m]=w
out['okFinalsPerMeetingPer2minWindow']=win
out['meetingsWithEveryWindowOk']=sum(1 for v in win.values() if isinstance(v,list) and all(x>=1 for x in v))
tk=d['tokens']; out['tokens']=dict(loadFirst=[t['status'] for t in tk if t['phase']=='load'], refresh=[t['status'] for t in tk if t['phase'].endswith('refresh')], responseKeys=sorted({','.join(t.get('keys',[])) for t in tk}))
out['partials']=dict(n=len(d['partials']), abortedAfterFirstDelta=sum(1 for p in d['partials'] if p.get('aborted')), other=[{k:v for k,v in p.items() if k!='sample'} for p in d['partials'] if not p.get('aborted')])
h=d['health']; out['healthz']=dict(n=len(h), allOk=all(x['status']==200 for x in h), maxMs=max(x.get('ms',0) for x in h))
out['networkErrors']=sum(1 for r in recs if r['firstAttempt'].get('neterr') or r['final'].get('neterr'))
out['browserMeetings']=[{k:v for k,v in b.items() if k!='captions'} | {'chineseFinals': sum(1 for c in b.get('captions',[]) if c['status']=='final')} for b in d['browser']]
json.dump(out,open(E+'summary.json','w'),ensure_ascii=False,indent=1)
print(json.dumps(out,ensure_ascii=False,indent=1))
