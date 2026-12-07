'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');

const PORT = Number(process.env.PORT || 3000);
const HOST = process.env.HOST || '0.0.0.0';
const ROOT = path.join(__dirname, 'public');
const MAX_HP = 100;
const MAX_BODY = 10_000;
const DISCONNECT_GRACE_MS = 30_000;
const WORDS = require('./public/words.json');
const COUNTDOWN_MS = 3000;
const MATCH_DURATION_MS = 3 * 60 * 1000;
const CAST_INTERVAL_MS = 170;
const players = new Map();
const matches = new Map();
let waitingId = null;
const now = () => Date.now();
const newId = () => crypto.randomUUID();
const makeCode = () => crypto.randomBytes(3).toString('hex').toUpperCase();
const recentWords = new Map();
const chooseWord = (playerId) => {
  const recent=recentWords.get(playerId)||[];
  const pool=WORDS.filter(w=>!recent.includes(w.name));
  const word=(pool.length?pool:WORDS)[Math.floor(Math.random()*(pool.length?pool.length:WORDS.length))];
  recentWords.set(playerId,[...recent.slice(-7),word.name]);
  return word;
};
const validName = (value) => String(value||'Player').replace(/[^a-zA-Z0-9 _-]/g,'').trim().slice(0,18)||'Player';
const json = (res, status, value) => {
  res.writeHead(status, {'Content-Type':'application/json; charset=utf-8','Cache-Control':'no-store', 'X-Content-Type-Options':'nosniff'});
  res.end(JSON.stringify(value));
};
function getPlayer(id) { return players.get(id); }
const newTyping = () => ({wordId:newId(),typed:'',mistakes:0});
const newStats = () => ({correct:0,wrong:0,letters:0,acceptedKeys:0,longest:0,started:now()});
function snapshot(player) {
  const game = player.matchId && matches.get(player.matchId);
  const opponent = game && game.players.map(id=>getPlayer(id)).find(p=>p&&p.id!==player.id);
  return {
    id:player.id,name:player.name,mode:player.mode,roomCode:player.roomCode||null,
    status:game?game.status:player.status,
    matchId:game?.id||null,
    revision:game?.revision||0,
    hp:game?game.hp[player.id]:MAX_HP,
    opponent:opponent?{name:opponent.name,hp:game.hp[opponent.id],connected:opponent.connected}:null,
    word:game?.status==='playing'?game.words[player.id]:null,
    typing:game?.status==='playing'?{...game.typing[player.id]}:null,
    startsAt:game?.startsAt||null,
    endsAt:game?.endsAt||null,
    finishReason:game?.finishReason||null,
    waitingSince:!game && player.status==='waiting'?player.waitingSince:null,
    serverNow:now(),
    combo:game?.combo[player.id]||0,stats:game?.stats[player.id]||{correct:0,wrong:0,letters:0,acceptedKeys:0,longest:0},
    winner:game?.winner||null,finished:game?.finished||null,
    rematchReady:game?.rematch.has(player.id)||false,
    waitingFor:game?.status==='waiting'?'opponent':null
  };
}
function emit(player) {
  if(!player) return;
  const value='data: '+JSON.stringify(snapshot(player))+'\n\n';
  for(const res of player.listeners) { try {res.write(value);}catch{player.listeners.delete(res);} }
}
function emitMatch(match) {match.revision++;for(const id of match.players)emit(getPlayer(id));}
function finishMatch(game,winner,reason,at=now()) {
  if(matches.get(game.id)!==game || game.status!=='playing')return false;
  game.status='finished';game.winner=winner;game.finishReason=reason;game.finished=at;
  clearTimeout(game.matchTimer);game.matchTimer=null;
  return true;
}
function expireMatch(game) {
  if(!game || game.status!=='playing' || !game.endsAt || now()<game.endsAt)return false;
  const [left,right]=game.players;
  const winner=game.hp[left]===game.hp[right]?null:(game.hp[left]>game.hp[right]?left:right);
  if(finishMatch(game,winner,'time',game.endsAt))emitMatch(game);
  return true;
}
function scheduleMatchDeadline(game) {
  if(matches.get(game.id)!==game || game.status!=='playing')return;
  if(expireMatch(game))return;
  game.matchTimer=setTimeout(()=>scheduleMatchDeadline(game),Math.max(1,game.endsAt-now()));
}
function startMatch(game) {
  if(matches.get(game.id)!==game || game.status!=='countdown')return;
  game.status='playing';
  const started=now();
  game.endsAt=started+MATCH_DURATION_MS;
  for(const id of game.players)game.stats[id].started=started;
  game.matchTimer=setTimeout(()=>scheduleMatchDeadline(game),MATCH_DURATION_MS);
  emitMatch(game);
}
function makeMatch(a,b,roomCode) {
  const id=newId(); const ids=[a.id,b.id];
  const game={id,revision:0,players:ids,status:'countdown',roomCode:roomCode||null,startsAt:now()+COUNTDOWN_MS, countdownTimer:null,
    hp:{[a.id]:MAX_HP,[b.id]:MAX_HP}, words:{[a.id]:chooseWord(a.id),[b.id]:chooseWord(b.id)},
    typing:{[a.id]:newTyping(),[b.id]:newTyping()},
    endsAt:null,matchTimer:null,finishReason:null,
    combo:{[a.id]:0,[b.id]:0},stats:{[a.id]:newStats(),[b.id]:newStats()},
    winner:null,finished:null,rematch:new Set(),lastSubmit:{[a.id]:0,[b.id]:0}};
  matches.set(id,game);
  for(const p of [a,b]) {p.matchId=id;p.status='countdown';p.mode=roomCode?'private':'quick';p.roomCode=roomCode||null;p.waitingSince=null;}
  game.countdownTimer=setTimeout(()=>startMatch(game),COUNTDOWN_MS);
  emitMatch(game);
  return game;
}
function leave(player, notify=true) {
  if(waitingId===player.id)waitingId=null;
  const game = player.matchId&&matches.get(player.matchId);
  if(game) {
    const other=game.players.map(id=>getPlayer(id)).find(p=>p&&p.id!==player.id);
    if(other && other.matchId===game.id) {
      other.matchId=null;other.status='menu';other.roomCode=null;other.waitingSince=null;
      if(notify)other.message='Opponent left the match.';
      emit(other);
    }
    clearTimeout(game.countdownTimer);clearTimeout(game.matchTimer);matches.delete(game.id);
  }
  player.matchId=null;player.status='menu';player.mode=null;player.roomCode=null;player.waitingSince=null;
  emit(player);
}
function resetMatch(game) {
  clearTimeout(game.countdownTimer);clearTimeout(game.matchTimer);
  game.status='countdown';game.startsAt=now()+COUNTDOWN_MS;game.endsAt=null;game.matchTimer=null;
  game.winner=null;game.finished=null;game.finishReason=null;game.rematch.clear();
  for(const id of game.players) {
    game.hp[id]=MAX_HP;game.words[id]=chooseWord(id);game.combo[id]=0;
    game.typing[id]=newTyping();game.stats[id]=newStats();game.lastSubmit[id]=0;
  }
  game.countdownTimer=setTimeout(()=>startMatch(game),COUNTDOWN_MS);
  emitMatch(game);
}
async function parseBody(req){
  let data='';
  for await (const chunk of req) {data+=chunk;if(data.length>MAX_BODY)throw new Error('Request too large');}
  if(!data)return {};
  try{return JSON.parse(data);}catch{throw new Error('Invalid JSON');}
}
function staticFile(req,res) {
  let uri;
  try {uri=decodeURIComponent(new URL(req.url,'http://localhost').pathname);}catch{return json(res,400,{error:'Bad URL'});}
  if(uri==='/')uri='/index.html';
  const filename=path.resolve(ROOT,'.'+uri);
  if(!filename.startsWith(ROOT+path.sep))return json(res,403,{error:'Forbidden'});
  const ext=path.extname(filename);
  const types={'.html':'text/html; charset=utf-8','.css':'text/css; charset=utf-8','.js':'application/javascript; charset=utf-8','.json':'application/json; charset=utf-8','.svg':'image/svg+xml','.png':'image/png'};
  if(!types[ext])return json(res,404,{error:'Not found'});
  fs.readFile(filename,(error,content)=>{
    if(error)return json(res,404,{error:'Not found'});
    res.writeHead(200,{'Content-Type':types[ext],'Cache-Control':'no-cache','X-Content-Type-Options':'nosniff'});
    res.end(content);
  });
}
async function handler(req,res) {
  const url=new URL(req.url,'http://localhost');
  if(!url.pathname.startsWith('/api/')){if(req.method!=='GET')return json(res,405,{error:'Method not allowed'});return staticFile(req,res);}
  if(req.method==='GET'&&url.pathname==='/api/health')return json(res,200,{ok:true,players:players.size,matches:matches.size});
  if(req.method==='GET'&&url.pathname==='/api/events') {
    const player=getPlayer(url.searchParams.get('id'));
    if(!player)return json(res,404,{error:'Create a session first'});
    res.writeHead(200,{'Content-Type':'text/event-stream; charset=utf-8','Cache-Control':'no-cache, no-transform','Connection':'keep-alive','X-Accel-Buffering':'no'});
    res.write(': connected\n\n');
    player.listeners.add(res);player.connected=true;clearTimeout(player.disconnectTimer);
    const activeMatch=player.matchId&&matches.get(player.matchId);
    if(activeMatch){if(!expireMatch(activeMatch))emitMatch(activeMatch);}else emit(player);
    const ping=setInterval(()=>{try{res.write(': ping\n\n');}catch{}},15000);
    req.on('close',()=>{
      clearInterval(ping);player.listeners.delete(res);
      if(player.listeners.size===0){player.connected=false;
        const disconnectedMatch=player.matchId&&matches.get(player.matchId);
        if(disconnectedMatch)emitMatch(disconnectedMatch);
        player.disconnectTimer=setTimeout(()=>{
        if(!player.connected&&player.matchId){const game=matches.get(player.matchId);if(game&&game.status==='playing'){
          const other=game.players.find(id=>id!==player.id);
          if(!expireMatch(game)&&finishMatch(game,other,'disconnect'))emitMatch(game);
        }}
      },DISCONNECT_GRACE_MS);}
    });
    return;
  }
  if(req.method==='GET'&&url.pathname==='/api/state') {
    const player=getPlayer(url.searchParams.get('id'));
    if(player?.matchId)expireMatch(matches.get(player.matchId));
    return player?json(res,200,snapshot(player)):json(res,404,{error:'Session not found'});
  }
  if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
  try {
    const body=await parseBody(req);
    if(url.pathname==='/api/session') {
      let player=body.id&&getPlayer(body.id);
      if(!player){player={id:newId(),name:validName(body.name),status:'menu',mode:null,roomCode:null,waitingSince:null,matchId:null,connected:false,listeners:new Set(),disconnectTimer:null};players.set(player.id,player);}
      else player.name=validName(body.name||player.name);
      if(player.matchId)expireMatch(matches.get(player.matchId));
      return json(res,200,snapshot(player));
    }
    const player=getPlayer(body.id);
    if(!player)return json(res,401,{error:'Session expired. Refresh the page.'});
    if(url.pathname==='/api/leave') {leave(player);return json(res,200,snapshot(player));}
    if(url.pathname==='/api/quick') {
      leave(player,false);
      const other=waitingId&&getPlayer(waitingId);
      if(other&&other.id!==player.id&&other.status==='waiting'&&other.mode==='quick') {
        waitingId=null;makeMatch(other,player);return json(res,200,snapshot(player));
      }
      waitingId=player.id;player.status='waiting';player.mode='quick';player.waitingSince=now();emit(player);return json(res,200,snapshot(player));
    }
    if(url.pathname==='/api/create-room') {
      leave(player,false);let code=makeCode();
      while([...players.values()].some(p=>p.roomCode===code&&p.status==='waiting'))code=makeCode();
      player.status='waiting';player.mode='private';player.roomCode=code;player.waitingSince=now();emit(player);return json(res,200,snapshot(player));
    }
    if(url.pathname==='/api/join-room') {
      const code=String(body.code||'').replace(/[^a-z0-9]/gi,'').toUpperCase();
      const host=[...players.values()].find(p=>p.id!==player.id&&p.status==='waiting'&&p.mode==='private'&&p.roomCode===code);
      if(!host)return json(res,404,{error:'Room not found. Check the code.'});
      leave(player,false);makeMatch(host,player,code);return json(res,200,snapshot(player));
    }
    if(url.pathname==='/api/word') {
      return json(res,409,{error:'The typing controls have changed. Refresh the page to cast spells automatically.'});
    }
    if(url.pathname==='/api/typing') {
      const game=player.matchId&&matches.get(player.matchId);
      if(!game)return json(res,409,{error:'No active match',cast:false,...snapshot(player)});
      if(body.matchId!==game.id)return json(res,200,{stale:true,cast:false,...snapshot(player)});
      if(expireMatch(game))return json(res,409,{error:'Time is up.',cast:false,...snapshot(player)});
      if(game.status!=='playing')return json(res,409,{error:'No active match',cast:false,...snapshot(player)});
      const input=game.typing[player.id];
      // Unique word IDs make retries, delayed reports and previous-round input harmless.
      if(body.wordId!==input.wordId)return json(res,200,{stale:true,cast:false,...snapshot(player)});
      if(typeof body.typed!=='string' || !Number.isSafeInteger(body.mistakes) || body.mistakes<0 || body.mistakes>10_000) {
        return json(res,400,{error:'Invalid typing report'});
      }
      const typed=body.typed.toLowerCase();
      const word=game.words[player.id];
      if(!word.name.startsWith(typed))return json(res,400,{error:'Only the next correct letter can be entered'});
      const stat=game.stats[player.id];
      const addedLetters=Math.max(0,typed.length-input.typed.length);
      const addedMistakes=Math.max(0,body.mistakes-input.mistakes);
      if(addedLetters){input.typed=typed;stat.acceptedKeys+=addedLetters;}
      if(addedMistakes){input.mistakes=body.mistakes;stat.wrong+=addedMistakes;game.combo[player.id]=0;}
      let cast=false,clean=input.mistakes===0,damage=0;
      if(input.typed===word.name) {
        const retryAfterMs=Math.max(0,CAST_INTERVAL_MS-(now()-game.lastSubmit[player.id]));
        if(retryAfterMs>0) {
          // Progress and mistakes are preserved even when a very fast cast must wait.
          if(addedLetters||addedMistakes)emitMatch(game);
          return json(res,429,{error:'Preparing the next spell.',retryAfterMs,cast:false,...snapshot(player)});
        }
        cast=true;game.lastSubmit[player.id]=now();
        game.combo[player.id]=clean?game.combo[player.id]+1:0;
        const bonus=clean?Math.min(3,Math.floor((game.combo[player.id]-1)/3)):0;
        damage=word.damage+bonus;
        const opponentId=game.players.find(id=>id!==player.id);
        game.hp[opponentId]=Math.max(0,game.hp[opponentId]-damage);
        stat.correct++;stat.letters+=word.name.length;stat.longest=Math.max(stat.longest,game.combo[player.id]);
        game.words[player.id]=chooseWord(player.id);game.typing[player.id]=newTyping();
        if(game.hp[opponentId]===0)finishMatch(game,player.id,'hp');
      }
      if(addedLetters||addedMistakes||cast)emitMatch(game);
      return json(res,200,{cast,clean,damage,...snapshot(player)});
    }
    if(url.pathname==='/api/rematch') {
      const game=player.matchId&&matches.get(player.matchId);
      if(!game||game.status!=='finished')return json(res,409,{error:'Finish this match first'});
      game.rematch.add(player.id);
      if(game.rematch.size===2&&game.players.every(id=>getPlayer(id)?.connected))resetMatch(game);
      else emitMatch(game);
      return json(res,200,snapshot(player));
    }
    return json(res,404,{error:'Unknown action'});
  } catch(error) {return json(res,400,{error:error.message||'Bad request'});}
}
const server=http.createServer((req,res)=>{handler(req,res).catch(e=>json(res,500,{error:'Server error'}));});
if(require.main===module)server.listen(PORT,HOST,()=>console.log(`SpellClash listening on http://${HOST}:${PORT}`));
module.exports={server,players,matches};
