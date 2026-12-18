import { expect, test, afterAll } from "bun:test";
import { Chess } from "chess.js";
import { bots } from "./bots";
import { chooseMove, playBot, stopEngine } from "./engine";
import { Lobby } from "./lobby";

afterAll(stopEngine);

test("Stockfish isolates concurrent positions and Max finds mate with either color", async () => {
  const max = bots.at(-1)!;
  const opening = new Chess(), black = new Chess(), white = new Chess();
  for (const m of ["f3","e5","g4"]) black.move(m);
  for (const m of ["e4","e5","Bc4","Nc6","Qh5","Nf6"]) white.move(m);
  const moves = await Promise.all([opening, black, white].map((g,i) =>
    chooseMove(g,i === 0 ? bots[5]! : max,() => 9000)));
  expect(opening.moves({verbose:true}).map(m=>m.lan)).toContain(moves[0]!);
  expect(moves.slice(1)).toEqual(["d8h4","h5f7"]);
  expect(await chooseMove(black,max,()=>0)).toBeNull();
},20000);

test("Max follows through on the queen sacrifice in Légal’s mate", async () => {
  const game = new Chess();
  for (const move of "e4 e5 Nf3 d6 Bc4 Bg4 Nc3 g6 Nxe5 Bxd1".split(" ")) game.move(move);
  const best = () => chooseMove(game, bots.at(-1)!, () => 18000);
  expect(await best()).toBe("c4f7");
  game.move("Bxf7+");
  expect(game.moves()).toEqual(["Ke7"]);
  game.move("Ke7");
  game.move((await best())!);
  expect(game.isCheckmate()).toBe(true);
},20000);

test("the bot keeps playing after a queued response, and stops at mate", async () => {
  const room = Lobby.practice({bot:"max",color:"w"},performance.now())!;
  const table = room.tables[0]!;
  table.play("f2f3",0);
  table.queue("g2g4",true);
  const line = ["e7e5","d8h4"];
  await playBot(room,async () => line.shift()!);
  expect(table.state.ply).toBe(4);
  expect(table.state.result).toBe("Black wins");
  expect(room.done).toBe(true);
});

test("a search finishing after resignation cannot move or score twice", async () => {
  const room = Lobby.practice({bot:"max",color:"b"},performance.now())!;
  const table = room.tables[0]!;
  const thinking = playBot(room,async () => "e2e4");
  table.finish("White wins by resignation");
  await thinking;
  expect(table.state.ply).toBe(0);
  expect(table.white.points).toBe(1);
  expect(room.done).toBe(true);
});
