import { test, expect, afterAll } from "bun:test";
import { stopEngine } from "./engine";
import { clientFiles } from "./client";
import { Lobby } from "./lobby";

delete process.env.RENDER;
delete process.env.RENDER_EXTERNAL_HOSTNAME;
process.env.PORT = "0";
process.env.CHESS_HOST = "127.0.0.1";
delete process.env.CHESS_CERT;
delete process.env.CHESS_KEY;
const { server } = await import("./index");
afterAll(() => { stopEngine(); return server.stop(true); });

type Seat = {code: string, token: string};
async function send(action: string, seat?: Seat, move?: string | null, ply?: number, status = 200) {
  const res = await fetch(new URL("/game",server.url), {
    method:"POST",
    headers: { origin:server.url.origin, "content-type":"application/json",
      authorization:"Bearer " + (seat?.token || "") },
    body:JSON.stringify({action, code:seat?.code, move, ply}),
  });
  expect(res.status).toBe(status);
  return await res.json() as any;
}

async function match() {
  const white = await send("create");
  const black = await send("join",{code:white.code,token:""});
  expect(black.token).not.toBe(white.token);
  return {white,black};
}

test("six-character codes work in either case and keep seats private", async () => {
  const host = await send("create");
  expect(host.code).toMatch(/^[A-HJ-NP-Z2-9]{6}$/);
  expect(host.qr).toStartWith("data:image/gif;base64,");
  const guest = await send("join", {code:" " + host.code.toLowerCase() + " ", token:""});
  expect(guest.code).toBe(host.code);
  expect((await send("state",guest)).color).toBe("b");
  await send("state",{code:host.code,token:""},undefined,undefined,403);
  await send("join",{code:host.code.slice(1),token:""},undefined,undefined,404);
});

test("the board and every client asset are served from the same origin", async () => {
  for (const file of clientFiles) {
    const response = await fetch(new URL(file, server.url));
    expect(response.status).toBe(200);
    expect((await response.arrayBuffer()).byteLength).toBeGreaterThan(0);
  }
});

test("rooms are private, seats are exclusive and keys are room specific", async () => {
  const {white,black} = await match();
  const other = await send("create");
  await send("state",{code:white.code,token:other.token},undefined,undefined,403);
  await send("join",white,undefined,undefined,409);
  const state = await send("state",black);
  expect(JSON.stringify(state)).not.toContain(white.token);
  for (const path of ["rooms","debug/rooms",".git/config","src/index.ts"])
    expect((await fetch(new URL(path,server.url))).status).toBe(404);
  expect((await fetch(new URL("game",server.url),{method:"POST",headers:{
    origin:"https://example.org","content-type":"application/json"
  },body:'{"action":"create"}'})).status).toBe(403);
});

test("rejects illegal, stale and out of turn moves and stops at mate", async () => {
  const {white,black} = await match();
  await send("move",white,"e2e5",0,400);
  await send("move",black,"e7e5",0,409);
  await send("move",white,"f2f3",0);
  await send("move",black,"e7e5",1);
  await send("move",white,"g2g4",0,409);
  await send("move",white,"g2g4",2);
  expect((await send("move",black,"d8h4",3)).result).toBe("Black wins");
  await send("move",white,"e2e4",4,409);
  expect((await send("state",white)).ply).toBe(4);
});

for (const [name,line,index,piece] of [
  ["castling","e2e4 e7e5 g1f3 b8c6 f1c4 g8f6 e1g1",61,"wr"],
  ["en passant","e2e4 a7a6 e4e5 d7d5 e5d6",27,null],
  ["underpromotion","a2a4 h7h5 a4a5 h5h4 a5a6 h4h3 a6b7 h3g2 b7a8n",0,"wn"],
  ["repetition","g1f3 g8f6 f3g1 f6g8 g1f3 g8f6 f3g1 f6g8",62,"wn"],
] as const) {
  test(name, async () => {
    const {white,black} = await match();
    for (const [ply,move] of line.split(" ").entries())
      await send("move",ply%2 ? black : white,move,ply);
    const state = await send("state",white);
    expect(state.board[index]).toBe(piece);
    if (name==="repetition") expect(state.result).toBe("Draw");
  });
}

test("server clocks pause before pairing, add increment and score timeout once", () => {
  const room=Lobby.create({minutes:1,increment:2})!;
  room.tick(80000);
  room.signup("",90000);
  const table=room.tables[0]!;
  room.tick(91000);
  expect(table.clock.w).toBe(59000);
  expect(table.play("e2e4",room.increment)).toBe(true);
  room.tick(151000);
  room.tick(180000);
  expect(table.clock.w).toBe(61000);
  expect(table.state.result).toBe("White wins on time");
  expect(table.white.points).toBe(1);
  expect(room.done).toBe(true);
});

