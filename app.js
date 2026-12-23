'use strict';
const $ = id => document.getElementById(id);
const db = window.cardsData || [];
const key = 'pokemon-library-v1';
let books = [], active = -1, snapshot;
const colors = {'빨강':'#da343c','주황':'#f67831','노랑':'#ffda21','초록':'#24a47a','하늘':'#42bade','파랑':'#275bb7','보라':'#8551c9','분홍':'#ed719d','검정':'#343e50'};
const picker = $('picker'), detail = $('detail');
const layouts={4:2,6:2,9:3,12:4,16:4};
let size=9;
function capacity(book) {
  return book.capacity ?? 9;
}
function layoutName(n) {
  return layouts[n]+'×'+n/layouts[n];
}
// Retain absolute slot indices, including gaps, plus any blank pages at the end.
function resizedSlots(book,n) {
  const used=book.slots.findLastIndex(Boolean)+1;
  const old=capacity(book);
  const blanks=book.slots.length/old-Math.ceil(used/old);
  const length=(Math.ceil(used/n)+blanks)*n;
  return book.slots.slice(0,length).concat(Array(Math.max(0,length-book.slots.length)).fill(null));
}
function applyLayout(book) {
  size=capacity(book);
  $('inside').style.setProperty('--cols',layouts[size]);
  $('inside').dataset.cols=layouts[size];
}
function previewLayout(){
  const book=books[active],n=Number($('layoutSize').value);
  const changed=book && capacity(book)!==n;
  $('layoutSummary').textContent=changed
    ? book.slots.length/capacity(book)+'페이지 → '+resizedSlots(book,n).length/n+'페이지 · 카드 순서와 중간 빈칸은 유지됩니다.'
    : '페이지당 '+n+'칸 · 가로 '+layouts[n]+'칸, 세로 '+n/layouts[n]+'칸';
}
for(const n of Object.keys(layouts).map(Number)){
  $('layoutSize').add(new Option(layoutName(n)+'  ('+n+'칸)',n));
}
$('layoutSize').onchange=previewLayout;
let owned = [], page = 0, selected, timer, writable = true;
function notice(message) {
  clearTimeout(timer);
  $('notice').textContent = message;
  timer = setTimeout(() => $('notice').textContent = '', 3500);
}
function migrate() {
  let owned;
  const saved = localStorage.getItem('pokemon-binder-v3') ?? localStorage.getItem('pokemon-binder-v2');
  if (saved) owned = JSON.parse(saved);
  else {
    const old = JSON.parse(localStorage.getItem('pokemon-evolution-dashboard-v1') || '{}');
    const defaults = {bulbasaur:['이상해씨','이상해풀','이상해꽃'],charmander:['파이리','리자드','리자몽'],magikarp:['잉어킹','갸라도스']};
    owned = (old.cards || (Array.isArray(old) ? old : [])).filter(c => c.owned && !c.id.startsWith('example-')).map(c => ({
      name:(old.families?.find(f => f.id === c.family)?.stages || defaults[c.family])?.[c.stage] || '기존 카드',
      number:c.number, rarity:c.rarity, qty:1
    }));
  }
  if (!Array.isArray(owned)) throw Error();
  while (!owned.length || owned.length % size) owned.push(null);
  return [{name:'내 바인더', color:colors.빨강, slots:owned}];
}
function validBooks(value) {
  return Array.isArray(value) && value.every(b => b && typeof b.name==='string' && Array.isArray(b.slots) && b.slots.length && Number.isInteger(capacity(b)) && layouts[capacity(b)] && b.slots.length%capacity(b)===0);
}
function readLocalBooks() {
  const raw=localStorage.getItem(key);
  const value=raw===null ? migrate() : JSON.parse(raw);
  if(!validBooks(value))throw Error('Invalid library');
  value.forEach((book,i)=>book.id ??= String(i+1));
  return {raw,value};
}
try {
  ({raw:snapshot,value:books}=readLocalBooks());
} catch {
  books = [];
  writable = false;
  notice('저장 기록을 읽지 못했어요. 브라우저 설정을 확인해 주세요.');
}
async function storeBooks(next) {
  if(window.cloudSync?.active) {
    if(!await window.cloudSync.commit({books:next,wishes}))return false;
    books=next;
    return true;
  }
  try {
    if (!writable) throw Error();
    if (localStorage.getItem(key)!==snapshot) {
      alert('다른 탭에서 바인더가 변경됐어요. 새로고침 후 다시 시도해 주세요.');
      return false;
    }
    const data = JSON.stringify(next);
    localStorage.setItem(key, data);
    snapshot = data;
    books = next;
    return true;
  } catch {
    alert('저장할 수 없어요. 브라우저의 저장 공간과 권한을 확인해 주세요.');
    return false;
  }
}
async function save(next) {
  if (active<0 || !await storeBooks(books.map((book,i)=>i===active ? {...book,slots:next} : book))) return false;
  owned=next;
  return true;
}
function image(card) {
  const img = new Image();
  img.alt = card.name + ' ' + card.number;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  const extensions = ['webp','png','jpeg','jpg'];
  const order = [...new Set([...(extensions.includes(card.imageExt) ? [card.imageExt] : []), ...extensions])];
  const base = 'https://pokemoncard.co.kr/public-assets/home/data/cards.image_www/data/wmimages/' + card.path;
  let index=0;
  const load=()=>{img.src=base+'.'+order[index]+'?w=400';};
  img.onerror = () => {
    if(++index<order.length) load();
    else {img.onerror=null;img.replaceWith(document.createTextNode(img.alt+' · 이미지 로드 실패'));}
  };
  load();
  return img;
}
const normalize = s => s.toLowerCase().replace(/\s/g,'');
function matchesCard(card,q) {
  return card && normalize(card.name+' '+card.number+' '+card.rarity).includes(q);
}
// Card objects identify individual slots even in filtered search results.
const marked=new Set();
let deleting=false;
function markedCount() {
  return [...marked].reduce((sum,card)=>sum+card.qty,0);
}
function updateSelection() {
  $('selectionCount').textContent=marked.size ? marked.size+'칸 · '+markedCount()+'장 선택' : '삭제할 카드를 선택하세요';
  $('askRemoval').disabled=!marked.size;
}
function setDeletion(enabled) {
  deleting=enabled;
  marked.clear();
  $('selectionBar').hidden=!enabled;
  $('deleteMode').hidden=enabled;
  $('open').disabled=$('edit').disabled=enabled;
  updateSelection();
}
$('deleteMode').onclick=()=>{setDeletion(true);render()};
$('cancelSelection').onclick=()=>{setDeletion(false);render()};
$('askRemoval').onclick=()=>{
  $('removeInfo').textContent='선택한 '+marked.size+'칸의 카드 '+markedCount()+'장을 모두 삭제할까요? 같은 칸에 여러 장이 있으면 함께 삭제되며 되돌릴 수 없어요.';
  $('removeCards').showModal();
};
$('finishRemoval').onclick=async()=>{
  const count=markedCount();
  if(!count || !await save(owned.map(card=>marked.has(card)?null:card)))return;
  $('removeCards').close();
  setDeletion(false);
  render();
  notice('카드 '+count+'장을 삭제했어요.');
};
function render() {
  const q = normalize($('filter').value);
  const cards = q ? owned.filter(c => matchesCard(c,q)) : owned;
  const pages = Math.max(1, Math.ceil(cards.length/size));
  page = Math.min(page,pages-1);
  $('count').textContent = owned.reduce((n,c) => n+(c?.qty || 0),0) + '장';

  $('prev').disabled = !page;
  $('next').disabled = page+1 === pages;
  $('minus').disabled = deleting || !!q || pages===1 || cards.slice(page*size,page*size+size).some(Boolean);
  $('plus').disabled = deleting || !!q;
  $('page').textContent = (q ? '검색 ' : '') + (page+1)+' / '+pages;
  $('slots').replaceChildren();
  for (let i=0;i<size;i++) {
    const c = cards[page*size+i];
    const slot = document.createElement('button');
    slot.className = 'slot';
    slot.onclick = () => openPicker(page*size+i);
    slot.setAttribute('aria-label',(i+1)+'번 칸에 카드 등록');
    if (c) {
      slot.classList.add('full');
      slot.setAttribute('aria-label',c.name+' '+c.rarity+' '+c.number+' '+c.qty+'장');
      slot.append(c.path ? image(c) : c.name+' '+c.rarity+' '+c.number);
      if (c.qty>1) {
        const badge = document.createElement('span');
        badge.className='qty';
        badge.textContent='×'+c.qty;
        slot.append(badge);
      }
      slot.onclick = () => showCard(c);
    } else if (q) {
      slot.disabled=true;
      if (!cards.length && !i) {
        slot.disabled=false;
        slot.textContent='결과 없음 · 초기화';
        slot.setAttribute('aria-label',slot.textContent);
        slot.onclick=reset;
      }
    } else {
      slot.innerHTML='<i class="ball"></i><span>＋</span>';
    }
    if (deleting && c) {
      slot.setAttribute('aria-pressed',String(marked.has(c)));
      slot.onclick=()=>{
        if(marked.has(c)) marked.delete(c);
        else marked.add(c);
        slot.setAttribute('aria-pressed',String(marked.has(c)));
        updateSelection();
      };
    } else if(deleting) {
      slot.disabled=true;
      slot.replaceChildren();
      slot.setAttribute('aria-label','빈칸');
    } else if (!q) allowDrag(slot,page*size+i,c);
    $('slots').append(slot);
  }
}
function reset() {
  page=0;
  $('filter').value='';
  render();
}
function showCard(c) {
  $('heading').textContent=c.name;
  $('preview').replaceChildren(c.path ? image(c) : '이전 보유 기록');
  $('info').textContent=[c.number,c.rarity,c.qty+'장'].join(' · ');
  $('more').onclick=async()=>{
    if(await save(owned.map(item=>item===c ? {...c,qty:c.qty+1} : item))) {
      detail.close();
      render();
      notice('한 장을 추가했어요.');
    }
  };
  $('remove').onclick=async()=>{
    if (!confirm(c.name+' 한 장을 삭제할까요?')) return;
    const next=owned.map(item => item!==c ? item : c.qty>1 ? {...c,qty:c.qty-1} : null);
    if(await save(next)) {
      detail.close();
      render();
      notice('한 장을 삭제했어요.');
    }
  };
  $('move').onclick=()=>chooseDestination(c,owned.indexOf(c));
  detail.showModal();
}
let wishing=false;
const queue=[];
const choiceCards=new WeakMap();
function planBatch() {
  const next=owned.slice();
  let cursor=Number($('position').value);
  for(const card of queue) {
    while(next[cursor]) cursor++;
    if(cursor===next.length) next.push(...Array(size).fill(null));
    next[cursor++]={...card,qty:1};
  }
  return {next,extra:(next.length-owned.length)/size};
}
function markChoice(btn) {
  const index=queue.indexOf(choiceCards.get(btn));
  btn.setAttribute('aria-pressed',String(index>=0));
  if(index>=0) btn.dataset.order=index+1;
  else delete btn.dataset.order;
}
function refreshBatch(scroll=false) {
  if(wishing)return;
  $('results').querySelectorAll('.choice').forEach(markChoice);
  $('batch').hidden=!queue.length;
  $('add').disabled=!queue.length;
  $('add').textContent=queue.length?queue.length+'장 바인더에 추가':'바인더에 추가';
  const list=$('chosen'), offset=list.scrollLeft;
  list.replaceChildren();
  queue.forEach((card,i)=>{
    const chip=document.createElement('span');
    const remove=document.createElement('button');
    remove.textContent=(i+1)+'. '+card.name+' '+card.number+' ×';
    remove.setAttribute('aria-label',remove.textContent+' 선택 해제');
    remove.onclick=()=>{queue.splice(i,1);refreshBatch()};
    const more=document.createElement('button');
    more.textContent='＋';
    more.setAttribute('aria-label',card.name+' '+card.number+' 한 장 더 선택');
    more.onclick=()=>{queue.push(card);refreshBatch(true)};
    chip.append(remove,more);
    list.append(chip);
  });
  list.scrollLeft=scroll?list.scrollWidth:offset;
  const {extra}=planBatch();
  $('placement').textContent='빈칸에 순서대로 등록'+(extra?' · '+extra+'페이지 추가':'');
}
$('clearBatch').onclick=()=>{queue.length=0;refreshBatch()};
$('position').onchange=()=>refreshBatch();
function openPicker(index) {
  wishing=index===undefined;
  queue.length=0;
  $('batch').hidden=true;
  $('title').textContent=wishing?'위시리스트에 담기':'카드 등록';
  $('add').textContent=wishing?'위시리스트에 담기':'바인더에 추가';
  $('position').parentElement.hidden=wishing;
  const position=$('position');
  position.replaceChildren();
  owned.forEach((card,i)=>{
    if (!card) position.add(new Option((Math.floor(i/size)+1)+'페이지 · '+(i%size+1)+'번 칸',i));
  });
  position.add(new Option('새 페이지 · 1번 칸',owned.length));
  position.value = index;

  $('name').value='';
  search(true);
  picker.showModal();
}
function selectScanResult(card) {
  $('name').value=card.name;
  search(true);
  $('rarity').value=card.rarity;
  search(false);
  const match=Array.from($('results').children).find(btn=>choiceCards.get(btn)===card);
  if(!match)return;
  if(wishing || !queue.includes(card)) match.click();
  match.focus({preventScroll:true});
  match.scrollIntoView({block:'nearest'});
}
function updateChoice(card) {
  selected=card;
  const duplicate=wishing && card && wishes.some(item=>item.path===card.path);
  $('duplicate').textContent=duplicate?'이미 위시리스트에 있는 카드예요.':'';
  $('add').disabled=!card || !!duplicate;
  if(duplicate) $('duplicate').scrollIntoView({block:'nearest'});
}
function search(update) {
  const q=normalize($('name').value);
  const matches=q ? db.filter(c=>normalize(c.name).includes(q)) : [];
  if(update) {
    const names=[...new Set(matches.map(c=>c.name))];
    $('names').replaceChildren(...names.slice(0,30).map(n=>new Option(n,n)));
    $('rarity').replaceChildren(new Option('전체',''),...[...new Set(matches.map(c=>c.rarity))].sort().map(r=>new Option(r,r)));
  }
  if(wishing) updateChoice(null);
  else {
    $('duplicate').textContent='';
    refreshBatch();
  }
  const found=matches.filter(c=>!$('rarity').value || c.rarity===$('rarity').value);
  $('status').textContent=!db.length ? '카드 목록을 불러오지 못했어요.' : !q ? '포켓몬 이름을 입력해 주세요.' : found.length ? found.length+'종 중 추가할 카드를 선택하세요.' : '일치하는 카드가 없어요. 기본 이름으로 찾아보세요.';
  const results=$('results');
  results.replaceChildren();
  results.scrollTop=0;
  for(const card of found) {
    const btn=document.createElement('button');
    btn.className='choice';
    choiceCards.set(btn,card);
    markChoice(btn);
    btn.append(image(card),card.name,card.number+' · '+card.rarity);
    btn.onclick=()=>{
      if(!wishing) {
        const index=queue.indexOf(card);
        if(index<0) queue.push(card);
        else queue.splice(index,1);
        refreshBatch(index<0);
        return;
      }
      results.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      btn.setAttribute('aria-pressed','true');
      updateChoice(card);
    };
    results.append(btn);
  }
}
$('add').onclick=async()=>{
  if(wishing) {
    if(!selected || $('add').disabled)return;
    if(await writeWishes([...wishes,selected])) picker.close();
    return;
  }
  const index=Number($('position').value);
  if(!queue.length)return;
  const {next}=planBatch();
  if(await save(next)) {
    picker.close();
    $('filter').value='';
    page=Math.floor(index/size);
    render();
    notice(queue.length+'장을 추가했어요.');
  }
};
$('open').onclick=()=>{
  const start=page*size;
  const first=owned.indexOf(null,start);
  openPicker(first<0 ? owned.length : first);
};
$('plus').onclick=async()=>{
  if(await save(owned.concat(Array(size).fill(null)))) {
    page=owned.length/size-1;
    render();
    notice((page+1)+'페이지를 추가했어요.');
  }
};
$('minus').onclick=async()=>{
  const next=owned.slice();
  if(next.length<=size || next.splice(page*size,size).some(Boolean)) return;
  if(await save(next)) {
    render();
    notice('빈 페이지를 삭제했어요.');
  }
};
$('name').oninput=()=>search(true);
$('rarity').onchange=()=>search(false);
$('prev').onclick=()=>{page--;render()};
$('next').onclick=()=>{page++;render()};
$('filter').oninput=()=>{page=0;render()};

