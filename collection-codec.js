'use strict';
// Firebase children are strings, so array holes and empty pages never collapse.
// A stable book key keeps edits/deletions from rewriting unrelated binders.
window.collectionCodec=(()=>{
  const own=(o,k)=>Object.prototype.hasOwnProperty.call(o,k);
  const bookKey=id=>'b'+Array.from(new TextEncoder().encode(id),n=>n.toString(16).padStart(2,'0')).join('');
  function encode(data) {
    if(!validBooks(data?.books)||!Array.isArray(data?.wishes))throw Error('Invalid collection');
    const records={manifest:JSON.stringify({ids:data.books.map(book=>String(book.id)),wishes:data.wishes.length})};
    for(const book of data.books) {
      const {slots,photo,...meta}=book;
      const prefix=bookKey(String(book.id));
      if(own(records,prefix))throw Error('Duplicate binder ID');
      records[prefix]=JSON.stringify({meta,length:slots.length});
      if(photo!=null)records[prefix+'_photo']=JSON.stringify(photo);
      slots.forEach((card,index)=>{if(card!=null)records[prefix+'_'+index]=JSON.stringify(card)});
    }
    data.wishes.forEach((card,index)=>{records['w'+index]=JSON.stringify(card)});
    if(new TextEncoder().encode(JSON.stringify(records)).length>9500000)throw Error('Collection too large');
    return records;
  }
  function decode(records) {
    if(!records||typeof records.manifest!=='string')throw Error('Missing manifest');
    const manifest=JSON.parse(records.manifest);
    if(!Array.isArray(manifest.ids)||new Set(manifest.ids).size!==manifest.ids.length||!Number.isSafeInteger(manifest.wishes)||manifest.wishes<0||manifest.wishes>1000000)throw Error('Bad manifest');
    const books=manifest.ids.map(id=>{
      if(typeof id!=='string')throw Error('Bad binder ID');
      const prefix=bookKey(id);
      const {meta,length}=JSON.parse(records[prefix]);
      if(!Number.isSafeInteger(length)||length<1||length>1000000||String(meta.id)!==id)throw Error('Bad binder record');
      const slots=Array.from({length},(_,i)=>own(records,prefix+'_'+i)?JSON.parse(records[prefix+'_'+i]):null);
      const book={...meta,slots};
      if(own(records,prefix+'_photo'))book.photo=JSON.parse(records[prefix+'_photo']);
      return book;
    });
    const wishes=Array.from({length:manifest.wishes},(_,i)=>JSON.parse(records['w'+i]));
    if(!validBooks(books))throw Error('Invalid collection');
    return {books,wishes};
  }
  function diff(previous,next) {
    const patch={};
    for(const key of Object.keys(previous))if(!own(next,key))patch['records/'+key]=null;
    for(const [key,value] of Object.entries(next))if(previous[key]!==value)patch['records/'+key]=value;
    return patch;
  }
  return {encode,decode,diff};
})();
