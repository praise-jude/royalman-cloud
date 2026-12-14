/* Presentations */
const THEMES={plain:{name:'Plain',bg:'FFFFFF',head:'1E1B4B',text:'222222'},royal:{name:'Royal',bg:'1E1B4B',head:'FFFFFF',text:'E0E7FF'},sunset:{name:'Sunset',bg:'7C2D12',head:'FFF7ED',text:'FFEDD5'},green:{name:'Green',bg:'064E3B',head:'ECFDF5',text:'D1FAE5'}};
const theme=()=>THEMES[cur.data.theme]?cur.data.theme:'plain';
const picOk=s=>typeof s==='string'&&/^data:image\/(png|jpe?g|gif);base64,/i.test(s);
function slides(){
 const s=cur.data.slides,view=$('slideview');view.textContent='';
 s.forEach((sl,i)=>{
  const t=el('input',{value:sl.title,placeholder:'Slide '+(i+1)+' title',oninput:()=>{sl.title=t.value;changed()}});
  const b=el('textarea',{value:sl.body,placeholder:'Slide text',oninput:()=>{sl.body=b.value;changed()}});
  const redo=()=>{slides();changed()};
  const row=el('div',{className:'row'},
   btn(sl.img?'Change picture':'Add picture',()=>choosePicture(async file=>{sl.img=(await shrink(file)).src;redo()})),
   ...(sl.img?[btn('Remove picture',()=>{delete sl.img;redo()})]:[]),
   btn('Move up',()=>{if(i){[s[i-1],s[i]]=[s[i],s[i-1]];redo()}}),btn('Move down',()=>{if(i<s.length-1){[s[i+1],s[i]]=[s[i],s[i+1]];redo()}}),
   btn('Copy slide',()=>{s.splice(i+1,0,{...sl,id:newId()});redo()}),btn('Delete slide',()=>{if(s.length>1){s.splice(i,1);redo()}}),btn('Present from here',()=>present(i)));
  const notes=el('textarea',{value:sl.notes||'',placeholder:'Speaker notes (only you see these)',className:'notes',ariaLabel:'Speaker notes',oninput:()=>{sl.notes=notes.value;changed()}});
  const move=el('div',{className:'row'},select(known(TRANSITIONS,sl.trans),Object.entries(TRANSITIONS),v=>{sl.trans=v;changed()}),select(known(ANIMATIONS,sl.anim),Object.entries(ANIMATIONS),v=>{sl.anim=v;changed()}));
  const card=el('div',{className:'slide'},t,b,...(picOk(sl.img)?[el('img',{src:sl.img,alt:''})]:[]),move,notes,row);card.dataset.id=sl.id;view.append(card)});
}
/* Presenting: the slide moves in by its transition; an animated slide shows one more line at each tap */
const TRANSITIONS={none:'No transition',fade:'Fade in',push:'Push in',zoom:'Zoom in'};
const ANIMATIONS={none:'No animation',fade:'Lines fade in',rise:'Lines rise in'};
const known=(list,v)=>list.hasOwnProperty(v)?v:'none';
let page=0,step=0,showNotes=false;
function present(i,all){const s=cur.data.slides,v=$('show');if(i<0||i>=s.length){v.hidden=true;return}
 page=i;const sl=s[i],anim=known(ANIMATIONS,sl.anim),lines=String(sl.body||'').split('\n');
 v.hidden=false;v.className='th-'+theme();void v.offsetWidth;v.classList.add('tr-'+known(TRANSITIONS,sl.trans));
 v.querySelector('h1').textContent=sl.title;
 step=anim==='none'||all?lines.length:0;
 v.querySelector('p').replaceChildren(...lines.map((line,n)=>el('span',{textContent:line||' ',className:(anim==='none'?'':'an-'+anim)+(n<step?' seen':' waiting')})));
 const img=v.querySelector('img');img.hidden=!picOk(sl.img);if(!img.hidden)img.src=sl.img;
 const notes=v.querySelector('aside');notes.textContent=sl.notes||'';notes.hidden=!showNotes||!sl.notes;
 v.querySelector('small').textContent=(i+1)+' / '+s.length+' · tap for next · N for notes'}
