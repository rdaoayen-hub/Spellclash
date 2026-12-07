'use strict';
const test=require('node:test');
const assert=require('node:assert/strict');
const fs=require('node:fs');
const path=require('node:path');
const root=path.join(__dirname,'../public');
const html=fs.readFileSync(path.join(root,'index.html'),'utf8');
const css=fs.readFileSync(path.join(root,'styles.css'),'utf8');
const app=fs.readFileSync(path.join(root,'app.js'),'utf8');

test('Each wizard uses individually animated robe, staff, head and hat',()=>{
  assert.equal((html.match(/class="wizard-figure"/g)||[]).length,3);
  for(const part of ['robe','staff','head','hat']) {
    assert.match(html,new RegExp('id="wizard-'+part+'-shape"'));
    assert.equal((html.match(new RegExp('class="wizard-'+part+'-part"','g'))||[]).length,3);
  }
  assert.match(html,/id="playerWizard"/);
  assert.match(html,/id="opponentWizard"/);
  assert.match(html,/id="resultWizard"/);
});

test('Idle float, casting wind-up, staff swing and delayed hit reaction are defined',()=>{
  for(const name of ['wizard-idle','wizard-robe-idle','wizard-staff-idle','wizard-hat-idle','wizard-cast-fluid','wizard-staff-cast','wizard-hit-fluid']) {
    assert.ok(css.includes('@keyframes '+name),'Missing keyframes: '+name);
  }
  assert.match(css,/\.wizard\.wizard-hit\s*\{[^}]*\.40s both;/);
  assert.match(app,/wizardMotion\(source,'wizard-cast',640\)/);
  assert.match(app,/wizardMotion\(target,'wizard-hit',960\)/);
  assert.match(app,/wizardSpell\('outgoing'\)/);
  assert.match(app,/wizardSpell\('incoming'\)/);
});

test('Reduced motion disables wizard loops and duel projectiles',()=>{
  assert.match(css,/@media\(prefers-reduced-motion:reduce\)\s*\{\s*\.wizard-figure/);
  assert.match(css,/\.wizard-projectile\s*\{\s*display:none!important;/);
});
