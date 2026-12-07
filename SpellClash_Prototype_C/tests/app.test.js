'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function classes() {
  const values = new Set();
  return {
    add:value => values.add(value),
    remove:value => values.delete(value),
    contains:value => values.has(value),
    toggle(value, enabled) {
      if (enabled === undefined) enabled = !values.has(value);
      if (enabled) values.add(value); else values.delete(value);
      return enabled;
    }
  };
}

function snapshot(changes = {}) {
  const base = {
    id:'player-1', name:'Player', mode:'private', roomCode:'ROOM01',
    status:'playing', matchId:'match-1', revision:10, hp:100,
    opponent:{name:'Opponent',hp:100,connected:true},
    word:{name:'magic',damage:3,tier:1},
    typing:{wordId:'word-1',typed:'',mistakes:0},
    combo:5, stats:{correct:5,wrong:0,letters:25,acceptedKeys:25,longest:5,started:1000},
    startsAt:0, serverNow:1000, winner:null, finished:null, rematchReady:false
  };
  for (const [key,value] of Object.entries(changes)) {
    base[key] = value && ['opponent','word','typing','stats'].includes(key)
      ? {...base[key],...value} : value;
  }
  return base;
}

async function settle() { for (let i=0;i<16;i++) await Promise.resolve(); }

async function harness() {
  const elements = new Map(), requests = [], effects = [], timers = new Map();
  let time = 0, nextTimer = 0;
  const document = {
    activeElement:null,
    getElementById(id) {
      if (!elements.has(id)) elements.set(id,element(id));
      return elements.get(id);
    },
    querySelectorAll() { return ['menu','room','countdown','battle','results','practice'].map(id => this.getElementById(id)); },
    createElement() { return element(''); }
  };
  function element(id) {
    const listeners = new Map();
    return {
      id, value:'', textContent:'', disabled:false, hidden:false,
      style:{}, classList:classes(), parentElement:{classList:classes()}, children:[], attributes:{},
      setAttribute(key,value) { this.attributes[key] = value; },
      removeAttribute(key) { delete this.attributes[key]; },
      setSelectionRange(start,end) { this.selectionStart = start; this.selectionEnd = end; },
      addEventListener(type,fn) { if (!listeners.has(type)) listeners.set(type,new Set()); listeners.get(type).add(fn); },
      removeEventListener(type,fn) { listeners.get(type)?.delete(fn); },
      replaceChildren(...nodes) { this.children = nodes; },
      append(...nodes) { this.children.push(...nodes); },
      focus() { document.activeElement = this; },
      fire(type,fields = {}) {
        const event = {cancelable:true,defaultPrevented:false,...fields,preventDefault() { this.defaultPrevented = true; }};
        for (const fn of listeners.get(type) || []) fn(event);
        return event;
      },
      key(key,fields = {}) { return this.fire('keydown',{key,...fields}); }
    };
  }
  function schedule(fn,delay,interval = false) {
    const id = ++nextTimer;
    timers.set(id,{fn,due:time+delay,delay,interval});
    return id;
  }
  const store = () => {
    const values = new Map();
    return {getItem:key => values.get(key) ?? null,setItem:(key,value) => values.set(key,value)};
  };
  const menu = snapshot({status:'menu',matchId:null,revision:0,word:null,typing:null});
  const context = vm.createContext({
    document, console:{warn() {}}, performance:{now:() => time}, Date,
    localStorage:store(),sessionStorage:store(), navigator:{clipboard:{writeText:async() => {}}},confirm:() => true,
    setTimeout:(fn,delay) => schedule(fn,delay),clearTimeout:id => timers.delete(id),
    setInterval:(fn,delay) => schedule(fn,delay,true),clearInterval:id => timers.delete(id),
    EventSource:class { close() {} },
    SpellFX:{play:kind => effects.push(kind),burst() {},achievement:() => ''},
    fetch:async (url,options) => {
      const body = JSON.parse(options.body);
      if (url === '/api/session') return {ok:true,status:200,json:async() => menu};
      return new Promise((resolve,reject) => requests.push({
        url,body,
        respond(value,status=200) { resolve({ok:status>=200&&status<300,status,json:async() => value}); },
        fail:reject
      }));
    }
  });
  const source = ['typing.js','app.js'].map(name => fs.readFileSync(path.join(__dirname,'../public',name),'utf8')).join('\n');
  vm.runInContext(source+'\nglobalThis.appProbe={update,read:()=>JSON.stringify({current,typingEpoch,typingLocked,typingInFlight,pendingTyping,input:battleTyping.state()})};',context);
  await settle();
  const result = {
    requests,effects,element:id => document.getElementById(id),
    update:state => context.appProbe.update(state),
    read:() => JSON.parse(context.appProbe.read()),
    async advance(ms) {
      time += ms;
      for (const [id,timer] of [...timers]) if (timer.due <= time) {
        if (timer.interval) timer.due = time+timer.delay; else timers.delete(id);
        timer.fn();
      }
      await settle();
    },
    type(text) { for (const key of text) document.getElementById('wordInput').key(key); }
  };
  return result;
}

