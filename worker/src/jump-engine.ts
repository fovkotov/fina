export const JUMP_WIDTH = 360;
export const JUMP_HEIGHT = 580;
export const JUMP_HZ = 60;
export const JUMP_MONTHLY_LIMIT = 10;
export const JUMP_MAX_SECONDS = 30 * 60;
export const JUMP_MAX_TICKS = JUMP_HZ * JUMP_MAX_SECONDS;
export const JUMP_PLAYER_RADIUS = 13;
const JUMP_HEIGHT_MULTIPLIER = Math.sqrt(1.5);

export type PlatformKind = "normal" | "cracked" | "boots" | "helicopter";
type Platform = { x: number; y: number; width: number; kind: PlatformKind; broken?: boolean; motion?: { center: number; reach: number; speed: number; phase: number } };

export function createJump(seed: number) {
  return {
    seed: seed >>> 0,
    x: JUMP_WIDTH / 2,
    y: 64,
    vx: 0,
    vy: 8.6 * JUMP_HEIGHT_MULTIPLIER,
    peak: 64,
    camera: 0,
    platforms: [{ x: 125, y: 48, width: 110, kind: "normal" }] as Platform[],
    lastY: 48,
    lastX: 180,
    previousX: 180,
    ticks: 0,
    boots: 0,
    flight: 0,
    done: false,
  };
}

export type Jump = ReturnType<typeof createJump>;

function random(game: Jump) {
  game.seed = (Math.imul(game.seed, 1664525) + 1013904223) >>> 0;
  return game.seed / 4294967296;
}

function populate(game: Jump) {
  while (game.lastY < game.camera + JUMP_HEIGHT + 120) {
    const difficulty = Math.min(game.lastY / 4200, 1);
    const width = 87;
    game.lastY += 48 + difficulty * 5 + random(game) * 19;
    const previous = game.lastX;
    const offset = (random(game) - 0.5) * (115 + difficulty * 108);
    const nearEdge = game.lastX < 55 || game.lastX > 305;
    const wrapJump = game.lastY > 4500 && nearEdge && random(game) < 0.045;
    if (wrapJump) {
      game.lastX = game.lastX < 55 ? 316 : 44;
    } else {
      game.lastX = Math.max(44, game.previousX - 100, Math.min(316, game.previousX + 100, game.lastX + offset));
    }
    game.previousX = previous;
    const roll = random(game);
    const kind = game.lastY < 250 ? "normal"
      : roll < 0.035 ? "helicopter"
      : roll < 0.105 ? "boots"
      : roll < 0.29 + difficulty * 0.13 ? "cracked"
      : "normal";
    const center = game.lastX - width / 2;
    const reach = Math.min(14 + difficulty * 32, center, JUMP_WIDTH - width - center);
    const motion = kind === "normal" && game.lastY > 550 && reach > 8 && random(game) < 0.07 + difficulty * 0.28
      ? { center, reach, speed: 0.018 + difficulty * 0.032, phase: random(game) * Math.PI * 2 }
      : undefined;
    game.platforms.push({ x: center, y: game.lastY, width, kind, motion });
  }
}

export function stepJump(game: Jump, input: number) {
  if (game.done) return;
  game.ticks++;
  populate(game);
  for (const p of game.platforms) {
    if (p.motion) {
      const { center, reach, speed, phase } = p.motion;
      p.x = center + reach * Math.sin(game.ticks * speed + phase);
    }
  }
  game.vx += (input * 0.82 - game.vx) * 0.21;
  game.x = (game.x + game.vx + JUMP_WIDTH) % JUMP_WIDTH;
  const before = game.y;
  if (game.flight > 0) {
    game.flight--;
    game.vy = 11;
  } else {
    game.vy -= 0.36;
  }
  game.y += game.vy;
  for (const p of game.platforms) {
    if (p.kind !== "boots" && p.kind !== "helicopter") continue;
    const dx = Math.abs(game.x - (p.x + p.width / 2));
    const dy = Math.abs(game.y - (p.y + 12));
    if (Math.hypot(dx, dy) > JUMP_PLAYER_RADIUS + 12) continue;
    if (p.kind === "boots") {
      game.boots = 2;
      game.vy = Math.max(game.vy, 13.2);
    } else {
      game.flight = 108;
      game.vy = 11;
    }
    p.kind = "normal";
  }
  if (game.vy < 0) {
    for (let i = game.platforms.length - 1; i >= 0; i--) {
      const p = game.platforms[i];
      if (p.broken || before - JUMP_PLAYER_RADIUS < p.y || game.y - JUMP_PLAYER_RADIUS > p.y) continue;
      if (game.x + JUMP_PLAYER_RADIUS < p.x || game.x - JUMP_PLAYER_RADIUS > p.x + p.width) continue;
      game.y = p.y + JUMP_PLAYER_RADIUS;
      if (p.kind === "cracked") p.broken = true;
      game.vy = game.boots > 0 ? 13.2 : 8.9 * JUMP_HEIGHT_MULTIPLIER;
      if (game.boots > 0) game.boots--;
      break;
    }
  }
  game.peak = Math.max(game.peak, game.y);
  game.camera = Math.max(game.camera, game.y - JUMP_HEIGHT * 0.58);
  while (game.platforms.length && game.platforms[0].y < game.camera - 48) game.platforms.shift();
  game.done = game.y < game.camera - JUMP_PLAYER_RADIUS || game.ticks >= JUMP_MAX_TICKS;
}

export function jumpScore(game: Jump) {
  return Math.max(0, Math.floor(game.peak - 64));
}

export function verifyJump(seed: number, tape: string) {
  if (!tape.length || tape.length > JUMP_MAX_TICKS) return null;
  const game = createJump(seed);
  for (let i = 0; i < tape.length; i++) {
    const input = tape.charCodeAt(i) - 53;
    if (game.done || input < -5 || input > 5) return null;
    stepJump(game, input);
  }
  return game.done ? jumpScore(game) : null;
}
