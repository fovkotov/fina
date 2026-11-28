import { newId, type DbData, type Session } from "./db.js";
import { JUMP_HZ, JUMP_MAX_SECONDS, JUMP_MONTHLY_LIMIT, verifyJump } from "./jump-engine.js";

const MONTH_ZONE = "Europe/Moscow";
const PRIZE_CENTS = 50_000;
const RUN_TTL_MS = (JUMP_MAX_SECONDS + 15 * 60) * 1000;

export type JumpRun = {
  id: string;
  requestId: string;
  householdId: string;
  memberId: string;
  month: string;
  round?: number;
  seed: number;
  startedAt: number;
  score?: number;
};

function monthOf(now: number) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: MONTH_ZONE,
    year: "numeric",
    month: "2-digit",
  }).format(now);
}

function best(runs: JumpRun[], memberId: string) {
  return Math.max(-1, ...runs.filter((run) => run.memberId === memberId).map((run) => run.score ?? -1));
}

function roundKey(householdId: string, month: string) {
  return `${householdId}:${month}`;
}

function prizeId(householdId: string, month: string, round: number) {
  return `jump-prize:${roundKey(householdId, month)}${round ? `:${round}` : ""}`;
}

function recordPrize(data: DbData, householdId: string, id: string, month: string, loser: string, winner: string, now: number, occurredAt = now) {
  if (!data.transactions.some((tx) => tx.id === id)) {
    data.transactions.push({
      id, household_id: householdId, account: "rocket",
      type: "transfer", member_id: loser, to_member_id: winner,
      amount_cents: PRIZE_CENTS, note: `Приз за Doodle Jump · ${month}`,
      occurred_at: new Date(occurredAt).toISOString(),
      created_at: new Date(now).toISOString(), created_by: null,
    });
  }
}

function activeRound(data: DbData, session: Session, now: number) {
  const month = monthOf(now);
  const key = roundKey(session.household_id, month);
  const round = data.jumpRounds?.[key] ?? 0;
  const runs = (data.jumpRuns ?? []).filter((run) => run.householdId === session.household_id && run.month === month && (run.round ?? 0) === round);
  const own = runs.filter((run) => run.memberId === session.member_id);
  return { month, key, round, runs, own };
}

function roundWinner(data: DbData, session: Session, now: number, state: ReturnType<typeof activeRound>) {
  if (state.own.length < JUMP_MONTHLY_LIMIT || state.own.some((run) => run.score == null && now - run.startedAt < RUN_TTL_MS)) return null;
  const opponents = data.members.filter((member) => member.household_id === session.household_id && member.id !== session.member_id);
  if (opponents.length !== 1) return null;
  return best(state.runs, opponents[0].id) > Math.max(0, best(state.own, session.member_id)) ? opponents[0] : null;
}

export function restartJump(data: DbData, session: Session, now: number, expectedMonth: string, expectedRound: number) {
  const state = activeRound(data, session, now);
  if (state.month !== expectedMonth || state.round !== expectedRound) return false;
  const winner = roundWinner(data, session, now, state);
  if (!winner) return false;
  const id = prizeId(session.household_id, state.month, state.round);
  if (data.jumpSettled?.includes(id)) return false;
  recordPrize(data, session.household_id, id, state.month, session.member_id, winner.id, now);
  (data.jumpSettled ??= []).push(id);
  (data.jumpRounds ??= {})[state.key] = state.round + 1;
  return true;
}

export function settleJump(data: DbData, householdId: string, now: number) {
  const month = monthOf(now);
  const members = data.members.filter((m) => m.household_id === householdId);
  if (members.length !== 2) return false;
  const [a, b] = members;
  const old = (data.jumpRuns ?? []).filter((run) => run.householdId === householdId && run.month < month);
  const groups = new Map<string, JumpRun[]>();
  for (const run of old) {
    const id = prizeId(householdId, run.month, run.round ?? 0);
    const group = groups.get(id) ?? [];
    group.push(run);
    groups.set(id, group);
  }
  let changed = false;
  for (const [id, runs] of groups) {
    if (data.jumpSettled?.includes(id) || data.transactions.some((tx) => tx.id === id)) continue;
    if (runs.some((run) => run.score == null && now - run.startedAt < RUN_TTL_MS)) continue;
    const sa = best(runs, a.id);
    const sb = best(runs, b.id);
    if (sa >= 0 && sb >= 0 && sa !== sb) {
      const period = runs[0].month;
      const [year, number] = period.split("-").map(Number);
      recordPrize(data, householdId, id, period, sa > sb ? b.id : a.id, sa > sb ? a.id : b.id, now, Date.UTC(year, number, 1) - 3 * 3600000);
    }
    (data.jumpSettled ??= []).push(id);
    changed = true;
  }
  return changed;
}

export function jumpStatus(data: DbData, session: Session, now: number) {
  const state = activeRound(data, session, now);
  const { month, round, runs, own } = state;
  const members = data.members.filter((m) => m.household_id === session.household_id);
  const prizes = data.transactions
    .filter((tx) => tx.household_id === session.household_id && tx.id.startsWith("jump-prize:"))
    .sort((a, b) => b.occurred_at.localeCompare(a.occurred_at));
  const prize = prizes[0];
  return {
    month,
    round,
    canRestart: Boolean(roundWinner(data, session, now, state)),
    remaining: Math.max(0, JUMP_MONTHLY_LIMIT - own.length),
    players: members.map((m) => ({ id: m.id, name: m.name, best: Math.max(0, best(runs, m.id)), used: runs.filter((run) => run.memberId === m.id).length })),
    prize: prize ? { winner: members.find((m) => m.id === prize.to_member_id)?.name, month: prize.id.match(/\d{4}-\d{2}/)?.[0], id: prize.id } : null,
  };
}

export function startJump(data: DbData, session: Session, requestId: string, now: number) {
  const { month, round, own } = activeRound(data, session, now);
  const runs = (data.jumpRuns ??= []);
  const existing = runs.find((run) => run.householdId === session.household_id && run.memberId === session.member_id && run.requestId === requestId);
  if (existing) {
    if (existing.month !== month || (existing.round ?? 0) !== round || existing.score != null || now - existing.startedAt >= RUN_TTL_MS) return null;
    return { run: existing, created: false };
  }
  if (own.length >= JUMP_MONTHLY_LIMIT) return null;
  let seed = 2166136261;
  for (const char of `${session.household_id}/${month}/${round}/${own.length}`) seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  const run = { id: newId(), requestId, householdId: session.household_id, memberId: session.member_id, month, round, seed: seed >>> 0, startedAt: now };
  runs.push(run);
  return { run, created: true };
}

export function finishJump(data: DbData, session: Session, id: string, tape: string, now: number) {
  const run = data.jumpRuns?.find((item) => item.id === id && item.householdId === session.household_id && item.memberId === session.member_id);
  if (!run) return null;
  if (run.score != null) return { score: run.score, changed: false };
  if (data.jumpSettled?.includes(prizeId(run.householdId, run.month, run.round ?? 0))) return null;
  if (now - run.startedAt >= RUN_TTL_MS || tape.length * 1000 / JUMP_HZ > now - run.startedAt + 1000) return null;
  const score = verifyJump(run.seed, tape);
  if (score == null) return null;
  run.score = score;
  return { score, changed: true };
}
