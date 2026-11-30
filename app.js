/* Timebox: dagens plan.
   Lagring och kalender sköts av google.js (window.TB). */
(function(){
  var START = 5, END = 23;                 // första och sista timmen som visas

  /* ---------- 1. Hjälpfunktioner ---------- */
  function $(s){ return document.querySelector(s); }
  function pad(n){ return String(n).padStart(2,'0'); }
  function fmtKey(d){ return d.getFullYear()+'-'+pad(d.getMonth()+1)+'-'+pad(d.getDate()); }
  function parseKey(k){ var p=k.split('-').map(Number); return new Date(p[0],p[1]-1,p[2]); }
  function shift(k,n){ var d=parseKey(k); d.setDate(d.getDate()+n); return fmtKey(d); }
  function todayKey(){ return fmtKey(new Date()); }
  function isoWeek(d){
    var t=new Date(Date.UTC(d.getFullYear(),d.getMonth(),d.getDate()));
    var day=t.getUTCDay()||7; t.setUTCDate(t.getUTCDate()+4-day);
    var y0=new Date(Date.UTC(t.getUTCFullYear(),0,1));
    return Math.ceil(((t-y0)/86400000+1)/7);
  }
  function blank(){ return {prio:[{t:'',d:false},{t:'',d:false},{t:'',d:false}],dump:'',slots:{},tb:[]}; }
  function normalize(d){
    var s=blank();
    if(!d || typeof d!=='object') return s;
    if(Array.isArray(d.prio)) for(var i=0;i<3;i++){ var p=d.prio[i]; if(p) s.prio[i]={t:String(p.t||''),d:!!p.d}; }
    if(typeof d.dump==='string') s.dump=d.dump;
    if(d.slots && typeof d.slots==='object') Object.keys(d.slots).forEach(function(k){
      var v=d.slots[k], arr=Array.isArray(v)?v:(v&&v.t?[v]:[]);
      arr=arr.filter(function(it){return it&&it.t;}).map(function(it){ var o={t:String(it.t)}; if(it.p) o.p=true; return o; });
      if(arr.length) s.slots[k]=arr;
    });
    if(Array.isArray(d.tb)) s.tb=d.tb.filter(function(b){ return b && b.id && b.cal && b.from && b.to; })
      .map(function(b){ return {id:String(b.id),cal:String(b.cal),from:String(b.from),to:String(b.to),t:String(b.t||'')}; });
    return s;
  }
  function unwrap(snap){
    if(!snap) return null;
    if(typeof snap.exists==='function'){ if(!snap.exists()) return null; }
    else if(snap.exists===false) return null;
    if(typeof snap.data==='function') return snap.data()||null;
    if(snap.data && typeof snap.data==='object') return snap.data;
    return snap;
  }
  function withTimeout(p,ms){
    return new Promise(function(res,rej){
      var t=setTimeout(function(){ rej(new Error('timeout')); },ms);
      p.then(function(v){ clearTimeout(t); res(v); },function(e){ clearTimeout(t); rej(e); });
    });
  }

  var state=blank(), dateKey=todayKey(), col=null;
  var dirty=false, version=0, timer=null, canSave=true;
  var MARK='[timebox]', TZ=Intl.DateTimeFormat().resolvedOptions().timeZone||'Europe/Stockholm';
  var cal={on:false,all:null,events:[],settings:{read:['primary'],write:'primary',writeOn:false,color:''}};
  var firstSetup=false;
  var COLORS=[['','Kalenderns egen'],['11','Tomat'],['4','Flamingo'],['6','Mandarin'],['5','Banan'],['2','Salvia'],['10','Basilika'],['7','Påfågel'],['9','Blåbär'],['1','Lavendel'],['3','Druva'],['8','Grafit']];

  /* ---------- 2. Bygg schemat ---------- */
  var sched=$('#sched'), cells={};
  for(var h=START; h<=END; h++){
    var row=document.createElement('div'); row.className='row'; row.dataset.h=h;
    var hr=document.createElement('div'); hr.className='hr'; hr.textContent=pad(h); hr.id='hr'+pad(h);
    row.appendChild(hr);
    ['00','30'].forEach(function(m){
      var key=pad(h)+':'+m;
      var cell=document.createElement('div'); cell.className='cell';
      var inp=document.createElement('input');
      inp.type='text'; inp.id='s'+pad(h)+m; inp.autocomplete='off'; inp.className='add';
      inp.setAttribute('aria-label','Klockan '+key); inp.dataset.key=key; inp.dataset.col=m==='00'?0:1;
      cell.appendChild(inp); row.appendChild(cell);
      cells[key]={cell:cell,input:inp};
    });
    sched.appendChild(row);
  }

  function textW(t,bold){ var m=document.getElementById('measure'); m.style.fontWeight=bold?'600':'400'; m.textContent=t; return Math.ceil(m.getBoundingClientRect().width); }
  var GRIP='<svg viewBox="0 0 10 16" aria-hidden="true"><circle cx="2.5" cy="3" r="1.5"/><circle cx="7.5" cy="3" r="1.5"/><circle cx="2.5" cy="8" r="1.5"/><circle cx="7.5" cy="8" r="1.5"/><circle cx="2.5" cy="13" r="1.5"/><circle cx="7.5" cy="13" r="1.5"/></svg>';
  function items(key){ return state.slots[key]||[]; }
  function addItem(key,it){ (state.slots[key]=state.slots[key]||[]).push(it); }
  function delItem(key,i){ var a=state.slots[key]; if(!a) return null; var it=a.splice(i,1)[0]; if(!a.length) delete state.slots[key]; return it; }
  function cellKeyOf(el){ return el.closest('.cell').querySelector('input.add').dataset.key; }
  /* Ett pill som kommer från Topp 3 räknas som klart när en klar prio har samma text */
  function isDonePill(it){
    if(!it||!it.p) return false;
    var t=(it.t||'').trim(); if(!t) return false;
    return state.prio.some(function(q){ return q.d&&(q.t||'').trim()===t; });
  }
  function refreshDone(){
    [].slice.call(document.querySelectorAll('.cell .pill')).forEach(function(el){
      var cellEl=el.closest('.cell'), inp=cellEl&&cellEl.querySelector('input.add'); if(!inp) return;
      el.classList.toggle('done',isDonePill(items(inp.dataset.key)[el.dataset.i]));
    });
  }
  function makeCellPill(it,i){
    var el=document.createElement('div'); el.className='pill'+(it.p?' pp':'')+(isDonePill(it)?' done':''); el.dataset.i=i;
    var g=document.createElement('span'); g.className='grip'; g.innerHTML=GRIP; g.setAttribute('aria-hidden','true');
    var tx=document.createElement('span'); tx.className='ptxt'; tx.tabIndex=0; tx.setAttribute('role','button'); tx.setAttribute('aria-label','Ändra: '+it.t); tx.textContent=it.t; tx.title=it.t;
    var x=document.createElement('button'); x.type='button'; x.className='px'; x.setAttribute('aria-label','Ta bort: '+it.t); x.textContent='×'; x.tabIndex=-1;
    el.appendChild(g); el.appendChild(tx); el.appendChild(x); return el;
  }
  function paintCell(key){
    var o=cells[key];
    [].slice.call(o.cell.querySelectorAll('.pill')).forEach(function(p){ p.remove(); });
    if(!o.cell.classList.contains('cal')) o.input.value='';
    items(key).forEach(function(it,i){ o.cell.insertBefore(makeCellPill(it,i),o.input); });
  }
  function changed(key){ paintCell(key); save(); scheduleSync(); }
  function commitCell(key){
    var o=cells[key]; if(o.cell.classList.contains('cal')||o.input.readOnly) return false;
    var v=o.input.value.trim(); if(!v) return false;
    o.input.value=''; addItem(key,{t:v}); changed(key); return true;
  }
  function commitDrafts(){ Object.keys(cells).forEach(commitCell); if(typeof commitPrios==='function') commitPrios(); }

  /* ---------- 3. Händelser i schemat ---------- */
  sched.addEventListener('focusout',function(e){ if(e.target.dataset&&e.target.dataset.key) commitCell(e.target.dataset.key); });
  function beginCellEdit(pill){
    var key=cellKeyOf(pill), i=+pill.dataset.i, it=items(key)[i]; if(!it) return;
    var tx=pill.querySelector('.ptxt');
    var inp=document.createElement('input'); inp.type='text'; inp.className='pedit'; inp.maxLength=300; inp.value=it.t; inp.setAttribute('aria-label','Ändra');
    var cellW=pill.closest('.cell').clientWidth;
    var fit=function(){ inp.style.width=Math.min(Math.max(textW(inp.value,!!it.p)+8,40),Math.max(60,cellW-12-28-4-28-2-2))+'px'; };
    pill.classList.add('editing'); pill.replaceChild(inp,tx); fit(); inp.focus(); inp.select();
    inp.addEventListener('input',fit);
    var done=false;
    function finish(saveIt){
      if(done) return; done=true;
      var v=inp.value.trim();
      if(saveIt){ if(v) it.t=v; else delItem(key,i); changed(key); } else paintCell(key);
    }
    inp.addEventListener('keydown',function(e){
      if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); finish(true); }
      else if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur',function(){ finish(true); });
  }
  sched.addEventListener('click',function(e){
    var c=e.target.closest&&e.target.closest('.cell'); if(!c||c.classList.contains('cal')) return;
    var xb=e.target.closest('.px');
    if(xb){ var pill=xb.closest('.pill'), key=cellKeyOf(pill); delItem(key,+pill.dataset.i); changed(key); return; }
    var tx=e.target.closest('.ptxt');
    if(tx){ if(!suppressClick&&!tx.closest('.pill').classList.contains('editing')) beginCellEdit(tx.closest('.pill')); return; }
    if(e.target.closest('.pill')||e.target.tagName==='INPUT') return;
    c.querySelector('input.add').focus();
  });
  sched.addEventListener('keydown',function(e){
    var inp=e.target; if(!inp.dataset||!inp.dataset.key) return;
    if(e.key==='Enter'&&!e.isComposing&&inp.value.trim()&&!inp.readOnly){ e.preventDefault(); commitCell(inp.dataset.key); return; }
    var dir=0;
    if(e.key==='ArrowDown'||(e.key==='Enter'&&!e.isComposing)) dir=1;
    else if(e.key==='ArrowUp') dir=-1;
    if(!dir) return;
    var parts=inp.dataset.key.split(':'), hh=Number(parts[0])+dir;
    var next=cells[pad(hh)+':'+parts[1]];
    if(next){ e.preventDefault(); next.input.focus(); }
  });

  /* ---------- 4. Prioriteringar ---------- */
  function paintPrio(i){
    var inp=$('#pt'+i), li=inp.closest('li'), t=state.prio[i].t;
    [].slice.call(li.querySelectorAll('.pill')).forEach(function(x){ x.remove(); });
    inp.value='';
    if(t.trim()) li.insertBefore(makeCellPill({t:t,p:true},i),inp);
    li.classList.toggle('has',!!t.trim());
    li.classList.toggle('done',state.prio[i].d);
    $('#pd'+i).checked=state.prio[i].d;
    if(typeof refreshDone==='function') refreshDone();
  }
  function commitPrio(i){
    var inp=$('#pt'+i), v=inp.value.trim(); if(!v) return false;
    state.prio[i]={t:v,d:false}; paintPrio(i); save(); return true;
  }
  function commitPrios(){ for(var i=0;i<3;i++) commitPrio(i); }
  function beginPrioEdit(pill,i){
    var tx=pill.querySelector('.ptxt'), li=pill.closest('li');
    var inp=document.createElement('input'); inp.type='text'; inp.className='pedit'; inp.maxLength=300; inp.value=state.prio[i].t; inp.setAttribute('aria-label','Ändra');
    var fit=function(){ inp.style.width=Math.min(Math.max(textW(inp.value,true)+8,40),Math.max(60,li.clientWidth-8-12-14-20-14-28-4-28-2-2))+'px'; };
    pill.classList.add('editing'); pill.replaceChild(inp,tx); fit(); inp.focus(); inp.select();
    inp.addEventListener('input',fit);
    var done=false;
    function finish(saveIt){
      if(done) return; done=true;
      var v=inp.value.trim();
      if(saveIt){ if(v) state.prio[i].t=v; else state.prio[i]={t:'',d:false}; paintPrio(i); save(); } else paintPrio(i);
    }
    inp.addEventListener('keydown',function(e){
      if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); finish(true); }
      else if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur',function(){ finish(true); });
  }
  $('.prio ol').addEventListener('click',function(e){
    var li=e.target.closest&&e.target.closest('li'); if(!li) return;
    var i=[].indexOf.call(li.parentNode.children,li);
    if(e.target.closest('.px')){ state.prio[i]={t:'',d:false}; paintPrio(i); save(); return; }
    var tx=e.target.closest('.ptxt');
    if(tx&&!suppressClick&&!tx.closest('.pill').classList.contains('editing')) beginPrioEdit(tx.closest('.pill'),i);
  });
  for(var i=0;i<3;i++){ (function(i){
    $('#pt'+i).addEventListener('keydown',function(e){
      if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); if(commitPrio(i)&&i<2&&!state.prio[i+1].t.trim()) $('#pt'+(i+1)).focus(); }
    });
    $('#pt'+i).addEventListener('blur',function(){ commitPrio(i); });
    $('#pd'+i).addEventListener('change',function(e){
      state.prio[i].d=e.target.checked;
      e.target.closest('li').classList.toggle('done',e.target.checked); refreshDone(); save();
    });
  })(i); }

  /* ---------- 5. Brain dump som pills ---------- */
  function dumpLines(){ return state.dump.split('\n').map(function(x){return x.trim();}).filter(Boolean); }
  function setDumpLines(a){ state.dump=a.join('\n'); save(); renderPills(); }
  var pillsEl=$('#pills'), suppressClick=false;
  function renderPills(){
    pillsEl.textContent='';
    dumpLines().forEach(function(t,i){
      var li=document.createElement('li'); li.className='pill'; li.dataset.i=i;
      var g=document.createElement('span'); g.className='grip'; g.innerHTML=GRIP; g.setAttribute('aria-hidden','true');
      var tx=document.createElement('span'); tx.className='ptxt'; tx.tabIndex=0; tx.setAttribute('role','button'); tx.setAttribute('aria-label','Ändra: '+t); tx.textContent=t; tx.title=t;
      var x=document.createElement('button'); x.type='button'; x.className='px'; x.setAttribute('aria-label','Ta bort: '+t); x.textContent='×';
      li.appendChild(g); li.appendChild(tx); li.appendChild(x); pillsEl.appendChild(li);
    });
  }
  function addLines(arr){
    var add=arr.map(function(x){return x.trim();}).filter(Boolean);
    if(!add.length) return;
    setDumpLines(dumpLines().concat(add));
  }
  $('#dumpIn').addEventListener('keydown',function(e){
    if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); var v=e.target.value; e.target.value=''; addLines([v]); }
  });
  $('#dumpIn').addEventListener('paste',function(e){
    var t=(e.clipboardData&&e.clipboardData.getData('text'))||'';
    if(t.indexOf('\n')===-1) return;
    e.preventDefault(); addLines(t.split(/\r?\n/));
  });
  $('#dumpEnter').addEventListener('mousedown',function(e){ e.preventDefault(); });
  $('#dumpEnter').addEventListener('click',function(){ var i=$('#dumpIn'), v=i.value; if(v.trim()){ i.value=''; addLines([v]); } i.focus(); });
  $('#dumpIn').addEventListener('blur',function(e){ var v=e.target.value; if(v.trim()){ e.target.value=''; addLines([v]); } });
  function beginEdit(li){
    var i=+li.dataset.i, lines=dumpLines(), tx=li.querySelector('.ptxt');
    var inp=document.createElement('input'); inp.type='text'; inp.className='pedit'; inp.maxLength=300; inp.value=lines[i]; inp.setAttribute('aria-label','Ändra tanke');
    var maxW=function(){ return Math.max(60,pillsEl.clientWidth-8-28-4-28-2-2); };
    var fit=function(){ inp.style.width=Math.min(Math.max(textW(inp.value,false)+8,40),maxW())+'px'; };
    li.classList.add('editing'); li.replaceChild(inp,tx); fit(); inp.focus(); inp.select();
    inp.addEventListener('input',fit);
    var done=false;
    function finish(save){
      if(done) return; done=true;
      var v=inp.value.trim(), cur=dumpLines();
      if(save){ if(v) cur[i]=v; else cur.splice(i,1); setDumpLines(cur); } else renderPills();
    }
    inp.addEventListener('keydown',function(e){
      if(e.key==='Enter'&&!e.isComposing){ e.preventDefault(); finish(true); }
      else if(e.key==='Escape'){ e.preventDefault(); e.stopPropagation(); finish(false); }
    });
    inp.addEventListener('blur',function(){ finish(true); });
  }
  pillsEl.addEventListener('click',function(e){
    var li=e.target.closest('.pill'); if(!li) return;
    if(e.target.closest('.px')){ var cur=dumpLines(); cur.splice(+li.dataset.i,1); setDumpLines(cur); return; }
    if(suppressClick){ return; }
    if(e.target.closest('.ptxt')&&!li.classList.contains('editing')) beginEdit(li);
  });
  pillsEl.addEventListener('keydown',function(e){
    if((e.key==='Enter'||e.key===' ')&&e.target.classList&&e.target.classList.contains('ptxt')){ e.preventDefault(); beginEdit(e.target.closest('.pill')); }
  });

  /* ---------- 6. Dra tankar mellan brain dump, schema och Topp 3 ---------- */
  var drag=null;
  function fillGrips(){ [].forEach.call(document.querySelectorAll('.grip:empty'),function(g){ g.innerHTML=GRIP; }); }
  fillGrips();
  function removeLine(i){ var l=dumpLines(); l.splice(i,1); state.dump=l.join('\n'); }
  function targetAt(x,y){
    var el=document.elementFromPoint(x,y); if(!el||!el.closest) return null;
    var src=drag.src, c=el.closest('.cell');
    if(c){
      if(c.classList.contains('cal')) return null;
      var inp=c.querySelector('input.add'); if(!inp||!inp.dataset.key) return null;
      var key=inp.dataset.key;
      if(src.kind==='cell'&&src.key===key) return null;
      return {type:'cell',el:c,key:key};
    }
    var li=el.closest('.prio li');
    if(li){
      var idx=[].indexOf.call(li.parentNode.children,li);
      if(src.kind==='prio'&&src.i===idx) return null;
      if(state.prio[idx].t.trim()&&src.kind!=='prio') return null;
      return {type:'prio',el:li,i:idx};
    }
    var box=el.closest('.dumpbox');
    if(box&&src.kind==='cell') return {type:'dump',el:box};
    return null;
  }
  function setTarget(t){
    if(drag.target&&(!t||drag.target.el!==t.el)) drag.target.el.classList.remove('drop');
    if(t) t.el.classList.add('drop');
    drag.target=t;
  }
  function makeGhost(text,w){
    var li=document.createElement('li'); li.className='pill ghost'; li.style.width=Math.min(Math.max(w,120),320)+'px';
    var g=document.createElement('span'); g.className='grip'; g.innerHTML=GRIP;
    var t=document.createElement('span'); t.className='ptxt'; t.textContent=text;
    li.appendChild(g); li.appendChild(t); return li;
  }
  function closePopSafe(){ if(typeof closePop==='function'&&typeof pop!=='undefined'&&pop) closePop(); }
  function arm(e,src,el){
    if(e.pointerType==='mouse'&&e.button!==0) return;
    drag={src:src,el:el,cap:e.target,i:src.i,x:e.clientX,y:e.clientY,on:false,id:e.pointerId,ghost:null,target:null,lx:e.clientX,ly:e.clientY};
  }
  function startDrag(){
    var r=drag.el.getBoundingClientRect();
    drag.offX=22; drag.offY=18;
    drag.ghost=makeGhost(drag.src.text,r.width); document.body.appendChild(drag.ghost); drag.on=true;
    try{ drag.cap.setPointerCapture(drag.id); }catch(_){}
    drag.el.classList.add('lifted'); document.body.classList.add('dragging');
    closePopSafe(); tick();
  }
  function place(e){
    drag.lx=e.clientX; drag.ly=e.clientY;
    drag.ghost.style.left=(e.clientX-drag.offX)+'px'; drag.ghost.style.top=(e.clientY-drag.offY)+'px';
    setTarget(targetAt(e.clientX,e.clientY));
  }
  function tick(){
    if(!drag||!drag.on) return;
    var y=drag.ly, h=window.innerHeight, v=0;
    if(y<70) v=-Math.ceil((70-y)/7); else if(y>h-70) v=Math.ceil((y-(h-70))/7);
    if(v){ window.scrollBy(0,v); setTarget(targetAt(drag.lx,drag.ly)); }
    drag.raf=requestAnimationFrame(tick);
  }
  function commit(src,t){
    var text=src.text, slots=false;
    if(t.type==='cell'){
      if(src.kind==='dump'){ addItem(t.key,{t:text}); removeLine(src.i); }
      else if(src.kind==='cell'){ var it=delItem(src.key,src.idx); if(it) addItem(t.key,it); }
      else { addItem(t.key,{t:text,p:true}); }
      slots=true;
    } else if(t.type==='prio'){
      if(src.kind==='dump'){ state.prio[t.i]={t:text,d:false}; removeLine(src.i); }
      else if(src.kind==='cell'){ state.prio[t.i]={t:text,d:false}; delItem(src.key,src.idx); slots=true; }
      else { var tmp=state.prio[src.i]; state.prio[src.i]=state.prio[t.i]; state.prio[t.i]=tmp; }
    } else if(t.type==='dump'){
      delItem(src.key,src.idx); slots=true;
      state.dump=dumpLines().concat([text]).join('\n');
    }
    render(); save();
    if(slots) scheduleSync();
  }
  function endDrag(drop){
    if(!drag) return;
    var d=drag; drag=null;
    if(d.raf) cancelAnimationFrame(d.raf);
    if(d.target) d.target.el.classList.remove('drop');
    if(d.ghost) d.ghost.remove();
    d.el.classList.remove('lifted'); document.body.classList.remove('dragging');
    if(d.on){
      suppressClick=true; setTimeout(function(){ suppressClick=false; },80);
      if(drop&&d.target) commit(d.src,d.target);
    }
  }
  /* Pills: dras i greppet */
  pillsEl.addEventListener('pointerdown',function(e){
    var li=e.target.closest('.pill');
    if(!li||li.classList.contains('editing')||e.target.closest('.px')) return;
    if(!e.target.closest('.grip')) return;
    var i=+li.dataset.i, t=dumpLines()[i]; if(!t) return;
    arm(e,{kind:'dump',i:i,text:t},li);
  });
  /* Schemaceller och Topp 3: bara greppet */
  sched.addEventListener('pointerdown',function(e){
    var g=e.target.closest('.grip'); if(!g) return;
    var pill=g.closest('.pill'); if(!pill||!pill.closest('.cell')||pill.classList.contains('editing')) return;
    var key=cellKeyOf(pill), idx=+pill.dataset.i, it=items(key)[idx]; if(!it) return;
    arm(e,{kind:'cell',key:key,idx:idx,text:it.t},pill);
  });
  $('.prio ol').addEventListener('pointerdown',function(e){
    var g=e.target.closest('.grip'); if(!g) return;
    var li=g.closest('li'), i=[].indexOf.call(li.parentNode.children,li), t=state.prio[i].t.trim(); if(!t||g.closest('.pill').classList.contains('editing')) return;
    arm(e,{kind:'prio',i:i,text:t},li);
  });
  document.addEventListener('mousedown',function(e){ if(e.target.closest&&e.target.closest('.grip')) e.preventDefault(); });
  document.addEventListener('pointermove',function(e){
    if(!drag||e.pointerId!==drag.id) return;
    if(!drag.on){ if(Math.hypot(e.clientX-drag.x,e.clientY-drag.y)<6) return; startDrag(); }
    e.preventDefault(); place(e);
  });
  document.addEventListener('pointerup',function(e){ if(drag&&e.pointerId===drag.id) endDrag(true); });
  document.addEventListener('pointercancel',function(e){ if(drag&&e.pointerId===drag.id) endDrag(false); });
  document.addEventListener('keydown',function(e){ if(e.key==='Escape'&&drag) endDrag(false); });
  pillsEl.addEventListener('dragstart',function(e){ e.preventDefault(); });

  /* ---------- 7. Rendera ---------- */
  function render(){
    var dt=parseKey(dateKey);
    $('#dateInput').value=dateKey;
    var wd=dt.toLocaleDateString('sv-SE',{weekday:'long'});
    $('#dayNum').textContent=dt.getDate();
    $('#weekday').textContent=wd.charAt(0).toUpperCase()+wd.slice(1);
    $('#monthYear').textContent=dt.toLocaleDateString('sv-SE',{month:'long',year:'numeric'});
    $('#week').textContent=$('#weekDt').textContent='vecka '+isoWeek(dt);
    for(var i=0;i<3;i++){
      paintPrio(i);
    }
    renderPills();
    Object.keys(cells).forEach(paintCell);
    renderCal();
    $('#todayBtn').disabled=(dateKey===todayKey());
    markNow();
  }
  function markNow(){
    Object.keys(cells).forEach(function(k){ cells[k].cell.classList.remove('now','past'); });
    document.querySelectorAll('.hr.nowh,.hr.pasth').forEach(function(x){ x.classList.remove('nowh','pasth'); });
    if(dateKey!==todayKey()) return;
    var n=new Date(), nowMin=n.getHours()*60+n.getMinutes(), key=pad(n.getHours())+':'+(n.getMinutes()<30?'00':'30');
    Object.keys(cells).forEach(function(k){ if(toMin(k)+30<=nowMin) cells[k].cell.classList.add('past'); });
    for(var h=0;h<24;h++){ if((h+1)*60<=nowMin){ var hh=document.getElementById('hr'+pad(h)); if(hh) hh.classList.add('pasth'); } }
    if(cells[key]){ cells[key].cell.classList.add('now'); $('#hr'+pad(n.getHours())).classList.add('nowh'); }
  }
  setInterval(markNow,30000);

  /* ---------- 8. Lagring ---------- */
  function setStatus(t,warn){ var s=$('#status'); s.textContent=t; s.classList.toggle('warn',!!warn); }
  function loginHint(){ if(TB.needsLogin()) setCalStatus('Logga in igen',true); }
  function save(){
    dirty=true; version++;
    if(!col){ setStatus('Ansluter…'); return; }
    if(!canSave){ setStatus('Sparas inte. Ladda om sidan.',true); return; }
    setStatus('Sparar…');
    clearTimeout(timer); timer=setTimeout(flush,700);
  }
  function flush(){
    clearTimeout(timer); timer=null;
    if(!col||!canSave||!dirty) return Promise.resolve();
    var key=dateKey, v=version, payload=JSON.parse(JSON.stringify(state));
    return col.doc('day-'+key).set(payload).then(function(r){
      if(v===version){
        dirty=false;
        var cur=$('#status').textContent;
        if(r&&r.cloud===false){ setStatus('Sparat på enheten'); loginHint(); }
        else if(!cur||/^(Sparar|Sparat|Läser|Ansluter)/.test(cur)) setStatus('Sparat');
      }
    },function(){ setStatus('Kunde inte spara',true); });
  }
  function load(){
    var key=dateKey;
    state=blank(); render();
    if(!col){ return Promise.resolve(); }
    setStatus('Läser…');
    return withTimeout(col.doc('day-'+key).get(),15000).then(function(snap){
      if(key!==dateKey||dirty) return;
      state=normalize(unwrap(snap)); canSave=true; render(); setStatus('');
    },function(){
      if(key!==dateKey) return;
      canSave=false; setStatus('Kunde inte läsa sparad data. Ladda om sidan.',true);
    });
  }
  function go(newKey){
    commitDrafts();
    if(typeof closePop==='function'&&pop) closePop();
    return Promise.resolve(dirty?flush():null)
      .then(function(){ return Promise.race([syncNow(), new Promise(function(r){ setTimeout(r,6000); })]); })
      .then(function(){ return dirty?flush():null; })
      .then(function(){ dirty=false; dateKey=newKey; cal.events=[]; return load(); })
      .then(function(){ refreshEvents(); });
  }
  $('#prev').addEventListener('click',function(){ go(shift(dateKey,-1)); });
  $('#next').addEventListener('click',function(){ go(shift(dateKey,1)); });
  $('#todayBtn').addEventListener('click',function(){ go(todayKey()); });
  $('#dateInput').addEventListener('change',function(e){ if(e.target.value) go(e.target.value); });

  /* Hämta olösta prioriteringar och brain dump från föregående vardag (mån till fre) */
  function prevWeekday(k){
    var d=parseKey(k);
    do { d.setDate(d.getDate()-1); } while(d.getDay()===0||d.getDay()===6);
    return fmtKey(d);
  }
  $('#carryBtn').addEventListener('click',function(){
    if(!col||!canSave) return;
    var k=prevWeekday(dateKey);
    var label=parseKey(k).toLocaleDateString('sv-SE',{weekday:'long',day:'numeric',month:'long'});
    setStatus('Hämtar…');
    withTimeout(col.doc('day-'+k).get(),15000).then(function(snap){
      var d=normalize(unwrap(snap));
      var have=state.prio.map(function(p){return p.t.trim();});
      var open=d.prio.filter(function(p){return p.t.trim()&&!p.d;}).map(function(p){return p.t;})
        .filter(function(t){return have.indexOf(t.trim())===-1;});
      var idx=0, added=0;
      open.forEach(function(t){
        while(idx<3&&state.prio[idx].t) idx++;
        if(idx<3){ state.prio[idx]={t:t,d:false}; added++; }
      });
      var curLines=dumpLines();
      var newLines=d.dump.split('\n').map(function(x){return x.trim();}).filter(function(x,i,a){return x&&curLines.indexOf(x)===-1&&a.indexOf(x)===i;});
      var dumpAdded=newLines.length>0;
      if(dumpAdded) state.dump=curLines.concat(newLines).join('\n');
      if(!added&&!dumpAdded){ setStatus('Inget nytt att hämta från '+label); return; }
      render(); save();
      var parts=[];
      if(added) parts.push(added+' olöst'+(added>1?'a':''));
      if(dumpAdded) parts.push('brain dump');
      setStatus('Hämtade '+parts.join(' och ')+' från '+label);
    },function(){ setStatus('Kunde inte läsa '+label,true); });
  });

  document.addEventListener('visibilitychange',function(){
    if(document.visibilityState==='visible'){
      // Inloggningen gäller en timme. Förnya tyst när appen öppnas igen.
      if(!dirty&&TB.needsLogin()&&TB.renew(dateKey)) return;
      if(col && !dirty){ load().then(function(){ refreshEvents(); }); }
      markNow();
    } else {
      commitDrafts();
      if(dirty) flush();
      syncNow();
    }
  });
  setInterval(function(){ if(document.visibilityState==='visible') refreshEvents(); },300000);

  /* ---------- 9. Kalender ---------- */
  var fmtZone=new Intl.DateTimeFormat('sv-SE',{timeZone:TZ,year:'numeric',month:'2-digit',day:'2-digit',hour:'2-digit',minute:'2-digit',hourCycle:'h23'});
  function zoned(iso){
    var o={}; fmtZone.formatToParts(new Date(iso)).forEach(function(p){ o[p.type]=p.value; });
    return {date:o.year+'-'+o.month+'-'+o.day, min:Number(o.hour)*60+Number(o.minute)};
  }
  function toMin(k){ var p=k.split(':'); return Number(p[0])*60+Number(p[1]); }
  function hm(m){ return pad(Math.floor(m/60))+':'+pad(m%60); }
  function clock(){ var n=new Date(); return pad(n.getHours())+':'+pad(n.getMinutes()); }
  function gcal(tool,input){ return TB.gcal(tool,input); }
  function payloadOf(r){
    var p=r&&r.payload;
    if(typeof p==='string'){ try{ p=JSON.parse(p); }catch(e){} }
    return (p&&typeof p==='object')?p:null;
  }
  function setCalStatus(t,warn){ var b=$('#calStatus'); b.textContent=t; b.hidden=!t; b.classList.toggle('warn',!!warn); }
  function calErr(e){
    var c=e&&e.code;
    if(c==='needs_auth') return 'Logga in igen';
    if(c==='forbidden') return 'Kalendern nekade åtkomst. Logga in igen och godkänn kalendern.';
    if(c==='not_found') return 'Hittar inte kalendern. Välj en annan under Inställningar.';
    if(c==='tool_error') return 'Kalendern svarade med ett fel';
    if(c==='server_unavailable') return 'Kalendern svarar inte. Klicka här för att försöka igen.';
    return 'Kunde inte nå kalendern';
  }

  /* Läsa: kalender till schema */
  function toEvent(calId,e,key){
    if(!e||e.status==='cancelled'||!e.start) return null;
    var me=(e.attendees||[]).filter(function(a){return a.self;})[0];
    if(me&&me.responseStatus==='declined') return null;
    if(typeof e.description==='string'&&e.description.indexOf(MARK)!==-1) return null;
    if(e.transparency==='transparent'||e.availability==='AVAILABILITY_FREE') return null;
    var title=String(e.summary||'').trim()||'(utan titel)';
    if(e.start.date&&!e.start.dateTime) return {id:e.id,rid:e.recurringEventId||'',cal:calId,title:title,allDay:true};
    if(!e.start.dateTime||!e.end||!e.end.dateTime) return null;
    var s0=zoned(e.start.dateTime), e0=zoned(e.end.dateTime);
    if(s0.date>key) return null;
    var a=s0.date<key?0:s0.min, b=e0.date>key?1440:e0.min;
    if(b<=a) return null;
    return {id:e.id,rid:e.recurringEventId||'',cal:calId,title:title,a:a,b:b};
  }
  function dedupe(list){
    var seen={};
    return list.filter(function(e){
      var k=(e.allDay?'D':e.a+'-'+e.b)+'|'+e.title;
      if(seen[k]) return false; seen[k]=1; return true;
    });
  }
  function busyOnly(id){
    var c=(cal.all||[]).filter(function(x){return x.id===id;})[0];
    return !!c&&c.accessRole==='freeBusyReader';
  }
  function fetchBusy(id,key){
    return gcal('free_busy',{calendarId:id,startTime:key+'T00:00:00',endTime:shift(key,1)+'T00:00:00'}).then(function(r){
      var p=payloadOf(r), list=(p&&p.busy)||[];
      return list.map(function(b){
        var s0=zoned(b.start), e0=zoned(b.end);
        var a=s0.date<key?0:s0.min, z=e0.date>key?1440:e0.min;
        if(z<=a) return null;
        return {id:'fb|'+id+'|'+b.start,rid:'',cal:id,title:'Upptagen',a:a,b:z};
      }).filter(Boolean);
    });
  }
  function fetchOne(id,key){
    if(busyOnly(id)) return fetchBusy(id,key);
    return gcal('list_events',{
      calendarId:id, startTime:key+'T00:00:00', endTime:shift(key,1)+'T00:00:00',
      eventType:['DEFAULT','OUT_OF_OFFICE','FROM_GMAIL'], orderBy:'startTime', pageSize:50
    }).then(function(r){
      var p=payloadOf(r), list=(p&&p.events)||[];
      return list.map(function(e){ return toEvent(id,e,key); }).filter(Boolean);
    });
  }
  function renderCal(){
    var vis=cal.events.filter(function(e){return !isHidden(e);});
    var timed=vis.filter(function(e){return !e.allDay;});
    var allDay=vis.filter(function(e){return e.allDay;}).map(function(e){return e.title;});
    $('#allday').textContent=allDay.length?'Heldag: '+allDay.join(', '):'';
    Object.keys(cells).forEach(function(k){
      var o=cells[k], cs=toMin(k), ce=cs+30;
      var cov=timed.filter(function(e){return e.a<ce&&e.b>cs;});
      if(!cov.length){
        if(o.cell.classList.contains('cal')){
          o.cell.classList.remove('cal'); o.input.readOnly=false; o.input.removeAttribute('title'); paintCell(k);
        }
        return;
      }
      o.cell.classList.add('cal'); o.input.readOnly=true;
      o.input.value=cov.map(function(e){return e.title;}).join(' / ');
      o.input.title=cov.map(function(e){ return hm(e.a)+' till '+hm(e.b)+'  '+e.title; }).join('\n');
    });
  }
  var evSeq=0;
  async function refreshEvents(){
    if(!cal.on) return;
    var key=dateKey, seq=++evSeq;
    if(!cal.settings.read.length){ cal.events=[]; renderCal(); setCalStatus(''); return; }
    setCalStatus('Kalender: läser…');
    var res=await Promise.all(cal.settings.read.map(function(id){
      return fetchOne(id,key).then(function(l){return {ok:true,list:l};},function(e){return {ok:false,err:e};});
    }));
    if(seq!==evSeq||key!==dateKey) return;
    var evs=[], errs=[];
    res.forEach(function(r){ if(r.ok) evs=evs.concat(r.list); else errs.push(r.err); });
    if(errs.length===res.length){ setCalStatus(calErr(errs[0]),true); return; }
    cal.events=dedupe(evs); renderCal();
    setCalStatus(errs.length?'Kalender: '+errs.length+' av '+res.length+' kalendrar kunde inte läsas':'Kalender uppdaterad '+clock(), !!errs.length);
  }

  /* Skriva: timeboxar till kalender */
  function blocks(slots){
    var out=[], cur=null;
    Object.keys(slots).sort().forEach(function(k){
      var t=(slots[k]||[]).map(function(i){return (i.t||'').trim();}).filter(Boolean).join(' / ');
      if(!t||!cells[k]||cells[k].cell.classList.contains('cal')) return;
      var m=toMin(k);
      if(cur&&cur.t===t&&cur.b===m){ cur.b=m+30; } else { cur={t:t,a:m,b:m+30}; out.push(cur); }
    });
    return out.map(function(x){ return {from:hm(x.a),to:hm(x.b),t:x.t}; });
  }
  function sameBlock(a,b){ return a.from===b.from&&a.to===b.to&&a.t===b.t; }
  function endTime(key,to){ return to==='24:00'?shift(key,1)+'T00:00:00':key+'T'+to+':00'; }
  async function findMarked(key,calId){
    var r=await gcal('list_events',{calendarId:calId,startTime:key+'T00:00:00',endTime:shift(key,1)+'T00:00:00',fullText:'timebox',eventType:['DEFAULT'],pageSize:100});
    var p=payloadOf(r), list=(p&&p.events)||[];
    return list.filter(function(e){
      return typeof e.description==='string'&&e.description.indexOf(MARK)!==-1&&e.start&&e.start.dateTime&&e.end&&e.end.dateTime;
    }).map(function(e){
      var s0=zoned(e.start.dateTime), e0=zoned(e.end.dateTime);
      return {id:e.id,t:String(e.summary||'').trim(),from:hm(s0.min),to:e0.date>key?'24:00':hm(e0.min)};
    });
  }
  function persist(key,st){
    if(!col||!canSave) return;
    if(key===dateKey&&st===state){ save(); return; }
    col.doc('day-'+key).set(JSON.parse(JSON.stringify(st))).catch(function(){});
  }
  async function doSync(){
    var key=dateKey, st=state, target=cal.settings.write;
    var want=blocks(st.slots), have=st.tb||[];
    var color=cal.settings.color||'', keep=[], del=[], add=[];
    have.forEach(function(h){
      var wanted=want.some(function(w){return sameBlock(w,h);});
      if(wanted&&!keep.some(function(k){return sameBlock(k,h);})) keep.push(h); else del.push(h);
    });
    want.forEach(function(w){ if(!keep.some(function(k){return sameBlock(k,w);})) add.push(w); });
    var recolor=color?keep.filter(function(h){return (h.c||'')!==color;}):[];
    if(!del.length&&!add.length&&!recolor.length) return;
    setCalStatus('Kalender: synkar…');
    var tb=keep.slice(), pending=del.slice();
    try{
      for(var rc=0;rc<recolor.length;rc++){
        await gcal('update_event',{calendarId:recolor[rc].cal,eventId:recolor[rc].id,colorId:color,notificationLevel:'NONE'});
        recolor[rc].c=color;
      }
      for(var i=add.length-1;i>=0;i--){
        var w=add[i], j=-1;
        for(var x=0;x<pending.length;x++){
          if(pending[x].from===w.from&&pending[x].to===w.to&&pending[x].cal===target){ j=x; break; }
        }
        if(j<0) continue;
        var d=pending[j];
        var up={calendarId:d.cal,eventId:d.id,summary:w.t,notificationLevel:'NONE'}; if(color) up.colorId=color;
        await gcal('update_event',up);
        tb.push({id:d.id,cal:d.cal,from:w.from,to:w.to,t:w.t,c:color});
        pending.splice(j,1); add.splice(i,1);
      }
      while(pending.length){
        var d2=pending[0];
        try{ await gcal('delete_event',{calendarId:d2.cal,eventId:d2.id,notificationLevel:'NONE'}); }
        catch(err){
          var left=await findMarked(key,d2.cal);
          if(left.some(function(m){return m.id===d2.id;})) throw err;
        }
        pending.shift();
      }
      if(add.length){
        var known=await findMarked(key,target);
        for(var k=0;k<add.length;k++){
          var n=add[k], id=null;
          var match=function(m){ return m.t===n.t&&m.from===n.from&&m.to===n.to&&!tb.some(function(b){return b.id===m.id;}); };
          var hit=known.filter(match)[0];
          if(hit){ id=hit.id; }
          else{
            var cr={
              calendarId:target, summary:n.t,
              startTime:key+'T'+n.from+':00', endTime:endTime(key,n.to),
              description:'Skapad i Timebox '+MARK,
              visibility:'private', availability:'AVAILABILITY_BUSY',
              useDefaultReminders:false, notificationLevel:'NONE'
            };
            if(color) cr.colorId=color;
            var r=await gcal('create_event',cr);
            var p=payloadOf(r);
            id=p&&(p.id||(p.event&&p.event.id))||null;
            if(!id){ var again=await findMarked(key,target); var h2=again.filter(match)[0]; id=h2?h2.id:null; }
          }
          if(id) tb.push({id:id,cal:target,from:n.from,to:n.to,t:n.t,c:hit?'':color});
        }
      }
      st.tb=tb; persist(key,st);
      setCalStatus('Kalender: synkad '+clock());
    }catch(e){
      st.tb=tb.concat(pending); persist(key,st);
      setCalStatus(calErr(e),true);
    }
  }
  var syncChain=Promise.resolve(), syncTimer=null;
  function canWrite(){ return !!(cal.on&&TB.signedIn()&&cal.settings.writeOn&&cal.settings.write&&col&&canSave); }
  function scheduleSync(){
    if(!canWrite()) return;
    clearTimeout(syncTimer); syncTimer=setTimeout(syncNow,1500);
  }
  function syncNow(){
    clearTimeout(syncTimer); syncTimer=null;
    if(!canWrite()) return Promise.resolve();
    syncChain=syncChain.then(doSync).catch(function(e){ setCalStatus(calErr(e),true); });
    return syncChain;
  }
  // Inför inloggning: spara allt på enheten först, sidan lämnas strax
  function login(){
    commitDrafts();
    Promise.resolve(dirty?flush():null).then(function(){ TB.signIn({date:dateKey}); });
  }
  $('#calStatus').addEventListener('click',function(){
    var t=this.textContent||'';
    if(TB.needsLogin()||t.indexOf('Logga in')!==-1){ login(); return; }
    refreshEvents(); syncNow();
  });

  /* Dolda bokningar */
  var hidden=[];
  function isHidden(ev){
    return hidden.some(function(h){ return (h.k==='s'&&ev.rid&&h.id===ev.rid)||(h.k==='e'&&h.id===ev.id); });
  }
  function loadHidden(){
    return withTimeout(col.doc('hidden').get(),15000).then(function(snap){
      var d=unwrap(snap);
      if(d&&Array.isArray(d.items)) hidden=d.items.filter(function(h){ return h&&typeof h.id==='string'&&(h.k==='s'||h.k==='e'); })
        .map(function(h){ return {k:h.k,id:h.id,title:String(h.title||'')}; });
    }).catch(function(){});
  }
  function saveHidden(){
    if(!col) return;
    col.doc('hidden').set({items:hidden}).catch(function(){ setCalStatus('Kunde inte spara dolda bokningar',true); });
  }
  function renderHidden(){
    var box=$('#hidList'); box.textContent='';
    if(!hidden.length){ var p=document.createElement('div'); p.className='it'; p.textContent='Inga dolda bokningar'; box.appendChild(p); return; }
    hidden.forEach(function(h,i){
      var it=document.createElement('div'); it.className='it';
      var sp=document.createElement('span'); sp.textContent=(h.title||'(utan titel)')+(h.k==='s'?' (hela serien)':'');
      var b=document.createElement('button'); b.type='button'; b.className='linkbtn'; b.textContent='Visa igen';
      b.addEventListener('click',function(){ hidden.splice(i,1); saveHidden(); renderHidden(); renderCal(); });
      it.appendChild(sp); it.appendChild(b); box.appendChild(it);
    });
  }
  function hideEv(ev,series){
    var item=series?{k:'s',id:ev.rid,title:ev.title}:{k:'e',id:ev.id,title:ev.title};
    if(!hidden.some(function(h){return h.k===item.k&&h.id===item.id;})) hidden.push(item);
    saveHidden(); renderHidden(); closePop(); renderCal();
  }
  var pop=$('#pop');
  function closePop(){ pop.hidden=true; pop.textContent=''; }
  function openPop(cellEl,key){
    var cs=toMin(key), ce=cs+30;
    var list=cal.events.filter(function(e){return !e.allDay&&!isHidden(e)&&e.a<ce&&e.b>cs;});
    if(!list.length){ closePop(); return; }
    pop.textContent='';
    list.forEach(function(ev){
      var it=document.createElement('div'); it.className='it';
      var t=document.createElement('div'); t.className='t'; t.textContent=ev.title;
      var w=document.createElement('div'); w.className='w'; w.textContent=hm(ev.a)+' till '+hm(ev.b);
      var acts=document.createElement('div'); acts.className='acts';
      var b1=document.createElement('button'); b1.type='button'; b1.className='linkbtn'; b1.textContent=ev.rid?'Dölj den här gången':'Dölj i Timebox';
      b1.addEventListener('click',function(){ hideEv(ev,false); });
      acts.appendChild(b1);
      if(ev.rid){
        var b2=document.createElement('button'); b2.type='button'; b2.className='linkbtn'; b2.textContent='Dölj hela serien';
        b2.addEventListener('click',function(){ hideEv(ev,true); });
        acts.appendChild(b2);
      }
      it.appendChild(t); it.appendChild(w); it.appendChild(acts); pop.appendChild(it);
    });
    var row=cellEl.closest('.row');
    pop.style.top=(row.offsetTop+row.offsetHeight)+'px';
    pop.hidden=false;
  }
  sched.addEventListener('click',function(e){
    var c=e.target.closest&&e.target.closest('.cell.cal');
    if(!c||!c.querySelector('input.add')) return;
    if(!pop.hidden){ closePop(); return; }
    openPop(c,c.querySelector('input.add').dataset.key);
  });
  document.addEventListener('click',function(e){ if(!pop.hidden&&!pop.contains(e.target)&&!e.target.closest('.cell.cal')) closePop(); });
  document.addEventListener('keydown',function(e){ if(e.key==='Escape') closePop(); });

  /* ---------- 10. Inställningar ---------- */
  function loadSettings(){
    return withTimeout(col.doc('settings').get(),15000).then(function(snap){
      var d=unwrap(snap);
      if(!d){ firstSetup=true; return; }
      if(typeof d==='object'){
        if(Array.isArray(d.read)) cal.settings.read=d.read.filter(function(x){return typeof x==='string';});
        if(typeof d.write==='string'&&d.write) cal.settings.write=d.write;
        cal.settings.writeOn=!!d.writeOn;
        cal.settings.color=(typeof d.color==='string'&&COLORS.some(function(c){return c[0]===d.color;}))?d.color:'';
      }
    }).catch(function(){});
  }
  function saveSettings(){
    if(!col) return;
    col.doc('settings').set({read:cal.settings.read,write:cal.settings.write,writeOn:cal.settings.writeOn,color:cal.settings.color})
      .catch(function(){ setCalStatus('Kunde inte spara kalenderinställningarna',true); });
  }
  // "primary" byts mot huvudkalenderns riktiga id så att rätt ruta är ikryssad
  function fixPrimary(){
    var pri=(cal.all||[]).filter(function(c){return c.primary;})[0]; if(!pri) return;
    cal.settings.read=cal.settings.read.map(function(id){ return id==='primary'?pri.id:id; });
    if(cal.settings.write==='primary') cal.settings.write=pri.id;
  }
  function renderSettings(){
    var list=cal.all||[], box=$('#calList'), sel=$('#writeCal');
    box.textContent=''; sel.textContent='';
    list.forEach(function(c){
      var lab=document.createElement('label'); lab.className='chk';
      var cb=document.createElement('input'); cb.type='checkbox'; cb.value=c.id; cb.checked=cal.settings.read.indexOf(c.id)!==-1;
      // Delade kalendrar får ägarens adress efter namnet, så att man ser vems de är
      var nm=c.summaryOverride||c.summary||c.id;
      var owner=(!c.primary&&nm!==c.id&&/@/.test(c.id)&&!/calendar\.google\.com$/.test(c.id))?' ('+c.id+')':'';
      var sp=document.createElement('span'); sp.textContent=nm+owner+(c.accessRole==='freeBusyReader'?' (visar bara upptagen tid)':'');
      lab.appendChild(cb); lab.appendChild(sp); box.appendChild(lab);
      if(c.accessRole==='owner'||c.accessRole==='writer'){
        var o=document.createElement('option'); o.value=c.id; o.textContent=c.summaryOverride||c.summary||c.id; sel.appendChild(o);
      }
    });
    sel.value=cal.settings.write;
    var cs=$('#writeColor'); cs.textContent='';
    COLORS.forEach(function(c){ var o=document.createElement('option'); o.value=c[0]; o.textContent='Färg: '+(c[0]?c[1]:'kalenderns egen'); cs.appendChild(o); });
    cs.value=cal.settings.color;
    $('#writeOn').checked=cal.settings.writeOn;
    renderHidden();
  }
  async function openSettings(){
    renderAcct();
    if(!cal.on) return;
    if(!cal.all){
      $('#calList').textContent='Läser kalendrar…';
      try{ var r=await gcal('list_calendars',{}); var p=payloadOf(r); cal.all=(p&&p.calendars)||[]; fixPrimary(); }
      catch(e){ $('#calList').textContent=calErr(e); return; }
    }
    renderSettings();
  }
  $('#settings').addEventListener('toggle',function(){ if(this.open) openSettings(); });
  $('#calList').addEventListener('change',function(){
    cal.settings.read=[].slice.call(document.querySelectorAll('#calList input:checked')).map(function(i){return i.value;});
    saveSettings(); refreshEvents();
  });
  $('#writeCal').addEventListener('change',function(e){ cal.settings.write=e.target.value; saveSettings(); });
  $('#writeColor').addEventListener('change',function(e){ cal.settings.color=e.target.value; saveSettings(); if(cal.settings.writeOn) syncNow(); });
  $('#writeOn').addEventListener('change',function(e){
    cal.settings.writeOn=e.target.checked; saveSettings();
    if(e.target.checked) syncNow(); else setCalStatus('Timeboxar läggs inte in i kalendern');
  });
  function showCal(on){ [].forEach.call(document.querySelectorAll('.calonly'),function(el){ el.hidden=!on; }); }
  async function initCal(){
    if(!TB.signedIn()) return;
    cal.on=true;
    showCal(true);
    await loadSettings();
    await loadHidden();
    try{ var r=await gcal('list_calendars',{}); var p=payloadOf(r); cal.all=(p&&p.calendars)||[]; fixPrimary(); }catch(e){}
    renderHidden();
    await refreshEvents();
    if(firstSetup){
      firstSetup=false; saveSettings();
      var s=$('#settings'); s.open=true;
      setCalStatus('Välj kalendrar under Inställningar');
      setTimeout(function(){ s.scrollIntoView({behavior:'smooth',block:'start'}); },300);
    }
  }

  /* ---------- 11. Konto och välkomst ---------- */
  function renderAcct(){
    var t=$('#acctText'), b=$('#acctBtn');
    b.hidden=false;
    if(!TB.configured()){ t.textContent='Din plan sparas på den här enheten.'; b.hidden=true; return; }
    if(TB.signedIn()){ t.textContent='Inloggad som '+(TB.email()||'Google-konto')+'. Dina data sparas i din Google Drive.'; b.textContent='Logga ut'; return; }
    if(TB.wantsGoogle()){ t.textContent=(TB.email()?TB.email()+'. ':'')+'Inloggningen har gått ut. Ändringar sparas på enheten tills du loggar in igen.'; b.textContent='Logga in igen'; return; }
    t.textContent='Din plan sparas bara på den här enheten.'; b.textContent='Logga in med Google';
  }
  $('#acctBtn').addEventListener('click',function(){
    if(TB.signedIn()){
      commitDrafts();
      Promise.resolve(dirty?flush():null).then(function(){ TB.signOut(); });
      return;
    }
    login();
  });
  function initWelcome(){
    if(TB.mode()) return;
    $('#welcome').hidden=false;
    if(!TB.configured()){
      $('#welcomeGoogle').hidden=true; $('#welcomeLogin').hidden=true;
      $('#welcomeLocal').textContent='Börja'; $('#welcomeLocal').classList.remove('light');
    }
  }
  $('#welcomeLogin').addEventListener('click',login);
  $('#welcomeLocal').addEventListener('click',function(){ TB.setMode('local'); $('#welcome').hidden=true; renderAcct(); });

  /* ---------- 12. Start ---------- */
  render();
  initWelcome();
  renderAcct();
  document.body.classList.add('locked');
  setStatus('Ansluter…');
  TB.init().then(function(){
    col=TB.store;
    $('#carryBtn').hidden=false;
    var rd=TB.returnDate();
    if(rd&&/^\d{4}-\d{2}-\d{2}$/.test(rd)) dateKey=rd;
    return load();
  }).then(function(){
    document.body.classList.remove('locked');
    renderAcct();
    if(TB.wantsGoogle()&&!TB.signedIn()) setCalStatus('Logga in igen',true);
    return initCal();
  }).catch(function(err){
    document.body.classList.remove('locked');
    setStatus('Något gick fel vid start. Ladda om sidan.',true);
    try{ console.error(err); }catch(e){}
  });

  /* Hemskärmsläge på iOS: ramen runt sidan kan bli bredare än skärmen. Då låser vi sidan till skärmens bredd (bara stående, pekskärm). */
  function fitWidth(){
    try{
      var root=document.documentElement, sw=Math.min(screen.width,screen.height);
      var portrait=window.matchMedia('(orientation: portrait)').matches, touch=window.matchMedia('(pointer: coarse)').matches;
      if(portrait&&touch&&sw>0&&window.innerWidth>sw+1){ root.style.width=sw+'px'; root.style.maxWidth=sw+'px'; root.setAttribute('data-fit',window.innerWidth+'>'+sw); }
      else { root.style.width=''; root.style.maxWidth=''; root.removeAttribute('data-fit'); }
    }catch(e){}
  }
  fitWidth();
  window.addEventListener('resize',fitWidth);
  window.addEventListener('orientationchange',function(){ setTimeout(fitWidth,200); });
})();
