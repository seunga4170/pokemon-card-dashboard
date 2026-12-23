const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const {test}=require('node:test');

const source=readFileSync('sync.js','utf8').replace('import(sdkRoot+file)','loadSDK(file)');
const codecSource=readFileSync('collection-codec.js','utf8');
const blank={books:[{id:'local',name:'My binder',capacity:4,slots:[null,{name:'Card',qty:1},null,null]}],wishes:[]};
const tick=()=>new Promise(resolve=>setTimeout(resolve,5));

async function harness({configured=true,initial=null,guest=blank,authPending=false}={}) {
  let raw=initial===null?null:{collection:initial}, userCallback, connectionCallback, remoteCallback, view, alerts=[], patches=[], transactions=0;
  const snapshot=value=>({val:()=>value==null?null:structuredClone(value)});
  const current=path=>path.endsWith('/collectionV2')?raw?.collectionV2??null:raw;
  const publish=()=>remoteCallback?.(snapshot(raw?.collectionV2??null));
  const elements=new Map();
  const body={dataset:{collectionState:'loading'}};
  const element=id=>{if(!elements.has(id))elements.set(id,{dataset:{},textContent:''});return elements.get(id);};
  const sdk={initializeApp:()=>({}),getAuth:()=>({}),getDatabase:()=>({}),ref:(_,path)=>path,
    onAuthStateChanged:(_,callback)=>{userCallback=callback;if(!authPending)callback(null);},
    onValue:(path,callback)=>{
      if(path==='.info/connected'){connectionCallback=callback;callback({val:()=>true});}
      else {remoteCallback=callback;callback(snapshot(current(path)));}
      return ()=>{};
    },
    runTransaction:async(path,update)=>{
      transactions++;
      const next=update(current(path));
      if(next===undefined)return {committed:false,snapshot:snapshot(current(path))};
      raw=next;
      publish();
      return {committed:true,snapshot:snapshot(current(path))};
    },
    get:async path=>snapshot(current(path)),
    update:async(path,patch)=>{
      patches.push(structuredClone(patch));
      if(patch.revision!==raw.collectionV2.revision+1)throw Error('permission_denied');
      const next=structuredClone(raw.collectionV2);
      for(const [key,value] of Object.entries(patch)){
        if(key==='revision')next.revision=value;
        else if(value===null)delete next.records[key.slice(8)];
        else next.records[key.slice(8)]=value;
      }
      raw.collectionV2=next;
      publish();
    },
    GoogleAuthProvider:class {},signInWithPopup:async()=>{},signOut:async()=>userCallback(null)
  };
  const context={window:{firebaseConfig:configured?{apiKey:'test',authDomain:'test',databaseURL:'test',projectId:'test',appId:'test'}:{},addEventListener(){}},document:{body,getElementById:element,querySelectorAll:()=>[],addEventListener(){}},
    console,TextEncoder,setTimeout,clearTimeout,key:'books',wishKey:'wishes',localStorage:{getItem:k=>k==='books'&&guest?JSON.stringify(guest.books):null},
    loadSDK:async()=>sdk,validBooks:Array.isArray,readLocalCollection:()=>structuredClone(guest),
    showCollection:data=>{view=data;},restoreLocalCollection:()=>{view=guest;},navigate(){},notice(){},confirm:()=>true,alert:message=>alerts.push(message),
  };
  vm.createContext(context);
  vm.runInContext(codecSource,context);
  vm.runInContext(source,context);
  await tick();
  const codec=context.window.collectionCodec;
  return {sync:()=>context.window.cloudSync,view:()=>JSON.parse(JSON.stringify(view)),raw:()=>raw,alerts,element,patches,codec,transactions:()=>transactions,body,
    login:async()=>{userCallback({uid:'test',email:'test@example.com'});await tick();},logout:()=>userCallback(null),
    remote:(data,notify=true)=>{raw.collectionV2={revision:raw.collectionV2.revision+1,records:codec.encode(data)};if(notify)publish();},
    connect:value=>connectionCallback({val:()=>value})};
}

