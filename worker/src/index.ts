import {
  bearer,
  getSummary,
  issueSessionToken,
  listTransactions,
  loadDb,
  newId,
  requireSession,
  saveDb,
  verifyPin,
  type Account,
  type DbData,
  type Env,
  type TxType,
} from "./db.js";

import { finishJump, jumpStatus, restartJump, settleJump, startJump } from "./jump.js";

const TX_TYPES: TxType[] = [
  "deposit",
  "withdrawal",
  "interest",
  "cashback",
  "transfer",
];

function householdMember(
  data: DbData,
  householdId: string,
  memberId: string | null | undefined,
) {
  if (!memberId) return null;
  return (
    data.members.find(
      (m) => m.id === memberId && m.household_id === householdId,
    ) ?? null
  );
}

/** Внесения/списания — один участник; перевод — двое разных; начисления — никого. */
function assignTxParties(
  data: DbData,
  householdId: string,
  type: TxType,
  fromId: string | null | undefined,
  toId: string | null | undefined,
): { memberId: string | null; toMemberId: string | null; error?: string } {
  if (type === "deposit" || type === "withdrawal") {
    const member = householdMember(data, householdId, fromId);
    if (!member) return { memberId: null, toMemberId: null, error: "Участник не найден" };
    return { memberId: member.id, toMemberId: null };
  }
  if (type === "transfer") {
    const from = householdMember(data, householdId, fromId);
    const to = householdMember(data, householdId, toId);
    if (!from || !to) {
      return { memberId: null, toMemberId: null, error: "Участник не найден" };
    }
    if (from.id === to.id) {
      return { memberId: null, toMemberId: null, error: "Нельзя перевести себе" };
    }
    return { memberId: from.id, toMemberId: to.id };
  }
  return { memberId: null, toMemberId: null };
}

function corsHeaders(req: Request, env: Env): Record<string, string> {
  const origin = req.headers.get("origin") ?? "";
  const allowed = (env.ALLOWED_ORIGINS ?? "")
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);
  const allowOrigin =
    allowed.length === 0 || allowed.includes(origin) ? origin || "*" : allowed[0];
  return {
    "Access-Control-Allow-Origin": allowOrigin,
    "Access-Control-Allow-Methods": "GET,POST,PATCH,DELETE,OPTIONS",
    "Access-Control-Allow-Headers": "Authorization,Content-Type",
    "Access-Control-Max-Age": "86400",
    Vary: "Origin",
  };
}

function json(
  req: Request,
  env: Env,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      ...corsHeaders(req, env),
    },
  });
}

async function authorize(req: Request, env: Env) {
  const data = await loadDb(env);
  const auth = await requireSession(env, data, bearer(req));
  return { data, auth };
}

function serializeTx(data: DbData, tx: DbData["transactions"][number]) {
  const member = data.members.find((x) => x.id === tx.member_id);
  const toMember = data.members.find((x) => x.id === tx.to_member_id);
  const createdBy = data.members.find((x) => x.id === tx.created_by);
  return {
    id: tx.id,
    account: tx.account ?? "rocket",
    type: tx.type,
    amountCents: tx.amount_cents,
    note: tx.note,
    occurredAt: tx.occurred_at,
    createdAt: tx.created_at,
    memberId: tx.member_id,
    memberName: member?.name ?? null,
    memberAccent: member?.accent ?? null,
    toMemberId: tx.to_member_id ?? null,
    toMemberName: toMember?.name ?? null,
    createdByName: createdBy?.name ?? null,
    excludeFromSpending: tx.exclude_from_spending ?? false,
  };
}

