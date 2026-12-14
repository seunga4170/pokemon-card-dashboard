'use strict';
const $ = id => document.getElementById(id);
const db = window.cardsData || [];
const key = 'pokemon-binder-v3';
const picker = $('picker'), detail = $('detail');
const size = 9;
let owned = [], page = 0, selected, timer, writable = true;
function notice(message) {
  clearTimeout(timer);
  $('notice').textContent = message;
  timer = setTimeout(() => $('notice').textContent = '', 3500);
}
try {
  const saved = localStorage.getItem(key) ?? localStorage.getItem('pokemon-binder-v2');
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
} catch {
  owned = [];
  writable = false;
  notice('저장 기록을 읽지 못했어요. 브라우저 설정을 확인해 주세요.');
}
function save(next) {
  try {
    if (!writable) throw Error();
    localStorage.setItem(key, JSON.stringify(next));
    owned = next;
    return true;
  } catch {
    alert('저장할 수 없어요. 브라우저의 저장 공간과 권한을 확인해 주세요.');
    return false;
  }
}
function image(card) {
  const img = new Image();
  img.alt = card.name + ' ' + card.number;
  img.loading = 'lazy';
  img.referrerPolicy = 'no-referrer';
  img.onerror = () => img.replaceWith(document.createTextNode(img.alt + ' · 이미지 로드 실패'));
  img.src = 'https://pokemoncard.co.kr/public-assets/home/data/cards.image_www/data/wmimages/' + card.path + '.webp?w=400';
  return img;
}
const normalize = s => s.toLowerCase().replace(/\s/g,'');
function render() {
  const q = normalize($('filter').value);
  const cards = q ? owned.filter(c => c && normalize(c.name+' '+c.number+' '+c.rarity).includes(q)) : owned;
  const pages = Math.max(1, Math.ceil(cards.length/size));
  page = Math.min(page,pages-1);
  $('count').textContent = owned.reduce((n,c) => n+(c?.qty || 0),0) + '장';

  $('prev').disabled = !page;
  $('next').disabled = page+1 === pages;
  $('minus').disabled = !!q || pages===1 || cards.slice(page*size,page*size+size).some(Boolean);
  $('plus').disabled = !!q;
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
  $('more').onclick=()=>{
    if(save(owned.map(item=>item===c ? {...c,qty:c.qty+1} : item))) {
      detail.close();
      render();
      notice('한 장을 추가했어요.');
    }
  };
  $('remove').onclick=()=>{
    if (!confirm(c.name+' 한 장을 삭제할까요?')) return;
    const next=owned.map(item => item!==c ? item : c.qty>1 ? {...c,qty:c.qty-1} : null);
    if(save(next)) {
      detail.close();
      render();
      notice('한 장을 삭제했어요.');
    }
  };
  detail.showModal();
}
function openPicker(index) {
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
function search(update) {
  const q=normalize($('name').value);
  const matches=q ? db.filter(c=>normalize(c.name).includes(q)) : [];
  if(update) {
    const names=[...new Set(matches.map(c=>c.name))];
    $('names').replaceChildren(...names.slice(0,30).map(n=>new Option(n,n)));
    $('rarity').replaceChildren(new Option('전체',''),...[...new Set(matches.map(c=>c.rarity))].sort().map(r=>new Option(r,r)));
  }
  selected=null;
  $('add').disabled=true;
  const found=matches.filter(c=>!$('rarity').value || c.rarity===$('rarity').value);
  $('status').textContent=!db.length ? '카드 목록을 불러오지 못했어요.' : !q ? '포켓몬 이름을 입력해 주세요.' : found.length ? found.length+'종 중 추가할 카드를 선택하세요.' : '일치하는 카드가 없어요. 기본 이름으로 찾아보세요.';
  const results=$('results');
  results.replaceChildren();
  results.scrollTop=0;
  for(const card of found) {
    const btn=document.createElement('button');
    btn.className='choice';
    btn.setAttribute('aria-pressed','false');
    btn.append(image(card),card.name,card.number+' · '+card.rarity);
    btn.onclick=()=>{
      results.querySelector('[aria-pressed=true]')?.setAttribute('aria-pressed','false');
      btn.setAttribute('aria-pressed','true');
      selected=card;
      $('add').disabled=false;
    };
    results.append(btn);
  }
}
$('add').onclick=()=>{
  if(!selected)return;
  const index=Number($('position').value);
  const next=owned.slice();
  if(index===next.length) next.push(...Array(size).fill(null));
  next[index]={...selected,qty:1};
  if(save(next)) {
    picker.close();
    $('filter').value='';
    page=Math.floor(index/size);
    render();
    notice(selected.name+' 한 장을 추가했어요.');
  }
};
$('open').onclick=()=>{
  const start=page*size;
  const first=owned.indexOf(null,start);
  openPicker(first<0 ? owned.length : first);
};
$('plus').onclick=()=>{
  if(save(owned.concat(Array(size).fill(null)))) {
    page=owned.length/size-1;
    render();
    notice((page+1)+'페이지를 추가했어요.');
  }
};
$('minus').onclick=()=>{
  const next=owned.slice();
  if(next.length<=size || next.splice(page*size,size).some(Boolean)) return;
  if(save(next)) {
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
render();
