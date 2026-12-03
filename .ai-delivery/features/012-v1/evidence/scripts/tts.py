import os, sys, urllib.request, wave, io
key=os.environ['AIDH_DEP_SPEECH_KEY']; host=os.environ['AIDH_DEP_SPEECH_TTS_HOST'].split(':')[0]
sents=[
 "Good morning everyone, thank you for joining the weekly project meeting.",
 "Today we will review the release schedule for the mobile application.",
 "The design team finished the new login screen last Friday.",
 "We still need two more engineers to complete the payment module.",
 "Please send your test results to the quality team before Wednesday.",
 "The customer asked us to move the launch date to the end of March.",
 "Let us meet again next Monday at ten o'clock to confirm the plan.",
 "Thank you all, and have a productive week.",
]
out=sys.argv[1]; gap=float(sys.argv[2]) if len(sys.argv)>2 else 2.5
frames=b''; rate=16000
lead=b'\x00\x00'*int(rate*1.5)
frames+=lead
for s in sents:
    ssml=f"<speak version='1.0' xml:lang='en-US'><voice name='en-US-JennyNeural'>{s}</voice></speak>"
    req=urllib.request.Request(f"https://{host}/cognitiveservices/v1",data=ssml.encode(),headers={'Ocp-Apim-Subscription-Key':key,'Content-Type':'application/ssml+xml','X-Microsoft-OutputFormat':'riff-16khz-16bit-mono-pcm','User-Agent':'vt'})
    w=wave.open(io.BytesIO(urllib.request.urlopen(req).read()))
    frames+=w.readframes(w.getnframes())+b'\x00\x00'*int(rate*gap)
frames+=b'\x00\x00'*int(rate*3)
o=wave.open(out,'wb'); o.setnchannels(1); o.setsampwidth(2); o.setframerate(rate); o.writeframes(frames); o.close()
print(len(frames)/2/rate,"s")