test('a rejected key resets the displayed combo immediately and old echoes cannot restore it',async() => {
  const h = await harness();
  h.update(snapshot());
  h.type('magx');
  assert.equal(h.element('wordInput').value,'mag');
  assert.equal(h.element('comboNote').textContent,'combo ×0');
  assert.equal(Number(h.element('wrongCount').textContent),1);
  assert.match(h.element('damagePreview').textContent,/no combo bonus/);
  h.requests[0].respond(snapshot({revision:11,typing:{typed:'m'},stats:{acceptedKeys:26}}));
  await settle();
  assert.equal(h.element('wordInput').value,'mag');
  assert.equal(h.element('comboNote').textContent,'combo ×0');
  assert.equal(h.requests.length,2);
  assert.equal(h.requests[1].body.typed,'mag');
  assert.equal(h.requests[1].body.mistakes,1);
  h.requests[1].respond(snapshot({revision:12,typing:{typed:'mag',mistakes:1},combo:0,stats:{acceptedKeys:28,wrong:1}}));
  await settle();
  assert.equal(Number(h.element('wrongCount').textContent),1);
});

test('older streamed revisions cannot rewind health, combo, or the accepted prefix',async() => {
  const h = await harness();
  h.update(snapshot({revision:15,hp:90,typing:{typed:'ma'}}));
  h.update(snapshot({revision:14,hp:100,combo:4,typing:{typed:'m'}}));
  assert.equal(h.read().current.revision,15);
  assert.equal(h.element('myHpText').textContent,'90 / 100 HP');
  assert.equal(h.element('wordInput').value,'ma');
  assert.equal(h.element('comboNote').textContent,'combo ×5');
});

test('a cast snapshot arriving before its POST response preserves typing on the next word',async() => {
  const h = await harness();
  h.update(snapshot());
  h.type('magic');
  h.requests[0].respond(snapshot({revision:11,typing:{typed:'m'},stats:{acceptedKeys:26}}));
  await settle();
  assert.equal(h.requests[1].body.typed,'magic');
  const next = snapshot({revision:12,word:{name:'ice'},typing:{wordId:'word-2'},combo:6,opponent:{hp:96},stats:{correct:6,letters:30,acceptedKeys:30,longest:6}});
  h.update(next);
  h.type('i');
  h.requests[1].respond({...next,cast:true,clean:true,damage:4});
  await settle();
  assert.equal(h.element('wordInput').value,'i');
  assert.equal(h.read().current.typing.wordId,'word-2');
  assert.equal(h.requests[2].body.wordId,'word-2');
  assert.equal(h.requests[2].body.typed,'i');
});

test('a response from a previous match cannot revive its state after leaving and rejoining',async() => {
  const h = await harness();
  h.update(snapshot());
  h.type('m');
  h.update(snapshot({status:'menu',matchId:null,revision:0,word:null,typing:null}));
  h.update(snapshot({matchId:'match-2',revision:1,word:{name:'ice'},typing:{wordId:'fresh-word'},combo:0}));
  h.type('i');
  h.requests[0].respond(snapshot({revision:11,typing:{typed:'m'}}));
  await settle();
  assert.equal(h.read().current.matchId,'match-2');
  assert.equal(h.element('wordInput').value,'i');
  assert.equal(h.requests[1].body.matchId,'match-2');
  assert.equal(h.requests[1].body.wordId,'fresh-word');
});

