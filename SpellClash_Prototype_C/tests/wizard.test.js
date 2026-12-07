'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'../public');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const css=fs.readFileSync(path.join(root,'styles.css'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');

test('All three wizards have separate articulated heads, arms, robes, hats and staffs',()=>{
  assert.equal((html.match(/class="wizard-figure"/g)||[]).length,3);
  for(const part of ['robe','staff','head','hat','front-arm','back-arm']){
    assert.match(html,new RegExp('id="wizard-'+part+'-shape"'));
    assert.equal((html.match(new RegExp('class="wizard-'+part+'-part"','g'))||[]).length,3);
  }
  for(const id of ['playerWizard','opponentWizard','resultWizard'])assert.match(html,new RegExp('id="'+id+'"'));
});

test('Faces have expressive poses and blinking eyes on every wizard',()=>{
  for(const mood of ['idle','focus','cast','hit','happy','sad']){
    assert.equal((html.match(new RegExp('expression expression-'+mood+'"','g'))||[]).length,3);
  }
  assert.equal((html.match(/class="wizard-open-eyes"/g)||[]).length,3);
  assert.equal((html.match(/class="wizard-closed-eyes"/g)||[]).length,3);
  for(const animation of ['wizard-eye-open','wizard-eye-closed','wizard-glance','wizard-head-idle','wizard-aura-charge']){
    assert.ok(css.includes('@keyframes '+animation),'Missing '+animation);
  }
});

test('Wizard motion uses anticipation, separate arms, expressive reactions and real battle state',()=>{
  for(const animation of ['wizard-breathe','wizard-act-cast','wizard-act-hit','wizard-arm-throw','wizard-staff-throw','wizard-arm-flinch','wizard-head-hit','wizard-hat-hit-v3','wizard-victory-pose','wizard-sad-breathe']) {
    assert.ok(css.includes('@keyframes '+animation),'Missing '+animation);
  }
  assert.match(css,/\.wizard\.wizard-hit\s*\{\s*animation:wizard-act-hit/);
  assert.match(app,/wizardMotion\(source,'wizard-cast',780\)/);
  assert.match(app,/wizardMotion\(target,'wizard-hit',1150\)/);
  assert.match(app,/wizardSpell\('outgoing'\)/);
  assert.match(app,/wizardSpell\('incoming'\)/);
  assert.match(app,/wizard-charging.*local\.typed\.length/);
  assert.match(app,/wizard-proud.*combo>=3/);
  assert.match(app,/wizardProjectiles'\)\.replaceChildren\(\)/);
});

test('Reduced motion and no interference with existing gameplay',()=>{
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)\s*\{\s*\.wizard,\.wizard-figure/);
  assert.match(css,/\.wizard-emote,\.wizard-projectile\{display:none!important\}/);
  assert.match(css,/Minimal mistake cue: local screen shake and red flash only/);
  assert.match(app,/const battleTyping=SpellTyping.attach/);
  assert.match(app,/queueTyping\(report\)/);
});
