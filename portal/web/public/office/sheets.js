/* Spreadsheets. Formulas are read by a small parser, so nothing typed in a cell is ever run as code. */
const letter=i=>String.fromCharCode(65+i);
const at=ref=>({c:ref.charCodeAt(0)-65,r:+ref.slice(1)});
let tab=0,sel=['A1','A1'],picking=false,filter='';
const sheet=()=>cur.data.sheets[tab];
const newSheet=name=>({id:newId(),name,rows:30,cols:8,cells:{},styles:{},charts:[]});
/* files made by the first version had one sheet only */
function upgrade(d){if(!d.sheets){d.sheets=[{...newSheet('Sheet1'),rows:d.rows,cols:d.cols,cells:d.cells}];delete d.rows;delete d.cols;delete d.cells}d.sheets.forEach((s,i)=>s.id||=('s'+i));return d}

function parse(text){
 const tk=text.match(/"(?:[^"]|"")*"|\$?[A-Za-z]\$?\d+(?![A-Za-z0-9_])|[A-Za-z]+|\d+(?:\.\d+)?|<=|>=|<>|\S/g)||[];let i=0;
 const fail=()=>{throw new Error('formula')};
 const isRef=t=>/^\$?[A-Za-z]\$?\d+$/.test(t||''),refName=t=>t.replace(/\$/g,'').toUpperCase();
 const num=v=>{if(Array.isArray(v))fail();if(v==='')return 0;if(typeof v==='boolean')return +v;if(typeof v!=='number')fail();return v};
 const one=v=>Array.isArray(v)?fail():v;
 const binary=(next,ops)=>()=>{let a=next();while(tk[i] in ops){const op=ops[tk[i++]],x=a,y=next();a=get=>op(x(get),y(get))}return a};
 const power=binary(()=>unary(),{'^':(a,b)=>num(a)**num(b)});
 const term=binary(power,{'*':(a,b)=>num(a)*num(b),'/':(a,b)=>num(a)/num(b)});
 const sum=binary(term,{'+':(a,b)=>num(a)+num(b),'-':(a,b)=>num(a)-num(b)});
 const join=binary(sum,{'&':(a,b)=>String(one(a))+String(one(b))});
 const low=v=>typeof v==='string'?v.toLowerCase():one(v);
 const compare=binary(join,{'=':(a,b)=>low(a)===low(b),'<>':(a,b)=>low(a)!==low(b),'<':(a,b)=>low(a)<low(b),'>':(a,b)=>low(a)>low(b),'<=':(a,b)=>low(a)<=low(b),'>=':(a,b)=>low(a)>=low(b)});
 function unary(){if(tk[i]==='-'){i++;const a=unary();return get=>-num(a(get))}let a=primary();if(tk[i]==='%'){i++;const x=a;a=get=>num(x(get))/100}return a}
 function primary(){
  const t=tk[i++];if(t===undefined)fail();
  if(t==='('){const a=compare();if(tk[i++]!==')')fail();return a}
  if(t[0]==='"'){const s=t.slice(1,-1).replace(/""/g,'"');return()=>s}
  if(/^\d/.test(t))return()=>Number(t);
  if(isRef(t)){
   if(tk[i]===':'){i++;const u=tk[i++];if(!isRef(u))fail();const a=at(refName(t)),b=at(refName(u)),c=[a.c,b.c].sort((x,y)=>x-y),r=[a.r,b.r].sort((x,y)=>x-y);
    if(r[1]-r[0]>2000)fail();return get=>{const rows=[];for(let y=r[0];y<=r[1];y++){const row=[];for(let x=c[0];x<=c[1];x++)row.push(get(letter(x)+y));rows.push(row)}return rows}}
   return get=>get(refName(t))}
  const name=t.toUpperCase();if(name==='TRUE')return()=>true;if(name==='FALSE')return()=>false;
  if(!FUNCTIONS.hasOwnProperty(name)||tk[i++]!=='(')fail();
  const args=[];if(tk[i]!==')')do args.push(compare());while(tk[i]===','&&++i);if(tk[i++]!==')')fail();
  return get=>FUNCTIONS[name](args.map(a=>()=>a(get)),{num,one});
 }
 const result=compare();if(i<tk.length)fail();return result;
}
const all=args=>args.flatMap(a=>{const v=a();return Array.isArray(v)?v.flat():[v]});
const numbers=args=>all(args).filter(v=>typeof v==='number');
const matches=(value,rule)=>{const m=String(rule).match(/^(<=|>=|<>|<|>|=)?(.*)$/),op=m[1]||'=',want=m[2];let a=value,b=want;
 if(want!==''&&!isNaN(want)&&typeof value==='number')b=+want;else{a=String(value).toLowerCase();b=want.toLowerCase()}
 return op==='='?a===b:op==='<>'?a!==b:value===''?false:op==='<'?a<b:op==='>'?a>b:op==='<='?a<=b:a>=b};
