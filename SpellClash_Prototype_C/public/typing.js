'use strict';

// Shared controls for online duels and practice. The accepted text is always a
// correct prefix; a rejected key still belongs to this word's mistake count.
const SpellTyping = (() => {
  const cues = new WeakMap();
  function signalError(input) {
    const cue = cues.get(input) || {timer:null, announced:-Infinity};
    const time = performance.now();
    const announce = time - cue.announced >= 700;
    if (announce) cue.announced = time;
    clearTimeout(cue.timer);
    input.classList.add('key-error');
    input.setAttribute('aria-invalid','true');
    // Repeated mistakes extend one glow instead of restarting a flashing effect.
    cue.timer = setTimeout(() => {
      input.classList.remove('key-error');
      input.removeAttribute('aria-invalid');
    },500);
    cues.set(input,cue);
    return announce;
  }
  function clearError(input) {
    const cue = cues.get(input);
    if (cue) clearTimeout(cue.timer);
    input.classList.remove('key-error');
    input.removeAttribute('aria-invalid');
  }
  function attach(input, options) {
    let typed = '', mistakes = 0, complete = false, composing = false;
    let compositionCommit = null, compositionTimer = null;
    let generation = 0;
    const listeners = [];
    const word = () => String(options.getWord() || '').toLowerCase();
    const active = () => !input.disabled && options.isActive() && !!word();
    const state = () => ({typed, mistakes, acceptedKeys:typed.length, complete});
    function restore() {
      input.value = typed;
      try { input.setSelectionRange(typed.length,typed.length); } catch {}
    }
    function reset(value = {}) {
      generation++;
      const proposed = String(value.typed || '').toLowerCase();
      typed = word().startsWith(proposed) ? proposed : '';
      mistakes = Number.isSafeInteger(value.mistakes) ? Math.max(0,value.mistakes) : 0;
      complete = !!word() && typed === word();
      composing = false;
      compositionCommit = null;
      clearTimeout(compositionTimer);
      clearError(input);
      restore();
    }
    function accept(text) {
      if (!active() || complete) { restore(); return; }
      for (const raw of String(text || '')) {
        if (!active() || complete) break;
        const expected = word()[typed.length];
        const key = raw.toLowerCase();
        const before = generation;
        if (key === expected) {
          typed += key;
          complete = typed === word();
          restore();
          options.onProgress?.(state());
          if (generation !== before) break;
          if (complete) {
            if (active()) options.onComplete?.(state());
            // Never carry the rest of a composed insertion into the next word.
            break;
          }
        } else {
          mistakes++;
          restore();
          options.onError?.({...state(),expected,announce:signalError(input)});
          if (generation !== before) break;
          options.onProgress?.(state());
          if (generation !== before) break;
        }
      }
    }
    function on(type, callback) {
      input.addEventListener(type,callback);
      listeners.push([type,callback]);
    }
    on('keydown',event => {
      if (event.key === 'Backspace' || event.key === 'Delete' || event.key === 'Enter') {
        event.preventDefault();
        restore();
        return;
      }
      if (event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.isComposing || composing || event.key === 'Process' || event.key === 'Dead') return;
      if (event.key?.length === 1) {
        event.preventDefault();
        // A held key must not fill repeated letters or repeatedly count errors.
        if (!event.repeat) accept(event.key);
      }
    });
    on('beforeinput',event => {
      if (composing || event.isComposing) return;
      if (!event.cancelable) return; // The input fallback restores the prefix.
      event.preventDefault();
      if (event.inputType === 'insertText' && event.data && event.data !== compositionCommit) {
        accept(event.data);
      } else {
        restore();
      }
    });
    on('input',event => {
      if (composing || event.isComposing) return;
      const nativeValue = input.value;
      restore();
      if (nativeValue === typed || !active() || complete) return;
      if (event.inputType && event.inputType !== 'insertText') return;
      const text = event.data ?? (nativeValue.startsWith(typed) ? nativeValue.slice(typed.length) : '');
      if (text && text !== compositionCommit) accept(text);
    });
    on('compositionstart',() => { composing = true; });
    on('compositionend',event => {
      composing = false;
      restore();
      const committed = event.data || '';
      accept(committed);
      // onComplete may reset the controller for another word. The browser can
      // still emit its final input event for this same composition afterward.
      compositionCommit = committed;
      clearTimeout(compositionTimer);
      compositionTimer = setTimeout(() => { compositionCommit = null; },0);
    });
    for (const type of ['paste','drop','cut']) on(type,event => {
      event.preventDefault();
      restore();
    });
    return {
      reset,
      state,
      destroy() {
        for (const [type,callback] of listeners) input.removeEventListener(type,callback);
        clearTimeout(compositionTimer);
        clearError(input);
      }
    };
  }
  return {attach,signalError};
})();

if (typeof module !== 'undefined' && module.exports) module.exports = SpellTyping;