async function login(req: Request, env: Env) {
  const body = (await req.json()) as {
    inviteCode?: string;
    pin?: string;
    memberName?: string;
  };
  const inviteCode = (body.inviteCode ?? "").trim().toUpperCase();
  const pin = (body.pin ?? "").trim();
  const memberName = (body.memberName ?? "").trim();
  if (!inviteCode || !pin || !memberName) {
    return json(req, env, { error: "Нужны inviteCode, pin и memberName" }, 400);
  }

  const data = await loadDb(env);
  const household = data.households.find((h) => h.invite_code === inviteCode);
  if (!household || !(await verifyPin(pin, household.pin_hash))) {
    return json(req, env, { error: "Неверный код или PIN" }, 401);
  }
  const member = data.members.find(
    (m) => m.household_id === household.id && m.name === memberName,
  );
  if (!member) {
    return json(req, env, { error: "Участник не найден. Выбери Аня или Андрей" }, 404);
  }

  // Подписанный токен — без PATCH в gist. Раньше запись сессии съедала ~1с на вход.
  // Список операций в ответ не кладём: шапка кабинета должна приехать без него.
  const { token, expiresAt } = await issueSessionToken(env, household.id, member.id);

  return json(req, env, {
    token,
    expiresAt,
    household: {
      id: household.id,
      name: household.name,
      inviteCode: household.invite_code,
    },
    member: { id: member.id, name: member.name, accent: member.accent },
    summary: getSummary(data, household.id),
    rev: data.rev ?? 0,
  });
}

async function createTransaction(req: Request, env: Env) {
  const { data, auth } = await authorize(req, env);
  if (!auth) return json(req, env, { error: "Unauthorized" }, 401);

  const body = (await req.json()) as {
    account?: Account;
    type?: TxType;
    amountCents?: number;
    amount?: number;
    note?: string;
    memberId?: string | null;
    toMemberId?: string | null;
    occurredAt?: string;
    excludeFromSpending?: boolean;
  };

  const account = body.account === undefined ? "rocket" : body.account;
  if (account !== "rocket" && account !== "yandex") {
    return json(req, env, { error: "Неизвестный счёт" }, 400);
  }

  const type = body.type;
  if (!type || !TX_TYPES.includes(type)) {
    return json(req, env, { error: "Некорректный type" }, 400);
  }

  let amountCents = body.amountCents;
  if (amountCents == null && body.amount != null) {
    amountCents = Math.round(Number(body.amount) * 100);
  }
  if (!amountCents || amountCents <= 0) {
    return json(req, env, { error: "Сумма должна быть больше нуля" }, 400);
  }

  const fromId =
    body.memberId ??
    (type === "deposit" || type === "withdrawal" || type === "transfer"
      ? auth.session.member_id
      : null);
  const parties = assignTxParties(
    data,
    auth.session.household_id,
    type,
    fromId,
    body.toMemberId,
  );
  if (parties.error) return json(req, env, { error: parties.error }, 400);

  const created = {
    id: newId(),
    account,
    household_id: auth.session.household_id,
    member_id: parties.memberId,
    to_member_id: parties.toMemberId,
    type,
    amount_cents: amountCents,
    note: (body.note ?? "").trim(),
    occurred_at: body.occurredAt
      ? new Date(body.occurredAt).toISOString()
      : new Date().toISOString(),
    created_by: auth.session.member_id,
    created_at: new Date().toISOString(),
  };
  data.transactions.push(created);
  await saveDb(env, data);

  return json(
    req,
    env,
    {
      transaction: serializeTx(data, created),
      summary: getSummary(data, auth.session.household_id),
      rev: data.rev ?? 0,
    },
    201,
  );
}

