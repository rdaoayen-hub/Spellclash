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
function snapshot(player) {
  const game = player.matchId && matches.get(player.matchId);
  const opponent = game && game.players.map(id=>getPlayer(id)).find(p=>p&&p.id!==player.id);
  return {
    id:player.id,name:player.name,mode:player.mode,roomCode:player.roomCode||null,
    status:game?game.status:player.status,
    matchId:game?.id||null,
    hp:game?game.hp[player.id]:MAX_HP,
    opponent:opponent?{name:opponent.name,hp:game.hp[opponent.id],connected:opponent.connected}:null,
    word:game?.status==='playing'?game.words[player.id]:null,
    startsAt:game?.startsAt||null,
    serverNow:now(),
    combo:game?.combo[player.id]||0,stats:game?.stats[player.id]||{correct:0,wrong:0,letters:0,longest:0},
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
function emitMatch(match) {for(const id of match.players)emit(getPlayer(id));}
function makeMatch(a,b,roomCode) {
  const id=newId(); const ids=[a.id,b.id];
  const game={id,players:ids,status:'countdown',roomCode:roomCode||null,startsAt:now()+COUNTDOWN_MS, countdownTimer:null,
    hp:{[a.id]:MAX_HP,[b.id]:MAX_HP}, words:{[a.id]:chooseWord(a.id),[b.id]:chooseWord(b.id)},
    combo:{[a.id]:0,[b.id]:0}, stats:{
      [a.id]:{correct:0,wrong:0,letters:0,longest:0,started:now()},
      [b.id]:{correct:0,wrong:0,letters:0,longest:0,started:now()}
    },winner:null,finished:null,rematch:new Set(),lastSubmit:{[a.id]:0,[b.id]:0}};
  matches.set(id,game);
  for(const p of [a,b]) {p.matchId=id;p.status='countdown';p.mode=roomCode?'private':'quick';p.roomCode=roomCode||null;}
  game.countdownTimer=setTimeout(()=>{if(matches.get(id)===game && game.status==='countdown'){game.status='playing';emitMatch(game);}},COUNTDOWN_MS);
  emitMatch(game);
  return game;
}
function leave(player, notify=true) {
  if(waitingId===player.id)waitingId=null;
  const game = player.matchId&&matches.get(player.matchId);
  if(game) {
    const other=game.players.map(id=>getPlayer(id)).find(p=>p&&p.id!==player.id);
    if(other && other.matchId===game.id) {
      other.matchId=null;other.status='menu';other.roomCode=null;
      if(notify)other.message='Opponent left the match.';
      emit(other);
    }
    clearTimeout(game.countdownTimer);matches.delete(game.id);
  }
  player.matchId=null;player.status='menu';player.mode=null;player.roomCode=null;
  emit(player);
}
function resetMatch(game) {
  clearTimeout(game.countdownTimer);game.status='countdown';game.startsAt=now()+COUNTDOWN_MS;game.winner=null;game.finished=null;game.rematch.clear();
  for(const id of game.players) {
    game.hp[id]=MAX_HP;game.words[id]=chooseWord(id);game.combo[id]=0;
    game.stats[id]={correct:0,wrong:0,letters:0,longest:0,started:now()};game.lastSubmit[id]=0;
  }
  game.countdownTimer=setTimeout(()=>{if(matches.get(game.id)===game && game.status==='countdown'){game.status='playing';emitMatch(game);}},COUNTDOWN_MS);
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
    player.listeners.add(res);player.connected=true;clearTimeout(player.disconnectTimer);emit(player);
    const ping=setInterval(()=>{try{res.write(': ping\n\n');}catch{}},15000);
    req.on('close',()=>{
      clearInterval(ping);player.listeners.delete(res);
      if(player.listeners.size===0){player.connected=false;player.disconnectTimer=setTimeout(()=>{
        if(!player.connected&&player.matchId){const game=matches.get(player.matchId);if(game&&game.status==='playing'){
          const other=game.players.find(id=>id!==player.id);game.status='finished';game.winner=other;game.finished=now();emitMatch(game);
        }}
      },DISCONNECT_GRACE_MS);}
    });
    return;
  }
  if(req.method==='GET'&&url.pathname==='/api/state') {
    const player=getPlayer(url.searchParams.get('id'));
    return player?json(res,200,snapshot(player)):json(res,404,{error:'Session not found'});
  }
  if(req.method!=='POST')return json(res,405,{error:'Method not allowed'});
  try {
    const body=await parseBody(req);
    if(url.pathname==='/api/session') {
      let player=body.id&&getPlayer(body.id);
      if(!player){player={id:newId(),name:validName(body.name),status:'menu',mode:null,roomCode:null,matchId:null,connected:false,listeners:new Set(),disconnectTimer:null};players.set(player.id,player);}
      else player.name=validName(body.name||player.name);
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
      waitingId=player.id;player.status='waiting';player.mode='quick';emit(player);return json(res,200,snapshot(player));
    }
    if(url.pathname==='/api/create-room') {
      leave(player,false);let code=makeCode();
      while([...players.values()].some(p=>p.roomCode===code&&p.status==='waiting'))code=makeCode();
      player.status='waiting';player.mode='private';player.roomCode=code;emit(player);return json(res,200,snapshot(player));
    }
    if(url.pathname==='/api/join-room') {
      const code=String(body.code||'').replace(/[^a-z0-9]/gi,'').toUpperCase();
      const host=[...players.values()].find(p=>p.id!==player.id&&p.status==='waiting'&&p.mode==='private'&&p.roomCode===code);
      if(!host)return json(res,404,{error:'Room not found. Check the code.'});
      leave(player,false);makeMatch(host,player,code);return json(res,200,snapshot(player));
    }
    if(url.pathname==='/api/word') {
      const game=player.matchId&&matches.get(player.matchId);
      if(!game||game.status!=='playing')return json(res,409,{error:'No active match'});
      if(now()-game.lastSubmit[player.id]<170)return json(res,429,{error:'Too fast; try again.'});
      game.lastSubmit[player.id]=now();
      const input=String(body.word||'').toLowerCase().trim();
      const current=game.words[player.id];
      if(input===current.name) {
        game.combo[player.id]++;
        const bonus=Math.min(3,Math.floor((game.combo[player.id]-1)/3));
        const damage=current.damage+bonus;
        const opponentId=game.players.find(id=>id!==player.id);
        game.hp[opponentId]=Math.max(0,game.hp[opponentId]-damage);
        const stat=game.stats[player.id];stat.correct++;stat.letters+=input.length;stat.longest=Math.max(stat.longest,game.combo[player.id]);
        game.words[player.id]=chooseWord(player.id);
        if(game.hp[opponentId]===0){game.status='finished';game.winner=player.id;game.finished=now();}
      } else {
        game.combo[player.id]=0;game.stats[player.id].wrong++;
      }
      emitMatch(game);
      return json(res,200,{correct:input===current.name,...snapshot(player)});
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
