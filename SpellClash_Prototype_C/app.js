'use strict';
const $ = id => document.getElementById(id);
let current = null, stream = null, pending = false, finishedMatch = null, lastCombo = 0, countdownTimer = null;
const storageKey = 'spellclash-prototype-id';
const display = screen => {for(const section of document.querySelectorAll('.screen')) section.classList.toggle('active',section.id===screen);};
function toast(message) { const el=$('toast'); el.textContent=message;el.classList.add('visible');setTimeout(()=>el.classList.remove('visible'),3500); }
function feedback(message,tone='') {const el=$('battleFeedback');el.textContent=message;el.className='feedback '+tone;}
function name(){return ($('playerName').value||'Player').trim().slice(0,18)||'Player';}
async function api(endpoint, data={}) {
  const response=await fetch('/api/'+endpoint,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({id:current?.id,...data})});
  const result=await response.json();
  if(!response.ok) throw new Error(result.error||'Request failed');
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
function update(state) {
  const previous=current;current=state;
  if(state.status==='menu') {clearInterval(countdownTimer);display('menu');if(previous?.status==='playing'||previous?.status==='waiting'||previous?.status==='countdown')toast('Returned to the main menu.');return;}
  if(state.status==='waiting') {
    display('room');$('roomCodePanel').hidden=state.mode!=='private';$('activeCode').textContent=state.roomCode||'------';return;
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
    if(previous?.status==='countdown'){SpellFX.play('start');toast('⚔ Duel begins! Cast your spells!');}
    if(previous?.status==='playing' && previous.opponent?.hp > state.opponent?.hp) {
      const amount=previous.opponent.hp-state.opponent.hp;
      SpellFX.burst('cast','-'+amount+' HP'); SpellFX.play('hit');
    }
    if(previous?.status==='playing' && previous.hp>state.hp){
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
    $('comboNote').textContent='combo ×'+state.combo;
    const word=state.word?.name||'';
    const tier=state.word?.tier||1;
    $('tierTag').textContent='tier '+tier+' · '+(['novice','mystic','arcane'][tier-1]||'arcane');
    const nextCombo=(state.combo||0)+1;
    const bonus=Math.min(3,Math.floor((nextCombo-1)/3));
    $('damagePreview').textContent='+'+((state.word?.damage||0)+bonus)+' damage on cast'+(bonus?' (includes +'+bonus+' combo)':'');
    $('correctCount').textContent=state.stats.correct;$('wrongCount').textContent=state.stats.wrong;
    if(previous?.status!=='playing'||previous?.word?.name!==word){$('wordInput').value='';feedback('Type the word and press Enter');}
    highlightWord(word,$('wordInput').value.toLowerCase());
    if(document.activeElement!==$('wordInput'))$('wordInput').focus({preventScroll:true});
    finishedMatch=null;
    return;
  }
  if(state.status==='finished') {
    clearInterval(countdownTimer);countdownTimer=null;
    display('results');
    const won=state.winner===state.id;
    $('resultTitle').textContent=won?'Victory!':'Defeat';
    $('resultTitle').style.color=won?'var(--hp)':'var(--low)';
    const s=state.stats;
    $('accuracy').textContent=(s.correct+s.wrong?Math.round(100*s.correct/(s.correct+s.wrong)):0)+'%';
    $('longest').textContent='×'+s.longest;
    const minutes=Math.max(1/60,((state.finished||Date.now())-(s.started||Date.now()))/60000);
    $('wpm').textContent=Math.round((s.letters/5)/minutes);
    $('resultNote').textContent='Opponent: '+(state.opponent?.name||'Player');
    const accuracy=s.correct+s.wrong?Math.round(100*s.correct/(s.correct+s.wrong)):0;
    $('resultAchievement').textContent=SpellFX.achievement(s.correct,s.longest,accuracy);
    $('rematchButton').disabled=state.rematchReady;
    $('rematchNote').textContent=state.rematchReady?'Waiting for your opponent to accept the rematch…':'Both players must choose Rematch to restart.';
    if(finishedMatch!==state.matchId){finishedMatch=state.matchId;SpellFX.play(won?'victory':'defeat');}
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
  if(typed&&!isPrefix){feedback('Check your spelling before pressing Enter','bad');target.classList.add('typing-error');}
  else target.classList.remove('typing-error');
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
$('wordInput').addEventListener('input',()=>{if(current?.status==='playing')highlightWord(current.word.name,$('wordInput').value.trim().toLowerCase());});
$('wordInput').addEventListener('keydown',async e=>{
  if(e.key!=='Enter'||pending||current?.status!=='playing')return;
  e.preventDefault();pending=true;const submitted=$('wordInput').value.trim();
  try {const result=await api('word',{word:submitted});
    if(result.correct) {feedback('Spell cast!','good');SpellFX.play('cast');$('wordInput').value='';}
    else {feedback('Miss! Combo reset. Try again.','bad');SpellFX.play('miss');SpellFX.burst('miss','MISS');$('wordInput').value='';}
    update(result);
  } catch(e){feedback(e.message,'bad');} finally{pending=false;}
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
