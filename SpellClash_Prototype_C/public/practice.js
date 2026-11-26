'use strict';
// Solo practice intentionally runs in the browser. No opponent or game server calls are needed.
(() => {
  const $ = id => document.getElementById(id);
  let WORDS = [];
  fetch('/words.json').then(r=>{if(!r.ok)throw Error('Word bank not found');return r.json()}).then(words=>{WORDS=words;}).catch(()=>{toast('Could not load the word bank. Refresh the page.');});
  const LIMIT_MS = 60_000;
  let session = null;
  let tick = null;
  let lastWord = '';
  const difficultyNames = ['novice','mystic','arcane'];
  function stopTimer() { if(tick !== null) clearInterval(tick); tick = null; }
  function pickWord() {
    if(!WORDS.length)return {name:'magic',tier:1};
    const selected = $('practiceDifficulty').value;
    const pool = selected === 'mixed' ? WORDS : WORDS.filter(w => String(w.tier) === selected);
    const recent=session?.recent||[];
    const choices = pool.filter(w=>!recent.includes(w.name));
    const word=(choices.length?choices:pool)[Math.floor(Math.random()*(choices.length?choices.length:pool.length))];
    lastWord=word.name;
    if(session)session.recent=[...(session.recent||[]).slice(-7),word.name];
    return word;
  }
  function drawWord() {
    if(!session) return;
    $('practiceTier').textContent=`tier ${session.word.tier} · ${difficultyNames[session.word.tier-1]}`;
    const typed=$('practiceInput').value.trim().toLowerCase();
    const full=session.word.name;
    let prefix=0;
    while(prefix<typed.length && prefix<full.length && typed[prefix]===full[prefix])prefix++;
    const target=$('practiceWord');target.replaceChildren();
    for(const [cls,value] of [['done',full.slice(0,prefix)],['next',full.slice(prefix,prefix+1)],['rest',full.slice(prefix+1)]]){
      const span=document.createElement('span');span.className=cls;span.textContent=value;target.append(span);
    }
    if(typed && prefix<typed.length){ $('practiceFeedback').textContent='Check the spelling before Enter.'; $('practiceFeedback').className='feedback bad'; }
  }
  function stats() {
    $('practiceScore').textContent=String(session.score);
    $('practiceCombo').textContent='×'+session.combo;
  }
  function finish() {
    if(!session || !session.running)return;
    session.running=false;
    stopTimer();$('practiceInput').disabled=true;
    $('practicePlayArea').hidden=true;$('practiceSummary').hidden=false;
    const total=session.correct+session.wrong;
    $('practiceAccuracy').textContent=(total?Math.round(session.correct/total*100):0)+'%';
    $('practiceWpm').textContent=String(Math.round((session.letters/5)/(LIMIT_MS/60_000)));
    $('practiceLongest').textContent='×'+session.longest;
    $('practiceTotal').textContent=`${session.correct} correct words · ${session.wrong} mistakes · ${session.score} points`;
    const accuracy=total?Math.round(session.correct/total*100):0;
    $('practiceAchievement').textContent=SpellFX.achievement(session.correct,session.longest,accuracy);
    const key='spellclash-practice-best';const best=Number(localStorage.getItem(key)||0);
    if(session.score>best){localStorage.setItem(key,String(session.score));$('practiceBest').textContent='🏅 NEW PERSONAL BEST! '+session.score+' points';SpellFX.play('victory');}
    else {$('practiceBest').textContent='Personal best: '+best+' points';SpellFX.play('start');}
    $('ratePracticeButton').hidden=false;
    $('practiceTime').textContent='0s';
  }
  function updateClock() {
    if(!session || !session.running)return;
    const remaining=Math.max(0,LIMIT_MS-(Date.now()-session.started));
    $('practiceTime').textContent=Math.ceil(remaining/1000)+'s';
    if(remaining<=0)finish();
  }
  function start() {
    stopTimer();
    session={running:true,started:Date.now(),score:0,combo:0,longest:0,correct:0,wrong:0,letters:0,recent:[]};session.word=pickWord();SpellFX.play('start');
    $('practiceSummary').hidden=true;$('practicePlayArea').hidden=false;
    $('practiceInput').disabled=false;$('practiceInput').value='';
    $('practiceFeedback').textContent='Type the word and press Enter.';
    $('practiceFeedback').className='feedback';$('practiceStart').textContent='Restart Practice';
    $('practiceTime').textContent='60s';stats();drawWord();$('practiceInput').focus();
    tick=setInterval(updateClock,200);
  }
  function leave() {
    stopTimer();if(session)session.running=false;
    session=null;$('practiceInput').disabled=true;
    $('practicePlayArea').hidden=false;$('practiceSummary').hidden=true;
    $('practiceInput').value='';$('practiceStart').textContent='Start Practice';
    // Return without affecting an online match or live stream.
    display('menu');
  }
  $('ratePracticeButton').addEventListener('click',()=>SpellFX.openReview());
  $('practiceButton').addEventListener('click',()=>{
    if(current && current.status!=='menu') { toast('Leave the multiplayer match before practicing.');return; }
    display('practice');$('practiceTime').textContent='60s';$('practiceScore').textContent='0';$('practiceCombo').textContent='×0';
  });
  $('practiceStart').addEventListener('click',start);
  $('practiceAgain').addEventListener('click',start);
  $('practiceExit').addEventListener('click',leave);
  $('practiceSummaryExit').addEventListener('click',leave);
  $('practiceInput').addEventListener('input',()=>{if(session?.running)drawWord();});
  $('practiceInput').addEventListener('keydown',e=>{
    if(e.key!=='Enter'||!session?.running)return;
    e.preventDefault();updateClock();if(!session?.running)return;
    const answer=$('practiceInput').value.trim().toLowerCase();
    if(!answer)return;
    if(answer===session.word.name){
      session.correct++;session.combo++;session.longest=Math.max(session.combo,session.longest);
      session.letters+=answer.length;session.score+=session.word.tier*10+Math.min(session.combo-1,6)*2;
      SpellFX.play('cast');if([3,5,10,15].includes(session.combo))toast('⚡ '+session.combo+' COMBO!');
      $('practiceFeedback').textContent='Correct! Spell cast!';$('practiceFeedback').className='feedback good';
    } else {
      session.wrong++;session.combo=0;SpellFX.play('miss');
      $('practiceFeedback').textContent='Miss! Combo reset.';$('practiceFeedback').className='feedback bad';
    }
    session.word=pickWord();$('practiceInput').value='';stats();drawWord();
  });
  // A reconnect or active match must not accidentally replace the practice screen.
  const nativeUpdate=update;
  update=function(state){
    if(document.getElementById('practice').classList.contains('active') && state.status==='menu'){
      current=state;return;
    }
    nativeUpdate(state);
  };
})();