test("odd roster gets rotating byes, automatic rounds and tied ranks", () => {
  const room=Lobby.create({name:"A",tournament:true,rounds:3,capacity:3,minutes:1})!;
  room.signup("B",0);
  expect(room.signup("b",0)).toBeNull();
  room.signup("C",0);
  expect(room.signup("D",0)).toBeNull();
  room.start(0);
  for(let i=0;i<3;i++) {
    expect(room.round).toBe(i+1);
    room.tables[0]!.finish("Draw");
    room.tick(i*10000);
    room.tick(i*10000+10000);
  }
  expect(room.done).toBe(true);
  expect(room.players.every(p=>p.points===2 && p.byes===1)).toBe(true);
  const final=room.view(room.players[0]!,30000);
  if (final.unchanged) throw Error("Expected full standings");
  expect(final.standings.map(p=>p.rank)).toEqual([1,1,1]);
});

test("only host can start, no late entries, invalid time rejected", async()=>{
  async function post(body:object,token="") {
    return fetch(new URL("/game",server.url),{method:"POST",
      headers:{origin:server.url.origin,"content-type":"application/json",authorization:"Bearer "+token},
      body:JSON.stringify(body)});
  }
  expect((await post({action:"create",minutes:-1})).status).toBe(400);
  const host=await (await post({action:"create",tournament:true,name:"Sam"})).json() as Seat;
  const guest=await (await post({action:"join",code:host.code,name:"Alex"})).json() as Seat;
  await send("start",guest,undefined,undefined,403);
  expect((await send("start",host)).round).toBe(1);
  expect((await post({action:"join",code:host.code,name:"Kay"})).status).toBe(409);
});

function tournament(count: number, rounds=5) {
  const room = Lobby.create({tournament:true, name:"Player 1", rounds, minutes:1})!;
  for (let i=2; i<=count; i++) room.signup("Player "+i, 0);
  room.start(0);
  return room;
}

function fullView(room: Lobby, index=0, watch?: number, round=room.round) {
  const view = room.view(room.players[index]!,0,undefined,watch,round);
  if (view.unchanged) throw Error("Expected a full view");
  return view;
}

test("two players stop at the first decisive result, including timeout", () => {
  const room = tournament(2);
  const first = room.tables[0]!;
  first.finish("Stalemate");
  room.tick(0);
  expect(room.done).toBe(false);
  room.tick(10000);
  expect(room.tables[0]!.white).toBe(first.black);
  room.tick(70000);
  room.tick(90000);
  expect(room.round).toBe(2);
  expect(room.done).toBe(true);
  expect(room.next).toBe(0);
  const winner = fullView(room).standings[0]!;
  expect(winner.name).toBe(first.white.name);
  expect([winner.points,winner.wins,winner.draws,winner.losses]).toEqual([1.5,1,1,0]);
});

test("two players can share first after drawing the last allowed game", () => {
  const room = tournament(2,1);
  room.tables[0]!.finish("Draw");
  room.tick(0);
  expect(room.done).toBe(true);
  expect(fullView(room).standings.map(row=>row.rank)).toEqual([1,1]);
});

test("four players finish after three rounds, meeting every opponent once", () => {
  const room = tournament(4);
  for (let i=0;i<3;i++) {
    for (const t of room.tables) t.finish("White wins");
    room.tick(i*10000);
    room.tick((i+1)*10000);
  }
  expect(room.done).toBe(true);
  expect(room.round).toBe(3);
  for (const p of room.players) expect(new Set(p.opponents).size).toBe(3);
});

test("ties use actual wins, then opponents' points, then shared ranks", () => {
  const room = tournament(6,2);
  const [a,b,c,d] = room.players as [typeof room.players[number],typeof room.players[number],
    typeof room.players[number],typeof room.players[number]];
  for (const p of [a,b,c,d]) p.points=1;
  a.wins=b.wins=c.wins=1;
  d.draws=2;
  a.opponents.push(d);
  b.opponents.push(d);
  c.opponents.push(room.players[4]!);
  expect(fullView(room).standings.map(p=>p.rank)).toEqual([1,1,3,4,5,5]);
});