async function updateTransaction(req: Request, env: Env, id: string) {
  const { data, auth } = await authorize(req, env);
  if (!auth) return json(req, env, { error: "Unauthorized" }, 401);

  const tx = data.transactions.find(
    (t) => t.id === id && t.household_id === auth.session.household_id,
  );
  if (!tx) return json(req, env, { error: "Не найдено" }, 404);

  const body = (await req.json()) as {
    type?: TxType;
    amountCents?: number;
    amount?: number;
    note?: string;
    memberId?: string | null;
    toMemberId?: string | null;
    occurredAt?: string;
    excludeFromSpending?: boolean;
  };

  if (body.type !== undefined) {
    if (!TX_TYPES.includes(body.type)) {
      return json(req, env, { error: "Некорректный type" }, 400);
    }
    tx.type = body.type;
  }

  let amountCents = body.amountCents;
  if (amountCents == null && body.amount != null) {
    amountCents = Math.round(Number(body.amount) * 100);
  }
  if (amountCents != null) {
    if (!Number.isFinite(amountCents) || amountCents <= 0) {
      return json(req, env, { error: "Сумма должна быть больше нуля" }, 400);
    }
    tx.amount_cents = Math.round(amountCents);
  }

  if (body.note !== undefined) tx.note = (body.note ?? "").trim();
  if (body.excludeFromSpending !== undefined) {
    tx.exclude_from_spending = Boolean(body.excludeFromSpending);
  }

  if (body.occurredAt !== undefined) {
    const date = new Date(body.occurredAt);
    if (Number.isNaN(date.getTime())) {
      return json(req, env, { error: "Некорректная дата" }, 400);
    }
    tx.occurred_at = date.toISOString();
  }

  const fromId = body.memberId !== undefined ? body.memberId : tx.member_id;
  const toId = body.toMemberId !== undefined ? body.toMemberId : tx.to_member_id;
  const parties = assignTxParties(
    data,
    auth.session.household_id,
    tx.type,
    fromId,
    toId,
  );
  if (parties.error) return json(req, env, { error: parties.error }, 400);
  tx.member_id = parties.memberId;
  tx.to_member_id = parties.toMemberId;

  await saveDb(env, data);

  return json(req, env, {
    transaction: serializeTx(data, tx),
    summary: getSummary(data, auth.session.household_id),
    rev: data.rev ?? 0,
  });
}

async function deleteTransaction(req: Request, env: Env, id: string) {
  const { data, auth } = await authorize(req, env);
  if (!auth) return json(req, env, { error: "Unauthorized" }, 401);

  const idx = data.transactions.findIndex(
    (t) => t.id === id && t.household_id === auth.session.household_id,
  );
  if (idx < 0) return json(req, env, { error: "Не найдено" }, 404);
  data.transactions.splice(idx, 1);
  await saveDb(env, data);

  return json(req, env, {
    ok: true,
    summary: getSummary(data, auth.session.household_id),
    rev: data.rev ?? 0,
  });
}

