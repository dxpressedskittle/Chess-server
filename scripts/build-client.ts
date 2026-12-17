import { mkdir } from "node:fs/promises";
import { join } from "node:path";
import { clientFiles } from "../src/client";

// Pin the browser client to the server protocol. Update this SHA with client changes.
const version = "1ade933e9a2d1c50ebd46b80f332cdf5e0924789";
const root = `https://raw.githubusercontent.com/dxpressedskittle/projects/${version}/Games/Chess/`;
const output = join(import.meta.dir, "../dist/chess");
await mkdir(join(output, "UI sounds"), { recursive: true });

await Promise.all(clientFiles.map(async file => {
  const response = await fetch(new URL(file, root), { signal: AbortSignal.timeout(30000) });
  if (!response.ok) throw new Error(`Cannot fetch ${file} (HTTP ${response.status})`);
  const bytes = new Uint8Array(await response.arrayBuffer());
  if (!bytes.length) throw new Error(`Empty file: ${file}`);
  await Bun.write(join(output, file), bytes);
}));
console.log(`Built chess client from projects@${version.slice(0,7)}`);
