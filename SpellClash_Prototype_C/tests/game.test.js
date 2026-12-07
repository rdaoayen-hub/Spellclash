const {test,before,after,afterEach} = require('node:test');
const assert = require('node:assert/strict');
const {server,players,matches} = require('../server');
let base;
async function post(route,body={}) {
  const response=await fetch(base+'/api/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {code:response.status,body:await response.json()};
}
async function state(id) {const response=await fetch(base+'/api/state?id='+id);return response.json();}
const sleep = ms => new Promise(resolve=>setTimeout(resolve,ms));
function report(snapshot,typed=snapshot.word.name,mistakes=snapshot.typing.mistakes) {
  return {id:snapshot.id,matchId:snapshot.matchId,wordId:snapshot.typing.wordId,typed,mistakes};
}
async function pair({startImmediately=true}={}) {
  const alice=(await post('session',{name:'Alice'})).body;
  const bob=(await post('session',{name:'Bob'})).body;
  assert.equal((await post('quick',{id:alice.id})).body.status,'waiting');
  assert.equal((await post('quick',{id:bob.id})).body.status,'countdown');
  const game=matches.get(players.get(alice.id).matchId);
  if(startImmediately) {
    // Countdown itself has a real-timer test; other tests focus on gameplay.
    clearTimeout(game.countdownTimer);game.status='playing';game.revision++;
  }
  return {alice:await state(alice.id),bob:await state(bob.id),game};
}
async function castWithoutWait(snapshot,typed=snapshot.word.name,mistakes=snapshot.typing.mistakes) {
  // Skip elapsed-time delays only in rule tests. A separate test checks the cooldown.
  matches.get(snapshot.matchId).lastSubmit[snapshot.id]=0;
  const response=await post('typing',report(snapshot,typed,mistakes));
  assert.equal(response.code,200);
  return response.body;
}
before(async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port;
});
afterEach(()=>{
  for(const game of matches.values()){clearTimeout(game.countdownTimer);clearTimeout(game.matchTimer);}
  for(const player of players.values())clearTimeout(player.disconnectTimer);
  players.clear();matches.clear();
});
after(async()=>{
  server.closeAllConnections();
  await new Promise(resolve=>server.close(resolve));
});

test('Two-player countdown blocks typing, then exposes independent word IDs and server time',async()=>{
  const {alice,bob,game}=await pair({startImmediately:false});
  assert.equal(alice.status,'countdown');assert.equal(bob.status,'countdown');
  assert.equal(alice.typing,null);assert.equal(alice.word,null);
  assert.equal(alice.startsAt,bob.startsAt);
  assert.ok(alice.startsAt-alice.serverNow>2500 && alice.startsAt-alice.serverNow<=3000);
  const early=await post('typing',{id:alice.id,matchId:game.id,wordId:game.typing[alice.id].wordId,typed:'',mistakes:0});
  assert.equal(early.code,409);
  await sleep(3100);
  const a=await state(alice.id),b=await state(bob.id);
  assert.equal(a.status,'playing');assert.equal(b.status,'playing');
  assert.equal(a.opponent.name,'Bob');assert.equal(b.opponent.name,'Alice');
  assert.equal(a.hp,100);assert.equal(b.hp,100);
  assert.notEqual(a.typing.wordId,b.typing.wordId);
  assert.equal(a.typing.typed,'');assert.equal(a.typing.mistakes,0);
  assert.ok(a.revision>alice.revision);assert.equal(a.revision,b.revision);
  assert.ok(a.stats.started>=a.startsAt);
});