document.querySelectorAll('.close').forEach(btn=>btn.onclick=()=>btn.closest('dialog').close());
function findCards() {
  const q=normalize($('findCard').value);
  $('locations').hidden=!q;
  const list=$('matches');
  list.replaceChildren();
  if(!q) return;
  let total=0;
  books.forEach(book=>book.slots.forEach((card,index)=>{
    if(!matchesCard(card,q)) return;
    total+=card.qty;
    const link=document.createElement('a');
    link.href='#binder-'+book.id+'/slot/'+(index+1);
    link.innerHTML='<span class="thumb"></span><span><b></b><small></small><span class="where"></span></span><span aria-hidden="true">›</span>';
    if(card.path) link.querySelector('.thumb').append(image(card));
    else link.querySelector('.thumb').innerHTML='<i class="ball"></i>';
    link.querySelector('b').textContent=card.name+' ×'+card.qty;
    link.querySelector('small').textContent=card.number+' · '+card.rarity;
    const size=capacity(book);
    link.querySelector('.where').textContent=book.name+' · '+(Math.floor(index/size)+1)+'페이지 · '+(index%size+1)+'번 칸';
    link.style.setProperty('--color',book.color);
    list.append(link);
  }));
  $('matchCount').textContent=total ? '검색 결과 '+total+'장' : '일치하는 보유 카드가 없어요';
}
$('findCard').oninput=findCards;
$('clearFind').onclick=()=>{
  $('findCard').value='';
  findCards();
  $('findCard').focus();
};
function showLibrary() {
  findCards();
  $('total').textContent=books.length+'개';
  $('shelf').replaceChildren();
  books.forEach((book,i)=>{
    const link=document.createElement('a');
    link.href='#binder-'+book.id;
    link.innerHTML='<div class="book"><i class="ball"></i></div><b></b><span></span>';
    link.style.setProperty('--color',book.color);
    paintCover(link.querySelector('.book'),book.photo);
    link.querySelector('b').textContent=book.name;
    const size=capacity(book);
    const count=book.slots.reduce((n,c)=>n+(c?.qty || 0),0);
    link.querySelector('span').textContent=layoutName(size)+' · '+count+'장 · '+book.slots.length/size+'페이지';
    const tile=document.createElement('article');
    const remove=document.createElement('button');
    remove.className='deleteBook';
    remove.textContent='삭제';
    remove.setAttribute('aria-label',book.name+' 바인더 삭제');
    remove.onclick=()=>{
      $('deleteInfo').textContent='「'+book.name+'」 바인더를 삭제할까요? '+book.slots.length/size+'페이지와 카드 '+count+'장이 함께 삭제돼요. 삭제 후에는 되돌릴 수 없어요.';
      $('confirmDelete').onclick=async()=>{
        if(!await storeBooks(books.filter(item=>item!==book))) return;
        $('deleteDialog').close();
        showLibrary();
        $('shelf').children[i]?.querySelector('a')?.focus();
        notice('바인더를 삭제했어요.');
      };
      $('deleteDialog').showModal();
    };
    tile.append(link,remove);
    $('shelf').append(tile);
  });
  const add=document.createElement('button');
  add.innerHTML='<span>＋</span>바인더 추가';
  add.onclick=()=>editBook(false);
  $('shelf').append(add);
}
function navigate() {
  setDeletion(false);
  document.querySelectorAll('dialog[open]').forEach(d=>d.close());
  const [route,number]=location.hash.split('/slot/');
  active=books.findIndex(book=>route==='#binder-'+book.id);
  $('findCard').hidden=active>=0;
  $('library').hidden=$('create').hidden=active>=0;
  $('inside').hidden=$('open').hidden=active<0;
  if(active<0) showLibrary();
  else {
    const book=books[active];
    applyLayout(book);
    owned=book.slots;
    $('bookTitle').textContent=book.name;
    $('inside').style.setProperty('--color',book.color);
    const index=Number(number)-1;
    if(Number.isInteger(index) && owned[index]) {
      $('filter').value='';
      page=Math.floor(index/size);
      render();
      const target=$('slots').children[index%size];
      target.classList.add('located');
      target.focus({preventScroll:true});
      target.scrollIntoView({block:'center'});
      return;
    }
    reset();
  }
  window.scrollTo(0,0);
}
for(const [name,color] of Object.entries(colors)) {
  const radio=document.createElement('input');
  radio.type='radio';
  radio.name='color';
  radio.value=color;
  radio.title=name;
  radio.setAttribute('aria-label',name);
  radio.style.backgroundColor=color;
  radio.onchange=()=>$('sample').style.setProperty('--color',color);
  $('palette').append(radio);
}
// Keep the compressed image and its framing together in the binder record.
let draftPhoto=null, coverVersion=0, dragCover=null;
function paintCover(book,photo) {
  book.classList.toggle('hasPhoto',!!photo);
  if(!photo) {
    book.querySelector('.artWindow')?.remove();
    return;
  }
  let img=book.querySelector('.coverArt');
  if(!img) {
    img=new Image();
    img.className='coverArt';
    img.alt='';
    img.draggable=false;
    img.src=photo.src;
    const frame=document.createElement('div');
    frame.className='artWindow';
    frame.append(img);
    book.append(frame);
  }
  // The area to the right of the spine occupies 88% of the book.
  const scale=photo.zoom/100;
  img.style.width=Math.max(1,photo.ratio/.704)*scale*100+'%';
  img.style.height=Math.max(1,.704/photo.ratio)*scale*100+'%';
  img.style.left=photo.x+'%';
  img.style.top=photo.y+'%';
  img.style.transform='translate(-'+photo.x+'%,-'+photo.y+'%)';
}
function setPhoto(photo) {
  draftPhoto=photo;
  dragCover=null;
  $('sample').querySelector('.artWindow')?.remove();
  paintCover($('sample'),photo);
  $('chooseCover').textContent=photo?'사진 변경':'사진 선택';
  $('removeCover').hidden=$('adjustCover').hidden=!photo;
  $('coverZoom').value=photo?.zoom??100;
  $('coverHelp').textContent=photo?'표지 사진을 끌어 위치를 조절하세요.':'JPG, PNG, WebP, AVIF 사진을 사용할 수 있어요.';
  $('submitBook').disabled=false;
}
$('chooseCover').onclick=()=>$('coverFile').click();
$('removeCover').onclick=()=>{coverVersion++;setPhoto(null)};
$('editor').addEventListener('close',()=>{coverVersion++;setPhoto(null)});
$('coverFile').onchange=async e=>{
  const file=e.target.files[0];
  e.target.value='';
  if(!file)return;
  const version=++coverVersion;
  const source=new Image();
  source.src=URL.createObjectURL(file);
  $('submitBook').disabled=true;
  $('coverHelp').textContent='사진을 준비하고 있어요…';
  try {
    await source.decode();
    if(version!==coverVersion)return;
    const canvas=document.createElement('canvas');
    let src;
    for(const limit of [900,700,520,380,280]) {
      const factor=Math.min(1,limit/Math.max(source.naturalWidth,source.naturalHeight));
      canvas.width=Math.max(1,Math.round(source.naturalWidth*factor));
      canvas.height=Math.max(1,Math.round(source.naturalHeight*factor));
      canvas.getContext('2d').drawImage(source,0,0,canvas.width,canvas.height);
      src=canvas.toDataURL('image/webp',.82);
      if(src.length<85000)break;
    }
    if(!src.startsWith('data:image/'))throw Error();
    setPhoto({src,ratio:canvas.width/canvas.height,x:50,y:50,zoom:100});
  } catch {
    if(version===coverVersion)$('coverHelp').textContent='사진을 읽을 수 없어요. 다른 사진을 선택해 주세요.';
  } finally {
    URL.revokeObjectURL(source.src);
    if(version===coverVersion)$('submitBook').disabled=false;
  }
};
$('coverZoom').oninput=e=>{
  draftPhoto.zoom=Number(e.target.value);
  paintCover($('sample'),draftPhoto);
};
$('resetCover').onclick=()=>setPhoto({...draftPhoto,x:50,y:50,zoom:100});
$('sample').onpointerdown=e=>{
  if(!draftPhoto || !e.isPrimary)return;
  const box=$('sample'),img=box.querySelector('.coverArt');
  box.setPointerCapture(e.pointerId);
  dragCover={x:e.clientX,y:e.clientY,startX:draftPhoto.x,startY:draftPhoto.y,
    width:img.offsetWidth-img.parentElement.clientWidth,height:img.offsetHeight-img.parentElement.clientHeight};
};
$('sample').onpointermove=e=>{
  if(!dragCover||!e.isPrimary)return;
  const d=dragCover,clamp=n=>Math.max(0,Math.min(100,n));
  if(d.width>0)draftPhoto.x=clamp(d.startX-100*(e.clientX-d.x)/d.width);
  if(d.height>0)draftPhoto.y=clamp(d.startY-100*(e.clientY-d.y)/d.height);
  paintCover($('sample'),draftPhoto);
};
$('sample').onlostpointercapture=()=>{dragCover=null};
function editBook(editing) {
  const book=editing ? books[active] : null;
  coverVersion++;
  setPhoto(book?.photo ? {...book.photo} : null);
  $('layoutSize').value=book?capacity(book):9;
  previewLayout();
  $('editTitle').textContent=editing ? '바인더 편집' : '바인더 추가';
  $('bookName').value=book?.name ?? '';
  $('bookName').setCustomValidity('');
  const color=book?.color ?? Object.values(colors)[books.length%Object.keys(colors).length];
  $('bookForm').elements.color.value=color;
  $('sample').style.setProperty('--color',color);
  $('submitBook').textContent=editing ? '저장' : '바인더 추가';
  $('editor').showModal();
}
$('bookName').oninput=()=>$('bookName').setCustomValidity('');
$('bookForm').onsubmit=async e=>{
  e.preventDefault();
  if($('submitBook').disabled)return;
  const name=$('bookName').value.trim();
  if(!name) {
    $('bookName').setCustomValidity('바인더 이름을 입력해 주세요.');
    $('bookName').reportValidity();
    return;
  }
  const color=$('bookForm').elements.color.value;
  const next=books.slice();
  const n=Number($('layoutSize').value);
  if(active<0) next.push({id:crypto.randomUUID(),name,color,capacity:n,slots:Array(n).fill(null)});
  else next[active]={...books[active],name,color,capacity:n,slots:resizedSlots(books[active],n)};
  const changed=next[active<0?next.length-1:active];
  if(draftPhoto) changed.photo={...draftPhoto};
  else delete changed.photo;
  if(!await storeBooks(next))return;
  $('editor').close();
  if(active<0) showLibrary();
  else {
    if(size!==n) page=Math.floor(page*size/n);
    applyLayout(books[active]);
    owned=books[active].slots;
    render();
    $('bookTitle').textContent=name;
    $('inside').style.setProperty('--color',color);
  }
  notice(active<0 ? '바인더를 추가했어요.' : '바인더를 저장했어요.');
};
$('create').onclick=()=>editBook(false);
$('edit').onclick=()=>editBook(true);
window.addEventListener('hashchange',()=>{
  if(window.cloudSync?.busy){window.cloudSync.routeChanged=true;return;}
  navigate();
});
navigate();

