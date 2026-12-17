import { Chess } from "chess.js";
import { randomBytes, randomInt } from "node:crypto";

class Player {
  readonly token = randomBytes(32).toString("hex");
  points = 0;
  wins = 0;
  draws = 0;
  losses = 0;
  byes = 0;
  balance = 0;
  withdrawn = false;
  opponents: Player[] = [];
  constructor(readonly name: string) {}
}

function snapshot(game: Chess, ply: number, lastMove?: string) {
  const result = game.isCheckmate() ? (game.turn() === "w" ? "Black wins" : "White wins")
    : game.isStalemate() ? "Stalemate" : game.isDraw() ? "Draw" : null;
  return {
    result, turn: game.turn(), ply, lastMove,
    board: game.board().flat().map(p => p ? p.color + p.type : null),
    check: game.inCheck(),
    moves: result ? [] : game.moves({ verbose: true }).map(m => m.lan),
  };
}

class Table {
  game = new Chess();
  state = snapshot(this.game, 0);
  premove?: string;
  replyTo?: string;
  clock: { w: number, b: number };

  constructor(public white: Player, public black: Player, minutes: number,
              public since: number, private changed: () => void) {
    this.clock = { w: minutes * 60000, b: minutes * 60000 };
    white.balance++;
    black.balance--;
  }

  finish(result: string) {
    if (this.state.result) return;
    this.premove = undefined;
    this.state.result = result;
    this.state.moves = [];
    const { white, black } = this;
    white.opponents.push(black);
    black.opponents.push(white);
    const winner = result.startsWith("White") ? white : result.startsWith("Black") ? black : null;
    if (winner) {
      winner.wins++;
      winner.points++;
      (winner === white ? black : white).losses++;
    } else {
      white.draws++;
      black.draws++;
      white.points += .5;
      black.points += .5;
    }
    this.changed();
  }

  tick(now: number) {
    if (this.state.result) return;
    const turn = this.state.turn;
    this.clock[turn] = Math.max(0, this.clock[turn] - (now - this.since));
    this.since = now;
    if (!this.clock[turn]) this.finish(turn === "w" ? "Black wins on time" : "White wins on time");
  }

  queue(move: unknown) {
    if (move === null) {
      this.premove = undefined;
      return true;
    }
    if (typeof move !== "string" || !/^[a-h][1-8][a-h][1-8][qrbn]?$/.test(move)) return false;
    const from = (8 - Number(move[1])) * 8 + move.charCodeAt(0) - 97;
    const piece = this.state.board[from];
    if (!piece || piece[0] === this.state.turn || move.slice(0,2) === move.slice(2,4)) return false;
    this.premove = move;
    return true;
  }

  play(move: string, increment: number) {
    if (!this.state.moves.includes(move)) return false;
    const queued = this.premove;
    this.premove = this.replyTo = undefined;
    this.apply(move, increment);
    // A reply costs no polling time. Only the resulting position can authorize it.
    if (queued && this.state.moves.includes(queued)) {
      this.replyTo = move;
      this.apply(queued, increment);
    }
    return true;
  }

  private apply(move: string, increment: number) {
    this.game.move({ from: move.slice(0,2), to: move.slice(2,4), promotion: move[4] });
    this.clock[this.state.turn] += increment * 1000;
    const next = snapshot(this.game, this.state.ply + 1, move.slice(0,4));
    if (next.result) this.finish(next.result);
    this.state = next;
  }
}

function standings(players: Player[]) {
  const rows = players.map(p => ({
    name: p.name, points: p.points, wins: p.wins, draws: p.draws, losses: p.losses,
    byes: p.byes, withdrawn: p.withdrawn, rank: 0,
    strength: p.opponents.reduce((sum, opponent) => sum + opponent.points, 0),
  }));
  const compare = (a: typeof rows[number], b: typeof rows[number]) =>
    Number(a.withdrawn) - Number(b.withdrawn) || b.points - a.points ||
    b.wins - a.wins || b.strength - a.strength;
  rows.sort(compare);
  rows.forEach((row, i) => {
    const prev = rows[i-1];
    row.rank = prev && compare(prev, row) === 0 ? prev.rank : i + 1;
  });
  return rows;
}

type Pair = [Player, Player];

// Look ahead so pairing the leading players doesn't force the last two to replay.
// Bound the search for depleted fields, then allow the least frequent rematch.
function pairByScore(pool: Player[]): Pair[] {
  let budget = 2000;
  function search(rest: Player[], allowRepeats: boolean): Pair[] | null {
    if (!rest.length) return [];
    if (!allowRepeats && --budget < 0) return null;
    const a = rest[0]!;
    const meetings = (b: Player) => a.opponents.filter(p => p === b).length;
    const choices = rest.slice(1).filter(b => allowRepeats || !a.opponents.includes(b));
    choices.sort((b,c) => meetings(b) - meetings(c) || c.points - b.points ||
      Math.abs(a.balance + b.balance) - Math.abs(a.balance + c.balance));
    for (const b of choices) {
      const next = search(rest.filter(p => p !== a && p !== b), allowRepeats);
      if (next) return [[a,b], ...next];
    }
    return null;
  }
  return search(pool, false) ?? search(pool, true)!;
}

function label(value: unknown) {
  return typeof value === "string" ? value.trim().slice(0,24) : "";
}
const bounded = (n: number, max: number, min=1) => Number.isInteger(n) && n>=min && n<=max;

export class Lobby {
  players: Player[];
  tables: Table[] = [];
  round = 0;
  next = 0;
  done = false;
  updated = Date.now();
  private duel = false;
  private rotation?: (Player | null)[];
  private revision = 0;
  private scores?: ReturnType<typeof standings>;

