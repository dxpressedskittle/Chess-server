import { test, expect, afterAll } from "bun:test";

process.env.PORT = "0";
process.env.CHESS_HOST = "127.0.0.1";
delete process.env.CHESS_CERT;
delete process.env.CHESS_KEY;
const { server } = await import("./index");
afterAll(() => server.stop(true));

type Seat = {code: string, token: string};
async function send(action: string, seat?: Seat, move?: string, ply?: number, status = 200) {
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

import { Lobby } from "./lobby";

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
  expect(room.view(room.players[0]!,30000).standings.map(p=>p.rank)).toEqual([1,1,1]);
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
