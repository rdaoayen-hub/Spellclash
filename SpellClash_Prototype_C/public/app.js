'use strict';
const $ = id => document.getElementById(id);
let current = null, stream = null, pending = false, finishedMatch = null, countdownTimer = null;
let activeWordId = null, typingEpoch = 0, pendingTyping = null;
let typingInFlight = false, typingRetry = null, typingLocked = false;
let matchmakingInterval = null, matchmakingSession = null;
let matchClockInterval = null, matchClockSession = null;
const storageKey = 'spellclash-prototype-id';
const display = screen => {for(const section of document.querySelectorAll('.screen')) section.classList.toggle('active',section.id===screen);};
function toast(message) { const el=$('toast'); el.textContent=message;el.classList.add('visible');setTimeout(()=>el.classList.remove('visible'),3500); }
function feedback(message,tone='') {const el=$('battleFeedback');el.textContent=message;el.className='feedback '+tone;}
function name(){return ($('playerName').value||'Player').trim().slice(0,18)||'Player';}
async function api(endpoint, data={}) {
  const response=await fetch('/api/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:current?.id,...data})});
  const result=await response.json();
  if(!response.ok) {
    const error=new Error(result.error||'Request failed');
    error.status=response.status;error.result=result;throw error;
  }
  return result;
}
function setConnected(status) {$('connection').textContent=status?'● Connected':'● Reconnecting…';$('connection').classList.toggle('offline',!status);}
function useStream(id) {
  if(stream)stream.close();
  stream=new EventSource('/api/events?id='+encodeURIComponent(id));
  stream.onopen=()=>setConnected(true);
  stream.onerror=()=>setConnected(false);
  stream.onmessage=event=>{try{update(JSON.parse(event.data));}catch(e){console.warn(e);}};
}

/* Wizard animations are visual-only. Server HP/stats remain the source of truth. */
function wizardMotion(id, className, duration=620) {
  const el=$(id);if(!el)return;
  for(const pose of ['wizard-cast','wizard-hit','wizard-victory'])el.classList.remove(pose);
  void el.offsetWidth;el.classList.add(className);
  clearTimeout(el._motionTimer);
  el._motionTimer=setTimeout(()=>el.classList.remove(className),duration);
}
function wizardSpell(direction) {
  if(!$('battle').classList.contains('active'))return;
  const source=direction==='outgoing'?'playerWizard':'opponentWizard';
  const target=direction==='outgoing'?'opponentWizard':'playerWizard';
  // Casting has a short wind-up. Recoil starts as the projectile arrives.
  wizardMotion(source,'wizard-cast',780);
  wizardMotion(target,'wizard-hit',1150);
  const projectile=document.createElement('span');
  projectile.className='wizard-projectile '+(direction==='outgoing'?'outgoing':'incoming');
  projectile.addEventListener('animationend',()=>projectile.remove(),{once:true});
  $('wizardProjectiles').append(projectile);
  setTimeout(()=>projectile.remove(),900);
}

function stopMatchmakingClock() {
  if(matchmakingInterval!==null)clearInterval(matchmakingInterval);
  matchmakingInterval=null;matchmakingSession=null;
}
function startMatchmakingClock(state) {
  // Server time is authoritative; performance.now() keeps the display steady
  // even if the computer clock is inaccurate or the browser is refreshed.
  const started=Number(state.waitingSince);
  const serverTime=Number(state.serverNow);
  if(!Number.isFinite(started)||started<=0||!Number.isFinite(serverTime)||serverTime<started) {
    stopMatchmakingClock();
    $('matchmakingTime').textContent='00:00';
    return;
  }
  const session=[state.id,state.mode,state.roomCode||'',started].join(':');
  if(matchmakingSession===session&&matchmakingInterval!==null)return;
  stopMatchmakingClock();
  matchmakingSession=session;
  const elapsedAtReceipt=serverTime-started;
  const receivedAt=performance.now();
  const tick=()=>{
    const seconds=Math.max(0,Math.floor((elapsedAtReceipt+performance.now()-receivedAt)/1000));
    const minutes=String(Math.floor(seconds/60)).padStart(2,'0');
    const remainder=String(seconds%60).padStart(2,'0');
    $('matchmakingTime').textContent=minutes+':'+remainder;
  };
  tick();
  matchmakingInterval=setInterval(tick,250);
}
function stopMatchClock() {
  if(matchClockInterval!==null)clearInterval(matchClockInterval);
  matchClockInterval=null;matchClockSession=null;
  $('battleClock').classList.remove('is-urgent');
}
function startMatchClock(state) {
  const deadline=Number(state.endsAt),serverTime=Number(state.serverNow);
  if(!Number.isFinite(deadline)||deadline<=0||!Number.isFinite(serverTime)||serverTime<=0){
    stopMatchClock();$('matchTime').textContent='03:00';return;
  }
  const session=[state.matchId,deadline].join(':');
  if(matchClockSession===session&&matchClockInterval!==null)return;
  stopMatchClock();
  matchClockSession=session;
  const remainingAtReceipt=Math.max(0,deadline-serverTime);
  const receivedAt=performance.now();
  const tick=()=>{
    const remaining=Math.max(0,remainingAtReceipt-(performance.now()-receivedAt));
    const seconds=Math.ceil(remaining/1000);
    $('matchTime').textContent=String(Math.floor(seconds/60)).padStart(2,'0')+':'+String(seconds%60).padStart(2,'0');
    $('battleClock').classList.toggle('is-urgent',seconds<=30);
  };
  tick();
  matchClockInterval=setInterval(tick,200);
}

/* One-shot, purely visual finale; results and rematch controls remain interactive. */
let endingTimer=null;
function clearEndingEffect(){
  clearTimeout(endingTimer);endingTimer=null;
  const effect=$('endingEffect');
  for(const theme of ['ending-win','ending-loss','ending-draw','is-playing'])effect.classList.remove(theme);
  $('endingParticles').replaceChildren();
}
function showEndingEffect(state,won,draw){
  clearEndingEffect();
  const theme=draw?'draw':won?'win':'loss';
  const effect=$('endingEffect');
  effect.classList.add('ending-'+theme);
  $('endingCause').textContent=state.finishReason==='time'?"TIME'S UP"
    :state.finishReason==='hp'?'FINAL BLOW'
    :state.finishReason==='disconnect'?'OPPONENT DISCONNECTED':'DUEL COMPLETE';
  $('endingVerdict').textContent=draw?'DRAW':won?'VICTORY':'DEFEAT';
  const burst=$('endingParticles');
  for(let i=0;i<26;i++){
    const particle=document.createElement('span');
    particle.className='ending-particle';
    const degrees=Math.round(i*137.5);
    const distance=100+(i*43)%125;
    const delay=((i*7)%13)/100;
    particle.style.cssText='--angle:'+degrees+'deg;--distance:'+distance+'px;--delay:'+delay+'s';
    burst.append(particle);
  }
  // Restart the animation without delaying the actual result screen.
  void effect.offsetWidth;
  effect.classList.add('is-playing');
  endingTimer=setTimeout(()=>{
    effect.classList.remove('is-playing');
    burst.replaceChildren();
    endingTimer=null;
  },1950);
}

function update(state) {
  // A POST response and a streamed snapshot can arrive in either order.
  if(state.matchId && state.matchId===current?.matchId && state.revision<current.revision)return;
  const previous=current;current=state;
  if(state.status!=='waiting')stopMatchmakingClock();
  if(state.status!=='finished')clearEndingEffect();
  if(state.status!=='playing')stopMatchClock();
  if(state.status!=='playing')stopBattleTyping();
  if(state.status==='menu') {clearInterval(countdownTimer);display('menu');if(previous?.status==='playing'||previous?.status==='waiting'||previous?.status==='countdown')toast('Returned to the main menu.');return;}
  if(state.status==='waiting') {
    display('room');
    $('roomCodePanel').hidden=state.mode!=='private';
    $('activeCode').textContent=state.roomCode||'------';
    $('matchmakingHeading').textContent=state.mode==='private'?'Waiting for a friend':'Finding an opponent';
    $('matchmakingStatus').textContent=state.mode==='private'?'Waiting for someone to enter your room code…':'Searching for an opponent…';
    startMatchmakingClock(state);
    return;
  }
  if(state.status==='countdown') {
    display('countdown');
    $('versusNames').textContent=state.name+'   ⚔   '+(state.opponent?.name||'Opponent');
    clearInterval(countdownTimer);
    // Use server-provided time, not the local device clock. performance.now() is
    // monotonic, so incorrectly configured device dates cannot skew the countdown.
    const remainingAtReceipt = Math.max(0,(state.startsAt||0)-(state.serverNow||0));
    const receivedAt = performance.now();
    const tick=()=>{
      const remaining = Math.max(0, remainingAtReceipt-(performance.now()-receivedAt));
      $('countdownNumber').textContent=String(Math.min(3,Math.max(1,Math.ceil(remaining/1000))));
    };
    tick();countdownTimer=setInterval(tick,100);
    return;
  }
  if(state.status==='playing') {
    clearInterval(countdownTimer);countdownTimer=null;
    startMatchClock(state);
    if(previous?.status==='countdown'){SpellFX.play('start');toast('⚔ Duel begins! Cast your spells!');}
    if(previous?.status==='playing' && previous.opponent?.hp > state.opponent?.hp) {
      const amount=previous.opponent.hp-state.opponent.hp;
      SpellFX.burst('cast','-'+amount+' HP'); SpellFX.play('hit'); wizardSpell('outgoing');
    }
    if(previous?.status==='playing' && state.stats.correct>previous.stats.correct)SpellFX.play('cast');
    if(previous?.status==='playing' && previous.hp>state.hp){
      wizardSpell('incoming');
      $('myHp').parentElement.classList.remove('hit-flash');void $('myHp').offsetWidth;$('myHp').parentElement.classList.add('hit-flash');
    }
    if(previous?.status==='playing'&&state.combo>previous.combo&&[3,5,10,15].includes(state.combo)){
      const banner=$('streakBanner');banner.textContent=state.combo>=10?'🔥 '+state.combo+' SPELL STREAK!':'⚡ '+state.combo+' COMBO!';
      banner.classList.remove('show');void banner.offsetWidth;banner.classList.add('show');
    }
    display('battle');
    $('youName').textContent=state.name;$('enemyName').textContent=state.opponent?.name||'Opponent';
    renderHealth('myHp','myHpText','myHpMeter','playerHealth','myHpStatus',state.hp,'Your health');
    renderHealth('enemyHp','enemyHpText','enemyHpMeter','opponentHealth','enemyHpStatus',state.opponent?.hp??100,"Opponent's health");
    const word=state.word?.name||'';
    const tier=state.word?.tier||1;
    $('tierTag').textContent='tier '+tier+' · '+(['novice','mystic','arcane'][tier-1]||'arcane');
    syncBattleTyping(state);
    drawBattleTyping();
    if(document.activeElement!==$('wordInput'))$('wordInput').focus({preventScroll:true});
    finishedMatch=null;
    return;
  }
  if(state.status==='finished') {
    clearInterval(countdownTimer);countdownTimer=null;
    display('results');
    const draw=state.winner===null;
    const won=state.winner===state.id;
    $('resultWizard').classList.toggle('wizard-opponent',!won&&!draw);
    $('resultWizard').classList.toggle('wizard-player',won||draw);
    $('resultWizard').classList.toggle('result-loser',!won&&!draw);
    $('resultWizard').classList.toggle('result-draw',draw);
    for(const theme of ['result-win','result-loss','result-tie'])$('results').classList.remove(theme);
    $('results').classList.add(draw?'result-tie':won?'result-win':'result-loss');
    if(finishedMatch!==state.matchId && won)wizardMotion('resultWizard','wizard-victory',1300);
    $('resultTitle').textContent=draw?'Draw!':won?'Victory!':'Defeat';
    $('resultTitle').style.color=draw?'var(--arcane2)':won?'var(--hp)':'var(--low)';
    const s=state.stats;
    $('accuracy').textContent=keyAccuracy(s)+'%';
    $('longest').textContent='×'+s.longest;
    const minutes=Math.max(1/60,((state.finished||Date.now())-(s.started||Date.now()))/60000);
    $('wpm').textContent=Math.round((s.letters/5)/minutes);
    $('resultNote').textContent=state.finishReason==='time'
      ?'Time is up! You: '+state.hp+' HP · Opponent: '+(state.opponent?.hp??0)+' HP. '+(draw?'Equal health — draw.':'Higher health wins.')
      :'Opponent: '+(state.opponent?.name||'Player');
    const accuracy=keyAccuracy(s);
    $('resultAchievement').textContent=SpellFX.achievement(s.correct,s.longest,accuracy);
    $('rematchButton').disabled=state.rematchReady;
    $('rematchNote').textContent=state.rematchReady?'Waiting for your opponent to accept the rematch…':'Both players must choose Rematch to restart.';
    if(finishedMatch!==state.matchId){
      finishedMatch=state.matchId;
      showEndingEffect(state,won,draw);
      SpellFX.play(draw?'draw':won?'victory':'defeat');
    }
  }
}
function keyAccuracy(stats) {
  const accepted=stats.acceptedKeys||0,total=accepted+(stats.wrong||0);
  return total?Math.round(100*accepted/total):0;
}
function stopBattleTyping() {
  // Release visual poses between rounds; do not leave a charging wizard behind.
  for(const id of ['playerWizard','opponentWizard']){
    const wizard=$(id);
    clearTimeout(wizard._motionTimer);
    for(const pose of ['wizard-charging','wizard-proud','wizard-cast','wizard-hit'])wizard.classList.remove(pose);
  }
  $('wizardProjectiles').replaceChildren();
  if(activeWordId!==null)typingEpoch++;
  activeWordId=null;pendingTyping=null;typingLocked=false;
  clearTimeout(typingRetry);typingRetry=null;
  battleTyping.reset();$('wordInput').disabled=true;
}
function syncBattleTyping(state) {
  const remote=state.typing;
  if(!remote){$('wordInput').disabled=true;feedback('Refresh the page to load the updated typing controls.','bad');return;}
  if(activeWordId!==remote.wordId) {
    const preserveFeedback=activeWordId!==null && state.combo===0;
    typingEpoch++;activeWordId=remote.wordId;pendingTyping=null;typingLocked=false;
    clearTimeout(typingRetry);typingRetry=null;
    battleTyping.reset(remote,{preserveFeedback});
    feedback(remote.mistakes?'Keep typing. This spell has no combo bonus.':'Complete the word to cast automatically.');
  } else {
    const local=battleTyping.state();
    // Keep local input that is newer than the server acknowledgement.
    if(remote.typed.length>local.typed.length || remote.mistakes>local.mistakes) {
      battleTyping.reset({typed:remote.typed.length>local.typed.length?remote.typed:local.typed,mistakes:Math.max(remote.mistakes,local.mistakes)},{preserveFeedback:true});
    }
  }
  $('wordInput').disabled=typingLocked;
  // A refresh can restore a complete word waiting for the server cast cooldown.
  if(remote.typed===state.word.name && !typingLocked)queueTyping(battleTyping.state());
}
function drawBattleTyping() {
  if(current?.status!=='playing'||!current.typing)return;
  const local=battleTyping.state();
  const dirty=local.mistakes>0;
  const combo=dirty?0:current.combo;
  const bonus=dirty?0:Math.min(3,Math.floor(combo/3));
  $('comboNote').textContent='combo ×'+combo;
  $('damagePreview').textContent='+'+((current.word?.damage||0)+bonus)+' damage on cast'+(dirty?' · no combo bonus':bonus?' (includes +'+bonus+' combo)':'');
  $('correctCount').textContent=current.stats.correct;
  $('wrongCount').textContent=current.stats.wrong+Math.max(0,local.mistakes-current.typing.mistakes);
  highlightWord(current.word.name,local.typed);
  // Focus eyes and charge the staff as letters are typed; combo milestones
  // switch to a happy face whenever the wizard is not busy casting.
  $('playerWizard').classList.toggle('wizard-charging',local.typed.length>0 && local.typed.length<current.word.name.length);
  $('playerWizard').classList.toggle('wizard-proud',combo>=3);
  // The opponent's private word progress is never revealed to this client.
}
function queueTyping(report) {
  if(current?.status!=='playing'||!activeWordId||typingLocked)return;
  pendingTyping={epoch:typingEpoch,matchId:current.matchId,wordId:activeWordId,typed:report.typed,mistakes:report.mistakes};
  void flushTyping();
}
async function flushTyping() {
  if(typingLocked||typingInFlight||typingRetry||!pendingTyping)return;
  const report=pendingTyping;pendingTyping=null;typingInFlight=true;
  const stillCurrent=()=>report.epoch===typingEpoch&&report.matchId===current?.matchId&&report.wordId===activeWordId;
  try {
    const result=await api('typing',{matchId:report.matchId,wordId:report.wordId,typed:report.typed,mistakes:report.mistakes});
    if(stillCurrent())update(result);
  } catch(error) {
    if(stillCurrent()) {
      if(error.result?.matchId===report.matchId)update(error.result);
      if(stillCurrent() && (error.status===429 || !error.status || error.status>=500)) {
        // Cumulative reports can be retried without counting a key twice.
        pendingTyping ||= report;
        const delay=error.status===429?Math.max(20,Number(error.result?.retryAfterMs)||170):750;
        if(error.status!==429)feedback('Connection interrupted. Your typed letters are saved.','bad');
        typingRetry=setTimeout(()=>{typingRetry=null;void flushTyping();},delay);
      } else if(stillCurrent()) {
        typingLocked=true;$('wordInput').disabled=true;
        pendingTyping=null;clearTimeout(typingRetry);typingRetry=null;
        feedback(error.message+' Return to the menu or refresh to reconnect.','bad');
      }
    }
  } finally {
    typingInFlight=false;
    if(pendingTyping&&!typingRetry)void flushTyping();
  }
}
function renderHealth(barId,numberId,meterId,cardId,statusId,hp,label) {
  const value=Math.max(0,Math.min(100,Number(hp)||0));
  const low=value<=30;
  $(barId).style.width=value+'%';
  $(barId).classList.toggle('low',low);
  $(numberId).textContent=value+' / 100 HP';
  $(meterId).setAttribute('aria-valuenow',String(value));
  $(meterId).setAttribute('aria-valuetext',value+' out of 100 health points'+(low?' — low health':''));
  $(cardId).classList.toggle('low-health',low);
  $(statusId).textContent=low?'LOW HEALTH':label;
}
function highlightWord(word, typed) {
  const target=$('targetWord');target.replaceChildren();
  const typedCount=Math.min(typed.length,word.length);
  const isPrefix=word.startsWith(typed);
  let done=isPrefix?typedCount:Math.max(0,[...typed].findIndex((c,i)=>word[i]!==c));
  if(!isPrefix&&done===0&&typed.length>0)done=0;
  const a=document.createElement('span');a.className='done';a.textContent=word.slice(0,done);
  const b=document.createElement('span');b.className='next';b.textContent=word.slice(done,done+1);
  const c=document.createElement('span');c.className='rest';c.textContent=word.slice(done+1);
  target.append(a,b,c);
  target.classList.remove('typing-error');
}
async function perform(action,payload={}) {
  if(pending)return;
  pending=true;
  try {
    if(['quick','create-room','join-room'].includes(action))await api('session',{name:name()});
    const state=await api(action,payload);update(state);
  }catch(e){toast(e.message);}
  finally{pending=false;}
}
$('quickButton').onclick=()=>perform('quick');
$('createButton').onclick=()=>perform('create-room');
$('joinButton').onclick=()=>perform('join-room',{code:$('roomCode').value});
$('roomCode').addEventListener('keydown',e=>{if(e.key==='Enter')$('joinButton').click();});
$('copyButton').onclick=async()=>{try{await navigator.clipboard.writeText(current.roomCode);toast('Room code copied!');}catch{toast('Copy this code: '+current.roomCode);}};
$('cancelButton').onclick=()=>perform('leave');
$('leaveBattle').onclick=()=>{if(confirm('Leave this live match?'))perform('leave');};
$('menuButton').onclick=()=>perform('leave');
$('rematchButton').onclick=()=>perform('rematch');
const battleTyping=SpellTyping.attach($('wordInput'),{
  errorArea:$('wordStage'),errorNotice:$('battleKeyNotice'),comboIndicator:$('comboNote'),
  getWord:()=>current?.word?.name||'',
  isActive:()=>current?.status==='playing'&&!typingLocked&&$('battle').classList.contains('active'),
  onError:report=>{
    feedback(report.mistakes===1?'Wrong key! Combo broken. Keep typing.':'Wrong key — try again.','bad');
    if(report.announce)SpellFX.play('miss');
  },
  onProgress:report=>{drawBattleTyping();queueTyping(report);},
  onComplete:()=>feedback('Casting spell…')
});
(async function boot(){
  try {
    const stored=localStorage.getItem(storageKey);
    const state=await api('session',{id:stored,name:sessionStorage.getItem('spellclash-name')||'Player'});
    current=state;localStorage.setItem(storageKey,state.id);$('playerName').value=state.name;
    $('playerName').addEventListener('change',()=>sessionStorage.setItem('spellclash-name',name()));
    useStream(state.id);update(state);
  }catch(e){toast('Cannot reach the server. Run node server.js.');setConnected(false);}
})();
