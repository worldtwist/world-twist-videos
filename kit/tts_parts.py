# voice a line in pieces split at "|" with pauses (seconds) between them; Whisper times each piece, so counted/paused lines stay in sync
# script_parts.json: [{id, parts:[[text, pause_after], ...]}]; writes audio/<id>.wav + audio/<id>.json + script.json
import json, os, re, subprocess, numpy as np, soundfile as sf
from kokoro_onnx import Kokoro
B='/root/work/itw'; SP=float(os.environ.get('SPEED','1.3'))
k=Kokoro('/root/tools/kokoro/kokoro-v1.0.onnx','/root/tools/kokoro/voices-v1.0.bin')
L=lambda w:max(1,len(re.sub(r"[^\w]",'',w)))
script=[]
for s in json.load(open(f'{B}/script_parts.json')):
    buf=[]; toks=[]; t=0.0
    for text,pause in s['parts']:
        a,sr=k.create(text,voice='am_michael',speed=SP,lang='en-us')
        # trim silence at both ends (keep 40 ms)
        e=np.abs(a)>0.01; i0=max(0,np.argmax(e)-int(.04*sr)); i1=min(len(a),len(a)-np.argmax(e[::-1])+int(.06*sr)); a=a[i0:i1]
        sf.write('/tmp/p.wav',a,sr)
        subprocess.run('ffmpeg -v error -y -i /tmp/p.wav -af apad=pad_dur=0.5 -ar 16000 -ac 1 /tmp/p16.wav && /root/tools/whisper.cpp/build/bin/whisper-cli -m /root/tools/whisper.cpp/models/ggml-base.en.bin -f /tmp/p16.wav -ml 1 -sow -oj -of /tmp/p >/dev/null 2>&1',shell=True,check=True)
        W=[(x['text'].strip(),min(len(a)/sr-.28,x['offsets']['from']/1000),min(len(a)/sr,x['offsets']['to']/1000)) for x in json.load(open('/tmp/p.json'))['transcription'] if x['text'].strip()]
        ws=[w for w in text.replace('...',' ... ').split() if w!='...']
        if len(W)!=len(ws):
            print('  remap',[w[0] for w in W],ws)
            cs=np.cumsum([0]+[L(w[0]) for w in W]);cs=cs/cs[-1];xs=[];ys=[]
            for i,w in enumerate(W): xs+=[cs[i],cs[i+1]-1e-6]; ys+=[w[1],w[2]]
            sc=np.cumsum([0]+[L(w) for w in ws]);sc=sc/sc[-1]
            W=[(w,float(np.interp(sc[j],xs,ys)),float(np.interp(sc[j+1]-1e-6,xs,ys))) for j,w in enumerate(ws)]
        for w,(x,f,o) in zip(ws,W): toks.append({'text':' '+w,'offsets':{'from':int((t+f)*1000),'to':int((t+o)*1000)}})
        buf+= [a,np.zeros(int(pause*sr))]; t+=len(a)/sr+pause
    a=np.concatenate(buf); sf.write(f"{B}/audio/{s['id']}.wav",a,sr)
    json.dump({'transcription':toks},open(f"{B}/audio/{s['id']}.json",'w'))
    script.append({'id':s['id'],'text':' '.join(p[0] for p in s['parts'])})
    print(s['id'],round(len(a)/sr,2),[(x['text'].strip(),x['offsets']['from']) for x in toks])
json.dump(script,open(f'{B}/script.json','w'),indent=1)