test('Accepted prefix and rejected-key counts merge monotonically without duplicate statistics',async()=>{
  const {alice,bob}=await pair();
  const prefix=alice.word.name.slice(0,2);
  const payload=report(alice,prefix,2);
  const first=(await post('typing',payload)).body;
  assert.equal(first.cast,false);assert.equal(first.typing.typed,prefix);
  assert.equal(first.typing.mistakes,2);assert.equal(first.stats.wrong,2);
  assert.equal(first.stats.acceptedKeys,2);assert.equal(first.stats.letters,0);
  assert.equal((await state(bob.id)).hp,100);
  const duplicate=(await post('typing',payload)).body;
  assert.equal(duplicate.stats.wrong,2);assert.equal(duplicate.stats.acceptedKeys,2);
  assert.equal(duplicate.revision,first.revision);
  const older=(await post('typing',report(alice,prefix.slice(0,1),0))).body;
  assert.equal(older.typing.typed,prefix);assert.equal(older.typing.mistakes,2);
  assert.equal(older.stats.acceptedKeys,2);assert.equal(older.stats.wrong,2);
  assert.equal(older.revision,first.revision);
  const newer=(await post('typing',report(alice,alice.word.name.slice(0,3),3))).body;
  assert.equal(newer.stats.acceptedKeys,3);assert.equal(newer.stats.wrong,3);
  assert.ok(newer.revision>first.revision);
});

test('Wrong letters and malformed reports cannot enter accepted text or bypass the new controls',async()=>{
  const {alice}=await pair();
  const invalidFirst=alice.word.name[0]==='x'?'z':'x';
  for(const changes of [{typed:invalidFirst},{mistakes:-1},{mistakes:1.5},{mistakes:'1'},{mistakes:10001},{typed:null}]) {
    assert.equal((await post('typing',{...report(alice,'',0),...changes})).code,400);
  }
  const untouched=await state(alice.id);
  assert.equal(untouched.typing.typed,'');assert.equal(untouched.stats.acceptedKeys,0);
  assert.equal(untouched.stats.wrong,0);assert.equal(untouched.combo,0);
  const legacy=await post('word',{id:alice.id,word:alice.word.name});
  assert.equal(legacy.code,409);assert.match(legacy.body.error,/Refresh/);
  assert.equal((await state(alice.id)).stats.correct,0);
});

test('A wrong key breaks a streak immediately; that word casts base damage and the next clean word restarts at one',async()=>{
  const {alice,bob}=await pair();
  let a=alice,expectedLetters=0;
  for(let i=1;i<=4;i++) {
    const baseDamage=a.word.damage,length=a.word.name.length;
    a=await castWithoutWait(a);
    expectedLetters+=length;
    assert.equal(a.cast,true);assert.equal(a.clean,true);assert.equal(a.combo,i);
    assert.equal(a.damage,baseDamage+(i===4?1:0));
  }
  const target=a.word,wordId=a.typing.wordId,healthBefore=(await state(bob.id)).hp;
  const failed=(await post('typing',report(a,target.name.slice(0,2),1))).body;
  assert.equal(failed.combo,0);assert.equal(failed.typing.wordId,wordId);
  assert.equal(failed.typing.typed,target.name.slice(0,2));assert.equal(failed.stats.wrong,1);
  assert.equal((await state(bob.id)).hp,healthBefore);
  // A delayed completion with a lower error count cannot erase the recorded typo.
  const recovered=await castWithoutWait(failed,target.name,0);
  expectedLetters+=target.name.length;
  assert.equal(recovered.clean,false);assert.equal(recovered.combo,0);
  assert.equal(recovered.damage,target.damage);
  assert.equal((await state(bob.id)).hp,healthBefore-target.damage);
  assert.equal(recovered.stats.correct,5);assert.equal(recovered.stats.wrong,1);
  assert.equal(recovered.stats.longest,4);
  assert.equal(recovered.stats.acceptedKeys,expectedLetters);
  assert.equal(recovered.stats.letters,expectedLetters);
  assert.ok(recovered.stats.acceptedKeys/(recovered.stats.acceptedKeys+recovered.stats.wrong)<1);
  const next=await castWithoutWait(recovered);
  assert.equal(next.clean,true);assert.equal(next.combo,1);
});

