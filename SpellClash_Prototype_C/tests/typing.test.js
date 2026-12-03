'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const SpellTyping = require('../public/typing');

class Input {
  constructor() {
    this.value = '';
    this.disabled = false;
    this.listeners = new Map();
    this.attributes = new Map();
    const classes = new Set();
    this.classList = {
      add: name => classes.add(name),
      remove: name => classes.delete(name),
      contains: name => classes.has(name)
    };
  }
  addEventListener(type, handler) {
    if (!this.listeners.has(type)) this.listeners.set(type,new Set());
    this.listeners.get(type).add(handler);
  }
  removeEventListener(type, handler) { this.listeners.get(type)?.delete(handler); }
  setAttribute(name, value) { this.attributes.set(name,value); }
  removeAttribute(name) { this.attributes.delete(name); }
  setSelectionRange(start, end) { this.selectionStart = start; this.selectionEnd = end; }
  fire(type, fields = {}) {
    const event = {
      cancelable:true, defaultPrevented:false, ...fields,
      preventDefault() { if (this.cancelable) this.defaultPrevented = true; }
    };
    for (const handler of this.listeners.get(type) || []) handler(event);
    return event;
  }
  key(key, fields = {}) { return this.fire('keydown',{key,...fields}); }
}

function fixture(t, initialWord = 'magic', callbacks = {}) {
  const input = new Input();
  const reports = {progress:[],errors:[],casts:[]};
  let word = initialWord, active = true;
  const control = SpellTyping.attach(input,{
    getWord:() => word,
    isActive:() => active,
    onProgress:report => { reports.progress.push(report); callbacks.onProgress?.(report); },
    onError:report => { reports.errors.push(report); callbacks.onError?.(report); },
    onComplete:report => { reports.casts.push(report); callbacks.onComplete?.(report); }
  });
  t.after(() => control.destroy());
  return {input,control,reports,setWord:value => {word = value;},setActive:value => {active = value;}};
}

test('accepts correct letters and casts exactly once without Enter',t => {
  const {input,control,reports} = fixture(t);
  for (const key of 'MAGIC') assert.equal(input.key(key).defaultPrevented,true);
  assert.equal(input.value,'magic');
  assert.deepEqual(control.state(),{typed:'magic',mistakes:0,acceptedKeys:5,complete:true});
  assert.equal(reports.casts.length,1);
  input.key('Enter');
  input.key('x');
  assert.equal(reports.casts.length,1);
  assert.equal(reports.errors.length,0);
});

test('wrong letter stays out, preserves prefix, and remains recorded on completion',t => {
  const {input,control,reports} = fixture(t);
  for (const key of 'mag') input.key(key);
  input.key('x');
  assert.equal(input.value,'mag');
  assert.equal(reports.errors[0].expected,'i');
  assert.equal(control.state().mistakes,1);
  assert.equal(input.classList.contains('key-error'),true);
  assert.equal(input.attributes.get('aria-invalid'),'true');
  for (const key of 'ic') input.key(key);
  assert.equal(reports.casts.length,1);
  assert.equal(reports.casts[0].mistakes,1);
  assert.equal(reports.casts[0].acceptedKeys,5);
});

test('each rejected key counts once, with feedback throttled during a burst',t => {
  const {input,control,reports} = fixture(t);
  for (const key of ['x','y','z']) input.key(key);
  assert.equal(input.value,'');
  assert.equal(control.state().mistakes,3);
  assert.deepEqual(reports.errors.map(e => e.announce),[true,false,false]);
  assert.deepEqual(reports.progress.map(e => e.mistakes),[1,2,3]);
});

test('Backspace, Delete, Enter and modifiers do not alter text or count as typos',t => {
  const {input,control,reports} = fixture(t);
  input.key('m');
  for (const key of ['Backspace','Delete','Enter']) assert.equal(input.key(key).defaultPrevented,true);
  for (const key of ['Shift','Control','Alt','Meta','Tab','ArrowLeft']) input.key(key);
  input.key('a',{ctrlKey:true});
  input.key('a',{metaKey:true});
  assert.equal(input.value,'m');
  assert.equal(control.state().mistakes,0);
  assert.equal(reports.casts.length,0);
});

test('held-key repeats neither advance repeated letters nor create extra errors',t => {
  const {input,control,reports} = fixture(t,'letter');
  for (const key of 'let') input.key(key);
  input.key('t',{repeat:true});
  assert.equal(input.value,'let');
  input.key('x',{repeat:true});
  assert.equal(control.state().mistakes,0);
  for (const key of 'ter') input.key(key);
  assert.equal(reports.casts.length,1);
});

test('paste, drop and cut are blocked without creating key mistakes',t => {
  const {input,control} = fixture(t);
  input.key('m');
  for (const type of ['paste','drop','cut']) assert.equal(input.fire(type).defaultPrevented,true);
  for (const inputType of ['insertFromPaste','insertFromDrop','deleteByCut','historyUndo','deleteContentBackward']) {
    assert.equal(input.fire('beforeinput',{inputType,data:'agic'}).defaultPrevented,true);
  }
  assert.equal(input.value,'m');
  assert.equal(control.state().mistakes,0);
});

