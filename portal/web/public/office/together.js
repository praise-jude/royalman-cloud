/* Editing together. Everyone's copy is checked every few seconds; changes are merged against the last copy both sides had. */
const isLive=f=>!!(me&&f.owner===me.id&&(f.together||f.live));
const address=f=>f.together?'/api/account/office-together/'+encodeURIComponent(f.together):'/api/account/office/'+f.id;
const snapshot=f=>JSON.stringify({title:f.title,data:f.data});
const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
let clash=false;
/* one value: whoever changed it wins; if both did, ours is kept and the other stays in History */
function pick3(base,mine,theirs){if(same(mine,theirs))return mine;if(same(mine,base))return theirs;if(!same(theirs,base))clash=true;return mine}
function keys3(base={},mine={},theirs={},special={}){
 const out={};
 for(const k of new Set([...Object.keys(mine),...Object.keys(theirs),...Object.keys(base)])){
  const v=(special[k]||pick3)(base[k],mine[k],theirs[k]);if(v!==undefined)out[k]=v}
 return out;
}
/* lists whose entries have an id: slides, sheets, comments */
function byId(base=[],mine=[],theirs=[],merge=pick3){
 const map=list=>new Map(list.map(x=>[x.id,x])),B=map(base),M=map(mine),T=map(theirs);
 const moved=!same(mine.map(x=>x.id).filter(i=>B.has(i)),base.map(x=>x.id).filter(i=>M.has(i)));
 const first=moved?mine:theirs,second=moved?theirs:mine,order=first.map(x=>x.id);
 second.forEach((x,i)=>{if(!order.includes(x.id)){const before=second[i-1]?.id;order.splice(before===undefined?0:order.indexOf(before)+1||order.length,0,x.id)}});
 return order.map(id=>{const b=B.get(id),m=M.get(id),t=T.get(id);
  if(m&&t)return merge(b,m,t);
  const left=m||t;return b&&same(left,b)?null:left}).filter(Boolean);
}
/* paragraphs: a three-way merge of two edited lists against the list both started from */
function pairs(a,b){
 const L=Array.from({length:a.length+1},()=>new Uint32Array(b.length+1)),out=new Map();
 for(let i=a.length-1;i>=0;i--)for(let j=b.length-1;j>=0;j--)L[i][j]=a[i]===b[j]?L[i+1][j+1]+1:Math.max(L[i+1][j],L[i][j+1]);
 for(let i=0,j=0;i<a.length&&j<b.length;){if(a[i]===b[j]){out.set(i,j);i++;j++}else if(L[i+1][j]>=L[i][j+1])i++;else j++}
 return out;
}
function lines3(base,mine,theirs){
 const M=pairs(base,mine),T=pairs(base,theirs),out=[];let b=0,m=0,t=0;
 for(let i=0;i<=base.length;i++){
  if(i<base.length&&!(M.has(i)&&T.has(i)))continue;
  const mi=i<base.length?M.get(i):mine.length,ti=i<base.length?T.get(i):theirs.length;
  const was=base.slice(b,i),ours=mine.slice(m,mi),other=theirs.slice(t,ti);
  if(same(ours,was))out.push(...other);else if(same(other,was)||same(ours,other))out.push(...ours);
  else if(ours.length===was.length&&other.length===was.length)was.forEach((line,n)=>{const a=ours[n],z=other[n];if(a===line)out.push(z);else if(z===line||a===z)out.push(a);else{out.push(z,a);clash=true}});
  else{out.push(...other,...ours);clash=true}
  if(i<base.length)out.push(base[i]);b=i+1;m=mi+1;t=ti+1;
 }
 return out;
}
const asText=n=>{const box=el('div');box.append(n.cloneNode(true));return clean(box.innerHTML)};
const blocks=html=>[...new DOMParser().parseFromString(clean(html||''),'text/html').body.childNodes].map(asText);
function merge(type,base,mine,theirs){
 const special={};
 if(type==='doc'){special.html=(b,m,t)=>lines3(blocks(b),blocks(m),blocks(t)).join('');special.comments=(b,m,t)=>m||t?byId(b,m,t):undefined}
 if(type==='slides')special.slides=(b,m,t)=>byId(b,m,t,(x,y,z)=>keys3(x,y,z));
 if(type==='sheet')special.sheets=(b,m,t)=>byId(b,m,t,(x,y,z)=>keys3(x,y,z,{cells:keys3,styles:keys3,rows:(_,a,c)=>Math.max(a,c),cols:(_,a,c)=>Math.max(a,c)}));
 return{title:pick3(base.title,mine.title,theirs.title),data:keys3(base.data,mine.data,theirs.data,special)};
}
/* put the merged copy on screen without moving the cursor away from what is being typed */
function showDoc(html){
 const page=$('page'),want=blocks(html),now=[...page.childNodes],have=now.map(asText);
 let start=0,end=0;
 while(start<have.length&&start<want.length&&have[start]===want[start])start++;
 while(end<have.length-start&&end<want.length-start&&have[have.length-1-end]===want[want.length-1-end])end++;
 if(start===have.length&&start===want.length)return;
 const s=getSelection();let keep=null;
 if(s.rangeCount&&inPage(s.anchorNode)){const i=now.findIndex(n=>n===s.anchorNode||n.contains(s.anchorNode));
  if(i>=start&&i<have.length-end){const r=document.createRange();r.selectNodeContents(now[i]);r.setEnd(s.anchorNode,s.anchorOffset);keep={i:i-start,at:r.toString().length}}}
 const box=el('div',{innerHTML:want.slice(start,want.length-end).join('')}),fresh=[...box.childNodes],before=now[have.length-end]||null;
 for(const n of now.slice(start,have.length-end))n.remove();
 for(const n of fresh)page.insertBefore(n,before);
 if(keep&&fresh.length){const node=fresh[Math.min(keep.i,fresh.length-1)];let left=keep.at,target=node,offset=0;
  const walk=document.createTreeWalker(node,NodeFilter.SHOW_TEXT);for(let n;(n=walk.nextNode());){target=n;offset=Math.min(left,n.length);if(left<=n.length)break;left-=n.length}
  if(node.nodeType===3){target=node;offset=Math.min(keep.at,node.length)}
  s.collapse(target,offset)}
 layout(page);notes();
}
function redraw(f){
 if(document.activeElement!==$('title'))$('title').value=f.title;
 if(f.type==='doc')return showDoc(f.data.html);
 const a=document.activeElement,start=a?.selectionStart,end=a?.selectionEnd;
 if(f.type==='sheet'){const ref=a?.dataset?.ref,typed=a?.value;tab=Math.min(tab,f.data.sheets.length-1);tabs();grid();
  if(ref){const inp=$('grid').querySelector(`[data-ref="${ref}"]`);if(inp){inp.focus({preventScroll:true});inp.value=sheet().cells[ref]??typed;try{inp.setSelectionRange(start,end)}catch{}}}return}
 const boxes=()=>[...$('slideview').querySelectorAll('input,textarea')],at=boxes().indexOf(a),id=a?.closest?.('.slide')?.dataset.id,n=at<0?-1:[...a.closest('.slide').querySelectorAll('input,textarea')].indexOf(a);
 slides();
 if(n>=0){const again=$('slideview').querySelector(`[data-id="${CSS.escape(id)}"]`)?.querySelectorAll('input,textarea')[n];if(again){again.focus({preventScroll:true});again.setSelectionRange(start,end)}}
}
/* take what is on screen into the file before comparing */
function gather(f){if(cur!==f)return;f.title=$('title').value;TYPES[f.type].collect?.()}
function takeIn(f,got){
 const theirs={title:got.title,data:got.data};gather(f);
 const base=JSON.parse(f.base||snapshot(f)),mine={title:f.title,data:f.data};clash=false;
 const next=merge(f.type,base,mine,theirs);
 if(clash)remember({id:f.id,title:theirs.title,data:theirs.data},true);
 const changedHere=!same(next,mine);
 f.title=next.title;f.data=next.data;f.base=JSON.stringify(theirs);f.version=got.version;
 if(same(next,theirs))f.synced=f.updated;else{f.updated=Date.now();delete f.synced}
 persist();
 if(cur===f){if(changedHere)redraw(f);if(clash)status('You both changed the same part. Check it; the other version is in History.')}
}
let working=false,last=0;
async function liveSync(f=cur){
 if(!f||!isLive(f)||working||!navigator.onLine)return;working=true;const open=cur===f;
 try{
  const got=await call('GET',address(f)+'?since='+(f.version||0));
  if(open&&cur!==f)return;
  if(!got.same)takeIn(f,got);
  if(f.synced!==f.updated&&(!open||Date.now()-last>1500)){last=Date.now();gather(f);const sent=f.updated,body={title:f.title.slice(0,120),data:f.data,version:f.version},copy=snapshot(f);
   const saved=await call('PUT',address(f),f.together?body:{type:f.type,...body});
   f.version=saved.version;f.base=copy;if(f.updated===sent)f.synced=sent;persist();if(cur===f&&!clash)status('Saved · editing together')}
 }catch(e){if(e.status!==409&&cur===f)status('Saved on this device only: '+e.message)}
 finally{working=false}
}
setInterval(()=>{if(cur&&!document.hidden)liveSync()},2500);
/* the list of online files says which of ours others may change */
function markLive(){
 for(const f of files.filter(f=>mine(f)&&!f.together)){const e=online.find(x=>x.id===f.id);if(!e)continue;
  if(e.live&&!f.live){f.live=true;if(f.synced===f.updated)f.base=snapshot(f)}else if(!e.live&&f.live&&f.synced===f.updated){f.live=false;delete f.base}}
 try{persist()}catch{}
}
async function inviteLink(f){
 try{save();if(!f.live){await upload(f);f.base=snapshot(f)}
  const{token}=await call('POST',`/api/account/office/${f.id}/together`,{on:true});f.live=true;persist();
  prompt('Anyone signed in to Royalman Cloud with this link can change this file. Send it only to people you trust:',location.origin+'/office?e='+token);
  if(cur===f)show(f)}
 catch(e){alert(e.message)}
}
function liveButtons(f){
 if(!me||f.together||f.owner&&f.owner!==me.id||location.protocol==='file:'||window.Android)return[];
 const invite=btn('Edit together',()=>inviteLink(f),f.live?'on':'');
 return f.live?[invite,btn('Stop editing together',async()=>{if(!confirm('Stop others from changing this file? Their link will stop working.'))return;
  try{await liveSync();await call('POST',`/api/account/office/${f.id}/together`,{on:false});f.live=false;delete f.base;persist();show(f)}catch(e){alert(e.message)}})]:[invite];
}
async function joinTogether(token){
 if(!me){location.href='/login?next='+encodeURIComponent('/office?e='+token);return}
 try{const got=await call('GET','/api/account/office-together/'+encodeURIComponent(token));
  if(!TYPES[got.type])return;
  let f=files.find(x=>x.together===token&&x.owner===me.id);
  if(f){show(f);return liveSync()}
  f={id:newId(),type:got.type,title:got.title,data:got.data,version:got.version,owner:me.id,together:token,updated:Date.now()};f.synced=f.updated;f.base=snapshot(f);files.push(f);persist();show(f)}
 catch(e){alert(e.message)}
}
