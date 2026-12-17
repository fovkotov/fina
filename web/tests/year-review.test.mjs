import test from "node:test";
import assert from "node:assert/strict";
import { yearReview } from "../src/lib/year-review.ts";

const tx = (day, amount, options = {}) => ({
  occurredAt: day + "T12:00:00", amountCents: amount * 100, type: "withdrawal", memberId: "a", ...options,
});
const values = rows => Object.fromEntries(yearReview(rows, 2026).map(s => [s.title, s.value]));

test("calendar records, shares and joint activity ignore unrelated rows", () => {
  const rows = [
    tx("2026-03-03", 1200), tx("2026-02-28", 200), tx("2026-03-01", 300),
    tx("2026-03-01", 100, { memberId: "b" }), tx("2026-02-27", 200),
    tx("2026-02-27", 400, { type: "deposit" }), tx("2026-02-26", 600, { type: "deposit" }),
    tx("2026-03-02", 20, { type: "interest" }), tx("2026-03-02", 999, { pending: true }),
    tx("2026-03-02", 999, { excludeFromSpending: true }), tx("2025-03-02", 999),
    tx("2026-03-02", 999, { type: "transfer" }),
  ];
  const stats = values(rows);
  assert.equal(Object.keys(stats).length, 23);
  assert.equal(stats["Дней подряд с тратами"], "3");
  assert.equal(stats["Рекордная пауза между тратами, дней"], "1");
  assert.equal(stats["Дней, когда тратили вдвоём"], "1");
  assert.equal(stats["Дней с пополнением и тратами"], "1");
  assert.equal(stats["Когда ушла половина всех трат"], "3 марта");
  assert.equal(stats["Самый дорогой месяц"], "март");
  assert.equal(stats["Самый дорогой день недели"], "вторник");
  assert.equal(stats["Медианная трата"], "200 ₽");
  assert.equal(stats["Траты до 500 ₽ включительно"], "800 ₽");
  assert.equal(stats["Доля трёх крупнейших трат"], "85%");
  assert.equal(stats["Какую долю трат покрыли начисления"], "1%");
  assert.equal(stats["Самое крупное пополнение"], "600 ₽");
});
test("ties, even median and sparse history", () => {
  const stats = values([tx("2026-01-01", 100), tx("2026-01-02", 300), tx("2026-02-01", 100), tx("2026-02-02", 300)]);
  assert.equal(stats["Самый дорогой месяц"], undefined);
  assert.equal(stats["Самый дорогой день недели"], undefined);
  assert.equal(stats["Медианная трата"], "200 ₽");
  assert.equal(Object.keys(values([tx("2026-03-02", 20, { type: "deposit" })])).length, 10);
});
