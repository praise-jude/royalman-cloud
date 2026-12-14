/* PDF tools: join, split, turn and reorder pages, fill forms, add text and signatures. Everything happens on this device. */
pdfjsLib.GlobalWorkerOptions.workerSrc='/office/lib/pdf.worker.min.js';
let sources=[],sheets_=[],chosen=new Set(),signature='';
const box=()=>$('pdftools');
const read=bytes=>pdfjsLib.getDocument({data:bytes.slice(),isEvalSupported:false}).promise;
async function addPdf(file){
 if(file.size>40e6)throw new Error(file.name+' is too large (over 40 MB).');
 const bytes=new Uint8Array(await file.arrayBuffer());let lib,view;
 try{lib=await PDFLib.PDFDocument.load(bytes);view=await read(bytes)}catch(e){console.warn(e);throw new Error(file.name+' could not be opened. It may be damaged or locked with a password.')}
 if(sheets_.length+view.numPages>300)throw new Error('That is more than 300 pages.');
 const source={name:file.name,bytes,view,fields:[],values:{}};
 try{for(const f of lib.getForm().getFields()){const kind=f instanceof PDFLib.PDFTextField?'text':f instanceof PDFLib.PDFCheckBox?'check':f instanceof PDFLib.PDFDropdown||f instanceof PDFLib.PDFOptionList||f instanceof PDFLib.PDFRadioGroup?'choice':'';
   if(!kind||f.isReadOnly())continue;
   const value=kind==='text'?f.getText()||'':kind==='check'?f.isChecked():[].concat(f.getSelected()||[])[0]||'';
   source.fields.push({name:f.getName(),kind,value,options:kind==='choice'?f.getOptions():[]})}}catch(e){console.warn(e)}
 sources.push(source);
 for(let i=0;i<view.numPages;i++)sheets_.push({source,index:i,turn:0,marks:[]});
}
const viewport=async(p,width)=>{const page=await p.source.view.getPage(p.index+1),rotation=(page.rotate+p.turn)%360,one=page.getViewport({scale:1,rotation});return{page,rotation,view:page.getViewport({scale:width/one.width,rotation})}};
async function paint(p,canvas,width){
 const{page,view}=await viewport(p,width);canvas.width=Math.round(view.width);canvas.height=Math.round(view.height);
 await page.render({canvasContext:canvas.getContext('2d'),viewport:view}).promise;
 for(const m of p.marks){const img=new Image();img.src=m.src;await img.decode();canvas.getContext('2d').drawImage(img,m.x*canvas.width,m.y*canvas.height,m.w*canvas.width,m.h*canvas.height)}
}
const busy=text=>{const s=box().querySelector('.said');if(s)s.textContent=text};
function choosePdf(){const i=el('input',{type:'file',accept:'.pdf,application/pdf',multiple:true});i.onchange=async()=>{busy('Opening…');try{for(const f of i.files)await addPdf(f)}catch(e){alert(e.message)}pdfHome()};i.click()}
function pdfHome(){
 const b=box(),bar=el('div',{className:'bar'},btn(sheets_.length?'Add another PDF':'Open PDF',choosePdf,'primary'));
 if(sheets_.length){bar.append(btn('Save PDF',()=>makePdf(sheets_),'primary'),btn('Save ticked pages',()=>{const some=sheets_.filter(p=>chosen.has(p));if(!some.length){alert('Tick the pages you want first.');return}makePdf(some)}),
  btn('Split into single pages',splitAll),...(sources.some(s=>s.fields.length)?[btn('Fill the form',formView)]:[]),btn('Start again',()=>{sources=[];sheets_=[];chosen=new Set();pdfHome()}))}
 const grid=el('div',{className:'pages'});
 sheets_.forEach((p,i)=>{const c=el('canvas',{title:'Sign or write on this page',onclick:()=>pageView(p)}),tick=el('input',{type:'checkbox',checked:chosen.has(p),ariaLabel:'Page '+(i+1)});
  tick.onchange=()=>tick.checked?chosen.add(p):chosen.delete(p);
  const swap=d=>{const j=i+d;if(j<0||j>=sheets_.length)return;[sheets_[i],sheets_[j]]=[sheets_[j],sheets_[i]];pdfHome()};
  grid.append(el('div',{className:'pdfpage'},c,el('label',{},tick,' Page '+(i+1)),el('div',{className:'row'},btn('◀',()=>swap(-1)),btn('↻',()=>{p.turn=(p.turn+90)%360;p.marks=[];pdfHome()}),btn('▶',()=>swap(1)),btn('✕',()=>{sheets_.splice(i,1);chosen.delete(p);pdfHome()})),btn('Sign / write',()=>pageView(p))));
  paint(p,c,150).catch(e=>console.warn(e))});
 b.replaceChildren(el('h3',{textContent:'PDF tools'}),bar,el('small',{className:'said',textContent:sheets_.length?'Tap a page to sign or write on it. Add more PDFs to join them.':'Join, split, turn and reorder pages, fill forms and sign. Your PDF stays on this device.'}),grid);
}
function formView(){
 const list=el('div',{className:'fields'});
 for(const s of sources)for(const f of s.fields){
  const current=s.values[f.name]??f.value;let input;
  if(f.kind==='check'){input=el('input',{type:'checkbox',checked:!!current});input.onchange=()=>s.values[f.name]=input.checked;list.append(el('label',{},input,f.name));continue}
  if(f.kind==='choice'){input=select(current,[['',''],...f.options.map(o=>[o,o])],v=>s.values[f.name]=v)}else{input=el('input',{value:current});input.oninput=()=>s.values[f.name]=input.value}
  list.append(el('label',{},f.name,input))}
 box().replaceChildren(el('h3',{textContent:'Fill the form'}),list,el('div',{className:'row'},btn('Done',pdfHome,'primary')));
}
/* words are drawn as a picture, so every character (the naira sign too) comes out right */
function textImage(text){const c=el('canvas'),g=c.getContext('2d'),font='48px sans-serif';g.font=font;c.width=Math.ceil(g.measureText(text).width)+8;c.height=76;g.font=font;g.fillStyle='#000';g.textBaseline='middle';g.fillText(text,4,38);return{src:c.toDataURL(),ratio:c.width/c.height}}
function signPad(done){
 const pad=el('canvas',{id:'pad',width:600,height:220}),g=pad.getContext('2d');let drawing=false,drawn=false;g.lineWidth=4;g.lineCap='round';g.strokeStyle='#0b1f66';
 const point=e=>{const r=pad.getBoundingClientRect();return[(e.clientX-r.left)*pad.width/r.width,(e.clientY-r.top)*pad.height/r.height]};
 pad.onpointerdown=e=>{drawing=true;pad.setPointerCapture(e.pointerId);g.beginPath();g.moveTo(...point(e))};
 pad.onpointermove=e=>{if(drawing){g.lineTo(...point(e));g.stroke();drawn=true}};pad.onpointerup=()=>drawing=false;
 box().replaceChildren(el('h3',{textContent:'Draw your signature'}),pad,el('div',{className:'row'},btn('Use it',()=>{if(!drawn)return;signature=pad.toDataURL();done()},'primary'),btn('Clear',()=>{g.clearRect(0,0,600,220);drawn=false}),
  btn('Use a picture instead',()=>choosePicture(async file=>{signature=(await shrink(file,600)).src;done()})),btn('Cancel',done)));
}
const ratioOf=src=>new Promise(ok=>{const i=new Image();i.onload=()=>ok(i.width/i.height);i.src=src});
async function pageView(p){
 const canvas=el('canvas'),stage=el('div',{id:'pdfstage'},canvas),size=select('0.28',[['0.16','Small'],['0.28','Medium'],['0.45','Large']],()=>{}),words=el('input',{placeholder:'Words to add, e.g. your name or the date',ariaLabel:'Words to add'});
 let waiting=null;
 const marks=()=>{for(const n of stage.querySelectorAll('img'))n.remove();for(const m of p.marks){const img=el('img',{src:m.src,alt:'added item',draggable:false});Object.assign(img.style,{left:m.x*100+'%',top:m.y*100+'%',width:m.w*100+'%',height:m.h*100+'%'});
   img.onpointerdown=e=>{e.preventDefault();e.stopPropagation();img.setPointerCapture(e.pointerId);const r=canvas.getBoundingClientRect(),dx=e.clientX-r.left-m.x*r.width,dy=e.clientY-r.top-m.y*r.height;
    img.onpointermove=ev=>{m.x=Math.min(1-m.w,Math.max(0,(ev.clientX-r.left-dx)/r.width));m.y=Math.min(1-m.h,Math.max(0,(ev.clientY-r.top-dy)/r.height));img.style.left=m.x*100+'%';img.style.top=m.y*100+'%'};img.onpointerup=()=>img.onpointermove=null};
   stage.append(img)}};
 const place=(src,ratio,width)=>{waiting={src,ratio,width};busy('Now tap the page where it should go.')};
 canvas.onclick=e=>{if(!waiting)return;const r=canvas.getBoundingClientRect(),w=Math.min(1,waiting.width),h=Math.min(1,w*r.width/waiting.ratio/r.height);
  p.marks.push({src:waiting.src,w,h,x:Math.min(1-w,Math.max(0,(e.clientX-r.left)/r.width-w/2)),y:Math.min(1-h,Math.max(0,(e.clientY-r.top)/r.height-h/2))});waiting=null;marks();busy('Drag it to move it.')};
 const sign=async()=>place(signature,await ratioOf(signature),+size.value);
 box().replaceChildren(el('div',{className:'bar'},btn('Sign',()=>signature?sign():signPad(()=>pageView(p).then(()=>signature&&box().querySelector('.sign').click())),'sign'),btn('New signature',()=>signPad(()=>pageView(p))),size,
  btn('Undo',()=>{p.marks.pop();marks()}),btn('Done',pdfHome,'primary')),el('div',{className:'row'},words,btn('Add words',()=>{const t=words.value.trim();if(!t)return;const img=textImage(t);place(img.src,img.ratio,Math.min(0.9,+size.value*img.ratio/6))})),el('small',{className:'said',textContent:'Choose Sign or Add words, then tap the page.'}),stage);
 const marked=p.marks;p.marks=[];await paint(p,canvas,Math.min(900,Math.max(320,box().clientWidth))*1);p.marks=marked;marks();
}
/* each source is filled in first, then the wanted pages are copied in order */
async function build(list){
 const out=await PDFLib.PDFDocument.create(),loaded=new Map();
 for(const s of new Set(list.map(p=>p.source))){
  const doc=await PDFLib.PDFDocument.load(s.bytes);
  if(s.fields.length){const form=doc.getForm();
   for(const[name,v] of Object.entries(s.values)){const f=form.getField(name);if(f.setText)f.setText(v);else if(f.check)v?f.check():f.uncheck();else if(v)f.select(v)}
   form.flatten()}
  loaded.set(s,doc)}
 for(const p of list){
  const[page]=await out.copyPages(loaded.get(p.source),[p.index]);out.addPage(page);
  const{rotation,view}=await viewport(p,1000);page.setRotation(PDFLib.degrees(rotation));
  for(const m of p.marks){const img=await out.embedPng(await asPng(m.src)),[x,y]=view.convertToPdfPoint(m.x*view.width,(m.y+m.h)*view.height),k=1/view.scale;
   page.drawImage(img,{x,y,width:m.w*view.width*k,height:m.h*view.height*k,rotate:PDFLib.degrees(rotation)})}
 }
 return out.save();
}
async function asPng(src){if(src.startsWith('data:image/png'))return src;const i=new Image();i.src=src;await i.decode();const c=el('canvas',{width:i.width,height:i.height});c.getContext('2d').drawImage(i,0,0);return c.toDataURL('image/png')}
function give(name,blob){
 if(window.Android){const r=new FileReader();r.onload=()=>Android.save(name,r.result.split(',')[1]||'');r.readAsDataURL(blob);return}
 const url=URL.createObjectURL(blob),a=el('a',{href:url,download:name});document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),60000);
}
const baseName=()=>(sources[0]?.name||'document.pdf').replace(/\.pdf$/i,'').replace(/[^\p{L}\p{N} _.-]/gu,'').trim()||'document';
async function makePdf(list){
 busy('Making your PDF…');
 try{give(baseName()+(sources.length>1&&list.length===sheets_.length?' joined':' edited')+'.pdf',new Blob([await build(list)],{type:'application/pdf'}));busy('Saved.')}
 catch(e){console.error(e);busy('Could not make that PDF. A form field or character in it may not be supported.')}
}
async function splitAll(){
 if(sheets_.length>100){alert('Split at most 100 pages at a time.');return}
 busy('Splitting…');
 try{const zip=new JSZip();for(const[i,p] of sheets_.entries())zip.file(`${baseName()} page ${i+1}.pdf`,await build([p]));give(baseName()+' pages.zip',await zip.generateAsync({type:'blob'}));busy('Saved as a zip file with one PDF for each page.')}
 catch(e){console.error(e);busy('Could not split that PDF.')}
}
$('openpdf').onclick=()=>{$('home').hidden=true;box().hidden=false;$('back').hidden=false;pdfHome()};
