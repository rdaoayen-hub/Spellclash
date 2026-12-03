'use strict';
const test=require('node:test');
const fs=require('node:fs');
const path=require('node:path');
const vm=require('node:vm');
const assert=require('node:assert/strict');

// Execute the real practice and typing scripts with a minimal DOM and a virtual
// monotonic clock. This checks behavior without a browser or real-time waits.
test('Practice controls, scoring, countdown, and replay work together',async t=>{
  const publicDir=path.join(__dirname,'..','public');
  const file=path.join(publicDir,'practice.js');
  const check=(label,fn)=>t.test(label,fn);
  let now=0,nextTimer=1;
  const timers=new Map();
  class Element {
    constructor(id){this.id=id;this.value='';this.disabled=false;this.hidden=false;this.events={};this.children=[];this._text='';this._class='';this.classes=new Set();this.classList={contains:x=>this.classes.has(x),toggle:(x,value)=>{if(value===undefined)value=!this.classes.has(x);if(value)this.classes.add(x);else this.classes.delete(x);},add:x=>this.classes.add(x),remove:x=>this.classes.delete(x)};}
    set textContent(t){this._text=String(t);this.children=[];}get textContent(){return this._text+this.children.map(x=>x.textContent).join('');}
    set className(value){this._class=value;this.classes=new Set(value.split(/\s+/));}get className(){return [...this.classes].join(' ');}
    addEventListener(type,fn){(this.events[type]??=[]).push(fn);}
    fire(type,extra={}){for(const fn of this.events[type]||[])fn({key:'',preventDefault(){},...extra});}
    click(){if(!this.disabled)this.fire('click');}
    replaceChildren(...children){this._text='';this.children=children;}append(...children){this.children.push(...children);}
    focus(){document.activeElement=this;}
    setAttribute(name,value){this[name]=value;} removeAttribute(name){delete this[name];}
    setSelectionRange(start,end){this.selectionStart=start;this.selectionEnd=end;}
    removeEventListener(type,fn){this.events[type]=(this.events[type]||[]).filter(x=>x!==fn);}
  }
  const html=fs.readFileSync(path.join(publicDir,'index.html'),'utf8');
  const ids=[...html.matchAll(/\bid="([^"]+)"/g)].map(m=>m[1]);
  const elements=Object.fromEntries(ids.map(id=>[id,new Element(id)]));
  const $=id=>{assert.ok(elements[id],`DOM id exists: ${id}`);return elements[id];};
  $('practiceDifficulty').value='mixed';$('practiceInput').disabled=true;$('menu').classList.add('active');
  const document={getElementById:$,activeElement:null,createElement:tag=>new Element(tag)};
  const words=JSON.parse(fs.readFileSync(path.join(publicDir,'words.json')));
  const storage=new Map();
  const displays=[],sounds=[],toasts=[];
  const ctx={console,document,current:{status:'menu'},SpellFX:{play:(sound)=>sounds.push(sound),achievement:()=>'',openReview(){}},toast:msg=>toasts.push(msg),fetch:async()=>({ok:true,json:async()=>words}),localStorage:{getItem:k=>storage.get(k)??null,setItem:(k,v)=>storage.set(k,v)},performance:{now:()=>now},setInterval:(fn,delay)=>{const id=nextTimer++;timers.set(id,{fn,delay,next:now+delay});return id;},clearInterval:id=>timers.delete(id)};
  ctx.display=screen=>{displays.push(screen);for(const id of ['menu','practice','battle','room','results','countdown'])$(id).classList.toggle('active',id===screen);};
  ctx.update=state=>{ctx.current=state;ctx.display(state.status==='playing'?'battle':state.status==='waiting'?'room':'menu');};
  ctx.setTimeout=(fn,delay)=>{const id=nextTimer++;timers.set(id,{fn,delay,next:now+delay,once:true});return id;};
  ctx.clearTimeout=id=>timers.delete(id);
  vm.createContext(ctx);
  vm.runInContext(fs.readFileSync(path.join(publicDir,'typing.js'),'utf8'),ctx);
  vm.runInContext(fs.readFileSync(file,'utf8'),ctx,{filename:file});
  function advance(ms){const target=now+ms;let count=0;while(true){const entries=[...timers.entries()].filter(([id,t])=>t.next<=target).sort((a,b)=>a[1].next-b[1].next);if(!entries.length)break;const [id,t]=entries[0];now=t.next;if(t.once)timers.delete(id);else t.next+=t.delay;t.fn();if(++count>10000)throw Error('Timer loop');}now=target;}
  function key(letter){$('practiceInput').fire('keydown',{key:letter});}
  function type(word){for(const letter of word)key(letter);}
  function currentWord(){return $('practiceWord').textContent;}
  function currentTier(){return words.find(w=>w.name===currentWord()).tier;}
  // Flush the fake word-bank fetch before starting the UI scenario.
  await new Promise(resolve=>setImmediate(resolve));
   $('practiceButton').click();$('practiceStart').click();
   await check('Initial start displays 3 with locked input and full 60 seconds',()=>{assert.equal(currentWord(),'3');assert.ok($('practiceInput').disabled);assert.equal($('practiceTime').textContent,'60s');});
   type('magic');
   await check('Countdown cannot earn score or change combo',()=>{assert.equal($('practiceScore').textContent,'0');assert.equal($('practiceCombo').textContent,'×0');});
   advance(1000);await check('Countdown shows 2',()=>assert.equal(currentWord(),'2'));
   advance(1000);await check('Countdown shows 1',()=>assert.equal(currentWord(),'1'));
   advance(1000);await check('GO holds timer and input',()=>{assert.equal(currentWord(),'GO!');assert.ok($('practiceInput').disabled);assert.equal($('practiceTime').textContent,'60s');});
   advance(400);await check('Round starts with fresh 60 seconds',()=>{assert.equal($('practiceTime').textContent,'60s');assert.equal($('practiceInput').disabled,false);});
   const first=currentWord(),firstTier=currentTier();type(first);
   await check('First clean completion automatically scores base and combo 1',()=>{assert.equal($('practiceCombo').textContent,'×1');assert.equal(Number($('practiceScore').textContent),firstTier*10);assert.equal($('practiceInput').value,'');});
   const second=currentWord(),secondTier=currentTier();type(second);
   const cleanScore=firstTier*10+secondTier*10+2;
   await check('Second clean word earns combo bonus',()=>{assert.equal($('practiceCombo').textContent,'×2');assert.equal(Number($('practiceScore').textContent),cleanScore);});
   const dirty=currentWord(),dirtyTier=currentTier();type(dirty.slice(0,2));
   const prefix=$('practiceInput').value;
   key('Backspace');key('Delete');key('Enter');
   await check('Deletion and Enter preserve accepted prefix without casting',()=>assert.equal($('practiceInput').value,prefix));
   $('practiceInput').fire('keydown',{key:dirty[2],repeat:true});
   await check('Held-key repeat cannot advance text',()=>assert.equal($('practiceInput').value,prefix));
   $('practiceInput').fire('paste',{clipboardData:{getData:()=>dirty}});
   await check('Paste cannot complete a word',()=>assert.equal($('practiceInput').value,prefix));
   const wrong=dirty[2]==='x'?'z':'x';key(wrong);
   $('practiceInput').fire('keydown',{key:wrong,repeat:true});
   await check('Rejected key immediately breaks combo and preserves prefix',()=>{assert.equal($('practiceCombo').textContent,'×0');assert.equal($('practiceInput').value,dirty.slice(0,2));assert.match($('practiceFeedback').textContent,/combo broken/);});
   key(wrong);type(dirty.slice(2));
   await check('Dirty word casts base score only and combo remains 0',()=>{assert.equal(Number($('practiceScore').textContent),cleanScore+dirtyTier*10);assert.equal($('practiceCombo').textContent,'×0');assert.equal($('practiceInput').value,'');});
   const recovery=currentWord();type(recovery);
   await check('Next fully clean word starts a new combo 1',()=>assert.equal($('practiceCombo').textContent,'×1'));
   const partial=currentWord();type(partial.slice(0,2));key(partial[2]==='x'?'z':'x');
   advance(60000);
   const accepted=first.length+second.length+dirty.length+recovery.length+2;
   await check('Accuracy counts three rejected keys and in-progress accepted letters exactly once',()=>{assert.equal($('practiceAccuracy').textContent,Math.round(100*accepted/(accepted+3))+'%');assert.match($('practiceTotal').textContent,/4 words completed · 3 wrong keys/);});
   await check('WPM only counts completed word characters',()=>assert.equal($('practiceWpm').textContent,String(Math.round((accepted-2)/5))));
   await check('Longest combo remains 2',()=>assert.equal($('practiceLongest').textContent,'×2'));
   await check('Finish locks input, shows summary, and cancels timer',()=>{assert.ok($('practiceInput').disabled);assert.equal($('practiceSummary').hidden,false);assert.equal(timers.size,0);});
   await check('Best score uses new rule version',()=>{assert.ok(storage.has('spellclash-practice-best-v2'));assert.equal(storage.has('spellclash-practice-best'),false);});
   $('practiceAgain').click();
   await check('Replay restarts countdown and all visible stats',()=>{assert.equal(currentWord(),'3');assert.equal($('practiceScore').textContent,'0');assert.equal($('practiceCombo').textContent,'×0');assert.ok($('practiceInput').disabled);});
   advance(3400);const replay=currentWord();type(replay);advance(60000);
   await check('Replay accuracy has no previous-round mistakes',()=>assert.equal($('practiceAccuracy').textContent,'100%'));
   $('practiceAgain').click();advance(3400);$('practiceStart').click();
   await check('In-round Restart also has countdown',()=>{assert.equal(currentWord(),'3');assert.ok($('practiceInput').disabled);assert.equal(timers.size,1);});
   $('practiceExit').click();advance(10000);
   await check('Exit cancels countdown and hidden round start',()=>{assert.ok($('menu').classList.contains('active'));assert.ok($('practiceInput').disabled);assert.equal(timers.size,0);});
   $('practiceButton').click();$('practiceStart').click();advance(3400);ctx.update({status:'menu'});
   await check('Menu SSE does not interrupt active practice',()=>{assert.ok($('practice').classList.contains('active'));assert.equal($('practiceInput').disabled,false);});
   ctx.update({status:'playing'});advance(61000);
   await check('Multiplayer takeover cancels practice timers',()=>{assert.ok($('battle').classList.contains('active'));assert.ok($('practiceInput').disabled);assert.equal(timers.size,0);assert.equal($('practiceSummary').hidden,true);});
});