test('The completion report records its own mistakes and retries cannot cast twice or spoil the next word',async()=>{
  const {alice,bob,game}=await pair();
  game.combo[alice.id]=5;
  const payload=report(alice,alice.word.name,2);
  const cast=(await post('typing',payload)).body;
  assert.equal(cast.cast,true);assert.equal(cast.clean,false);assert.equal(cast.combo,0);
  assert.equal(cast.damage,alice.word.damage);assert.equal(cast.stats.wrong,2);
  assert.equal(cast.stats.correct,1);assert.notEqual(cast.typing.wordId,alice.typing.wordId);
  const health=(await state(bob.id)).hp;
  for(const old of [payload,{...payload,typed:'',mistakes:4},{...payload,matchId:'old-match'}]) {
    const result=(await post('typing',old)).body;
    assert.equal(result.stale,true);assert.equal(result.cast,false);
    assert.equal(result.typing.wordId,cast.typing.wordId);assert.equal(result.typing.mistakes,0);
    assert.equal(result.stats.wrong,2);assert.equal(result.stats.correct,1);
    assert.equal(result.revision,cast.revision);assert.equal((await state(bob.id)).hp,health);
  }
});

test('Only casts use the cooldown; error reports work immediately and a retry preserves progress exactly once',async()=>{
  const {alice,bob,game}=await pair();
  const first=(await post('typing',report(alice))).body;
  assert.equal(first.cast,true);
  const secondWord=first.word;
  const error=await post('typing',report(first,secondWord.name.slice(0,1),1));
  assert.equal(error.code,200);assert.equal(error.body.combo,0);
  const beforeHp=(await state(bob.id)).hp;
  game.lastSubmit[alice.id]=Date.now(); // Keep this assertion deterministic on slow test hosts.
  const limited=await post('typing',report(first,secondWord.name,1));
  assert.equal(limited.code,429);assert.ok(limited.body.retryAfterMs>0&&limited.body.retryAfterMs<=170);
  assert.equal(limited.body.typing.typed,secondWord.name);assert.equal(limited.body.stats.wrong,1);
  assert.equal((await state(bob.id)).hp,beforeHp);
  const accepted=limited.body.stats.acceptedKeys;
  await sleep(limited.body.retryAfterMs+10);
  const retry=await post('typing',report(first,secondWord.name,1));
  assert.equal(retry.code,200);assert.equal(retry.body.cast,true);assert.equal(retry.body.clean,false);
  assert.equal(retry.body.combo,0);assert.equal(retry.body.damage,secondWord.damage);
  assert.equal(retry.body.stats.acceptedKeys,accepted);assert.equal(retry.body.stats.wrong,1);
  assert.equal((await state(bob.id)).hp,beforeHp-secondWord.damage);
});

test('Both players can cast; finishing and rematching reset typing and reject reports from the previous round',async()=>{
  const {alice,bob,game}=await pair();
  let a=await castWithoutWait(alice),b=await state(bob.id);
  const oldReport=report(a,'',3);
  b=await castWithoutWait(b);
  assert.equal((await state(alice.id)).hp,100-b.damage);
  for(let i=0;i<40;i++) {
    a=await state(alice.id);
    if(a.status==='finished')break;
    a=await castWithoutWait(a);
  }
  a=await state(alice.id);b=await state(bob.id);
  assert.equal(a.status,'finished');assert.equal(b.status,'finished');
  assert.equal(a.winner,alice.id);assert.equal(b.winner,alice.id);assert.equal(b.hp,0);
  assert.equal((await post('typing',oldReport)).code,409);
  const doneRevision=a.revision;
  const firstReady=(await post('rematch',{id:alice.id})).body;
  assert.equal(firstReady.rematchReady,true);assert.equal(firstReady.status,'finished');
  assert.ok(firstReady.revision>doneRevision);
  // Equivalent to two established SSE connections for the rematch gate.
  players.get(alice.id).connected=true;players.get(bob.id).connected=true;
  const reset=(await post('rematch',{id:bob.id})).body;
  assert.equal(reset.status,'countdown');assert.equal(reset.hp,100);
  assert.ok(reset.revision>firstReady.revision);
  clearTimeout(game.countdownTimer);game.status='playing';game.revision++;
  const fresh=await state(alice.id);
  assert.notEqual(fresh.typing.wordId,oldReport.wordId);
  assert.equal(fresh.typing.typed,'');assert.equal(fresh.typing.mistakes,0);
  assert.equal(fresh.combo,0);assert.equal(fresh.stats.wrong,0);assert.equal(fresh.stats.acceptedKeys,0);
  const stale=(await post('typing',oldReport)).body;
  assert.equal(stale.stale,true);assert.equal(stale.stats.wrong,0);assert.equal(stale.combo,0);
});