test("only finished players or byes can watch and a new round clears the choice", () => {
  const room = tournament(5,2);
  const [mine,other] = [room.tables[0]!,room.tables[1]!];
  const index = room.players.indexOf(mine.white);
  const bye = room.players.findIndex(p=>p.byes===1);
  expect(fullView(room,bye,2).watching).toBe(2);
  expect(fullView(room,index,2).watching).toBeUndefined();
  mine.finish("Black wins by resignation");
  room.tick(10);
  const watching = fullView(room,index,2);
  expect(watching.watching).toBe(2);
  expect(watching.moves).toEqual([]);
  expect(watching.activeBoards).toBe(1);
  expect(room.next).toBe(0);
  expect(other.play("e2e4",0)).toBe(true);
  expect(fullView(room,index,2).board![36]).toBe("wp");
  expect(fullView(room,index).board![36]).toBeNull();
  other.finish("Draw");
  room.tick(500);
  room.tick(10500);
  expect(room.round).toBe(2);
  expect(fullView(room,index,2,1).watching).toBeUndefined();
});

test("withdrawing concedes only an unfinished game and prevents future pairings", () => {
  const room = tournament(4);
  const table = room.tables[0]!;
  room.leave(table.white,0);
  expect(table.black.points).toBe(1);
  room.tables[1]!.finish("Draw");
  room.tick(10);
  room.tick(10010);
  expect(room.tables.length).toBe(1);
  expect(room.tables.some(t=> t.white===table.white || t.black===table.white)).toBe(false);
  expect(fullView(room).standings.at(-1)!.withdrawn).toBe(true);
});

test("32 seats on a shared address can join, poll for a minute and play concurrently", async () => {
  async function api(body: object, seat?: Seat, expected=200) {
    const response = await fetch(new URL("/game",server.url), {
      method:"POST", headers:{origin:server.url.origin,"content-type":"application/json",
        authorization:"Bearer "+(seat?.token || "")},
      body:JSON.stringify({code:seat?.code,...body}),
    });
    if (response.status!==expected) throw Error("Unexpected HTTP "+response.status);
    return await response.json() as any;
  }
  const host = await api({action:"create",tournament:true,name:"Host"});
  const seats:Seat[] = [host,...await Promise.all(Array.from({length:31},(_,i) =>
    api({action:"join",code:host.code,name:"Guest "+i})))];
  await api({action:"join",code:host.code,name:"Overflow"},undefined,409);
  const initial = await api({action:"start"},host);
  expect(initial.activeBoards).toBe(16);
  expect(initial.standings).toHaveLength(32);
  const states = await Promise.all(seats.map(s=>api({action:"state"},s)));
  for (let i=0; i<60; i++) {
    const updates = await Promise.all(seats.map((s,j)=>api({action:"state",revision:states[j].revision},s)));
    expect(updates.every(u=>u.unchanged && u.clock && !u.standings && !u.board)).toBe(true);
  }
  const whites = seats.filter((_,i)=>states[i].color==="w");
  expect(whites).toHaveLength(16);
  await Promise.all(whites.map(s=>api({action:"move",round:1,ply:0,move:"e2e4"},s)));
  const moved = await Promise.all(seats.map((s,j)=>api({action:"state",revision:states[j].revision},s)));
  expect(moved.every(g=>g.ply===1 && g.turn==="b")).toBe(true);
  const seat = whites[0]!;
  const resigned = await api({action:"resign",round:1,ply:1},seat);
  const board = resigned.boards[0].id;
  const watched = await api({action:"state",round:1,watch:board},seat);
  expect(watched.watching).toBe(board);
  await api({action:"move",round:1,watch:board,ply:1,move:"e7e5"},seat,409);
  expect((await api({action:"state",round:1,watch:board},seat)).ply).toBe(1);
},15000);

test("premoves are private, replaceable and played once on the correct ply", async () => {
  const {white,black} = await match();
  const before = await send("state",white);
  await send("premove",white,"e2e4",0,409);
  await send("premove",black,"e2e4",0,400);
  await send("premove",black,"bad",0,400);
  await send("premove",black,"c7c5",0);
  expect((await send("state",black)).premove).toBe("c7c5");
  const hidden = await send("state",white);
  expect(hidden.premove).toBeUndefined();
  expect(hidden.revision).toBe(before.revision);
  await send("premove",black,"e7e5",0);
  const moved = await send("move",white,"e2e4",0);
  expect([moved.ply,moved.turn,moved.replyTo,moved.lastMove]).toEqual([2,"w","e2e4","e7e5"]);
  expect(moved.board[28]).toBe("bp");
  expect((await send("state",black)).premove).toBeUndefined();
  await send("premove",black,"g8f6",0,409);
  expect((await send("move",white,"g1f3",2)).ply).toBe(3);
});

test("cancelled or illegal premoves disappear without using a turn", async () => {
  const {white,black} = await match();
  await send("premove",black,"e7e5",0);
  await send("premove",black,null,0);
  expect((await send("move",white,"e2e4",0)).ply).toBe(1);
  await send("premove",white,"e4d5",1);
  const state = await send("move",black,"e7e5",1);
  expect(state.ply).toBe(2);
  expect(state.turn).toBe("w");
  expect((await send("state",white)).premove).toBeUndefined();
  await send("premove",black,"b8c6",2);
  await send("resign",white,undefined,2);
  expect((await send("state",black)).premove).toBeUndefined();
});

