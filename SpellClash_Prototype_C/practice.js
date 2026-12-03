'use strict';
// Solo practice intentionally runs in the browser. No opponent or game server calls are needed.
(() => {
  const $ = id => document.getElementById(id);
  let WORDS = [];
  fetch('/words.json').then(r=>{if(!r.ok)throw Error('Word bank not found');return r.json()}).then(words=>{WORDS=words;}).catch(()=>{toast('Could not load the word bank. Refresh the page.');});
  const LIMIT_MS = 60_000;
  const COUNTDOWN_MS = 3_000;
  const GO_MS = 400;
  let session = null;
  let tick = null;
  const difficultyNames = ['novice','mystic','arcane'];
  function stopTimer() { if(tick !== null) clearInterval(tick); tick = null; }
  function countdownStyle(active) {
    $('practicePlayArea').classList.toggle('is-counting-down',active);
    $('practiceWord').classList.toggle('practice-countdown-number',active);
    $('practiceStart').disabled=active;
    $('practiceAgain').disabled=active;
    $('practiceDifficulty').disabled=active;
  }
  function pickWord() {
    if(!WORDS.length)return {name:'magic',tier:1};
    const selected = $('practiceDifficulty').value;
    const pool = selected === 'mixed' ? WORDS : WORDS.filter(w => String(w.tier) === selected);
    const recent=session?.recent||[];
    const choices = pool.filter(w=>!recent.includes(w.name));
    const word=(choices.length?choices:pool)[Math.floor(Math.random()*(choices.length?choices.length:pool.length))];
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
    session.running=false;session.phase='finished';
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
    const remaining=Math.max(0,LIMIT_MS-(performance.now()-session.started));
    $('practiceTime').textContent=Math.ceil(remaining/1000)+'s';
    if(remaining<=0)finish();
  }
  function beginRound(round) {
    // A cancelled or replaced countdown must never start a hidden round.
    if(session!==round || round.phase!=='countdown')return;
    stopTimer();
    countdownStyle(false);
    round.phase='playing';round.running=true;round.started=performance.now();
    round.word=pickWord();SpellFX.play('start');
    $('practiceInput').disabled=false;$('practiceInput').value='';
    $('practiceFeedback').textContent='Type the word and press Enter.';
    $('practiceFeedback').className='feedback';$('practiceStart').textContent='Restart Practice';
    $('practiceTime').textContent='60s';stats();drawWord();$('practiceInput').focus();
    tick=setInterval(()=>{if(session===round)updateClock();},100);
  }
  function updateCountdown(round) {
    if(session!==round || round.phase!=='countdown')return;
    const remaining=round.countdownEnds-performance.now();
    if(remaining<=-GO_MS){beginRound(round);return;}
    const label=remaining>0?String(Math.min(3,Math.ceil(remaining/1000))):'GO!';
    // Change the live region only on a new number, not every timer tick.
    if($('practiceWord').textContent!==label){
      $('practiceWord').textContent=label;
      if(label==='GO!')$('practiceFeedback').textContent='Get ready to type!';
    }
  }
  function start() {
    if(!$('practice').classList.contains('active') || session?.phase==='countdown')return;
    stopTimer();
    const round=session={phase:'countdown',running:false,countdownEnds:performance.now()+COUNTDOWN_MS,started:null,score:0,combo:0,longest:0,correct:0,wrong:0,letters:0,recent:[]};
    $('practiceSummary').hidden=true;$('practicePlayArea').hidden=false;
    $('practiceInput').disabled=true;$('practiceInput').value='';
    $('practiceTier').textContent='GET READY · SOLO PRACTICE';
    $('practiceFeedback').textContent='Your 60-second round starts after GO!';
    $('practiceFeedback').className='feedback';$('practiceStart').textContent='Get ready…';
    $('practiceTime').textContent='60s';stats();countdownStyle(true);
    updateCountdown(round);
    tick=setInterval(()=>updateCountdown(round),50);
  }
  function resetPractice() {
    stopTimer();if(session){session.running=false;session.phase='cancelled';}
    session=null;$('practiceInput').disabled=true;
    $('practicePlayArea').hidden=false;$('practiceSummary').hidden=true;
    countdownStyle(false);
    $('practiceInput').value='';$('practiceStart').textContent='Start Practice';
    $('practiceTier').textContent='SOLO PRACTICE';$('practiceWord').textContent='Press Start';
    $('practiceFeedback').textContent='Choose a difficulty and press Start.';
    $('practiceFeedback').className='feedback';
    $('practiceTime').textContent='60s';$('practiceScore').textContent='0';$('practiceCombo').textContent='×0';
  }
  function leave() {
    resetPractice();
    // Return without affecting an online match or live stream.
    display('menu');
  }
  $('ratePracticeButton').addEventListener('click',()=>SpellFX.openReview());
  $('practiceButton').addEventListener('click',()=>{
    if(current && current.status!=='menu') { toast('Leave the multiplayer match before practicing.');return; }
    resetPractice();display('practice');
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
  // Menu snapshots must not interrupt practice; stop local timers if a live match takes over.
  const nativeUpdate=update;
  update=function(state){
    if(document.getElementById('practice').classList.contains('active')){
      if(state.status==='menu'){current=state;return;}
      resetPractice();
    }
    nativeUpdate(state);
  };
})();
