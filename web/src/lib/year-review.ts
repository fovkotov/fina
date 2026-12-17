import type { Transaction } from "./api";

const rub = new Intl.NumberFormat("ru-RU", { maximumFractionDigits: 2 });
const money = (cents: number) => rub.format(cents / 100) + " ₽";
const date = (tx: Transaction) => new Date(tx.occurredAt);
const day = (tx: Transaction) => date(tx).toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
const sum = (rows: Transaction[]) => rows.reduce((total, tx) => total + tx.amountCents, 0);
const story = (title: string, value: string | number, joke: string) => ({ title, value: String(value), joke });

const percent = (part: number, total: number) => rub.format(100 * part / total) + "%";
const monthName = new Intl.DateTimeFormat("ru-RU", { month: "long" });
const weekday = new Intl.DateTimeFormat("ru-RU", { weekday: "long" });

// Local calendar dates, counted independently of daylight saving transitions.
function calendarDay(tx: Transaction) {
  const d = date(tx);
  return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate()) / 86400000;
}

function spendingStories(expenses: Transaction[], spent: number, deposits: Transaction[]) {
  if (!spent || expenses.length < 2) return [];
  const slides: ReturnType<typeof story>[] = [];
  const sorted = [...expenses].sort((a, b) => calendarDay(a) - calendarDay(b));
  const byDay = new Map<number, Transaction[]>();
  for (const tx of sorted) {
    const key = calendarDay(tx);
    const group = byDay.get(key) ?? [];
    group.push(tx);
    byDay.set(key, group);
  }
  const dates = [...byDay.keys()];
  const ranked = [...expenses].sort((a, b) => b.amountCents - a.amountCents);
  const mid = Math.floor(ranked.length / 2);
  const median = Math.round((ranked[mid].amountCents + ranked[ranked.length - mid - 1].amountCents) / 2);
  const mean = Math.round(spent / ranked.length);
  if (ranked.length >= 3) {
    slides.push(story("Медианная трата", money(median),
      `Средняя — ${money(mean)}. ${mean > median * 1.5 ? "Кто-то из крупных чеков опять сел на качели без очереди." : "Если выстроить чеки по росту, вот кто окажется в центре семейного фото."}`));
  }
  const small = expenses.filter(t => t.amountCents <= 50000);
  if (small.length >= 2) {
    slides.push(story("Траты до 500 ₽ включительно", money(sum(small)),
      `Списаний — ${small.length}. ${sum(small) > ranked[0].amountCents ? "Все эти «да там мелочь» собрались и обогнали самый большой чек года." : "По отдельности — «ой, да ладно». Вместе — уже повод сесть."}`));
  }
  if (ranked.length > 3) {
    const top = sum(ranked.slice(0, 3));
    slides.push(story("Доля трёх крупнейших трат", percent(top, spent),
      `Втроём они унесли ${money(top)}. ${top * 2 >= spent ? "Остальные чеки требуют пересмотреть распределение ролей." : "А основную кассу всё-таки собрала массовка."}`));
  }

  if (dates.length > 1) {
    let running = 0;
    let streak = 1, record = 1, end = 0, gap = 0, after = 0;
    let halfway: Transaction | undefined;
    for (const [i, key] of dates.entries()) {
      const group = byDay.get(key)!;
      running += sum(group);
      if (!halfway && running * 2 >= spent) halfway = group[0];
      if (!i) continue;
      const distance = key - dates[i - 1];
      streak = distance === 1 ? streak + 1 : 1;
      if (streak > record) { record = streak; end = i; }
      if (distance - 1 > gap) { gap = distance - 1; after = i; }
    }
    const label = (i: number) => day(byDay.get(dates[i])![0]);
    slides.push(story("Дней с тратами", dates.length,
      `В такой день в среднем уходило ${money(Math.round(spent / dates.length))}. Вот он, тариф «вышли из дома».`));
    if (halfway && dates.length >= 3) slides.push(story("Когда ушла половина всех трат", day(halfway),
      "К концу этого дня вы уже потратили минимум половину суммы за год. Антракт. В буфете принимают карты."));
    if (record >= 2) slides.push(story("Дней подряд с тратами", record,
      `С ${label(end - record + 1)} по ${label(end)}. ${record >= 7 ? "У карты даже по Трудовому кодексу есть вопросы." : "Duolingo хотел бы такую посещаемость."}`));
    if (gap > 0) slides.push(story("Рекордная пауза между тратами, дней", gap,
      `После ${label(after - 1)} следующее списание — только ${label(after)}. Карта успела забыть, как вас зовут.`));
    const joint = [...byDay.values()].filter(group => new Set(group.map(t => t.memberId).filter(Boolean)).size > 1);
    if (joint.length) slides.push(story("Дней, когда тратили вдвоём", joint.length,
      `В эти дни ушло ${money(sum(joint.flat()))}. Совместимость по гороскопу не проверяли. По выписке — полная.`));
    const payday = new Set(deposits.map(calendarDay));
    const same = dates.filter(d => payday.has(d));
    if (same.length) slides.push(story("Дней с пополнением и тратами", same.length,
      `В эти дни списали ${money(same.reduce((s, d) => s + sum(byDay.get(d)!), 0))}. У денег и вещей на стуле разный срок проживания.`));
  }
  for (const format of [monthName, weekday]) {
    const totals = new Map<string, number>();
    for (const tx of expenses) {
      const key = format.format(date(tx));
      totals.set(key, (totals.get(key) ?? 0) + tx.amountCents);
    }
    const [first, second] = [...totals].sort((a, b) => b[1] - a[1]);
    if (!second || first[1] === second[1]) continue;
    slides.push(story(format === monthName ? "Самый дорогой месяц" : "Самый дорогой день недели",
      first[0], `${money(first[1])} — ${percent(first[1], spent)} всех трат. ${format === monthName ? "Остальные месяцы просили напомнить, что бюджет был общий." : "Предлагаем вычеркнуть из календаря. Для начала карандашом."}`));
  }
  return slides;
}