test('a rematch with the same match ID still discards the previous round response',async() => {
  const h = await harness();
  h.update(snapshot());
  h.type('m');
  h.update(snapshot({status:'finished',revision:12,word:null,typing:null,winner:'player-1',finished:5000}));
  h.update(snapshot({status:'countdown',revision:13,word:null,typing:null,startsAt:8000,serverNow:5000,combo:0}));
  h.update(snapshot({revision:14,word:{name:'ice'},typing:{wordId:'rematch-word'},combo:0}));
  h.type('i');
  h.requests[0].respond(snapshot({revision:11,typing:{typed:'m'}}));
  await settle();
  assert.equal(h.read().current.matchId,'match-1');
  assert.equal(h.read().current.revision,14);
  assert.equal(h.element('wordInput').value,'i');
  assert.equal(h.requests[1].body.wordId,'rematch-word');
});

test('cast cooldown preserves the complete word and retries after the server delay',async() => {
  const h = await harness();
  h.update(snapshot());
  h.type('magic');
  h.requests[0].respond(snapshot({revision:11,typing:{typed:'m'},stats:{acceptedKeys:26}}));
  await settle();
  const full = snapshot({revision:12,typing:{typed:'magic'},stats:{acceptedKeys:30}});
  h.requests[1].respond({...full,error:'Preparing the next spell.',retryAfterMs:50,cast:false},429);
  await settle();
  assert.equal(h.element('wordInput').value,'magic');
  assert.equal(h.read().input.complete,true);
  await h.advance(49);
  assert.equal(h.requests.length,2);
  await h.advance(1);
  assert.equal(h.requests.length,3);
  assert.equal(h.requests[2].body.typed,'magic');
  h.requests[2].respond(snapshot({revision:13,word:{name:'ice'},typing:{wordId:'word-2'},combo:6,stats:{correct:6,acceptedKeys:30,letters:30}}));
  await settle();
  assert.equal(h.element('wordInput').value,'');
  assert.equal(h.read().current.typing.wordId,'word-2');
});

test('a full word restored after refresh is automatically retried',async() => {
  const h = await harness();
  h.update(snapshot({typing:{typed:'magic',mistakes:1},combo:0,stats:{acceptedKeys:30,wrong:1}}));
  await settle();
  assert.equal(h.requests.length,1);
  assert.equal(h.requests[0].body.typed,'magic');
  assert.equal(h.requests[0].body.mistakes,1);
  h.requests[0].respond(snapshot({revision:11,word:{name:'ice'},typing:{wordId:'word-2'},combo:0,stats:{correct:6,acceptedKeys:30,wrong:1,letters:30}}));
  await settle();
  assert.equal(h.element('wordInput').value,'');
});

test('a temporary connection failure retries the newest cumulative report',async() => {
  const h = await harness();
  h.update(snapshot());
  h.type('magx');
  h.requests[0].fail(new Error('network unavailable'));
  await settle();
  assert.equal(h.element('wordInput').value,'mag');
  assert.equal(h.read().typingLocked,false);
  assert.match(h.element('battleFeedback').textContent,/typed letters are saved/);
  await h.advance(750);
  assert.equal(h.requests.length,2);
  assert.equal(h.requests[1].body.typed,'mag');
  assert.equal(h.requests[1].body.mistakes,1);
});

test('a terminal server error locks input and does not send an already queued report',async() => {
  const h = await harness();
  h.update(snapshot());
  h.type('ma');
  h.requests[0].respond({error:'Session expired. Refresh the page.'},401);
  await settle();
  assert.equal(h.read().typingLocked,true);
  assert.equal(h.element('wordInput').disabled,true);
  assert.equal(h.requests.length,1);
  assert.equal(h.read().pendingTyping,null);
  h.type('g');
  assert.equal(h.element('wordInput').value,'ma');
});

