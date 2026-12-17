import { mkdir } from "node:fs/promises";
import { join } from "node:path";

// Pin the browser client to the server protocol. Update this SHA with client changes.
const version = "14697fb96a070ce49b0ce820a5959c5b9629b484";
const root = `https://raw.githubusercontent.com/dxpressedskittle/projects/${version}/Games/Chess/`;
const output = join(import.meta.dir, "../dist/chess");
await mkdir(join(output, "UI sounds"), { recursive: true });

const files = ["index.html", "script.js", "style.css", "UI sounds/move-self.wav"];
await Promise.all(files.map(async file => {
  const response = await fetch(new URL(file, root), { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Cannot fetch ${file} (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error(`Empty file: ${file}`);
  await Bun.write(join(output, file), bytes);
}));
console.log(`Built chess client from projects@${version.slice(0,7)}`);
