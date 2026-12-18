// The browser picks an id. Only the server sets strength and search time.
// Below Stockfish 19's 1320 floor, sometimes play a simple one-ply move.
export const bots = [
  { name: "Pip",    rating: 400,  tier: "Beginner",     ms: 100, impulse: .72 },
  { name: "Moss",   rating: 600,  tier: "Beginner",     ms: 130, impulse: .52 },
  { name: "Wren",   rating: 800,  tier: "Improver",     ms: 160, impulse: .35 },
  { name: "Ivy",    rating: 1000, tier: "Improver",     ms: 190, impulse: .20 },
  { name: "Flint",  rating: 1200, tier: "Club",         ms: 220, impulse: .08 },
  { name: "River",  rating: 1400, tier: "Club",         ms: 260 },
  { name: "Nova",   rating: 1600, tier: "Club",         ms: 320 },
  { name: "Jasper", rating: 1800, tier: "Advanced",     ms: 400 },
  { name: "Luna",   rating: 2000, tier: "Expert",       ms: 500 },
  { name: "Orion",  rating: 2200, tier: "Master",       ms: 600 },
  { name: "Vega",   rating: 2400, tier: "Master",       ms: 750 },
  { name: "Atlas",  rating: 2600, tier: "Grandmaster",  ms: 900 },
  { name: "Lyra",   rating: 2800, tier: "Grandmaster",  ms: 1100 },
  { name: "Zenith", rating: 3000, tier: "Superhuman",   ms: 1400 },
  { name: "Stockfish", rating: null, tier: "Max",      ms: 2000 },
].map(bot => ({ ...bot, id: String(bot.rating ?? "max") }));

export type Bot = typeof bots[number];
export const roster = bots.map(({ id, name, rating, tier }) => ({ id, name, rating, tier }));
