'use strict';
(()=>{
  const dialog=$('scanner'), video=$('camera'), canvas=$('photo'), message=$('prediction');
  let model,session=0;
  function loadScript(file) {
    return new Promise((resolve,reject)=>{
      const tag=document.createElement('script');
      tag.onload=resolve;
      tag.onerror=reject;
      tag.src='recognition/'+file;
      document.head.append(tag);
    });
  }
  async function loadModel() {
    if(!window.tf) await loadScript('tf.js');
    const binary=async file=>{
      const response=await fetch('recognition/'+file);
      if(!response.ok) throw Error('Index unavailable');
      return response.arrayBuffer();
    };
    const [weights,means,paths]=await Promise.all([
      binary('cards.bin'),binary('mean.bin'),
      fetch('recognition/paths.json').then(r=>r.json())
    ]);
    const byPath=new Map(db.map(card=>[card.path,card]));
    const cards=paths.map(path=>byPath.get(path));
    if(weights.byteLength!==cards.length*576 || means.byteLength!==384*4 ||
        cards.some(c=>!c)) throw Error('Index mismatch');
    const encoder=await tf.loadLayersModel('recognition/encoder.json');
    return {encoder,cards,features:new Int8Array(weights),center:new Float32Array(means)};
  }
  // Pool MobileNetV2 features by region, retaining the card layout.
  function describe(photo,zoom,{encoder,center}) {
    const square=document.createElement('canvas');
    square.width=square.height=128;
    const ctx=square.getContext('2d'), edge=photo.width/zoom, pad=(photo.width-edge)/2;
    ctx.imageSmoothingQuality='high';
    ctx.drawImage(photo,pad,pad,edge,edge,0,0,128,128);
    return tf.tidy(()=>{
      const pixels=tf.browser.fromPixels(square).toFloat().div(127.5).sub(1).expandDims(0);
      const embedding=tf.avgPool(encoder.predict(pixels),2,2,'valid').reshape([384]);
      const colors=tf.avgPool(pixels,16,16,'valid').reshape([192]);
      const unit=t=>t.div(tf.maximum(tf.norm(t),1e-6));
      return tf.concat([
        unit(embedding.sub(tf.tensor1d(center))).mul(.72),
        unit(colors.sub(colors.mean())).mul(.28)
      ]).dataSync();
    });
  }
  function rank(photo,index) {
    const scores=new Float32Array(index.cards.length).fill(-1);
    // Compare a tight framing and two progressively closer crops.
    for(const zoom of [1,1.12,1.26]) {
      const query=describe(photo,zoom,index);
      for(let i=0,offset=0;i<scores.length;i++,offset+=576) {
        let score=0;
        for(let k=0;k<576;k++) score+=query[k]*index.features[offset+k];
        scores[i]=Math.max(scores[i],score/480);
      }
      if(scores.some(s=>s>.96))break;
    }
    return index.cards.map((card,i)=>({card,score:scores[i]}))
      .sort((a,b)=>b.score-a.score).slice(0,5);
  }
  function showResults(matches) {
    dialog.classList.add('ranked');
    message.textContent=matches[0].score<.50
      ?'일치하는 카드가 뚜렷하지 않아요. 카드 앞면을 다시 찍어 보세요.'
      :'비슷한 카드 5장 중 번호와 레어도가 맞는 카드를 선택하세요.';
    for(const [i,{card}] of matches.entries()) {
      const btn=document.createElement('button');
      btn.className='candidate';
      btn.innerHTML='<b></b><span></span><small></small>';
      btn.querySelector('b').textContent=i+1;
      btn.append(image(card));
      btn.querySelector('span').textContent=card.name;
      btn.querySelector('small').textContent=card.number+' · '+card.rarity;
      btn.onclick=()=>{
        dialog.close();
        selectScanResult(card);
      };
      $('suggestions').append(btn);
    }
    dialog.scrollTop=0;
  }
  function stopCamera() {
    video.srcObject?.getTracks().forEach(t=>t.stop());
    video.srcObject=null;
    video.hidden=true;
    $('shoot').textContent='카메라 켜기';
  }
  function clear() {
    session++;
    dialog.classList.remove('ranked');
    stopCamera();
    canvas.hidden=true;
    $('hint').hidden=false;
    $('suggestions').replaceChildren();
    $('shoot').disabled=$('upload').disabled=false;
    message.textContent='사진은 이 기기에서만 분석해요.';
  }
  $('scan').onclick=()=>{
    clear();
    dialog.showModal();
  };
  dialog.addEventListener('close',clear);
  $('shoot').onclick=async()=>{
    if(video.srcObject) {
      if(video.videoWidth) analyze(video,video.videoWidth,video.videoHeight);
      return;
    }
    clear();
    const token=session;
    try {
      $('shoot').disabled=true;
      message.textContent='카메라 사용을 허용해 주세요.';
      const stream=await navigator.mediaDevices.getUserMedia({video:{facingMode:{ideal:'environment'}},audio:false});
      if(token!==session){stream.getTracks().forEach(t=>t.stop());return}
      video.srcObject=stream;
      video.hidden=false;
      $('hint').hidden=true;
      await video.play();
      if(token!==session)return;
      $('shoot').textContent='촬영하기';
      message.textContent='카드 전체가 테두리 안에 들어오게 맞춰 주세요.';
    } catch {
      if(token!==session)return;
      clear();
      message.textContent='카메라를 열 수 없어요. 권한을 확인하거나 사진을 선택하세요.';
    }
    $('shoot').disabled=false;
  };
  $('upload').onclick=()=>$('file').click();
  $('file').onchange=async e=>{
    const file=e.target.files[0];
    if(!file)return;
    e.target.value='';
    clear();
    const token=session;
    const img=new Image();
    img.src=URL.createObjectURL(file);
    try {
      await img.decode();
      if(token===session) await analyze(img,img.naturalWidth,img.naturalHeight);
    } catch {
      if(token===session)message.textContent='사진을 읽지 못했어요. 다른 사진을 선택하세요.';
    } finally {URL.revokeObjectURL(img.src)}
  };
  async function analyze(source,w,h) {
    const token=session;
    const width=Math.min(w,h*5/7),height=width*7/5;
    canvas.getContext('2d').imageSmoothingQuality='high';
    canvas.getContext('2d').drawImage(source,(w-width)/2,(h-height)/2,width,height,0,0,224,224);
    stopCamera();
    canvas.hidden=false;
    $('hint').hidden=true;
    $('shoot').disabled=$('upload').disabled=true;
    message.textContent='AI가 카드를 확인하고 있어요…';
    try {
      model??=loadModel();
      const index=await model;
      if(token!==session)return;
      message.textContent=index.cards.length.toLocaleString('ko-KR')+'장과 비교하고 있어요…';
      await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(resolve)));
      if(token===session) showResults(rank(canvas,index));
    } catch {
      model=null;
      if(token===session) message.textContent='모델을 실행하지 못했어요. 새로고침하거나 이름으로 검색해 주세요.';
    } finally {
      if(token===session)$('shoot').disabled=$('upload').disabled=false;
    }
  }
})();