test('unconfigured Firebase leaves local storage mode active',async()=>{
  const h=await harness({configured:false});
  assert.equal(h.sync(),undefined);
  assert.match(h.element('syncStatus').textContent,/Firebase/);
  assert.equal(h.body.dataset.collectionState,'ready');
});
test('startup hides collection until auth and cloud data are ready; saving does not hide collection',async()=>{
  const h=await harness({authPending:true});
  assert.equal(h.body.dataset.collectionState,'loading');
  assert.equal(h.element('syncStatus').textContent,'');
  const login=h.login();
  assert.equal(h.body.dataset.collectionState,'loading');
  assert.equal(h.element('accountDot').dataset.state,'loading');
  assert.equal(h.element('syncStatus').textContent,'');
  await login;
  assert.equal(h.body.dataset.collectionState,'ready');
  const saving=h.sync().commit({books:blank.books,wishes:[{name:'New wish'}]});
  assert.equal(h.body.dataset.collectionState,'ready');
  assert.equal(h.element('accountDot').dataset.state,'saving');
  assert.equal(h.element('syncStatus').textContent,'');
  assert.equal(await saving,true);
  h.connect(false);
  assert.equal(h.body.dataset.collectionState,'ready');
  assert.match(h.element('syncStatus').textContent,/오프라인/);
  h.logout();
  assert.equal(h.body.dataset.collectionState,'ready');
  assert.equal(h.element('syncStatus').textContent,'');
});
test('first login migrates the local collection including exact blank slots',async()=>{
  const h=await harness();
  assert.equal(h.element('syncStatus').textContent,'');
  await h.login();
  assert.equal(h.element('syncStatus').textContent,'');
  assert.equal(h.element('accountState').textContent,'클라우드 동기화 완료');
  assert.equal(h.element('accountMenu').hidden,false);
  assert.deepEqual(JSON.parse(JSON.stringify(h.codec.decode(h.raw().collectionV2.records))),blank);
  assert.deepEqual(h.view(),blank);
  const next={books:blank.books,wishes:[{name:'Wish',path:'/card'}]};
  assert.equal(await h.sync().commit(next),true);
  assert.deepEqual(JSON.parse(JSON.stringify(h.codec.decode(h.raw().collectionV2.records))),next);
  assert.deepEqual(Object.keys(h.patches[0]).sort(),['records/manifest','records/w0','revision']);
  h.logout();
  assert.equal(h.sync().active,false);
  assert.equal(h.element('accountMenu').hidden,true);
  assert.deepEqual(h.view(),blank);
  await h.login();
  assert.equal(h.transactions(),1);
  assert.deepEqual(h.view(),next);
});
test('completed sync status hides after two seconds and leaves the ready indicator',async()=>{
  const h=await harness();
  await h.login();
  const state=h.element('accountState');
  const dot=h.element('accountDot');
  assert.equal(state.hidden,false);
  assert.equal(dot.dataset.state,'ready');
  await new Promise(resolve=>setTimeout(resolve,2050));
  assert.equal(state.hidden,true);
  assert.equal(state.textContent,'');
  assert.equal(dot.dataset.state,'ready');
  h.connect(false);
  assert.equal(state.hidden,false);
  assert.equal(dot.dataset.state,'pending');
  h.connect(true);
  assert.equal(state.hidden,false);
  h.connect(false);
  await new Promise(resolve=>setTimeout(resolve,2050));
  assert.equal(state.hidden,false);
  assert.notEqual(state.textContent,'');
  h.logout();
  assert.equal(state.hidden,true);
});
test('existing cloud record takes precedence, remote changes update the view',async()=>{
  const existing={books:[],wishes:[{name:'Cloud'}]};
  const h=await harness({initial:JSON.stringify(existing)});
  await h.login();
  assert.deepEqual(h.view(),existing);
  assert.equal(h.raw().collection,JSON.stringify(existing));
  h.remote(blank);
  assert.deepEqual(h.view(),blank);
});
test('a stale device cannot overwrite a newer cloud record; offline cannot save',async()=>{
  const h=await harness();
  await h.login();
  const remote={books:[],wishes:[{name:'Other device'}]};
  h.remote(remote,false);
  assert.equal(await h.sync().commit({books:[],wishes:[]}),false);
  await tick();
  assert.deepEqual(JSON.parse(JSON.stringify(h.codec.decode(h.raw().collectionV2.records))),remote);
  assert.deepEqual(h.view(),remote);
  h.connect(false);
  assert.equal(await h.sync().commit(blank),false);
  assert.deepEqual(JSON.parse(JSON.stringify(h.codec.decode(h.raw().collectionV2.records))),remote);
});

test('card change sends only one slot and revision, not cover or unrelated binder',async()=>{
  const existing=structuredClone(blank);
  existing.books[0].photo={src:'data:image/webp;base64,'+'a'.repeat(30000),ratio:1,x:50,y:50,zoom:100};
  existing.books.push({id:'other',name:'Other',capacity:4,slots:[null,null,null,null]});
  const h=await harness({initial:JSON.stringify(existing)});
  await h.login();
  const next=structuredClone(existing);
  next.books[0].slots[1].qty=2;
  assert.equal(await h.sync().commit(next),true);
  assert.deepEqual(Object.keys(h.patches[0]).sort(),['records/b6c6f63616c_1','revision']);
  assert.ok(JSON.stringify(h.patches[0]).length<200);
  assert.equal(h.raw().collection,JSON.stringify(existing));
  assert.deepEqual(JSON.parse(JSON.stringify(h.codec.decode(h.raw().collectionV2.records))),next);
});

test('deleting card and adding blank page preserves slot positions and layout',async()=>{
  const h=await harness();await h.login();
  const next=structuredClone(blank);
  next.books[0].slots=[null,null,null,null,null,null,null,null];
  assert.equal(await h.sync().commit(next),true);
  assert.equal(h.patches[0]['records/b6c6f63616c_1'],null);
  assert.deepEqual(JSON.parse(JSON.stringify(h.codec.decode(h.raw().collectionV2.records))),next);
});

test('moving cards between binders is one atomic patch',async()=>{
  const initial=structuredClone(blank);
  initial.books.push({id:'other',name:'Other',capacity:4,slots:[null,null,null,null]});
  const h=await harness({initial:JSON.stringify(initial)});await h.login();
  const next=structuredClone(initial);
  next.books[1].slots[3]=next.books[0].slots[1];next.books[0].slots[1]=null;
  assert.equal(await h.sync().commit(next),true);
  assert.equal(h.patches.length,1);
  assert.deepEqual(Object.keys(h.patches[0]).sort(),['records/b6c6f63616c_1','records/b6f74686572_3','revision']);
  assert.deepEqual(JSON.parse(JSON.stringify(h.codec.decode(h.raw().collectionV2.records))),next);
});
