const assert=require('node:assert/strict');
const {readFileSync}=require('node:fs');
const vm=require('node:vm');
const {test}=require('node:test');

const source=readFileSync('sync.js','utf8').replace('import(sdkRoot+file)','loadSDK(file)');
const blank={books:[{id:'local',name:'My binder',capacity:4,slots:[null,{name:'Card',qty:1},null,null]}],wishes:[]};
const tick=()=>new Promise(resolve=>setTimeout(resolve,5));

async function harness({configured=true,initial=null,guest=blank}={}) {
  let raw=initial, userCallback, connectionCallback, remoteCallback, view, alerts=[];
  const elements=new Map();
  const element=id=>{if(!elements.has(id))elements.set(id,{dataset:{}});return elements.get(id);};
  const sdk={initializeApp:()=>({}),getAuth:()=>({}),getDatabase:()=>({}),ref:(_,path)=>path,
    onAuthStateChanged:(_,callback)=>{userCallback=callback;callback(null);},
    onValue:(path,callback)=>{
      if(path==='.info/connected'){connectionCallback=callback;callback({val:()=>true});}
      else {remoteCallback=callback;callback({val:()=>raw});}
      return ()=>{};
    },
    runTransaction:async(path,update)=>{
      const next=update(raw);
      if(next===undefined)return {committed:false,snapshot:{val:()=>raw}};
      raw=next;
      remoteCallback({val:()=>raw});
      return {committed:true,snapshot:{val:()=>raw}};
    },
    GoogleAuthProvider:class {},signInWithPopup:async()=>{},signOut:async()=>userCallback(null)
  };
  const context={window:{firebaseConfig:configured?{apiKey:'test',authDomain:'test',databaseURL:'test',projectId:'test',appId:'test'}:{},addEventListener(){}},document:{getElementById:element,querySelectorAll:()=>[],addEventListener(){}},
    console,TextEncoder,setTimeout,key:'books',wishKey:'wishes',localStorage:{getItem:k=>k==='books'&&guest?JSON.stringify(guest.books):null},
    loadSDK:async()=>sdk,validBooks:Array.isArray,readLocalCollection:()=>structuredClone(guest),
    showCollection:data=>{view=data;},restoreLocalCollection:()=>{view=guest;},navigate(){},notice(){},confirm:()=>true,alert:message=>alerts.push(message),
  };
  vm.createContext(context);
  vm.runInContext(source,context);
  await tick();
  return {sync:()=>context.window.cloudSync,view:()=>JSON.parse(JSON.stringify(view)),raw:()=>raw,alerts,element,
    login:async()=>{userCallback({uid:'test',email:'test@example.com'});await tick();},logout:()=>userCallback(null),
    remote:(data,notify=true)=>{raw=JSON.stringify(data);if(notify)remoteCallback({val:()=>raw});},
    connect:value=>connectionCallback({val:()=>value})};
}

test('unconfigured Firebase leaves local storage mode active',async()=>{
  const h=await harness({configured:false});
  assert.equal(h.sync(),undefined);
  assert.match(h.element('syncStatus').textContent,/Firebase/);
});
test('first login migrates the local collection including exact blank slots',async()=>{
  const h=await harness();
  assert.equal(h.element('syncStatus').textContent,'');
  await h.login();
  assert.equal(h.element('syncStatus').textContent,'');
  assert.equal(h.element('accountState').textContent,'클라우드 동기화 완료');
  assert.equal(h.element('accountMenu').hidden,false);
  assert.deepEqual(JSON.parse(h.raw()),blank);
  assert.deepEqual(h.view(),blank);
  const next={books:blank.books,wishes:[{name:'Wish',path:'/card'}]};
  assert.equal(await h.sync().commit(next),true);
  assert.deepEqual(JSON.parse(h.raw()),next);
  h.logout();
  assert.equal(h.sync().active,false);
  assert.equal(h.element('accountMenu').hidden,true);
  assert.deepEqual(h.view(),blank);
});
test('existing cloud record takes precedence, remote changes update the view',async()=>{
  const existing={books:[],wishes:[{name:'Cloud'}]};
  const h=await harness({initial:JSON.stringify(existing)});
  await h.login();
  assert.deepEqual(h.view(),existing);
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
  assert.deepEqual(JSON.parse(h.raw()),remote);
  assert.deepEqual(h.view(),remote);
  h.connect(false);
  assert.equal(await h.sync().commit(blank),false);
  assert.deepEqual(JSON.parse(h.raw()),remote);
});