test('virtual keyboard beforeinput accepts correct text and rejects the wrong next letter',t => {
  const {input,control,reports} = fixture(t,'ice');
  input.fire('beforeinput',{inputType:'insertText',data:'i'});
  input.fire('beforeinput',{inputType:'insertText',data:'x'});
  assert.equal(input.value,'i');
  input.fire('beforeinput',{inputType:'insertText',data:'c'});
  input.fire('beforeinput',{inputType:'insertText',data:'e'});
  assert.equal(reports.casts.length,1);
  assert.equal(control.state().mistakes,1);
});

test('non-cancelable native input is restored and processed once',t => {
  const {input,control,reports} = fixture(t,'ice');
  const type = key => {
    input.fire('beforeinput',{inputType:'insertText',data:key,cancelable:false});
    input.value += key;
    input.fire('input',{inputType:'insertText',data:key,cancelable:false});
  };
  type('i');
  type('x');
  assert.equal(input.value,'i');
  type('c');
  type('e');
  assert.equal(reports.casts.length,1);
  assert.equal(control.state().mistakes,1);
  assert.equal(reports.casts[0].acceptedKeys,3);
});

test('native deletion or replacement cannot change the accepted prefix',t => {
  const {input,control} = fixture(t);
  for (const key of 'mag') input.key(key);
  input.value = 'ma';
  input.fire('input',{inputType:'deleteContentBackward',data:null,cancelable:false});
  assert.equal(input.value,'mag');
  input.value = 'magic';
  input.fire('input',{inputType:'insertReplacementText',data:'magic',cancelable:false});
  assert.equal(input.value,'mag');
  assert.equal(control.state().mistakes,0);
});

test('selection replacement is handled as the next letter, not an edit to the prefix',t => {
  const {input} = fixture(t);
  for (const key of 'mag') input.key(key);
  input.setSelectionRange(0,3);
  input.key('i');
  assert.equal(input.value,'magi');
  assert.equal(input.selectionStart,4);
});

test('countdown and disabled input do not accept letters or record mistakes',t => {
  const f = fixture(t);
  f.setActive(false);
  f.input.key('m');
  f.input.key('x');
  f.input.fire('beforeinput',{inputType:'insertText',data:'m'});
  assert.equal(f.input.value,'');
  assert.equal(f.reports.progress.length,0);
  f.setActive(true);
  f.input.disabled = true;
  f.input.key('m');
  assert.equal(f.input.value,'');
  f.input.disabled = false;
  f.input.key('m');
  assert.equal(f.input.value,'m');
});

test('reset starts a new word cleanly and can restore a server prefix with mistakes',t => {
  const f = fixture(t);
  f.input.key('x');
  f.input.key('m');
  f.setWord('ice');
  f.control.reset();
  assert.equal(f.input.value,'');
  assert.equal(f.input.classList.contains('key-error'),false);
  assert.equal(f.control.state().mistakes,0);
  f.control.reset({typed:'i',mistakes:2});
  assert.equal(f.input.value,'i');
  for (const key of 'ce') f.input.key(key);
  assert.equal(f.reports.casts[0].mistakes,2);
});

test('a completion callback may reset for a new word without carrying excess insertion text',t => {
  let f;
  f = fixture(t,'ice',{onComplete() { f.setWord('magic'); f.control.reset(); }});
  f.input.fire('beforeinput',{inputType:'insertText',data:'icemagic'});
  assert.equal(f.reports.casts.length,1);
  assert.equal(f.input.value,'');
  assert.equal(f.control.state().mistakes,0);
});

test('a timer ending the round during progress prevents a late automatic cast',t => {
  let f;
  f = fixture(t,'ice',{onProgress(report) { if (report.complete) f.setActive(false); }});
  for (const key of 'ice') f.input.key(key);
  assert.equal(f.reports.casts.length,0);
});

test('composition commits once and its subsequent native input is not counted again',t => {
  const f = fixture(t,'magic');
  f.input.fire('compositionstart');
  f.input.fire('beforeinput',{inputType:'insertCompositionText',data:'ma',isComposing:true});
  f.input.value = 'ma';
  f.input.fire('input',{inputType:'insertCompositionText',data:'ma',isComposing:true});
  f.input.fire('compositionend',{data:'ma'});
  assert.equal(f.input.value,'ma');
  f.input.fire('beforeinput',{inputType:'insertText',data:'ma'});
  assert.equal(f.input.value,'ma');
  assert.equal(f.control.state().mistakes,0);
});

test('composition completion cannot leak its committed text into the next word',t => {
  let f;
  f = fixture(t,'magic',{onComplete() { f.setWord('mist'); f.control.reset(); }});
  f.input.fire('compositionstart');
  f.input.fire('compositionend',{data:'magic'});
  assert.equal(f.reports.casts.length,1);
  assert.equal(f.input.value,'');
  f.input.fire('beforeinput',{inputType:'insertText',data:'magic'});
  assert.equal(f.input.value,'');
  assert.equal(f.control.state().mistakes,0);
});

test('destroy removes input handlers and pending error state',t => {
  const f = fixture(t);
  f.input.key('x');
  f.control.destroy();
  assert.equal(f.input.classList.contains('key-error'),false);
  assert.equal([...f.input.listeners.values()].every(set => set.size === 0),true);
  f.input.key('m');
  assert.equal(f.input.value,'');
});