function forward(){const lines=$('show').querySelectorAll('p span');if(step<lines.length){lines[step++].classList.replace('waiting','seen')}else present(page+1)}
$('show').onclick=forward;
addEventListener('keydown',e=>{if($('show').hidden)return;if(e.key==='Escape')$('show').hidden=true;else if(e.key==='ArrowLeft')present(Math.max(0,page-1),true);else if(e.key.toLowerCase()==='n'){showNotes=!showNotes;const a=$('show').querySelector('aside');a.hidden=!showNotes||!a.textContent}else if(['ArrowRight',' ','Enter'].includes(e.key)){e.preventDefault();forward()}});
const measure=src=>new Promise(ok=>{const i=new Image();i.onload=()=>ok([i.width,i.height]);i.onerror=()=>ok([4,3]);i.src=src});
async function makePptx(){
 const p=new PptxGenJS(),t=THEMES[theme()];
 for(const sl of cur.data.slides){const s=p.addSlide();s.background={color:t.bg};if(sl.notes)s.addNotes(sl.notes);const has=picOk(sl.img),wide=has?5:9;
  if(sl.title)s.addText(sl.title,{x:0.5,y:0.4,w:9,h:1,fontSize:32,bold:true,color:t.head});
  if(sl.body)s.addText(sl.body,{x:0.5,y:1.6,w:wide,h:3.6,fontSize:18,color:t.text,valign:'top',fit:'shrink'});
  if(has){const[w,h]=await measure(sl.img),x=sl.body?5.7:2,mw=sl.body?3.8:6,k=Math.min(mw/w,3.6/h);s.addImage({data:sl.img,x:x+(mw-w*k)/2,y:1.6,w:w*k,h:h*k})}}
 return addTransitions(await p.write({outputType:'blob'}));
}
/* the PowerPoint writer has no transitions, so they are added to each slide afterwards */
async function addTransitions(blob){
 const tags={fade:'<p:fade/>',push:'<p:push dir="u"/>',zoom:'<p:zoom dir="in"/>'},wanted=cur.data.slides.map(sl=>tags[sl.trans]);
 if(!wanted.some(Boolean))return blob;
 const zip=await JSZip.loadAsync(blob);
 for(const [i,tag] of wanted.entries()){const path=`ppt/slides/slide${i+1}.xml`,file=zip.file(path);if(!tag||!file)continue;
  zip.file(path,(await file.async('string')).replace(/(<\/p:clrMapOvr>|<p:clrMapOvr\/>)/,`$1<p:transition>${tag}</p:transition>`))}
 return zip.generateAsync({type:'blob'});
}
/* open a PowerPoint file: its text and pictures are taken, not its design */
async function readPptx(buf){
 const zip=await JSZip.loadAsync(buf),xml=async path=>zip.file(path)?new DOMParser().parseFromString(await zip.file(path).async('string'),'application/xml'):null;
 const tags=(node,name)=>[...node.getElementsByTagNameNS('*',name)];
 const rels=async path=>{const d=await xml(path),map={};for(const r of d?tags(d,'Relationship'):[])map[r.getAttribute('Id')]=r.getAttribute('Target');return map};
 const main=await xml('ppt/presentation.xml');if(!main)throw new Error('not pptx');
 const order=await rels('ppt/_rels/presentation.xml.rels'),list=[];let cut=false;
 for(const id of tags(main,'sldId').slice(0,60)){
  const file=(order[id.getAttribute('r:id')]||'').replace(/^\/?(ppt\/)?/,''),doc=await xml('ppt/'+file);if(!doc)continue;
  const slide={title:'',body:''},body=[];
  for(const sp of tags(doc,'sp')){
   const kind=tags(sp,'ph')[0]?.getAttribute('type'),text=tags(sp,'p').map(p=>tags(p,'t').map(t=>t.textContent).join('')).join('\n').trim();
   if(!text)continue;if(!slide.title&&(kind==='title'||kind==='ctrTitle'||!body.length))slide.title=text;else body.push(text)}
  slide.body=body.join('\n');
  const links=await rels('ppt/'+file.replace(/([^/]+)$/,'_rels/$1.rels'));
  const noteFile=Object.values(links).find(x=>/notesSlide\d+\.xml$/.test(x));
  if(noteFile){const n=await xml('ppt/notesSlides/'+noteFile.split('/').pop());for(const sp of n?tags(n,'sp'):[])if(tags(sp,'ph')[0]?.getAttribute('type')==='body')slide.notes=tags(sp,'p').map(p=>tags(p,'t').map(t=>t.textContent).join('')).join('\n').trim()}
  for(const blip of tags(doc,'blip')){const name=(links[blip.getAttribute('r:embed')]||'').split('/').pop(),m=name.match(/\.(png|jpe?g|gif)$/i),f=m&&zip.file('ppt/media/'+name);
   if(!f){cut=true;continue}if(slide.img){cut=true;break}
   const type='image/'+m[1].toLowerCase().replace('jpg','jpeg');slide.img=(await shrink(new Blob([await f.async('arraybuffer')],{type}))).src}
  list.push(slide)}
 return{data:{slides:list.length?list:[{title:'',body:''}]},cut};
}
TYPES.slides={
 name:'Presentation',
 blank:()=>({theme:'royal',slides:[{id:newId(),title:'',body:''}]}),
 open(){
  cur.data.slides.forEach((sl,i)=>sl.id||=('p'+i));
  $('bar').append(btn('PowerPoint',()=>out('pptx',makePptx),'primary'),btn('PDF',pdf,'primary'),btn('Present',()=>present(0)),
   btn('+ Slide',()=>{cur.data.slides.push({id:newId(),title:'',body:''});slides();changed();$('slideview').lastChild.scrollIntoView()}),
   pick('Design',Object.entries(THEMES).map(([k,t])=>[k,t.name]),v=>{cur.data.theme=v;status('Design: '+THEMES[v].name);changed()}));
  slides();
 },
 print(a){for(const s of cur.data.slides)a.append(el('div',{className:'pslide th-'+theme()},el('h1',{textContent:s.title}),el('p',{textContent:s.body}),...(picOk(s.img)?[el('img',{src:s.img})]:[])))}
};