  constructor(public title: string, name: string, public minutes: number,
              public increment: number, public rounds: number, public capacity: number) {
    this.players = [new Player(name)];
  }

  static create({title,name,minutes=5,increment=0,rounds=5,capacity=32,tournament=false}:any) {
    if (!bounded(minutes,60) || !bounded(increment,30,0) || !bounded(rounds,9) ||
        !bounded(capacity,32,2) || (tournament && !label(name))) return null;
    return tournament ? new Lobby(label(title)||"School chess",label(name),minutes,increment,rounds,capacity)
      : new Lobby("","White",minutes,increment,1,2);
  }

  private changed() {
    this.scores = undefined;
    this.revision++;
    this.updated = Date.now();
  }

  signup(value: unknown, now: number) {
    const name = this.title ? label(value) : "Black";
    if (this.round || !name || this.players.length >= this.capacity ||
        this.players.some(p => p.name.toLowerCase() === name.toLowerCase())) return null;
    const seat = new Player(name);
    this.players.push(seat);
    this.changed();
    if (!this.title) this.start(now);
    return seat;
  }

  leave(p: Player, now: number) {
    if (!this.round) {
      this.players.splice(this.players.indexOf(p), 1);
    } else if (!this.done) {
      const table = this.tables.find(t => t.white === p || t.black === p);
      if (table) table.finish(table.white === p ? "Black wins by resignation" : "White wins by resignation");
      p.withdrawn = true;
      this.rotation = undefined;
    }
    this.changed();
    this.tick(now);
  }

  private pairings(pool: Player[]) {
    if (this.round === 1) {
      this.duel = pool.length === 2;
      if (this.title) {
        for (let i=pool.length-1; i>0; i--) {
          const j = randomInt(i+1);
          [pool[i],pool[j]] = [pool[j]!,pool[i]!];
        }
      }
      // If everyone can meet once within the round limit, use a full round robin.
      const cycle = pool.length % 2 ? pool.length : pool.length - 1;
      if (!this.duel && this.rounds >= cycle) {
        this.rounds = cycle;
        this.rotation = pool.length % 2 ? [...pool, null] : pool;
      }
    }
    if (this.duel && this.round > 1) {
      const previous = this.tables[0]!;
      return [[previous.black, previous.white] as Pair];
    }
    if (this.rotation) {
      const ring = this.rotation;
      const pairs: Pair[] = [];
      for (let i=0; i<ring.length/2; i++) {
        const a = ring[i], b = ring[ring.length-1-i];
        if (a && b) pairs.push([a,b]);
        else this.bye((a ?? b)!);
      }
      ring.splice(1, 0, ring.pop()!);
      return pairs;
    }
    if (pool.length % 2) {
      const min = Math.min(...pool.map(p => p.byes));
      this.bye(pool.splice(pool.findLastIndex(p => p.byes === min), 1)[0]!);
    }
    return pairByScore(pool);
  }

  private bye(p: Player) {
    p.byes++;
    p.points++;
  }

  start(now: number) {
    this.round++;
    this.next = 0;
    const pool = this.players.filter(p => !p.withdrawn).sort((a,b) => b.points - a.points);
    this.tables = this.pairings(pool).map(([a,b]) => {
      if (a.balance > b.balance) [a,b] = [b,a];
      return new Table(a,b,this.minutes,now,() => this.changed());
    });
    this.changed();
  }

  tick(now: number) {
    if (!this.round || this.done) return;
    for (const table of this.tables) table.tick(now);
    if (this.tables.some(t => !t.state.result)) return;
    const remaining = this.players.filter(p => !p.withdrawn);
    if (this.round >= this.rounds || remaining.length < 2 ||
        (this.duel && remaining.some(p => p.wins > 0))) {
      this.done = true;
      this.next = 0;
      this.changed();
    } else if (!this.next) this.next = now + 10000;
    else if (now >= this.next) this.start(now);
  }

  view(p: Player, now: number, known?: string, watch?: number, round?: number) {
    const own = this.tables.find(t => t.white === p || t.black === p);
    // A board number is valid only for this round. Active players see only their game.
    const canWatch = !!this.title && !!this.round && (!own || !!own.state.result);
    const target = canWatch && round === this.round && typeof watch === "number" &&
      bounded(watch, this.tables.length) ? this.tables[watch - 1] : undefined;
    const watching = target && target !== own ? watch : undefined;
    const t = target ?? own;
    const color = own ? (own.white === p ? "w" : "b") : null;
    const premove = !watching && own && own.state.turn !== color ? own.premove : undefined;
    const revision = [this.revision, watching ?? 0, t?.state.ply ?? "-", premove].join(":");
    const live = { revision, clock: t?.clock, countdown: this.next ? Math.ceil((this.next-now)/1000) : 0 };
    if (known === revision) return { ...live, unchanged: true as const };
    const scores = this.scores ??= standings(this.players);
    return {
      ...live, unchanged: false as const,
      ...(t?.state || {}), color, ready: !!t, premove, replyTo:t?.replyTo,
      moves: watching ? [] : t?.state.moves ?? [],
      watching, ownResult: own?.state.result,
      boards: canWatch ? this.tables.flatMap((table,i) => table === own ? [] : [{
        id:i+1, white:table.white.name, black:table.black.name, result:table.state.result,
      }]) : [],
      white:t?.white.name, black:t?.black.name, minutes:this.minutes, increment:this.increment,
      round:this.round, rounds:this.rounds, done:this.done, capacity:this.capacity,
      host:this.players[0]===p, title:this.title, me:p.name,
      activeBoards: this.tables.filter(t => !t.state.result).length,
      standings: scores,
    };
  }
}
