# Re-align Whisper word timings to the script words when Whisper merged/split words
# (character-proportional mapping inside the line). Only touches lines whose counts differ.
import json, re, numpy as np
base = '/root/work/itw'
for s in json.load(open(f'{base}/script.json')):
    ws = [w for w in s['text'].replace('...', ' ... ').split() if w != '...']
    p = f"{base}/audio/{s['id']}.json"
    d = json.load(open(p))
    toks = [x for x in d['transcription'] if x['text'].strip()]
    if len(toks) == len(ws):
        continue
    L = lambda w: max(1, len(re.sub(r"[^\w]", '', w)))
    # whisper: cumulative char fraction -> time
    cs = np.cumsum([0] + [L(x['text']) for x in toks]); cs = cs / cs[-1]
    xs, ys = [], []
    for i, x in enumerate(toks):
        xs += [cs[i], cs[i + 1] - 1e-6]; ys += [x['offsets']['from'], x['offsets']['to']]
    sc = np.cumsum([0] + [L(w) for w in ws]); sc = sc / sc[-1]
    new = []
    for j, w in enumerate(ws):
        a = float(np.interp(sc[j], xs, ys)); b = float(np.interp(sc[j + 1] - 1e-6, xs, ys))
        new.append({'text': ' ' + w, 'offsets': {'from': int(a), 'to': int(b)}})
    d['transcription'] = new
    json.dump(d, open(p, 'w'))
    print('fixed', s['id'], [(n['text'], n['offsets']['from'], n['offsets']['to']) for n in new])
