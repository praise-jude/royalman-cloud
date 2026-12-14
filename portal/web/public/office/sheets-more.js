/* Freeze panes, conditional formatting and pivot tables */
function freeze(){
 const f=sheet().freeze,t=$('grid').querySelector('table');if(!f||!t)return;
 const rows=[...t.rows],head=rows[0].offsetHeight;let top=head;
 for(const tr of rows.slice(1,1+(f.r||0))){for(const c of tr.cells){c.classList.add('frozen');c.style.top=top+'px';c.style.zIndex=2}top+=tr.offsetHeight}
 let left=rows[0].cells[0].offsetWidth;
 for(let i=1;i<=(f.c||0)&&i<rows[0].cells.length;i++){for(const tr of rows){const c=tr.cells[i];if(!c)continue;if(tr!==rows[0])c.classList.add('frozen');c.style.left=left+'px';c.style.zIndex=Number(c.style.zIndex||0)+(tr===rows[0]?4:2)}left+=rows[0].cells[i].offsetWidth}
}
const OPS={gt:'is more than',lt:'is less than',eq:'is equal to',between:'is between',text:'contains the text',dup:'appears more than once'};
const bounds=range=>{const[a,b]=range.map(at);return{c:[a.c,b.c].sort((x,y)=>x-y),r:[a.r,b.r].sort((x,y)=>x-y)}};
function passes(rule,ref,s,done){
 const{c,r}=bounds(rule.range),p=at(ref);if(p.c<c[0]||p.c>c[1]||p.r<r[0]||p.r>r[1])return false;
 const v=shown(ref,s,done);if(v==='')return false;const n=Number(v),a=Number(rule.value),b=Number(rule.value2);
 if(rule.op==='gt')return n>a;if(rule.op==='lt')return n<a;
 if(rule.op==='eq')return v.toLowerCase()===String(rule.value).toLowerCase()||n===a&&String(rule.value)!=='';
 if(rule.op==='between')return n>=Math.min(a,b)&&n<=Math.max(a,b);
 if(rule.op==='text')return v.toLowerCase().includes(String(rule.value).toLowerCase());
 if(rule.op==='dup'){let seen=0;for(let y=r[0];y<=r[1]&&seen<2;y++)for(let x=c[0];x<=c[1];x++)if(shown(letter(x)+y,s,done).toLowerCase()===v.toLowerCase())seen++;return seen>1}
 return false;
}
function ruleStyle(node,ref,s=sheet(),done=new Map()){for(const rule of s.rules||[])if(passes(rule,ref,s,done))node.style.background=rule.fill}
function paintRules(){const s=sheet(),done=new Map();if(!s.rules?.length)return;for(const inp of $('grid').querySelectorAll('input')){styleCell(inp,s.styles[inp.dataset.ref]);ruleStyle(inp,inp.dataset.ref,s,done)}}
const sheetPanel=(name,...kids)=>{const p=$('sheetpanel');p.dataset.open=kids.length?name:'';p.replaceChildren(...kids)};
const columnLetter=i=>letter(i);
function exportExtras(ws,s){
 if(s.freeze)ws.views=[{state:'frozen',xSplit:s.freeze.c||0,ySplit:s.freeze.r||0}];
 for(const rule of s.rules||[]){
  const{c,r}=bounds(rule.range),ref=letter(c[0])+r[0]+':'+letter(c[1])+r[1],first=letter(c[0])+r[0],all=`$${letter(c[0])}$${r[0]}:$${letter(c[1])}$${r[1]}`;
  const text='"'+String(rule.value).replace(/"/g,'""')+'"',num=v=>Number.isFinite(Number(v))?Number(v):0;
  const formula={gt:`AND(ISNUMBER(${first}),${first}>${num(rule.value)})`,lt:`AND(ISNUMBER(${first}),${first}<${num(rule.value)})`,
   eq:`${first}=${String(rule.value).trim()!==''&&!isNaN(rule.value)?num(rule.value):text}`,between:`AND(ISNUMBER(${first}),${first}>=${Math.min(num(rule.value),num(rule.value2))},${first}<=${Math.max(num(rule.value),num(rule.value2))})`,
   text:`ISNUMBER(SEARCH(${text},${first}))`,dup:`AND(${first}<>"",COUNTIF(${all},${first})>1)`}[rule.op];
  if(formula)ws.addConditionalFormatting({ref,rules:[{type:'expression',formulae:[formula],style:{fill:{type:'pattern',pattern:'solid',bgColor:{argb:argb(rule.fill)}}}}]});
 }
}
function conditionPanel(){
 if($('sheetpanel').dataset.open==='rules')return sheetPanel('rules');
 const s=sheet(),op=select('gt',Object.entries(OPS),()=>show2()),v=el('input',{placeholder:'Value',ariaLabel:'Value'}),v2=el('input',{placeholder:'and',ariaLabel:'Second value'}),fill=el('input',{type:'color',value:'#ffc7ce',ariaLabel:'Highlight colour'});
 const show2=()=>{v.hidden=op.value==='dup';v2.hidden=op.value!=='between'};show2();
 sheetPanel('rules',el('span',{textContent:'Highlight selected cells when the value'}),op,v,v2,fill,btn('Add rule',()=>{
  if(op.value!=='dup'&&v.value==='')return;const target=sheet();(target.rules||=[]).push({range:[...sel],op:op.value,value:v.value,value2:v2.value,fill:fill.value});changed();sheetPanel('rules');grid();conditionPanel()}),btn('Close',()=>sheetPanel('rules')),
  ...(s.rules||[]).map((rule,i)=>el('div',{className:'rule'},el('span',{textContent:`${rule.range[0]}:${rule.range[1]} ${OPS[rule.op]} ${rule.op==='dup'?'':rule.value}${rule.op==='between'?' and '+rule.value2:''}`}),btn('Remove',()=>{sheet().rules.splice(i,1);changed();sheetPanel('rules');grid();conditionPanel()}))));
}
/* a pivot table totals one column for each different entry of another; it is rewritten by "Refresh pivot" */
function pivotCells(source,p){
 const done=new Map(),text=(c,r)=>shown(letter(c)+r,source,done),rows=new Map(),cols=new Set();
 for(let r=p.top+1;r<=p.bottom;r++){
  if([...Array(source.cols)].every((_,c)=>text(c,r)===''))continue;
  const key=text(p.group,r)||'(blank)',col=p.across<0?'':text(p.across,r)||'(blank)',v=text(p.value,r);cols.add(col);
  if(!rows.has(key))rows.set(key,new Map());const g=rows.get(key);if(!g.has(col))g.set(col,[]);if(v!=='')g.get(col).push(v)}
 const sum=list=>{const n=list.map(Number).filter(x=>!isNaN(x));if(p.how==='count')return list.length;if(!n.length)return 0;const t=n.reduce((a,b)=>a+b,0);
  return Math.round((p.how==='sum'?t:p.how==='average'?t/n.length:p.how==='min'?Math.min(...n):Math.max(...n))*100)/100};
 const names=[...cols].sort().slice(0,24),keys=[...rows.keys()].sort((a,b)=>a.localeCompare(b,undefined,{numeric:true})).slice(0,498);
 const cells={},put=(c,r,v)=>cells[letter(c)+r]=String(v).startsWith('=')?"'"+v:String(v);
 const two=p.across>=0,totals=two?names.length+1:1;
 put(0,1,text(p.group,p.top));
 (two?names:[p.how+' of '+(text(p.value,p.top)||'column '+letter(p.value))]).forEach((n,i)=>put(i+1,1,n));if(two)put(totals,1,'Total');
 const all=(match)=>[...rows.values()].flatMap(g=>[...g].filter(([c])=>match(c)).flatMap(([,v])=>v));
 keys.forEach((k,i)=>{put(0,i+2,k);const g=rows.get(k);names.forEach((n,j)=>put(j+1,i+2,sum(g.get(n)||[])));if(two)put(totals,i+2,sum([...g.values()].flat()))});
 put(0,keys.length+2,'Total');names.forEach((n,j)=>put(j+1,keys.length+2,sum(all(c=>c===n))));if(two)put(totals,keys.length+2,sum(all(()=>true)));
 return{cells,rows:Math.max(30,keys.length+2),cols:Math.max(8,totals+1)};
}
function writePivot(target,p){
 const source=cur.data.sheets.find(s=>s.id===p.source);if(!source){status('The sheet this pivot came from was deleted.');return false}
 const made=pivotCells(source,p);Object.assign(target,made,{pivot:p,styles:{}});for(let c=0;c<made.cols;c++)target.styles[letter(c)+'1']={b:1};return true;
}
function pivotPanel(){
 if($('sheetpanel').dataset.open==='pivot')return sheetPanel('pivot');
 const s=sheet(),[R,C]=used(s),a=area(),one=sel[0]===sel[1];
 const top=one?1:a.r[0],bottom=one?R:a.r[1],first=one?0:a.c[0],lastc=one?C-1:a.c[1];
 if(bottom<=top||lastc<first){status('Put headings in the first row and your list under them.');return}
 const done=new Map(),options=[];for(let c=first;c<=lastc;c++)options.push([c,shown(letter(c)+top,s,done)||'Column '+letter(c)]);
 const group=select(options[0][0],options,()=>{}),value=select(options.at(-1)[0],options,()=>{}),across=select(-1,[[-1,'(none)'],...options],()=>{}),how=select('sum',[['sum','Sum'],['count','Count'],['average','Average'],['min','Smallest'],['max','Largest']],()=>{});
 const label=(t,node)=>el('label',{},t+' ',node);
 sheetPanel('pivot',label('Rows:',group),label('Values:',value),label('Summary:',how),label('Columns:',across),btn('Make pivot table',()=>{
  const d=cur.data;if(d.sheets.length>=10){status('A file can hold 10 sheets.');return}
  let n=1;while(d.sheets.some(x=>x.name==='Pivot'+n))n++;const target=newSheet('Pivot'+n);
  if(!writePivot(target,{source:s.id,top,bottom,group:+group.value,value:+value.value,across:+across.value,how:how.value}))return;
  d.sheets.push(target);tab=d.sheets.length-1;sel=['A1','A1'];sheetPanel('pivot');tabs();grid();changed()},'primary'),btn('Close',()=>sheetPanel('pivot')));
}
function sheetExtras(){
 $('tools').append(
  pick('Freeze',[['row','Top row'],['col','First column'],['both','Top row and first column'],['here','Rows and columns before this cell'],['none','Unfreeze']],v=>{
   const p=at(sel[0]),f={row:{r:1,c:0},col:{r:0,c:1},both:{r:1,c:1},here:{r:Math.min(p.r-1,10),c:Math.min(p.c,5)}}[v];
   if(f&&(f.r||f.c))sheet().freeze=f;else delete sheet().freeze;grid();changed()}),
  btn('Highlight rules',conditionPanel),btn('Pivot table',pivotPanel),
  btn('Refresh pivot',()=>{const s=sheet();if(!s.pivot){status('This sheet is not a pivot table.');return}
   const source=cur.data.sheets.find(x=>x.id===s.pivot.source);if(source&&writePivot(s,{...s.pivot,bottom:Math.max(s.pivot.bottom,used(source)[0])})){grid();changed()}}));
}