// Both drag and the destination dialog commit a single complete library update.
async function transfer(card,from,to,index) {
  const next=books.map(book=>({...book,slots:book.slots.slice()}));
  const target=next[to].slots;
  if(index>=target.length) target.push(...Array(capacity(next[to])).fill(null));
  const other=target[index];
  if(from===null && other) return;
  if(from!==null) next[active].slots[from]=other;
  target[index]=from===null ? {...card,qty:1} : card;
  if(!await storeBooks(next)) return;
  const hash='#binder-'+next[to].id+'/slot/'+(index+1);
  if(location.hash===hash) navigate();
  else location.hash=hash;
  notice(from===null?'획득한 카드를 등록했어요.':other?'카드 위치를 교환했어요.':'카드를 이동했어요.');
}
let dragged=null;
function allowDrag(slot,index,card) {
  if(card) {
    slot.draggable=true;
    const img=slot.querySelector('img');
    if(img)img.draggable=false;
    slot.ondragstart=e=>{
      dragged=index;
      e.dataTransfer.effectAllowed='move';
      e.dataTransfer.setData('text/plain',card.name);
    };
    slot.ondragend=()=>{dragged=null;slot.classList.remove('over')};
  }
  slot.ondragover=e=>{
    if(dragged===null || dragged===index)return;
    e.preventDefault();
    slot.classList.add('over');
  };
  slot.ondragleave=()=>slot.classList.remove('over');
  slot.ondrop=e=>{
    e.preventDefault();
    slot.classList.remove('over');
    const from=dragged;
    dragged=null;
    if(from!==null && from!==index) transfer(owned[from],from,active,index);
  };
}

