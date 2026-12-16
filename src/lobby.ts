import { Chess } from "chess.js";
import { randomBytes, randomInt } from "node:crypto";

function player(name: string) {
  return { name, token: randomBytes(32).toString("hex"), points: 0,
    byes: 0, balance: 0, opponents: new Set<string>() };
}
type Player = ReturnType<typeof player>;
function snapshot(game: Chess) {
  const result = game.isCheckmate() ? (game.turn() === "w" ? "Black wins" : "White wins")
    : game.isStalemate() ? "Stalemate" : game.isDraw() ? "Draw" : null;
  return {
    result, turn: game.turn(), ply: game.history().length,
    board: game.board().flat().map(p => p ? p.color + p.type : null),
    check: game.inCheck(),
    moves: result ? [] : game.moves({ verbose: true }).map(m => m.lan),
  };
}

class Table {
  game = new Chess();
  state = snapshot(this.game);
  clock: {w:number,b:number};
  constructor(public white:Player, public black:Player, minutes:number, public since:number) {
    this.clock = {w:minutes*60000,b:minutes*60000};
  }
  finish(result:string) {
    if (this.state.result) return;
    this.state.result = result;
    this.state.moves = [];
    const score = result.startsWith("White") ? 1 : result.startsWith("Black") ? 0 : .5;
    this.white.points += score;
    this.black.points += 1-score;
  }
  tick(now:number) {
    if (this.state.result) return;
    const turn = this.state.turn;
    this.clock[turn] = Math.max(0,this.clock[turn] - (now-this.since));
    this.since = now;
    if (!this.clock[turn]) this.finish(turn==="w" ? "Black wins on time" : "White wins on time");
  }
  play(move:string, increment:number) {
    if (!this.state.moves.includes(move)) return false;
    this.game.move({from:move.slice(0,2),to:move.slice(2,4),promotion:move[4]});
    this.clock[this.state.turn] += increment*1000;
    const next = snapshot(this.game);
    if (next.result) this.finish(next.result);
    this.state = next;
    return true;
  }
}

function label(value:unknown) {
  return typeof value==="string" ? value.trim().slice(0,24) : "";
}
const bounded = (n:number,max:number,min=1) => Number.isInteger(n) && n>=min && n<=max;
export class Lobby {
  players: Player[];
  tables: Table[] = [];
  round = 0;
  next = 0;
  done = false;
  updated = Date.now();
  constructor(public title:string, name:string, public minutes:number,
              public increment:number, public rounds:number, public capacity:number) {
    this.players = [player(name)];
  }
  static create({title,name,minutes=5,increment=0,rounds=3,capacity=16,tournament=false}:any) {
    if (!bounded(minutes,60) || !bounded(increment,30,0) || !bounded(rounds,9) ||
        !bounded(capacity,32,2) || (tournament && !label(name))) return null;
    return tournament ? new Lobby(label(title)||"School chess",label(name),minutes,increment,rounds,capacity)
      : new Lobby("","White",minutes,increment,1,2);
  }
  signup(value:unknown,now:number) {
    const name = this.title ? label(value) : "Black";
    if (this.round || !name || this.players.length>=this.capacity ||
        this.players.some(p=>p.name.toLowerCase()===name.toLowerCase())) return null;
    const seat = player(name);
    this.players.push(seat);
    if (!this.title) this.start(now);
    this.updated = Date.now();
    return seat;
  }
  ranked() {
    return [...this.players].sort((a,b)=>b.points-a.points);
  }
  start(now:number) {
    this.round++;
    this.next=0;
    this.tables=[];
    const pool=this.ranked();
    if (this.title && this.round===1) {
      for(let i=pool.length-1;i>0;i--) {
        const j=randomInt(i+1);
        [pool[i],pool[j]]=[pool[j]!,pool[i]!];
      }
    }
    if (pool.length%2) {
      const min=Math.min(...pool.map(p=>p.byes));
      const bye=pool.splice(pool.findLastIndex(p=>p.byes===min),1)[0]!;
      bye.byes++;
      bye.points++;
    }
    while(pool.length) {
      let a=pool.shift()!;
      const idx=pool.findIndex(p=>!a.opponents.has(p.name));
      let b=pool.splice(Math.max(0,idx),1)[0]!;
      if(a.balance>b.balance) [a,b]=[b,a];
      a.balance++; b.balance--;
      a.opponents.add(b.name); b.opponents.add(a.name);
      this.tables.push(new Table(a,b,this.minutes,now));
    }
    this.updated=Date.now();
  }
  tick(now:number) {
    if (!this.round || this.done) return;
    for(const table of this.tables) table.tick(now);
    if(this.tables.some(t=>!t.state.result)) return;
    if(this.round===this.rounds) this.done=true;
    else if(!this.next) this.next=now+10000;
    else if(now>=this.next) this.start(now);
  }
  view(p:Player,now:number) {
    const t=this.tables.find(t=>t.white===p || t.black===p);
    const color=t ? (t.white===p?"w":"b") : null;
    const ranked=this.ranked();
    return {
      ...(t?.state || {}), color, ready:!!t, clock:t?.clock,
      white:t?.white.name, black:t?.black.name, minutes:this.minutes,increment:this.increment,
      round:this.round,rounds:this.rounds,done:this.done,capacity:this.capacity,
      host:this.players[0]===p,title:this.title,me:p.name,
      countdown:this.next ? Math.ceil((this.next-now)/1000) : 0,
      standings:ranked.map(q=>({name:q.name,points:q.points,
        rank:ranked.findIndex(r=>r.points===q.points)+1})),
    };
  }
}
