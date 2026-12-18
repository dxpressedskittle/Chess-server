import qrcode from "qrcode-generator";
import { roster } from "./bots";
import { playBot } from "./engine";
import { Lobby } from "./lobby";
import { clientFiles } from "./client";
import { randomInt } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";

const rooms = new Map<string, Lobby>();
// Six characters from 32 symbols give 2^30 codes without 0/O or 1/I.
const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
function newRoomCode() {
  let code: string;
  do {
    code = Array.from({length: 6}, () => alphabet[randomInt(alphabet.length)]).join("");
  } while (rooms.has(code));
  return code;
}

setInterval(()=>{
  const now=performance.now();
  for(const room of rooms.values()) room.tick(now);
},500).unref();
const limits = new Map<string, number>();
// Keep shared school addresses usable. Only verified seats get a personal budget.
function exceeded(bucket: string, maximum: number) {
  const count = (limits.get(bucket) ?? 0) + 1;
  limits.set(bucket, count);
  return count > maximum;
}
const lifetime = 2 * 60 * 60 * 1000;
setInterval(() => {
  limits.clear();
  for (const [code, room] of rooms) {
    if (Date.now() - room.updated >= lifetime) rooms.delete(code);
  }
}, 60000).unref();

const headers = {
  "Cache-Control": "no-store",
  "X-Content-Type-Options": "nosniff",
  "Content-Security-Policy": "default-src 'self'; img-src 'self' data:; frame-ancestors 'none'; base-uri 'none'; object-src 'none'",
  "Referrer-Policy": "no-referrer",
};
const fail = (status: number, error: string) => Response.json({ error }, { status, headers });

function action(data: any, key: string, origin:string) {
  const { action, move, ply, round=1 } = data;
  const now=performance.now();
  const reply=(value:object)=>Response.json(value,{headers});
  if(action==="create" || action==="bot") {
    if(rooms.size>=100) return fail(503,"Server full");
    const room=action==="bot" ? Lobby.practice(data,now) : Lobby.create(data);
    if(!room) return fail(400,action==="bot" ? "Check bot, color and time settings" : "Check your name and time settings");
    const code = newRoomCode();
    rooms.set(code, room);
    if (room.bot) {
      void playBot(room);
      return reply({code, token:room.players[0]!.token});
    }
    const qr = qrcode(0, "M");
    qr.addData(origin + "/?join=" + code);
    qr.make();
    return reply({code, token:room.players[0]!.token, qr:qr.createDataURL(6)});
  }
  const code = typeof data.code === "string" ? data.code.trim().toUpperCase() : "";
  const room = rooms.get(code);
  if(!room || Date.now()-room.updated>=lifetime) return fail(404,"Room unavailable");
  if(action==="join") {
    if(room.title && !data.name) return fail(422,"Enter your name to join the tournament");
    const seat=room.signup(data.name,now);
    if(!seat) return fail(409,"Room closed, full or name already taken");
    return reply({code,token:seat.token});
  }
  const player=room.players.find(p=>p.token===key);
  if(!player || player.withdrawn) return fail(403,"Invalid session");
  if(exceeded("seat:"+key,240)) return fail(429,"Too many requests");
  room.tick(now);
  if(action==="leave") {
    if(!room.round && room.players[0]===player) rooms.delete(code);
    else {
      room.leave(player,now);
      if (room.bot) rooms.delete(code);
    }
    return reply({left:true});
  }
  if(action==="start") {
    if(room.players[0]!==player) return fail(403,"Only the host can start");
    if(room.round || room.players.length<2) return fail(409,"Wait for another player");
    room.start(now);
  } else if(action==="move" || action==="resign" || action==="premove") {
    const table=room.tables.find(t=>t.white===player || t.black===player);
    if(!table || table.state.result || round!==room.round || ply!==table.state.ply)
      return fail(409,"Game changed");
    const white = table.white === player;
    const myTurn = table.state.turn === (white ? "w" : "b");
    if(action==="resign") table.finish(white?"Black wins by resignation":"White wins by resignation");
    else if(action==="premove") {
      if(myTurn) return fail(409,"Already your turn");
      if(!table.queue(move, data.append === true)) return fail(400,"Invalid premove");
    } else {
      if(!myTurn) return fail(409,"Not your turn");
      if(!table.play(move,room.increment)) return fail(400,"Illegal move");
    }
    room.updated=Date.now();
    room.tick(now);
    if (room.bot && action==="move") void playBot(room);
  } else if(action!=="state") return fail(400,"Unknown action");
  return reply(action === "state"
    ? room.view(player,now,data.revision,data.watch,data.round)
    : room.view(player,now));
}

// Render terminates TLS and forwards requests to a private HTTP port.
// Only use its configured public origin for browser requests and invitations.
const renderHost = Bun.env.RENDER_EXTERNAL_HOSTNAME;
const publicOrigin = renderHost ? "https://" + renderHost : undefined;
if (Bun.env.RENDER === "true" && !renderHost) throw Error("Missing Render hostname");

const localClient = join(import.meta.dir, "../../projects/Games/Chess");
const dir = !renderHost && existsSync(localClient) ? localClient : join(import.meta.dir, "../dist/chess");
const files = new Set(clientFiles);
for (const file of new Bun.Glob("UI sounds/*.wav").scanSync({ cwd: dir })) files.add(file);

const hostname = renderHost ? "0.0.0.0" : Bun.env.CHESS_HOST || "127.0.0.1";
const port = Number(Bun.env.PORT || 3100);
const cert = Bun.env.CHESS_CERT, key = Bun.env.CHESS_KEY;
if (!!cert !== !!key) throw Error("Set both CHESS_CERT and CHESS_KEY");
export const server = Bun.serve({
  hostname, port, maxRequestBodySize: 1024,
  tls: cert && key ? { cert: Bun.file(cert), key: Bun.file(key) } : undefined,
  async fetch(req, srv) {
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname === "/healthz") {
      return new Response("ok", { headers });
    }
    const expectedHost = renderHost || hostname;
    const expectedPort = renderHost ? 443 : srv.port;
    const defaultPort = renderHost || cert ? 443 : 80;
    if (url.hostname !== expectedHost || Number(url.port || defaultPort) !== expectedPort)
      return fail(403, "Wrong host");
    const origin = publicOrigin ?? url.origin;
    if (req.method === "GET") {
      if (url.pathname === "/bots") return Response.json(roster, { headers });
      const file = url.pathname.slice(1).replaceAll("%20", " ") || "index.html";
      if (files.has(file)) return new Response(Bun.file(join(dir, file)), { headers });
    }
    if (url.pathname !== "/game" || req.method !== "POST") return fail(404, "Not found");
    if (req.headers.get("origin") !== origin || req.headers.get("content-type") !== "application/json")
      return fail(403, "Invalid origin or content type");
    const ip = srv.requestIP(req)?.address || "unknown";
    if (exceeded("ip:"+ip,6000)) return fail(429, "Too many requests");
    const body = await req.json().catch(() => null);
    if (!body || typeof body !== "object" || !("action" in body) || typeof body.action !== "string") return fail(400, "Invalid request");
    if (((body.action === "create" || body.action === "bot") && exceeded("create:"+ip,20)) ||
        (body.action === "join" && exceeded("join:"+ip,96)))
      return fail(429, "Try again in a minute");
    return action(body, req.headers.get("authorization")?.replace(/^Bearer /, "") || "",origin);
  },
});
console.log(publicOrigin ?? server.url.href);