test('Live event streams deliver matching revisions, damage and private typing state to both players',async()=>{
  const {alice,bob}=await pair();
  const connections=[];
  async function listen(id) {
    const controller=new AbortController();
    const response=await fetch(base+'/api/events?id='+id,{signal:controller.signal});
    assert.equal(response.status,200);
    const reader=response.body.getReader(),decoder=new TextDecoder();
    let buffer='';
    const connection={controller,async until(predicate) {
      for(;;) {
        let end;
        while((end=buffer.indexOf('\n\n'))!==-1) {
          const frame=buffer.slice(0,end);buffer=buffer.slice(end+2);
          if(frame.startsWith('data: ')) {
            const value=JSON.parse(frame.slice(6));
            if(predicate(value))return value;
          }
        }
        let timeout;
        const chunk=await Promise.race([
          reader.read(),
          new Promise((_,reject)=>{timeout=setTimeout(()=>reject(new Error('Timed out waiting for live match update')),1500);})
        ]).finally(()=>clearTimeout(timeout));
        assert.equal(chunk.done,false);
        buffer+=decoder.decode(chunk.value,{stream:true});
      }
    }};
    connections.push(connection);return connection;
  }
  try {
    const aStream=await listen(alice.id),bStream=await listen(bob.id);
    const error=await post('typing',report(alice,alice.word.name.slice(0,1),1));
    const [aError,bError]=await Promise.all([
      aStream.until(s=>s.revision===error.body.revision),
      bStream.until(s=>s.revision===error.body.revision)
    ]);
    assert.equal(aError.combo,0);assert.equal(aError.stats.wrong,1);
    assert.equal(aError.typing.typed,alice.word.name.slice(0,1));
    assert.equal(bError.typing.typed,'');assert.equal(bError.stats.wrong,0);
    const hit=await post('typing',report(alice,alice.word.name,1));
    assert.equal(hit.body.cast,true);
    const [aHit,bHit]=await Promise.all([
      aStream.until(s=>s.revision===hit.body.revision),
      bStream.until(s=>s.revision===hit.body.revision)
    ]);
    assert.equal(aHit.opponent.hp,bHit.hp);
    assert.equal(bHit.hp,100-alice.word.damage);
    assert.equal(aHit.combo,0);assert.equal(aHit.typing.mistakes,0);
    assert.notEqual(aHit.typing.wordId,alice.typing.wordId);
  } finally {
    for(const connection of connections)connection.controller.abort();
    // Let aborted stream close handlers run before the fixture clears their timers.
    for(let i=0;i<20 && [alice.id,bob.id].some(id=>players.get(id)?.listeners.size);i++)await sleep(10);
    assert.equal(players.get(alice.id).listeners.size,0);
    assert.equal(players.get(bob.id).listeners.size,0);
  }
});

test('Private rooms reject bad codes; leaving makes old typing reports unable to change a new match',async()=>{
  const host=(await post('session',{name:'Host'})).body;
  const guest=(await post('session',{name:'Guest'})).body;
  const room=(await post('create-room',{id:host.id})).body;
  assert.equal(room.roomCode.length,6);
  assert.equal((await post('join-room',{id:guest.id,code:'ZZZZZZ'})).code,404);
  assert.equal((await post('join-room',{id:guest.id,code:room.roomCode})).body.status,'countdown');
  const game=matches.get(players.get(host.id).matchId);
  clearTimeout(game.countdownTimer);game.status='playing';game.revision++;
  const active=await state(host.id),old=report(active,active.word.name,1);
  assert.equal((await post('leave',{id:host.id})).body.status,'menu');
  assert.equal((await state(guest.id)).status,'menu');
  assert.equal((await post('typing',old)).code,409);
  await post('quick',{id:host.id});await post('quick',{id:guest.id});
  const nextGame=matches.get(players.get(host.id).matchId);
  clearTimeout(nextGame.countdownTimer);nextGame.status='playing';nextGame.revision++;
  const delayed=(await post('typing',old)).body;
  assert.equal(delayed.stale,true);assert.equal(delayed.cast,false);
  assert.equal(delayed.stats.wrong,0);assert.equal(delayed.opponent.hp,100);
});