function chooseDestination(card,from) {
  const acquire=from===null;
  const book=$('destBook'), pages=$('destPage'), grid=$('destGrid'), action=$('place');
  $('destHeading').textContent=acquire?'획득 카드 등록':'이동 · 위치 교환';
  $('sourceInfo').textContent=card.name+' · '+card.number+' · '+(acquire?'빈칸을 선택하세요.':card.qty+'장 모두 이동해요. 카드가 있는 칸을 고르면 서로 교환해요.');
  book.replaceChildren(...books.map((b,i)=>new Option(b.name,i)));
  book.value=acquire?0:active;
  function draw() {
    action.disabled=true;
    action.textContent=acquire?'바인더에 추가':'이동';
    grid.replaceChildren();
    const to=Number(book.value), slots=books[to].slots;
    const size=capacity(books[to]);
    grid.style.setProperty('--cols',layouts[size]);
    grid.style.setProperty('--rows',size/layouts[size]);
    for(let i=0;i<size;i++) {
      const index=Number(pages.value)*size+i, other=slots[index];
      const btn=document.createElement('button');
      btn.setAttribute('aria-pressed','false');
      btn.disabled=acquire?!!other:to===active && index===from;
      btn.setAttribute('aria-label',(i+1)+'번 칸 '+(other?other.name+' '+other.number:'빈칸'));
      btn.append(other?.path?image(other):other?.name || String(i+1));
      btn.onclick=()=>{
        grid.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
        btn.setAttribute('aria-pressed','true');
        action.disabled=false;
        action.textContent=other?other.name+'와 위치 교환':(i+1)+'번 칸에 '+(acquire?'등록':'이동');
        action.onclick=()=>transfer(card,from,to,index);
      };
      grid.append(btn);
    }
  }
  function listPages() {
    const size=capacity(books[book.value]);
    const count=books[book.value].slots.length/size;
    pages.replaceChildren(...Array.from({length:count},(_,i)=>new Option((i+1)+'페이지',i)),new Option('＋ 새 페이지',count));
    if(!acquire && Number(book.value)===active) pages.value=Math.floor(from/size);
    draw();
  }
  book.onchange=listPages;
  pages.onchange=draw;
  listPages();
  $('destination').showModal();
}