const FUNCTIONS={
 SUM:a=>numbers(a).reduce((x,y)=>x+y,0),
 AVERAGE:a=>{const n=numbers(a);return n.reduce((x,y)=>x+y,0)/n.length},
 MIN:a=>{const n=numbers(a);return n.length?Math.min(...n):0},
 MAX:a=>{const n=numbers(a);return n.length?Math.max(...n):0},
 COUNT:a=>numbers(a).length,
 COUNTA:a=>all(a).filter(v=>v!=='').length,
 PRODUCT:a=>numbers(a).reduce((x,y)=>x*y,1),
 ROUND:(a,h)=>{const k=10**(a[1]?h.num(a[1]()):0);return Math.round(h.num(a[0]())*k)/k},
 ABS:(a,h)=>Math.abs(h.num(a[0]())),
 SQRT:(a,h)=>Math.sqrt(h.num(a[0]())),
 IF:(a,h)=>h.num(a[0]())?a[1]():a[2]?a[2]():false,
 IFERROR:a=>{try{const v=a[0]();if(typeof v==='number'&&!Number.isFinite(v))throw 0;return v}catch{return a[1]()}},
 AND:(a,h)=>all(a).every(v=>h.num(v)),
 OR:(a,h)=>all(a).some(v=>h.num(v)),
 NOT:(a,h)=>!h.num(a[0]()),
 COUNTIF:(a,h)=>all([a[0]]).filter(v=>matches(v,h.one(a[1]()))).length,
 SUMIF:(a,h)=>{const test=all([a[0]]),add=a[2]?all([a[2]]):test,rule=h.one(a[1]());return test.reduce((t,v,i)=>matches(v,rule)&&typeof add[i]==='number'?t+add[i]:t,0)},
 VLOOKUP:(a,h)=>{const key=h.one(a[0]()),table=a[1](),col=h.num(a[2]());const row=table.find(r=>String(r[0]).toLowerCase()===String(key).toLowerCase());if(!row||row[col-1]===undefined)throw new Error('not found');return row[col-1]},
 CONCATENATE:a=>all(a).join(''),
 CONCAT:a=>all(a).join(''),
 LEN:(a,h)=>String(h.one(a[0]())).length,
 UPPER:(a,h)=>String(h.one(a[0]())).toUpperCase(),
 LOWER:(a,h)=>String(h.one(a[0]())).toLowerCase(),
 TRIM:(a,h)=>String(h.one(a[0]())).trim().replace(/\s+/g,' '),
 TODAY:()=>new Date().toLocaleDateString('en-CA'),
};
/* seen stops a cell that refers to itself; done remembers answers during one redraw */
function value(ref,s=sheet(),seen=new Set(),done=new Map()){
 const raw=String(s.cells[ref]??'');
 if(raw[0]!=='='){const n=Number(raw);return raw.trim()!==''&&!Number.isNaN(n)?n:raw}
 if(done.has(ref))return done.get(ref);
 if(seen.has(ref)||seen.size>500)throw new Error('circle');seen.add(ref);
 const v=parse(raw.slice(1))(r=>value(r,s,seen,done));seen.delete(ref);if(Array.isArray(v))throw new Error('range');done.set(ref,v);return v;
}
function shown(ref,s=sheet(),done=new Map()){
 try{const v=value(ref,s,new Set(),done);if(typeof v==='number')return Number.isFinite(v)?String(Math.round(v*1e10)/1e10):'#ERROR';return typeof v==='boolean'?String(v).toUpperCase():v}catch{return '#ERROR'}
}
const FORMATS={num:'#,##0.00',ngn:'"₦"#,##0.00',usd:'"$"#,##0.00',pct:'0%'};
function pretty(ref,s=sheet(),done){
 const v=shown(ref,s,done),f=s.styles[ref]?.fmt,n=Number(v);if(!f||v===''||Number.isNaN(n))return v;
 if(f==='pct')return Math.round(n*100)+'%';
 return (f==='ngn'?'₦':f==='usd'?'$':'')+n.toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
}
function used(s=sheet()){let r=0,c=0;for(const k of Object.keys(s.cells).concat(Object.keys(s.styles))){r=Math.max(r,at(k).r);c=Math.max(c,at(k).c+1)}return[r,c]}
function area(){const a=at(sel[0]),b=at(sel[1]);return{c:[a.c,b.c].sort((x,y)=>x-y),r:[a.r,b.r].sort((x,y)=>x-y)}}
function selected(){const{c,r}=area(),list=[];for(let y=r[0];y<=r[1];y++)for(let x=c[0];x<=c[1];x++)list.push(letter(x)+y);return list}
function styleCell(inp,st={}){Object.assign(inp.style,{fontWeight:st.b?'700':'',fontStyle:st.i?'italic':'',color:st.color||'',background:st.fill||'',textAlign:st.align||''})}
function restyle(change){const s=sheet();for(const ref of selected()){const st={...s.styles[ref]};change(st);for(const k in st)if(!st[k])delete st[k];if(Object.keys(st).length)s.styles[ref]=st;else delete s.styles[ref]}grid();changed()}
function markSel(){const inside=new Set(selected());for(const inp of $('grid').querySelectorAll('input'))inp.parentNode.classList.toggle('sel',inside.has(inp.dataset.ref))}
function refresh(){const s=sheet(),done=new Map();for(const x of $('grid').querySelectorAll('input'))if(x!==document.activeElement)x.value=pretty(x.dataset.ref,s,done);paintRules();drawCharts()}
function grid(){
 const s=sheet(),done=new Map(),head=el('tr',{},el('th'));for(let c=0;c<s.cols;c++)head.append(el('th',{textContent:letter(c),onclick:()=>{sel=[letter(c)+'1',letter(c)+s.rows];markSel()}}));
 const t=el('table',{},head),q=filter.toLowerCase();
 for(let r=1;r<=s.rows;r++){
  if(q&&r>1&&![...Array(s.cols)].some((_,c)=>pretty(letter(c)+r,s,done).toLowerCase().includes(q)))continue;
  const tr=el('tr',{},el('th',{textContent:r,onclick:()=>{sel=['A'+r,letter(s.cols-1)+r];markSel()}}));
  for(let c=0;c<s.cols;c++){const ref=letter(c)+r,inp=el('input',{value:pretty(ref,s,done),ariaLabel:ref});inp.dataset.ref=ref;styleCell(inp,s.styles[ref]);
   inp.onfocus=()=>{sel=picking?[sel[0],ref]:[ref,ref];picking=false;$('tools').querySelector('.pickto')?.classList.remove('on');inp.value=s.cells[ref]??'';$('fx').value=inp.value;markSel()};
   inp.oninput=()=>{set(ref,inp.value);$('fx').value=inp.value};
   inp.onblur=()=>setTimeout(()=>{if(cur?.type==='sheet')refresh()},0);
   inp.onkeydown=e=>{if(e.key==='Enter')t.querySelector(`[data-ref="${letter(c)}${r+1}"]`)?.focus()};
   tr.append(el('td',{},inp))}
  t.append(tr)}
 $('grid').replaceChildren(t);markSel();drawCharts();paintRules();freeze();
}
function set(ref,text){const s=sheet();if(text)s.cells[ref]=text;else delete s.cells[ref];changed()}
/* sorting moves whole rows; row numbers inside their formulas move with them */
const moveRows=(raw,by)=>String(raw)[0]!=='='?raw:String(raw).replace(/"(?:[^"]|"")*"|(\$?[A-Za-z])(\d+)(?![A-Za-z0-9_])/g,(m,c,n)=>c?c+Math.max(1,+n+by):m);
function sort(dir){
 const s=sheet(),key=at(sel[0]).c,[R]=used(s),first=$('tools').querySelector('.heads').checked?2:1,done=new Map();
 const rows=[];for(let r=first;r<=R;r++){const v=shown(letter(key)+r,s,done);const cells=[...Array(s.cols)].map((_,c)=>({raw:s.cells[letter(c)+r],st:s.styles[letter(c)+r]}));rows.push({r,v,cells})}
 rows.sort((a,b)=>{if(a.v===''||b.v==='')return(a.v==='')-(b.v==='');const x=Number(a.v),y=Number(b.v);return dir*(!isNaN(x)&&!isNaN(y)?x-y:a.v.localeCompare(b.v))});
 rows.forEach((row,i)=>row.cells.forEach((cell,c)=>{const ref=letter(c)+(first+i);delete s.cells[ref];delete s.styles[ref];if(cell.raw!==undefined)s.cells[ref]=moveRows(cell.raw,first+i-row.r);if(cell.st)s.styles[ref]=cell.st}));
 grid();changed();
}
/* charts are drawn on a canvas; the first column of the selection gives the names */
function chartData(chart,s){
 const[a,b]=chart.range.map(at),c=[a.c,b.c].sort((x,y)=>x-y),r=[a.r,b.r].sort((x,y)=>x-y),done=new Map(),points=[];
 for(let y=r[0];y<=r[1];y++){const v=Number(shown(letter(c[1])+y,s,done)),name=c[1]>c[0]?shown(letter(c[0])+y,s,done):letter(c[1])+y;if(shown(letter(c[1])+y,s,done)!==''&&!isNaN(v))points.push({name,v})}
 return points.slice(0,40);
}
const COLOURS=['#4f46e5','#0891b2','#d97706','#16a34a','#dc2626','#7c3aed','#db2777','#475569'];
function drawChart(chart,s){
 const points=chartData(chart,s),cv=el('canvas',{width:640,height:380}),g=cv.getContext('2d');g.fillStyle='#fff';g.fillRect(0,0,640,380);g.font='13px sans-serif';g.fillStyle='#111';
 if(!points.length){g.fillText('No numbers in the selected cells.',20,40);return cv}
 if(chart.type==='pie'){const shown=points.filter(p=>p.v>0),total=shown.reduce((t,p)=>t+p.v,0);let from=-Math.PI/2;
  shown.forEach((p,i)=>{const to=from+p.v/total*2*Math.PI;g.fillStyle=COLOURS[i%8];g.beginPath();g.moveTo(190,190);g.arc(190,190,160,from,to);g.fill();from=to;
   if(i<15){g.fillRect(390,28+i*23,12,12);g.fillStyle='#111';g.fillText(`${p.name.slice(0,18)} (${Math.round(p.v/total*100)}%)`,410,39+i*23)}});return cv}
 const top=Math.max(0,...points.map(p=>p.v)),bottom=Math.min(0,...points.map(p=>p.v)),span=top-bottom||1,y=v=>30+(top-v)/span*300,w=570/points.length;
 g.textAlign='right';for(let k=0;k<=4;k++){const v=bottom+span*k/4;g.fillStyle='#666';g.fillText(Math.round(v*100)/100,55,y(v)+4);g.fillStyle='#ddd';g.fillRect(60,y(v),570,1)}
 g.textAlign='center';g.strokeStyle=COLOURS[0];g.lineWidth=3;g.beginPath();
 points.forEach((p,i)=>{const x=60+w*i+w/2;if(chart.type==='line'){i?g.lineTo(x,y(p.v)):g.moveTo(x,y(p.v))}else{g.fillStyle=COLOURS[0];g.fillRect(x-w*0.35,Math.min(y(p.v),y(0)),w*0.7,Math.abs(y(p.v)-y(0)))}g.fillStyle='#111';g.fillText(p.name.slice(0,Math.max(2,Math.floor(w/8))),x,355)});
 if(chart.type==='line')g.stroke();return cv;
}
function drawCharts(){
 const s=sheet();$('charts').replaceChildren(...s.charts.map((ch,i)=>el('div',{},drawChart(ch,s),el('div',{},btn('Remove chart',()=>{s.charts.splice(i,1);drawCharts();changed()})))));
}
function tabs(){
 const d=cur.data,bar=$('tabs');bar.textContent='';
 d.sheets.forEach((s,i)=>bar.append(btn(s.name,()=>{tab=i;sel=['A1','A1'];$('fx').value='';tabs();grid()},i===tab?'on':'')));
 bar.append(btn('+ Sheet',()=>{if(d.sheets.length>=10)return;let n=d.sheets.length+1;while(d.sheets.some(s=>s.name==='Sheet'+n))n++;d.sheets.push(newSheet('Sheet'+n));tab=d.sheets.length-1;sel=['A1','A1'];tabs();grid();changed()}),
  btn('Rename',()=>{const n=(prompt('Sheet name',d.sheets[tab].name)||'').replace(/[\\/?*[\]:']/g,'').trim().slice(0,31);if(n&&!d.sheets.some(s=>s.name.toLowerCase()===n.toLowerCase())){d.sheets[tab].name=n;tabs();changed()}}),
  btn('Delete sheet',()=>{if(d.sheets.length>1&&confirm('Delete '+d.sheets[tab].name+'?')){d.sheets.splice(tab,1);tab=0;tabs();grid();changed()}}));
}
/* Excel files */
const argb=c=>'FF'+c.slice(1).toUpperCase();
async function makeXlsx(){
 const wb=new ExcelJS.Workbook();
 for(const s of cur.data.sheets){
  const ws=wb.addWorksheet(s.name),done=new Map(),[R,C]=used(s);
  for(const ref of new Set(Object.keys(s.cells).concat(Object.keys(s.styles)))){
   const cell=ws.getCell(ref),raw=String(s.cells[ref]??''),st=s.styles[ref]||{};
   if(raw[0]==='='){const v=shown(ref,s,done),n=Number(v);cell.value=v==='#ERROR'?{formula:raw.slice(1)}:{formula:raw.slice(1).replace(/\bCONCAT\(/gi,'CONCATENATE('),result:v!==''&&!isNaN(n)?n:v}}
   else if(raw!==''){const v=value(ref,s);cell.value=v}
   if(st.b||st.i||st.color)cell.font={bold:!!st.b,italic:!!st.i,...(st.color?{color:{argb:argb(st.color)}}:{})};
   if(st.fill)cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:argb(st.fill)}};
   if(st.align)cell.alignment={horizontal:st.align};
   if(st.fmt)cell.numFmt=FORMATS[st.fmt];
  }
  for(let c=1;c<=C;c++)ws.getColumn(c).width=16;
  exportExtras(ws,s);
  s.charts.forEach((ch,i)=>{const id=wb.addImage({base64:drawChart(ch,s).toDataURL('image/png'),extension:'png'});ws.addImage(id,{tl:{col:0,row:R+1+i*20},ext:{width:640,height:380}})});
 }
 return new Blob([await wb.xlsx.writeBuffer()]);
}
async function readXlsx(buf){
 const wb=new ExcelJS.Workbook();await wb.xlsx.load(buf);const sheets=[];let cut=wb.worksheets.length>10;
 const colourOf=c=>c?.argb?'#'+c.argb.slice(-6).toLowerCase():'';
 for(const ws of wb.worksheets.slice(0,10)){
  const s=newSheet(ws.name);
  ws.eachRow(row=>row.eachCell(cell=>{
   const c=cell.col-1,r=+cell.row;if(c>25||r>500){cut=true;return}
   const ref=letter(c)+r;let v=cell.value,f=cell.formula;
   if(v&&typeof v==='object'&&!(v instanceof Date))v=f?v.result??'':v.richText?v.richText.map(x=>x.text).join(''):v.text??v.result??v.error??'';
   if(v instanceof Date)v=v.toISOString().slice(0,10);
   if(f){try{parse(f);s.cells[ref]='='+f}catch{cut=true;if(v!==''&&v!=null)s.cells[ref]=String(v)}}else if(v!==null&&v!=='')s.cells[ref]=String(v);
   const st={},fmt=cell.numFmt||'';
   if(cell.font?.bold)st.b=1;if(cell.font?.italic)st.i=1;if(colourOf(cell.font?.color)&&colourOf(cell.font.color)!=='#000000')st.color=colourOf(cell.font.color);
   if(cell.fill?.pattern==='solid'&&colourOf(cell.fill.fgColor))st.fill=colourOf(cell.fill.fgColor);
   if(['left','center','right'].includes(cell.alignment?.horizontal))st.align=cell.alignment.horizontal;
   if(fmt.includes('%'))st.fmt='pct';else if(fmt.includes('₦'))st.fmt='ngn';else if(fmt.includes('$'))st.fmt='usd';else if(fmt.includes('0.00'))st.fmt='num';
   if(Object.keys(st).length)s.styles[ref]=st;
   s.rows=Math.max(s.rows,r);s.cols=Math.max(s.cols,c+1);
  }));
  sheets.push(s);
 }
 return{data:{sheets:sheets.length?sheets:[newSheet('Sheet1')]},cut};
}
function readCsv(text){
 const s=newSheet('Sheet1');let r=1,c=0,cell='',quoted=false,cut=false;text=text.replace(/^﻿/,'');
 const end=()=>{if(cell!==''){if(c<26&&r<=500){s.cells[letter(c)+r]=cell;s.rows=Math.max(s.rows,r);s.cols=Math.max(s.cols,c+1)}else cut=true}cell=''};
 for(let i=0;i<text.length;i++){const ch=text[i];
  if(quoted){if(ch==='"'){if(text[i+1]==='"'){cell+='"';i++}else quoted=false}else cell+=ch}
  else if(ch==='"'&&cell==='')quoted=true;else if(ch===','){end();c++}else if(ch==='\n'){end();r++;c=0}else if(ch!=='\r')cell+=ch}
 end();
 /* a formula arriving from someone else's CSV is kept as plain text */
 for(const k in s.cells)if(s.cells[k][0]==='=')s.cells[k]="'"+s.cells[k];
 return{data:{sheets:[s]},cut};
}
/* text cells that start like a formula are quoted so another program will not run them */
const makeCsv=()=>{const s=sheet(),done=new Map(),[R,C]=used(s),rows=[];for(let r=1;r<=R;r++){const row=[];for(let c=0;c<C;c++){let v=shown(letter(c)+r,s,done);if(/^[=+\-@\t\r]/.test(v)&&Number.isNaN(Number(v)))v="'"+v;row.push('"'+v.replace(/"/g,'""')+'"')}rows.push(row.join(','))}return new Blob(['﻿'+rows.join('\r\n')])};
$('fx').oninput=()=>{const inp=$('grid').querySelector(`[data-ref="${sel[0]}"]`);set(sel[0],$('fx').value);if(inp)inp.value=$('fx').value};
$('fx').onchange=refresh;
TYPES.sheet={
 name:'Spreadsheet',
 blank:()=>({sheets:[newSheet('Sheet1')]}),
 open(){
  upgrade(cur.data);tab=0;sel=['A1','A1'];picking=false;filter='';$('fx').value='';
  $('bar').append(btn('Excel',()=>out('xlsx',makeXlsx),'primary'),btn('PDF',pdf,'primary'),btn('CSV',()=>out('csv',makeCsv),'primary'),
   btn('+ Row',()=>{sheet().rows=Math.min(500,sheet().rows+5);grid();changed()}),btn('+ Column',()=>{if(sheet().cols<26){sheet().cols++;grid();changed()}}));
  const to=btn('Select to…',()=>{picking=!picking;to.classList.toggle('on',picking);if(picking){document.activeElement.blur();status('Tap the last cell.')}},'pickto');
  const toggle=k=>()=>{const on=!sheet().styles[sel[0]]?.[k];restyle(st=>st[k]=on?1:0)};
  const heads=el('input',{type:'checkbox',className:'heads',checked:true});
  const find=el('input',{className:'small',placeholder:'Filter rows…',ariaLabel:'Filter rows'});find.oninput=()=>{filter=find.value;grid()};
  $('tools').append(to,btn('Bold',toggle('b')),btn('Italic',toggle('i')),
   colour('Text','#c00000',v=>restyle(st=>st.color=v)),colour('Fill','#fff2a8',v=>restyle(st=>st.fill=v)),
   pick('Number format',[['none','Plain'],['num','1,000.00'],['ngn','₦ Naira'],['usd','$ Dollar'],['pct','Percent']],v=>restyle(st=>st.fmt=v==='none'?'':v)),
   pick('Align',[['left','Left'],['center','Centre'],['right','Right']],v=>restyle(st=>st.align=v)),
   btn('Clear format',()=>restyle(st=>{for(const k in st)delete st[k]})),
   pick('Chart',[['bar','Bar chart'],['line','Line chart'],['pie','Pie chart']],type=>{if(sel[0]===sel[1]){status('Select the cells first: tap the first, then "Select to…", then the last.');return}sheet().charts.push({type,range:[...sel]});drawCharts();changed()}),
   pick('Sort by this column',[['1','Smallest first / A to Z'],['-1','Largest first / Z to A']],v=>sort(+v)),el('label',{},heads,'Row 1 is headings'),find);
  sheetExtras();tabs();grid();
 },
 print(a){
  for(const s of cur.data.sheets){const done=new Map(),[R,C]=used(s);if(!R&&!s.charts.length)continue;
   const t=el('table');for(let r=1;r<=R;r++){const tr=el('tr');for(let c=0;c<C;c++){const ref=letter(c)+r,td=el('td',{textContent:pretty(ref,s,done)});styleCell(td,s.styles[ref]);ruleStyle(td,ref,s,done);tr.append(td)}t.append(tr)}
   a.append(el('div',{},el('h3',{textContent:s.name}),t,...s.charts.map(ch=>el('img',{className:'chart',src:drawChart(ch,s).toDataURL()}))))}
 }
};
