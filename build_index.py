import os
os.environ["OPENBLAS_NUM_THREADS"]="1"
import json, time
import numpy as np
from PIL import Image
from pathlib import Path
from concurrent.futures import ProcessPoolExecutor
root=Path(__file__).resolve().parent/'training-local'
cache=root/'refs'
out=root.parent/'recognition'
model=json.loads((out/'encoder.json').read_text())
config=model['modelTopology']['model_config']['config']
layers=config['layers'][:91]
assert layers[-1]['name']=='block_9_add'
config['layers']=layers
config['output_layers']=[['block_9_add',0,0]]
layers[0]['config']['batch_input_shape']=[None,128,128,3]
spec=model['weightsManifest'][0]
raw=np.fromfile(out/'encoder.bin','<f4')
weights={}

offset=0
for w in spec['weights']:
    length=int(np.prod(w['shape']))
    name=w['name']
    if any(name.startswith(l['name']+'/') for l in layers):
        weights[name]=raw[offset:offset+length].reshape(w['shape'])

    offset+=length

def encode(x):
    skip={}
    for l in layers[1:]:
        name=l['name']
        kind=l['class_name']
        cfg=l['config']
        def val(key):return weights[name+'/'+key]
        if kind=='ZeroPadding2D':
            x=np.pad(x,((0,1),(0,1),(0,0)))
        elif kind=='BatchNormalization':
            x=(x-val('moving_mean'))*(val('gamma')/np.sqrt(val('moving_variance')+cfg['epsilon']))+val('beta')
        elif kind=='ReLU': np.clip(x,0,6,out=x)
        elif kind=='Add':x=x+skip[l['inbound_nodes'][0][0][0]]
        elif kind=='Conv2D' and cfg['kernel_size']==[1,1]:x=x@val('kernel')[0,0]
        elif kind in ['Conv2D','DepthwiseConv2D']:
            if cfg['padding']=='same':x=np.pad(x,((1,1),(1,1),(0,0)))
            s=cfg['strides'][0]
            y=(x.shape[0]-3)//s+1
            conv=kind=='Conv2D'
            k=val('kernel') if conv else val('depthwise_kernel')[...,0]
            z=np.zeros((y,y,k.shape[-1]),np.float32)
            for i in range(3):
                for j in range(3):
                    block=x[i:i+s*y:s,j:j+s*y:s]
                    z+=block@k[i,j] if conv else block*k[i,j]
            x=z
        else:raise ValueError(kind)
        if name.endswith(('project_BN','_add')):skip[name]=x
    return x.reshape(4,2,4,2,24).mean(axis=(1,3)).flatten()
def feature(i):
    f=cache/f'{i}.webp'
    try:
        with Image.open(f) as im:
            rgb=np.array(im.convert('RGB').resize((128,128),Image.Resampling.BILINEAR),dtype=np.float32)/127.5-1
        small=rgb.reshape(8,16,8,16,3).mean(axis=(1,3))
        vec=np.concatenate([encode(rgb),small.flatten()])
        np.save(cache/f'{i}.npy',vec)
        return i
    except Exception as e: print(i,e,flush=True);return -1
if __name__=='__main__':
    paths=json.loads((out/'paths.json').read_text(encoding='utf-8'))
    count=len(paths)
    catalog=json.loads((root.parent/'cards.js').read_text(encoding='utf-8').split('=',1)[1].strip().rstrip(';'))
    lookup={card['path']:i for i,card in enumerate(catalog)}
    ids=[lookup[path] for path in paths]
    if not all((cache/f'{i}.webp').is_file() for i in ids):
        raise SystemExit('Missing local reference images in training-local/refs')
    with ProcessPoolExecutor(max_workers=4) as pool:
        for result in pool.map(feature,ids,chunksize=8):
            if result<0:raise SystemExit('Image decoding failed')
    features=np.stack([np.load(cache/f'{i}.npy') for i in ids])
    center=features[:,:384].reshape(-1,16,24).mean(axis=0)
    center.tofile(out/'mean.bin')
    parts=[]
    for vectors in [features[:,:384]-center.flatten(),features[:,384:]-features[:,384:].mean(axis=1,keepdims=True)]:
        vectors/=np.maximum(1e-6,np.linalg.norm(vectors,axis=1,keepdims=True))
        parts.append(np.clip(np.round(vectors*480),-127,127).astype('int8'))
    np.concatenate(parts,axis=1).tofile(out/'cards.bin')
    print('done',count)
