'use strict';
(() => {
  const config=window.firebaseConfig;
  const status=document.getElementById('syncStatus');
  const account=document.getElementById('syncAccount');
  const login=document.getElementById('syncLogin');
  const logout=document.getElementById('syncLogout');
  const importButton=document.getElementById('syncImport');
  const menu=document.getElementById('accountMenu');
  const accountState=document.getElementById('accountState');
  const dot=document.getElementById('accountDot');
  function setCollectionState(state) {
    document.body.dataset.collectionState=state;
    document.getElementById('collectionLoadingText').textContent=state==='error'?'바인더를 불러오지 못했어요.':'내 바인더를 불러오는 중…';
  }
  const configured=['apiKey','authDomain','databaseURL','projectId','appId'].every(k=>typeof config?.[k]==='string' && config[k].trim());
  if(!configured) {
    setCollectionState('ready');
    status.textContent='Firebase 연결 필요';
    return;
  }

  const sync=window.cloudSync={active:true,busy:false,commit:async()=>false};
  let session=null, connected=false, authReady=false, signing=false;
  let statusTimer;
  let SDK, auth, database, dbRef;
  const sdkRoot='https://www.gstatic.com/firebasejs/13.5.1/';

  function localExists() {
    try {return [key,wishKey,'pokemon-binder-v3','pokemon-binder-v2','pokemon-evolution-dashboard-v1'].some(k=>localStorage.getItem(k)!==null)} catch {return false}
  }
  function lock(value) {
    // Keep the account menu accessible during loading/errors so logout is still available.
    document.querySelectorAll('main,dialog,header .brand,header #findCard,header .yellow').forEach(el=>el.inert=value);
    login.disabled=value||signing||!authReady;
    logout.disabled=value&&!!session?.saving;
    importButton.disabled=value;
  }
  document.addEventListener('cancel',event=>{if(sync.busy)event.preventDefault()},true);
  document.addEventListener('click',event=>{if(menu.open&&!menu.contains(event.target))menu.open=false});
  document.addEventListener('keydown',event=>{if(event.key==='Escape'&&menu.open){menu.open=false;menu.querySelector('summary')?.focus()}});
  window.addEventListener('beforeunload',event=>{
    if(sync.busy){event.preventDefault();event.returnValue='';}
  });
  function refreshStatus() {
    if(!session)return;
    clearTimeout(statusTimer);
    let message, state='pending';
    if(session.saving){message='클라우드에 저장 중…';state='saving';}
    else if(session.failed){message='동기화 오류 · 새로고침 또는 로그아웃';state='error';}
    else if(!session.ready){message='카드 기록 불러오는 중…';state='loading';}
    else if(!connected)message='오프라인 · 연결 후 저장 가능';
    else {message='클라우드 동기화 완료';state='ready';}
    accountState.textContent=message;
    accountState.hidden=false;
    dot.dataset.state=state;
    dot.title=message;
    status.textContent=state==='error'||state==='pending'?message:'';
    if(state==='ready') {
      statusTimer=setTimeout(()=>{
        accountState.textContent='';
        accountState.hidden=true;
      },2000);
    }
    importButton.hidden=!session.ready||!localExists();
    importButton.disabled=!connected||!session.ready||session.saving||session.failed;
  }
  const codec=window.collectionCodec;
  function decode(raw) {
    if(!raw||!Number.isSafeInteger(raw.revision)||raw.revision<0)throw Error('Invalid revision');
    return codec.decode(raw.records);
  }
  function fail(s,error) {
    if(session!==s)return;
    console.error('Firebase sync:',error);
    s.failed=true;
    s.ready=false;
    sync.busy=false;
    if(document.body.dataset.collectionState==='loading')setCollectionState('error');
    lock(true);
    logout.disabled=false;
    refreshStatus();
  }
  function applyRemote(s,raw) {
    if(session!==s||s.failed)return;
    if(raw===null)throw Error('Cloud collection disappeared');
    if(s.raw&&raw.revision<=s.raw.revision)return;
    const data=decode(raw);
    s.raw=raw;
    showCollection(data);
  }
  function flush(s) {
    if(session!==s||s.saving||s.failed||!s.ready)return;
    try {applyRemote(s,s.latest)} catch(error){fail(s,error)}
  }
  async function initializeCollection(s,raw) {
    if(raw===null) {
      // One-time atomic migration at the account root: preserve the legacy string byte-for-byte,
      // read its latest value on transaction retries, and never overwrite another device's V2.
      const existing=(await SDK.get(s.userRef)).val();
      if(session!==s)return;
      if(existing?.collectionV2)raw=existing.collectionV2;
      else {
        let guest={books:[],wishes:[]};
        if(existing?.collection==null&&localExists()&&confirm('이 계정에 저장된 기록이 없어요. 이 기기의 바인더와 위시리스트를 가져올까요? 원본은 유지됩니다.'))guest=readLocalCollection();
        const result=await SDK.runTransaction(s.userRef,current=>{
          if(current?.collectionV2)return undefined;
          // The initial callback can see null before its cache has loaded. The server
          // retries using the authoritative value if the transaction hash differs.
          const base=current??existing;
          const data=base?.collection==null?guest:JSON.parse(base.collection);
          return {...base,collectionV2:{revision:0,records:codec.encode(data)}};
        },{applyLocally:false});
        raw=result.snapshot.val()?.collectionV2??(await SDK.get(s.ref)).val();
      }
      if(session!==s)return;
      if(raw===null)throw Error('Initialization failed');
    }
    if(session!==s)return;
    // The first subscription stays active, including during initialization.
    const actual=s.latest&&s.latest.revision>raw.revision?s.latest:raw;
    showCollection(decode(actual));
    s.raw=s.latest=actual;
    s.ready=true;
    sync.busy=false;
    setCollectionState('ready');
    lock(false);
    refreshStatus();
  }

  function switchUser(user) {
    session?.unsubscribe?.();
    clearTimeout(statusTimer);
    accountState.textContent='';
    accountState.hidden=true;
    session=null;
    authReady=true;
    signing=false;
    sync.busy=false;
    menu.open=false;
    if(!user) {
      sync.active=false;
      menu.hidden=account.hidden=logout.hidden=importButton.hidden=true;
      login.hidden=false;
      restoreLocalCollection();
      setCollectionState('ready');
      status.textContent='';
      lock(false);
      return;
    }
    sync.active=true;
    login.hidden=true;
    menu.hidden=logout.hidden=account.hidden=false;
    account.textContent=user.email||user.displayName||'Google 계정';
    // Clear the previous user's view before requesting the new user's data.
    setCollectionState('loading');
    showCollection({books:[],wishes:[]});
    const s=session={userRef:dbRef(database,'users/'+user.uid),ref:dbRef(database,'users/'+user.uid+'/collectionV2'),raw:null,latest:null,ready:false,failed:false,saving:false,initializing:false};
    lock(true);
    refreshStatus();
    s.unsubscribe=SDK.onValue(s.ref,snapshot=>{
      if(session!==s||s.failed)return;
      s.latest=snapshot.val();
      if(!s.initializing) {
        s.initializing=true;
        initializeCollection(s,s.latest).catch(error=>fail(s,error));
      } else if(s.ready&&!s.saving)flush(s);
    },error=>fail(s,error));
  }

  // Atomically write only changed records with a revision checked by database rules.
  // A stale device's whole patch is rejected; no card or page can be partly overwritten.
  sync.commit=async data=>{
    const s=session;
    if(!s?.ready||s.failed||s.saving||!connected) {
      alert('아직 동기화할 수 없어요. 인터넷 연결과 저장 상태를 확인한 후 다시 시도해 주세요.');
      return false;
    }
    const expected=s.raw;
    let records, patch;
    try {records=codec.encode(data);patch=codec.diff(expected.records,records)} catch {alert('저장할 수 없는 기록이 있어요. 표지 사진이나 바인더 수를 확인해 주세요.');return false}
    if(!Object.keys(patch).length)return true;
    const next={revision:expected.revision+1,records};
    patch.revision=next.revision;
    s.saving=sync.busy=true;
    lock(true);
    refreshStatus();
    try {
      await SDK.update(s.ref,patch);
      if(session!==s||s.failed)return false;
      s.raw=next;
      if(!s.latest||s.latest.revision<=expected.revision)s.latest=next;
      return true;
    } catch(error) {
      if(session===s) {
        console.error('Firebase save:',error);
        try {
          const latest=(await SDK.get(s.ref)).val();
          if(session!==s)return false;
          s.latest=latest;
          if(latest&&latest.revision>expected.revision)alert('다른 기기에서 기록이 바뀌었어요. 최신 기록을 불러올게요. 변경 사항을 다시 적용해 주세요.');
          else alert('클라우드 저장에 실패했어요. 기존 기록은 유지됩니다. 연결 상태를 확인하고 다시 시도해 주세요.');
        } catch(refreshError){fail(s,refreshError);alert('최신 기록을 확인하지 못했어요. 새로고침한 뒤 다시 시도해 주세요.');}
      }
      return false;
    } finally {
      if(session===s) {
        s.saving=sync.busy=false;
        lock(s.failed);
        if(s.failed)logout.disabled=false;
        refreshStatus();
        // Let the app finish its own successful save render before applying a newer snapshot.
        setTimeout(()=>{
          if(session!==s||s.failed)return;
          flush(s);
          if(sync.routeChanged){sync.routeChanged=false;navigate();}
        },0);
      }
    }
  };

  importButton.onclick=async()=>{
    if(!session?.ready||!connected||session.saving)return;
    if(!confirm('이 기기의 기존 기록을 현재 계정에 추가할까요? 같은 내용은 건너뛰고, 내용이 다른 바인더는 별개의 바인더로 추가합니다. 클라우드 원본은 덮어쓰지 않습니다.'))return;
    try {
      const local=readLocalCollection();
      const next={books:books.slice(),wishes:wishes.slice()};
      const signature=({id,...rest})=>JSON.stringify(rest);
      let added=0;
      for(const book of local.books) {
        if(next.books.some(b=>signature(b)===signature(book)))continue;
        next.books.push({...book,id:crypto.randomUUID()});
        added++;
      }
      for(const wish of local.wishes) {
        if(next.wishes.some(w=>wish.path?w.path===wish.path:JSON.stringify(w)===JSON.stringify(wish)))continue;
        next.wishes.push(wish);
        added++;
      }
      if(!added){notice('이미 가져온 기록이에요.');return}
      if(await sync.commit(next)){showCollection(next);notice('이 기기의 기록을 가져왔어요.');}
    } catch(error){console.error(error);alert('이 기기의 기존 기록을 읽지 못했어요. 원본은 변경되지 않았어요.');}
  };
  login.onclick=async()=>{
    if(signing||!authReady)return;
    signing=true;
    login.disabled=true;
    try {await SDK.signInWithPopup(auth,new SDK.GoogleAuthProvider())}
    catch(error){console.error(error);alert('Google 로그인에 실패했어요. 팝업 허용 여부와 Firebase 설정을 확인해 주세요.');}
    finally {signing=false;login.disabled=!!session;}
  };
  logout.onclick=async()=>{
    if(session?.saving)return;
    if(!confirm('로그아웃할까요? 클라우드에 저장한 기록은 계정에 남아 있어요.'))return;
    logout.disabled=true;
    try {await SDK.signOut(auth)} catch(error){console.error(error);logout.disabled=false;alert('로그아웃하지 못했어요. 다시 시도해 주세요.');}
  };

  lock(true);
  setCollectionState('loading');
  (async()=>{
    try {
      const [appModule,authModule,dbModule]=await Promise.all(['firebase-app.js','firebase-auth.js','firebase-database.js'].map(file=>import(sdkRoot+file)));
      SDK={...appModule,...authModule,...dbModule};
      const app=SDK.initializeApp(config);
      auth=SDK.getAuth(app);
      database=SDK.getDatabase(app);
      dbRef=SDK.ref;
      SDK.onValue(dbRef(database,'.info/connected'),snapshot=>{connected=snapshot.val()===true;refreshStatus()});
      SDK.onAuthStateChanged(auth,switchUser,error=>{
        console.error(error);
        setCollectionState('error');
        status.textContent='계정 확인 실패 · 새로고침 필요';
      });
    } catch(error) {
      console.error('Firebase initialization:',error);
      setCollectionState('error');
      status.textContent='Firebase 연결 실패 · 새로고침 필요';
      // Do not silently write to guest storage when an authenticated session may exist.
    }
  })();
})();