test("a premove can capture an incoming pawn and earns one increment", () => {
  const room = tournament(2);
  const board = room.tables[0]!;
  board.play("e2e4",2);
  board.queue("e4d5");
  board.tick(1000);
  expect(board.play("d7d5",2)).toBe(true);
  expect(board.state.board[27]).toBe("wp");
  expect(board.clock).toEqual({w:64000,b:61000});
  expect(board.state.ply).toBe(3);
});

test("checkmate and flag fall cancel any reply", () => {
  const room = tournament(4);
  const mate = room.tables[0]!, timeout = room.tables[1]!;
  for (const move of ["f2f3","e7e5","g2g4"]) mate.play(move,0);
  mate.queue("a2a3");
  mate.play("d8h4",0);
  expect(mate.state.result).toBe("Black wins");
  expect(mate.state.ply).toBe(4);
  expect(mate.premoves).toEqual([]);
  timeout.queue("a7a6");
  timeout.tick(60000);
  expect(timeout.premoves).toEqual([]);
  expect(timeout.state.result).toBe("Black wins on time");
});

test("premove lines stay private and execute one reply at a time", () => {
  const room = Lobby.create({increment:1})!;
  room.signup("",0);
  const t = room.tables[0]!;
  const revision = fullView(room,0).revision;
  expect(t.queue("e7e5",true)).toBe(true);
  expect(t.queue("e5e4",true)).toBe(true);
  expect(t.queue("e7e6",true)).toBe(false);
  expect(fullView(room,0).revision).toBe(revision);
  expect(fullView(room,0).premoves).toEqual([]);
  expect(fullView(room,1).premoves).toEqual(["e7e5","e5e4"]);
  t.play("d2d4",1);
  expect([t.state.ply, t.state.lastMove, t.state.turn]).toEqual([2,"e7e5","w"]);
  expect(fullView(room,1).premoves).toEqual(["e5e4"]);
  t.play("c2c4",1);
  expect([t.state.ply,t.state.lastMove,t.clock.b]).toEqual([4,"e5e4",302000]);
  expect(t.premoves).toEqual([]);
});

test("cancellation, an illegal reply or loss of a queued piece drops the continuation", () => {
  const room = Lobby.create({})!;
  room.signup("",0);
  const t = room.tables[0]!;
  for (let i=0;i<10;i++) expect(t.queue(i%2 ? "c6b8" : "b8c6",true)).toBe(true);
  expect(t.queue("e7e5",true)).toBe(false);
  t.queue(null);
  expect(t.premoves).toEqual([]);
  t.queue("e7d6",true);
  t.queue("g8f6",true);
  t.play("e2e4",0);
  expect(t.premoves).toEqual([]);
  t.play("d7d5",0);
  t.queue("g8f6",true);
  t.queue("d5d4",true);
  t.play("e4d5",0);
  expect(t.state.lastMove).toBe("g8f6");
  expect(t.premoves).toEqual([]);
});

test("bot games start immediately, validate settings and reserve the bot seat", async () => {
  const roster = await (await fetch(new URL("/bots",server.url))).json() as {id:string,rating:number|null}[];
  expect(roster.map(b=>b.rating)).toEqual([...Array.from({length:14},(_,i)=>400+200*i), null]);
  async function createBot(bot:string, color:string, expected:number) {
    const res = await fetch(new URL("/game",server.url), {
      method:"POST", headers:{origin:server.url.origin,"content-type":"application/json"},
      body:JSON.stringify({action:"bot",bot,color}),
    });
    expect(res.status).toBe(expected);
    return await res.json() as Seat;
  }
  await createBot("9999","w",400);
  await createBot("1400","blue",400);
  const seat = await createBot("1400","b",200);
  const initial = await send("state",seat);
  expect([initial.ready, initial.color, initial.bot]).toEqual([true,"b","1400"]);
  expect(initial.white).toContain("1400");
  await send("join",seat,undefined,undefined,409);
  await send("move",seat,"e2e4",0,409);
  let state = initial;
  for (let i=0; i<100 && !state.ply && !state.done; i++) {
    await Bun.sleep(100);
    state = await send("state",seat);
  }
  expect([state.ply,state.turn,state.done]).toEqual([1,"b",false]);
  expect(initial.moves).toContain(state.lastMove);
  await send("leave",seat);
  await send("state",seat,undefined,undefined,404);
},15000);
