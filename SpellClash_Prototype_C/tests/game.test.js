const test = require('node:test');
const assert = require('node:assert/strict');
const {server,players,matches} = require('../server');
let base;
async function post(route,body={}){
  const response=await fetch(base+'/api/'+route,{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify(body)});
  return {code:response.status,body:await response.json()};
}
async function state(id){const r=await fetch(base+'/api/state?id='+id);return r.json();}
test('Two players can match, submit words, damage the opponent, and rematch', async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port;
  try{
    const alice=(await post('session',{name:'Alice'})).body;
    const bob=(await post('session',{name:'Bob'})).body;
    assert.notEqual(alice.id,bob.id);
    assert.equal((await post('quick',{id:alice.id})).body.status,'waiting');
    assert.equal((await post('quick',{id:bob.id})).body.status,'countdown');
    assert.equal((await post('word',{id:alice.id,word:'magic'})).code,409);
    await new Promise(r=>setTimeout(r,3300));
    let a=await state(alice.id);let b=await state(bob.id);
    assert.equal(a.opponent.name,'Bob'); assert.equal(b.opponent.name,'Alice');
    assert.equal(a.hp,100);assert.equal(b.hp,100);
    const wrong=await post('word',{id:alice.id,word:'nottherightword'});
    assert.equal(wrong.body.correct,false);
    assert.equal((await state(bob.id)).hp,100);
    const correct=await post('word',{id:alice.id,word:a.word.name});
    assert.equal(correct.code,429); // anti-spam throttle is server-side
    await new Promise(r=>setTimeout(r,185));
    const good=await post('word',{id:alice.id,word:a.word.name});
    assert.equal(good.body.correct,true);
    b=await state(bob.id);assert.ok(b.hp<100);assert.equal((await state(alice.id)).combo,1);
    // Slower damage balancing: finish in up to 40 valid turns.
    for(let i=0;i<40;i++){
      a=await state(alice.id);if(a.status==='finished')break;
      await new Promise(r=>setTimeout(r,175));
      const result=await post('word',{id:alice.id,word:a.word.name});
      assert.equal(result.code,200);
    }
    a=await state(alice.id);b=await state(bob.id);
    assert.equal(a.status,'finished');assert.equal(a.winner,alice.id);assert.equal(b.hp,0);
    assert.equal((await post('rematch',{id:alice.id})).body.rematchReady,true);
    assert.equal((await state(alice.id)).status,'finished');
    // Simulate SSE connections; rematch requires connected players.
    players.get(alice.id).connected=true;players.get(bob.id).connected=true;
    assert.equal((await post('rematch',{id:bob.id})).body.status,'countdown');
    assert.equal((await state(alice.id)).hp,100);
  }finally{server.close();players.clear();matches.clear();}
});
test('Private room code connects two players and blocks invalid codes',async()=>{
  await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  base='http://127.0.0.1:'+server.address().port;
  try{
    const a=(await post('session',{name:'Host'})).body;
    const b=(await post('session',{name:'Guest'})).body;
    const room=(await post('create-room',{id:a.id})).body;
    assert.equal(room.roomCode.length,6);
    assert.equal((await post('join-room',{id:b.id,code:'ZZZZZZ'})).code,404);
    assert.equal((await post('join-room',{id:b.id,code:room.roomCode})).body.status,'countdown');
    assert.equal((await state(a.id)).opponent.name,'Guest');
  }finally{server.close();players.clear();matches.clear();}
});