test('Wizard faces track typing, casts, hits, combo excitement and reset on leaving',async()=>{
  const h=await harness();
  h.update(snapshot());
  h.type('ma');
  assert.equal(h.element('playerWizard').classList.contains('wizard-charging'),true);
  h.update(snapshot({revision:11,typing:{typed:'ma'},stats:{correct:6},opponent:{hp:97}}));
  assert.equal(h.element('playerWizard').classList.contains('wizard-cast'),true);
  assert.equal(h.element('opponentWizard').classList.contains('wizard-hit'),true);
  const h2=snapshot({revision:12,hp:97,typing:{typed:'ma'},opponent:{hp:97}});
  h.update(h2);
  assert.equal(h.element('playerWizard').classList.contains('wizard-hit'),true);
  h.update(snapshot({revision:13,typing:{typed:'ma'},combo:4,opponent:{hp:97},hp:97}));
  assert.equal(h.element('playerWizard').classList.contains('wizard-proud'),true);
  h.update(snapshot({status:'menu',matchId:null,revision:0,word:null,typing:null}));
  assert.equal(h.element('playerWizard').classList.contains('wizard-charging'),false);
  assert.equal(h.element('playerWizard').classList.contains('wizard-proud'),false);
  assert.equal(h.element('playerWizard').classList.contains('wizard-hit'),false);
});

test('Quick matchmaking timer counts up, resists waiting updates and stops on match',async()=>{
  const h=await harness();
  const waiting=snapshot({status:'waiting',matchId:null,revision:0,mode:'quick',roomCode:null,waitingSince:190000,serverNow:200000,word:null,typing:null});
  h.update(waiting);
  assert.equal(h.element('matchmakingTime').textContent,'00:10');
  assert.equal(h.element('matchmakingHeading').textContent,'Finding an opponent');
  assert.equal(h.element('roomCodePanel').hidden,true);
  await h.advance(1100);
  assert.equal(h.element('matchmakingTime').textContent,'00:11');
  h.update({...waiting,serverNow:201100});
  await h.advance(1100);
  assert.equal(h.element('matchmakingTime').textContent,'00:12');
  h.update(snapshot({status:'countdown',matchId:'match-1',startsAt:203000,serverNow:202200}));
  await h.advance(1100);
  assert.equal(h.element('matchmakingTime').textContent,'00:12');
  h.update(snapshot({status:'menu',matchId:null,revision:0}));
  assert.equal(h.element('menu').classList.contains('active'),true);
});

test('Private room timer uses server wait start, including restoring after refresh',async()=>{
  const h=await harness();
  const waiting=snapshot({status:'waiting',matchId:null,revision:0,mode:'private',roomCode:'ABC123',waitingSince:300000,serverNow:367000,word:null,typing:null});
  h.update(waiting);
  assert.equal(h.element('matchmakingTime').textContent,'01:07');
  assert.equal(h.element('matchmakingHeading').textContent,'Waiting for a friend');
  assert.equal(h.element('roomCodePanel').hidden,false);
  assert.equal(h.element('activeCode').textContent,'ABC123');
  await h.advance(3000);
  assert.equal(h.element('matchmakingTime').textContent,'01:10');
  h.update(snapshot({status:'menu',matchId:null,revision:0}));
  h.update({...waiting,waitingSince:370000,serverNow:370000,roomCode:'ZZ9999'});
  assert.equal(h.element('matchmakingTime').textContent,'00:00');
  await h.advance(1000);
  assert.equal(h.element('matchmakingTime').textContent,'00:01');
});

test('3-minute match timer counts down and stops on results',async()=>{
  const h=await harness();
  const playing=snapshot({endsAt:181000,serverNow:1000});
  h.update(playing);
  assert.equal(h.element('matchTime').textContent,'03:00');
  await h.advance(1000);
  assert.equal(h.element('matchTime').textContent,'02:59');
  h.update({...playing,revision:11,serverNow:2000});
  await h.advance(151000);
  assert.equal(h.element('matchTime').textContent,'00:28');
  assert.equal(h.element('battleClock').classList.contains('is-urgent'),true);
  h.update(snapshot({status:'finished',revision:12,word:null,typing:null,finishReason:'time',winner:null,finished:181000,hp:70,opponent:{hp:70}}));
  assert.equal(h.element('resultTitle').textContent,'Draw!');
  assert.match(h.element('resultNote').textContent,/Equal health — draw/);
  const left=h.element('matchTime').textContent;
  await h.advance(5000);
  assert.equal(h.element('matchTime').textContent,left);
  assert.equal(h.element('battleClock').classList.contains('is-urgent'),false);
});