const wishKey='pokemon-wishes-v1';
let wishes=[],wishSnapshot;
async function writeWishes(next) {
  if(window.cloudSync?.active) {
    if(!await window.cloudSync.commit({books,wishes:next}))return false;
    wishes=next;
    displayWishes();
    return true;
  }
  try {
    if(localStorage.getItem(wishKey)!==wishSnapshot) throw Error();
    const data=JSON.stringify(next);
    localStorage.setItem(wishKey,data);
    wishSnapshot=data;
    wishes=next;
    displayWishes();
    return true;
  } catch {
    alert('위시리스트를 저장하지 못했어요. 새로고침 후 다시 시도해 주세요.');
    return false;
  }
}
function displayWishes() {
  const locations=new Map();
  for(const b of books) b.slots.forEach((card,i)=>{
    if(card?.path) locations.set(card.path,'#binder-'+b.id+'/slot/'+(i+1));
  });
  const done=wishes.filter(c=>locations.has(c.path)).length;
  const percent=wishes.length?Math.round(100*done/wishes.length):0;
  $('progressText').textContent='획득 '+done+' / '+wishes.length+'종 · '+percent+'%';
  $('progress').value=percent;
  const list=$('wishList');
  list.replaceChildren();
  if(!wishes.length) list.textContent='수집하고 싶은 카드를 담아보세요.';
  for(const card of wishes) {
    const row=document.createElement('article');
    row.innerHTML='<div><b></b><p></p><button></button> <button>목록에서 빼기</button></div>';
    row.prepend(image(card));
    row.querySelector('b').textContent=card.name;
    row.querySelector('p').textContent=card.number+' · '+card.rarity;
    const [get,remove]=row.querySelectorAll('button');
    const hash=locations.get(card.path);
    get.textContent=hash?'✓ 획득 완료 · 위치 보기':'획득 등록';
    get.onclick=()=>{
      if(hash) location.hash=hash;
      else if(!books.length) alert('먼저 바인더를 추가해 주세요.');
      else chooseDestination(card,null);
    };
    remove.onclick=()=>writeWishes(wishes.filter(item=>item!==card));
    list.append(row);
  }
}
$('want').onclick=()=>openPicker();
$('wishes').onclick=()=>{
  try {
    if(!window.cloudSync?.active) {
      wishSnapshot=localStorage.getItem(wishKey);
      wishes=JSON.parse(wishSnapshot??'[]');
    }
    displayWishes();
    $('wishDialog').showModal();
  } catch {
    alert('위시리스트를 읽을 수 없어요.');
  }
};

// Cloud and guest data remain separate; the original browser records are never overwritten by login.
function readLocalCollection() {
  const {value}=readLocalBooks();
  const list=JSON.parse(localStorage.getItem(wishKey)??'[]');
  if(!Array.isArray(list))throw Error('Invalid wishlist');
  return {books:value,wishes:list};
}
function showCollection(data) {
  if(!validBooks(data?.books)||!Array.isArray(data?.wishes))throw Error('Invalid collection');
  books=data.books;
  wishes=data.wishes;
  navigate();
  displayWishes();
}
function restoreLocalCollection() {
  try {
    const data=readLocalCollection();
    snapshot=localStorage.getItem(key);
    wishSnapshot=localStorage.getItem(wishKey);
    writable=true;
    showCollection(data);
  } catch {
    writable=false;
    showCollection({books:[],wishes:[]});
    notice('이 기기의 저장 기록을 읽지 못했어요.');
  }
}
