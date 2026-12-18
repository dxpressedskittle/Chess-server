import { spawn, type ChildProcessWithoutNullStreams } from "node:child_process";
import { createInterface } from "node:readline";
import { randomInt } from "node:crypto";
import type { Chess } from "chess.js";
import type { Bot } from "./bots";
import type { Lobby } from "./lobby";

// One reusable, single-threaded UCI process. Search never blocks the game clocks.
let engine: ChildProcessWithoutNullStreams | undefined;
let idle: ReturnType<typeof setTimeout> | undefined;
let tail = Promise.resolve();
let pending = 0;

export function stopEngine() {
  clearTimeout(idle);
  engine?.kill();
  engine = undefined;
}

function startEngine() {
  const build = Bun.env.CHESS_ENGINE === "full" ? "single" : "lite-single";
  const path: string = require("stockfish").findEngine(build);
  const child = spawn(process.execPath, [path]);
  child.stderr.on("data", data => console.error("Stockfish:", data.toString()));
  child.on("exit", () => {
    if (engine === child) engine = undefined;
  });
  child.stdin.on("error", () => child.kill());
  child.stdin.write("uci\nsetoption name Hash value 16\nisready\n");
  return child;
}

function search(bot: Bot, moves: string[], ms: number) {
  clearTimeout(idle);
  const child = engine ??= startEngine();
  return new Promise<string>((resolve, reject) => {
    const lines = createInterface({ input: child.stdout });
    function finish(error?: Error, move?: string) {
      clearTimeout(timeout);
      child.off("error", finish);
      lines.off("close", closed);
      lines.close();
      if (error) {
        stopEngine();
        reject(error);
      } else {
        idle = setTimeout(stopEngine, 60000).unref();
        resolve(move!);
      }
    }
    const closed = () => finish(Error("Stockfish exited"));
    const timeout = setTimeout(() => finish(Error("Stockfish timed out")), 15000 + ms);
    child.once("error", finish);
    lines.once("close", closed);
    lines.on("line", line => {
      if (line.startsWith("bestmove ")) finish(undefined, line.split(" ")[1]);
    });
    // Reset options and hash between seats. Keep the move history for repetitions.
    child.stdin.write([
      "ucinewgame",
      "setoption name UCI_LimitStrength value " + (bot.rating !== null),
      "setoption name UCI_Elo value " + Math.max(1320, bot.rating ?? 3190),
      "position startpos" + (moves.length ? " moves " + moves.join(" ") : ""),
      "go movetime " + ms,
      "",
    ].join("\n"));
  });
}

function impulseMove(game: Chess) {
  const legal = game.moves({ verbose: true });
  const obvious = legal.filter(m => m.captured || m.promotion === "q" || m.san.includes("+"));
  const choices = obvious.length && randomInt(3) ? obvious : legal;
  return choices[randomInt(choices.length)]!.lan;
}

export function chooseMove(game: Chess, bot: Bot, clock: () => number) {
  pending++;
  const job = tail.then(async () => {
    const left = clock();
    if (left <= 0) return null;
    if (bot.impulse && Math.random() < bot.impulse) return impulseMove(game);
    // Shorten searches in time trouble or when multiple boards need the engine.
    const ms = Math.max(10, Math.floor(Math.min(bot.ms, left / 45, 3000 / pending)));
    return search(bot, game.history({ verbose:true }).map(m => m.lan), ms);
  });
  tail = job.then(() => { pending--; }, () => { pending--; });
  return job;
}

// Called once at creation and after each accepted human move. A legal premove
// can put the engine straight back on move without another HTTP request.
export async function playBot(room: Lobby, choose = chooseMove) {
  const table = room.tables[0]!;
  const bot = room.bot!;
  const color = table.white === room.players[0] ? "b" : "w";
  while (!table.state.result && table.state.turn === color) {
    const state = table.state;
    const remaining = () => state.result ? 0 : table.clock[color] - (performance.now() - table.since);
    try {
      // Leave time to see the position and queue replies, except in time trouble.
      // The delay runs outside the shared engine, on the bot's own clock.
      const pause = Math.min(1200, remaining() / 55);
      const [move] = await Promise.all([choose(table.game, bot, remaining), Bun.sleep(pause)]);
      const now = performance.now();
      room.tick(now);
      if (state.result || table.state !== state) return;
      if (!move || !table.play(move, room.increment)) throw Error("Invalid engine move");
      room.updated = Date.now();
      room.tick(now);
    } catch (error) {
      console.error(error);
      if (table.state === state) table.finish("Engine unavailable");
      room.tick(performance.now());
      return;
    }
  }
}