test('Match timer survives refreshed playing state and resets to 3:00 on rematch',async()=>{
  const h=await harness();
  h.update(snapshot({endsAt:181000,serverNow:61000}));
  assert.equal(h.element('matchTime').textContent,'02:00');
  await h.advance(3000);
  assert.equal(h.element('matchTime').textContent,'01:57');
  h.update(snapshot({status:'finished',revision:11,finishReason:'time',winner:'player-1',hp:65,opponent:{hp:45}}));
  assert.equal(h.element('resultTitle').textContent,'Victory!');
  assert.match(h.element('resultNote').textContent,/Higher health wins/);
  h.update(snapshot({status:'countdown',revision:12,startsAt:65000,serverNow:62000}));
  h.update(snapshot({status:'playing',revision:13,endsAt:246000,serverNow:66000}));
  assert.equal(h.element('matchTime').textContent,'03:00');
});

test('End sequence reacts to a knockout and runs only once per finished match',async()=>{
  const h=await harness();
  h.update(snapshot({status:'finished',revision:11,word:null,typing:null,winner:'player-1',finishReason:'hp',finished:5000}));
  assert.equal(h.element('endingCause').textContent,'FINAL BLOW');
  assert.equal(h.element('endingVerdict').textContent,'VICTORY');
  assert.equal(h.element('endingEffect').classList.contains('ending-win'),true);
  assert.equal(h.element('endingEffect').classList.contains('is-playing'),true);
  assert.equal(h.element('endingParticles').children.length,26);
  assert.equal(h.element('results').classList.contains('result-win'),true);
  await h.advance(1000);
  h.update(snapshot({status:'finished',revision:12,word:null,typing:null,winner:'player-1',finishReason:'hp',finished:5000,rematchReady:true}));
  await h.advance(1000);
  assert.equal(h.element('endingEffect').classList.contains('is-playing'),false);
  assert.equal(h.element('endingParticles').children.length,0);
  assert.equal(h.element('rematchButton').disabled,true);
});

test('Timeout draw and a defeat show distinct finale effects and sounds',async()=>{
  const h=await harness();
  h.update(snapshot({status:'finished',revision:11,word:null,typing:null,winner:null,finishReason:'time',finished:181000,hp:74,opponent:{hp:74}}));
  assert.equal(h.element('endingCause').textContent,"TIME'S UP");
  assert.equal(h.element('endingVerdict').textContent,'DRAW');
  assert.equal(h.element('endingEffect').classList.contains('ending-draw'),true);
  assert.equal(h.element('resultWizard').classList.contains('result-draw'),true);
  assert.equal(h.effects.at(-1),'draw');
  h.update(snapshot({status:'countdown',revision:12,word:null,typing:null,startsAt:200000,serverNow:197000}));
  assert.equal(h.element('endingEffect').classList.contains('is-playing'),false);
  assert.equal(h.element('endingParticles').children.length,0);
  h.update(snapshot({status:'playing',revision:13,word:{name:'magic'},typing:{wordId:'word-2',typed:''},endsAt:380000,serverNow:200000}));
  h.update(snapshot({status:'finished',revision:14,word:null,typing:null,winner:'rival',finishReason:'hp',finished:250000}));
  assert.equal(h.element('endingCause').textContent,'FINAL BLOW');
  assert.equal(h.element('endingVerdict').textContent,'DEFEAT');
  assert.equal(h.element('endingEffect').classList.contains('ending-loss'),true);
  assert.equal(h.element('results').classList.contains('result-loss'),true);
  assert.equal(h.effects.at(-1),'defeat');
  h.update(snapshot({status:'menu',matchId:null,revision:0,word:null,typing:null}));
  assert.equal(h.element('endingEffect').classList.contains('is-playing'),false);
  assert.equal(h.element('endingParticles').children.length,0);
});

test('End effect is a decorative and accessibility-safe layer',()=>{
  const html=fs.readFileSync(path.join(__dirname,'../public/index.html'),'utf8');
  const css=fs.readFileSync(path.join(__dirname,'../public/styles.css'),'utf8');
  assert.match(html,/id="endingEffect" class="ending-effect" aria-hidden="true"/);
  assert.match(css,/\.ending-effect\{[^}]*pointer-events:none/);
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)\{\.ending-effect\{display:none!important\}/);
});