export function reviewYears(rows: Transaction[]) {
  return [...new Set(rows.filter(t => !t.pending).map(t => date(t).getFullYear()).filter(Number.isFinite))]
    .sort((a, b) => b - a);
}

export function yearReview(rows: Transaction[], year: number) {
  const all = rows.filter(t => !t.pending && date(t).getFullYear() === year);
  const expenses = all.filter(t => t.type === "withdrawal" && !t.excludeFromSpending);
  const deposits = all.filter(t => t.type === "deposit");
  const transfers = all.filter(t => t.type === "transfer");
  const rewards = sum(all.filter(t => t.type === "interest" || t.type === "cashback"));
  const spent = sum(expenses);
  const added = sum(deposits);
  const biggest = expenses.reduce<Transaction | undefined>((best, t) =>
    !best || t.amountCents > best.amountCents ? t : best, undefined);
  const days = new Map<string, number>();
  const repeats = new Map<number, number>();
  for (const tx of expenses) {
    const key = day(tx);
    days.set(key, (days.get(key) ?? 0) + 1);
    repeats.set(tx.amountCents, (repeats.get(tx.amountCents) ?? 0) + 1);
  }
  const busiest = [...days].sort((a, b) => b[1] - a[1])[0];
  const repeat = [...repeats].sort((a, b) => b[1] - a[1])[0];
  const weekend = sum(expenses.filter(t => [0, 6].includes(date(t).getDay())));
  const delta = added - spent;

  const largestDeposit = deposits.reduce((max, t) => Math.max(max, t.amountCents), 0);
  return [
    story("Операций за год", all.length, all.length === 1
      ? "Одна операция. Мы растянули её на десять сторис. В Netflix уже звонят."
      : all.length < 50 ? "Короткометражка. В ролях вы, деньги и загадочный человек, который помнит, на что они ушли."
      : "Семейный сериал. В каждой серии деньги куда-то уходят, а вы всё равно смотрите баланс."),
    story("Закинули на счёт", money(added), !added
      ? "В этом сезоне счёт перешёл на фотосинтез."
      : deposits.length === 1 ? "Одним платежом. Как приданое, только без сервиза."
      : `Пополнений — ${deposits.length}. Столько раз вы сказали деньгам «теперь ты живёшь с нами».`),
    ...(deposits.length > 1 && added ? [story("Самое крупное пополнение", money(largestDeposit),
      `Сразу ${percent(largestDeposit, added)} всех пополнений. Баланс на секунду попросил называть его по имени-отчеству.`)] : []),
    story("Потратили", money(spent), !spent
      ? "По версии аналитики вы весь год ели дома. Даже дома."
      : spent > added ? "Съели все пополнения и попросили показать десертную карту."
      : spent === added ? "Копейка в копейку с пополнениями. Кто у вас там сидит с калькулятором у кассы?"
      : "Деньги ушли в хорошие руки. Судя по чекам, руки были чужие."),
    story("Самая большая трата", money(biggest?.amountCents ?? 0), biggest
      ? `${day(biggest)} ${biggest.amountCents * 2 > spent ? "одним махом ушло больше половины всех трат. Вы точно нажали «оплатить», а не «купить магазин»?" : "банк прислал пуш. По семейной традиции его сначала прочитали молча."}`
      : "Номинация свободна. Статуэтку тоже покупать не стали."),
    story("Больше всего списаний за день", busiest ? busiest[1] + "×" : "0", !busiest
      ? "Карта провела год в санатории. Полный покой, никаких прикосновений."
      : busiest[1] === 1 ? "Максимум одно в день. Карта у вас по рецепту?"
      : `${busiest[0]} карту ${busiest[1] >= 5 ? "проще было оставить у кассира и навещать по выходным." : "уже убрали в карман, но тут вспомнили про пакет."}`),
    story("Любимая сумма трат", repeat && repeat[1] > 1 ? money(repeat[0]) : "Нет такой", repeat && repeat[1] > 1
      ? `Таких списаний — ${repeat[1]}. Если это не подписка, то у вас с кассиром уже есть «мне как обычно».`
      : expenses.length > 1 ? "Ни одна сумма не повторилась. У каждой финансовой ошибки свой почерк."
      : "Для выявления привычки придётся ещё потратиться. Бухгалтер против."),
    story("Доля трат в выходные", spent ? rub.format(weekend * 100 / spent) + "%" : "—", !spent
      ? "У расходов весь год был выходной."
      : !weekend ? "В субботу и воскресенье деньги спали между вами. Никто не решился их разбудить."
      : weekend * 2 > spent ? "На два дня пришлось больше половины трат. А ведь в пятницу вы просто хотели погулять."
      : `${money(weekend)} за все субботы и воскресенья. Вот сколько стоит «давай хоть из дома выйдем».`),
    ...spendingStories(expenses, spent, deposits),
    story("Перевели друг другу", money(sum(transfers)), transfers.length
      ? `Переводов — ${transfers.length}. Деньги переехали на другую половину кровати. Семейный бюджет даже не проснулся.`
      : "Ни одного перевода. Фраза «я тебе потом скину» сохранила всю прелесть обещания."),
    story("Изи мани за год", money(rewards), !rewards
      ? "Пассивный доход был настолько пассивным, что даже не пришёл."
      : rewards >= spent && spent ? "Начисления покрыли все траты. У кого из вас банк записан как «папа»?"
      : `Деньги заработали деньги. На семейном совете им впервые разрешили сидеть за взрослым столом.`),
    ...(rewards > 0 && spent > 0 ? [story("Какую долю трат покрыли начисления", percent(rewards, spent),
      rewards >= spent ? "Деньги официально содержат семью. Пора выделить им комнату." : `После вычета начислений остаётся ${money(spent - rewards)} трат. Банк скинулся как тот друг, который брал только салат.`)] : []),
    story("Пополнения минус траты", (delta > 0 ? "+" : "") + money(delta), delta > 0
      ? "Семейные трусы выдержали. Резинка держит, в кармане звенит. В следующем году пришьём второй."
      : delta < 0 ? "Траты обогнали пополнения. Предлагаем назвать разницу «инвестиции в воспоминания» и больше не поднимать эту тему."
      : "Вышли в ноль. Семейные трусы идеально сошлись по шву."),
  ];
}