async function route(req: Request, env: Env): Promise<Response> {
  const { pathname, searchParams } = new URL(req.url);
  const allAccounts = searchParams.get("accounts") === "all";
  const method = req.method.toUpperCase();

  if (method === "OPTIONS") {
    return new Response(null, { status: 204, headers: corsHeaders(req, env) });
  }

  if (pathname === "/api/health") {
    return json(req, env, { ok: true, service: "fina" });
  }

  if (pathname === "/api/auth/login" && method === "POST") {
    return login(req, env);
  }

  if (pathname === "/api/jump" && (method === "GET" || method === "POST")) {
    const { data, auth } = await authorize(req, env);
    if (!auth) return json(req, env, { error: "Unauthorized" }, 401);
    const now = Date.now();
    if (method === "GET") {
      if (settleJump(data, auth.session.household_id, now)) await saveDb(env, data);
      return json(req, env, jumpStatus(data, auth.session, now));
    }

    const body = await req.json() as { action?: string; requestId?: string; runId?: string; tape?: string; month?: string; round?: number };
    if (body.action === "restart" && typeof body.month === "string" && typeof body.round === "number") {
      if (!restartJump(data, auth.session, now, body.month, body.round)) {
        return json(req, env, { error: "Кон уже завершён или ещё может измениться результат" }, 409);
      }
      await saveDb(env, data);
      return json(req, env, jumpStatus(data, auth.session, now));
    }
    if (body.action === "start" && typeof body.requestId === "string" && /^[\w-]{16,64}$/.test(body.requestId)) {
      const started = startJump(data, auth.session, body.requestId, now);
      if (!started) return json(req, env, { error: "Попытки закончились или заход уже завершён" }, 409);
      const settled = settleJump(data, auth.session.household_id, now);
      if (started.created || settled) await saveDb(env, data);
      return json(req, env, {
        ...jumpStatus(data, auth.session, now),
        runId: started.run.id,
        seed: started.run.seed,
      });
    }
    if (body.action === "finish" && typeof body.runId === "string" && typeof body.tape === "string") {
      const finished = finishJump(data, auth.session, body.runId, body.tape, now);
      if (!finished) return json(req, env, { error: "Не удалось подтвердить результат захода" }, 422);
      const settled = settleJump(data, auth.session.household_id, now);
      if (finished.changed || settled) await saveDb(env, data);
      return json(req, env, { ...jumpStatus(data, auth.session, now), score: finished.score });
    }
    return json(req, env, { error: "Некорректный запрос игры" }, 400);
  }

  if (pathname === "/api/summary" && method === "GET") {
    const { data, auth } = await authorize(req, env);
    if (!auth) return json(req, env, { error: "Unauthorized" }, 401);
    if (settleJump(data, auth.session.household_id, Date.now())) await saveDb(env, data);
    return json(req, env, {
      ...getSummary(data, auth.session.household_id),
      rev: data.rev ?? 0,
    });
  }

  // Один round-trip на старт кабинета: summary + операции из одного loadDb.
  if (pathname === "/api/bootstrap" && method === "GET") {
    const { data, auth } = await authorize(req, env);
    if (!auth) return json(req, env, { error: "Unauthorized" }, 401);
    const householdId = auth.session.household_id;
    return json(req, env, {
      summary: getSummary(data, householdId),
      transactions: listTransactions(data, householdId, allAccounts).map((t) =>
        serializeTx(data, t),
      ),
      rev: data.rev ?? 0,
    });
  }

  if (pathname === "/api/transactions") {
    if (method === "GET") {
      const { data, auth } = await authorize(req, env);
      if (!auth) return json(req, env, { error: "Unauthorized" }, 401);
      if (settleJump(data, auth.session.household_id, Date.now())) await saveDb(env, data);
      const rows = listTransactions(data, auth.session.household_id, allAccounts).map((t) =>
        serializeTx(data, t),
      );
      return json(req, env, { transactions: rows, rev: data.rev ?? 0 });
    }
    if (method === "POST") return createTransaction(req, env);
  }

  const txMatch = pathname.match(/^\/api\/transactions\/([^/]+)$/);
  if (txMatch) {
    const id = decodeURIComponent(txMatch[1]);
    if (method === "PATCH") return updateTransaction(req, env, id);
    if (method === "DELETE") return deleteTransaction(req, env, id);
  }

  if (pathname === "/api/share" && method === "GET") {
    const { data, auth } = await authorize(req, env);
    if (!auth) return json(req, env, { error: "Unauthorized" }, 401);
    const household = data.households.find(
      (h) => h.id === auth.session.household_id,
    );
    if (!household) return json(req, env, { error: "Not found" }, 404);
    const webUrl = env.WEB_URL ?? new URL(req.url).origin;
    return json(req, env, {
      householdName: household.name,
      inviteCode: household.invite_code,
      webUrl: `${webUrl}/?invite=${household.invite_code}`,
      members: ["Аня", "Андрей"],
      hint: "Открой ссылку, введи PIN и выбери своё имя",
    });
  }

  return json(req, env, { error: "Not found" }, 404);
}

// Gist stores the whole ledger as one document. Serialize read–modify–write
// requests within the process so a game write cannot overwrite a ledger write.
let writes: Promise<unknown> = Promise.resolve();

/** Общий вход для обоих рантаймов: воркера Cloudflare и Node-функции Vercel. */
export async function handleApiRequest(req: Request, env: Env): Promise<Response> {
  try {
    if (req.method === "OPTIONS") return await route(req, env);
    const path = new URL(req.url).pathname;
    if (req.method === "GET" && !["/api/summary", "/api/jump", "/api/transactions"].includes(path)) {
      return await route(req, env);
    }
    const next = writes.then(() => route(req, env));
    writes = next.catch(() => undefined);
    return await next;
  } catch (e) {
    return json(req, env, { error: e instanceof Error ? e.message : "Error" }, 500);
  }
}

export default {
  fetch: handleApiRequest,
};