test('Quick matchmaking tracks elapsed wait and clears it after pairing or leaving',async()=>{
  const alice=(await post('session',{name:'Alice'})).body;
  const waiting=(await post('quick',{id:alice.id})).body;
  assert.equal(waiting.status,'waiting');
  assert.equal(waiting.mode,'quick');
  assert.ok(Number.isFinite(waiting.waitingSince));
  assert.ok(waiting.waitingSince<=waiting.serverNow);
  const started=waiting.waitingSince;
  await sleep(35);
  const restored=await state(alice.id);
  assert.equal(restored.waitingSince,started);
  assert.ok(restored.serverNow-started>=0);
  const bob=(await post('session',{name:'Bob'})).body;
  const joined=(await post('quick',{id:bob.id})).body;
  assert.equal(joined.status,'countdown');
  assert.equal(joined.waitingSince,null);
  assert.equal((await state(alice.id)).waitingSince,null);
  const left=await post('leave',{id:alice.id});
  assert.equal(left.body.waitingSince,null);
  const again=(await post('quick',{id:alice.id})).body;
  assert.equal(again.status,'waiting');
  assert.ok(again.waitingSince>=started);
});

test('Private room wait has a stable timestamp across state requests',async()=>{
  const host=(await post('session',{name:'Host'})).body;
  const waiting=(await post('create-room',{id:host.id})).body;
  assert.equal(waiting.status,'waiting');
  assert.ok(waiting.waitingSince>0);
  assert.equal((await state(host.id)).waitingSince,waiting.waitingSince);
  const guest=(await post('session',{name:'Guest'})).body;
  const joined=(await post('join-room',{id:guest.id,code:waiting.roomCode})).body;
  assert.equal(joined.status,'countdown');
  assert.equal((await state(host.id)).waitingSince,null);
  assert.equal(joined.waitingSince,null);
});

test('Actual playing phase starts synchronized 3-minute match clocks for both players',async()=>{
  const {alice,bob,game}=await pair({startImmediately:false});
  assert.equal(alice.endsAt,null);
  assert.equal(bob.endsAt,null);
  await sleep(3100);
  const a=await state(alice.id),b=await state(bob.id);
  assert.equal(a.status,'playing');
  assert.equal(a.endsAt,b.endsAt);
  assert.ok(a.endsAt-a.serverNow>176000 && a.endsAt-a.serverNow<=180000);
  assert.equal(a.finishReason,null);
  assert.equal(b.finishReason,null);
  assert.ok(game.matchTimer);
});

test('Three-minute deadline ends the match without further typing, awarding higher HP',async()=>{
  const {alice,bob,game}=await pair();
  game.endsAt=Date.now()-1;
  game.hp[alice.id]=72;
  game.hp[bob.id]=59;
  const ended=await state(alice.id);
  assert.equal(ended.status,'finished');
  assert.equal(ended.winner,alice.id);
  assert.equal(ended.finishReason,'time');
  assert.equal(ended.finished,game.endsAt);
  assert.equal((await state(bob.id)).status,'finished');
  const reportResult=await post('typing',report(bob,bob.word.name));
  assert.equal(reportResult.code,409);
  assert.equal((await state(alice.id)).hp,72);
  assert.equal((await state(bob.id)).hp,59);
});

test('Equal HP at match deadline is a draw and rematch resets deadline',async()=>{
  const {alice,bob,game}=await pair();
  game.endsAt=Date.now()-1;
  const expiry=await post('typing',report(alice,alice.word.name));
  assert.equal(expiry.code,409);
  assert.equal(expiry.body.status,'finished');
  assert.equal(expiry.body.winner,null);
  assert.equal(expiry.body.finishReason,'time');
  assert.equal(expiry.body.hp,100);
  assert.equal((await state(bob.id)).hp,100);
  const first=await post('rematch',{id:alice.id});
  assert.equal(first.body.status,'finished');
  const second=await post('rematch',{id:bob.id});
  assert.equal(second.body.status,'countdown');
  assert.equal(second.body.endsAt,null);
  assert.equal(second.body.finishReason,null);
  assert.equal(game.status,'countdown');
});
