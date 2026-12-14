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
    if(!window.tmImage) await loadScript('tm.js');
    return tmImage.load('recognition/model.json','recognition/metadata.json');
  }
  function stopCamera() {
    video.srcObject?.getTracks().forEach(t=>t.stop());
    video.srcObject=null;
    video.hidden=true;
    $('shoot').textContent='카메라 켜기';
  }
  function clear() {
    session++;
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
    canvas.getContext('2d').drawImage(source,(w-width)/2,(h-height)/2,width,height,0,0,224,224);
    stopCamera();
    canvas.hidden=false;
    $('hint').hidden=true;
    $('shoot').disabled=$('upload').disabled=true;
    message.textContent='AI가 카드를 확인하고 있어요…';
    try {
      model??=loadModel();
      const results=await (await model).predict(canvas);
      if(token!==session)return;
      results.sort((a,b)=>b.probability-a.probability);
      const best=results[0];
      if(best.className==='기타' && best.probability>.95){
        message.textContent='지원하는 5종으로 인식되지 않았어요. 다시 촬영하거나 이름으로 검색해 주세요.';
        return;
      }
      message.textContent=best.className==='기타'||best.probability<.65?'인식이 불확실해요. 다시 찍거나 후보를 골라 주세요.':'포켓몬 이름을 누르면 카드를 검색해요.';
      for(const item of results.filter(x=>x.className!=='기타' && x.probability>=.005).slice(0,3)){
        const btn=document.createElement('button');
        btn.textContent=item.className+' '+Math.round(item.probability*100)+'%';
        btn.onclick=()=>{
          dialog.close();
          $('name').value=item.className;
          search(true);
          $('name').focus();
        };
        $('suggestions').append(btn);
      }
    } catch {
      model=null;
      if(token===session) message.textContent='모델을 실행하지 못했어요. 새로고침하거나 이름으로 검색해 주세요.';
    } finally {
      if(token===session)$('shoot').disabled=$('upload').disabled=false;
    }
  }
})();
