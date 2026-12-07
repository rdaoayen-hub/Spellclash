'use strict';
// All sounds are generated locally with Web Audio. No external assets or network requests.
const SpellFX = (() => {
  let enabled = localStorage.getItem('spellclash-muted') !== '1';
  let audio = null;
  const getAudio = () => { try { audio ||= new (window.AudioContext || window.webkitAudioContext)(); return audio; } catch {return null;} };
  function note(freq, duration, waveform='sine', strength=.06, delay=0) {
    if(!enabled) return;
    const ctx=getAudio();if(!ctx)return;
    if(ctx.state==='suspended')ctx.resume().catch(()=>{});
    const osc=ctx.createOscillator(), gain=ctx.createGain(),t=ctx.currentTime+delay;
    osc.type=waveform;osc.frequency.setValueAtTime(freq,t);osc.frequency.exponentialRampToValueAtTime(freq*1.25,t+duration);
    gain.gain.setValueAtTime(.001,t);gain.gain.linearRampToValueAtTime(strength,t+.013);gain.gain.exponentialRampToValueAtTime(.001,t+duration);
    osc.connect(gain);gain.connect(ctx.destination);osc.start(t);osc.stop(t+duration+.025);
  }
  function play(kind){
    if(kind==='cast'){note(440,.16,'triangle',.05);note(660,.21,'sine',.055,.07);note(880,.3,'sine',.045,.13);}
    if(kind==='miss'){note(210,.22,'sawtooth',.025);note(140,.23,'triangle',.022,.08);}
    if(kind==='hit'){note(180,.13,'triangle',.04);note(330,.17,'sine',.028,.06);}
    if(kind==='victory'){[392,494,587,784].forEach((f,i)=>note(f,.28,'triangle',.06,i*.14));}
    if(kind==='defeat'){[392,329,261].forEach((f,i)=>note(f,.33,'sine',.04,i*.14));}
    if(kind==='start'){note(420,.11,'triangle',.045);note(630,.17,'triangle',.05,.1);}
    if(kind==='draw'){note(370,.2,'sine',.045);note(440,.2,'triangle',.045,.1);note(370,.28,'sine',.035,.25);}
  }
  function burst(kind='cast',label='') {
    const stage=document.getElementById('wordStage');const layer=document.getElementById('fxLayer');
    if(!stage||!layer||!document.getElementById('battle').classList.contains('active'))return;
    const colors=kind==='miss'?['#ff5c7a','#ff9d4d']:['#8b6bff','#c9b6ff','#ff9d4d','#5fd88f'];
    for(let i=0;i<16;i++){
      const point=document.createElement('span');point.className='spell-particle';point.style.setProperty('--px',(Math.random()*2-1)*220+'px');point.style.setProperty('--py',(Math.random()*2-1)*120+'px');point.style.background=colors[i%colors.length];layer.append(point);setTimeout(()=>point.remove(),800);
    }
    const damage=document.getElementById('impactNumber');damage.textContent=label;damage.classList.remove('pop');void damage.offsetWidth;damage.classList.add('pop');
    stage.classList.remove('shake');void stage.offsetWidth;stage.classList.add(kind==='miss'?'miss-shake':'shake');
    setTimeout(()=>stage.classList.remove('shake','miss-shake'),380);
  }
  function achievement(correct,longest,accuracy){
    if(correct>=15&&accuracy>=90)return '🏆 ARCANE PRODIGY — Lightning-fast and precise!';
    if(longest>=10)return '⚡ COMBO MASTER — Unstoppable spell streak!';
    if(accuracy>=95&&correct>=5)return '🎯 PRECISION CASTER — Almost flawless!';
    if(correct>=5)return '✨ RISING MAGE — Keep your spells flowing!';
    return '🔮 APPRENTICE MAGE — Every master starts somewhere!';
  }
  function openReview(){document.getElementById('reviewDialog').showModal();}
  const toggle=document.getElementById('audioToggle');
  function drawToggle(){toggle.textContent=enabled?'🔊 Sound on':'🔇 Sound off';toggle.setAttribute('aria-pressed',String(enabled));}
  toggle.addEventListener('click',()=>{enabled=!enabled;localStorage.setItem('spellclash-muted',enabled?'0':'1');drawToggle();if(enabled)play('start');});drawToggle();
  document.getElementById('howToButton').onclick=()=>document.getElementById('guideDialog').showModal();
  document.getElementById('closeGuide').onclick=()=>document.getElementById('guideDialog').close();
  document.getElementById('rateMatchButton').onclick=openReview;
  document.getElementById('closeReview').onclick=()=>document.getElementById('reviewDialog').close();
  document.getElementById('saveReview').onclick=()=>{
    const content=[`SpellClash Tester Feedback`,`Date: ${new Date().toLocaleString()}`,`Fun: ${document.getElementById('funRating').value}/5`,`Control clarity: ${document.getElementById('clarityRating').value}/5`,`Notes: ${document.getElementById('testerComment').value.trim()||'(none)'}`].join('\n');
    const blob=new Blob([content],{type:'text/plain'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='spellclash-feedback-'+new Date().toISOString().slice(0,10)+'.txt';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);document.getElementById('reviewDialog').close();
  };
  return {play,burst,achievement,openReview};
})();
