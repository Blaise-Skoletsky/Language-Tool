import { Db, UserError } from './db.ts';
import { dayStart } from './scheduler.ts';

// Coins are paid for work that helps, and buy two things: a day off that keeps
// the streak, and looks for the app.

export const PAY = { card: 1, lesson: 20, checkpoint: 60, listen: 2, read: 15, talk: 2, write: 10, grammar: 25, draw: 2, lookalikes: 5, level: 200 } as const;
export type Reason = keyof typeof PAY;

export const SHOP = [
  { id: 'freeze', name: 'Day off', about: 'Keeps your streak if you miss one day', price: 80 },
  { id: 'theme:ember', name: 'Ember', about: 'Warm copper', price: 150 },
  { id: 'theme:orchid', name: 'Orchid', about: 'Violet and rose', price: 150 },
  { id: 'theme:moss', name: 'Moss', about: 'Deep forest green', price: 150 },
] as const;

export function pay(db: Db, langId: number, reason: Reason, now = Date.now()): number {
  // Talking and listening are paid by the turn, so cap what one day can bring in.
  const cap = { talk: 40, listen: 60, read: 45, draw: 40, write: 60, lookalikes: 20 }[reason as string];
  if (cap) {
    const today = db.get('SELECT COALESCE(SUM(amount), 0) AS n FROM coins WHERE reason = ? AND ts >= ?', reason, dayStart(now))!.n;
    if (today >= cap) return 0;
  }
  db.run('INSERT INTO coins (ts, lang_id, amount, reason) VALUES (?, ?, ?, ?)', now, langId, PAY[reason], reason);
  return PAY[reason];
}

export function wallet(db: Db) {
  const coins = db.get('SELECT COALESCE(SUM(amount), 0) AS n FROM coins')!.n as number;
  const bought = db.all('SELECT reason, COUNT(*) AS n FROM coins WHERE amount < 0 GROUP BY reason');
  const owned = bought.map((r) => String(r.reason)).filter((r) => r.startsWith('theme:'));
  const freezes = (bought.find((r) => r.reason === 'freeze')?.n ?? 0) - db.get("SELECT COUNT(*) AS n FROM coins WHERE reason = 'freeze used'")!.n;
  return { coins, owned, freezes, theme: db.setting('theme') };
}

export function buy(db: Db, id: string, now = Date.now()) {
  const item = SHOP.find((s) => s.id === id);
  if (!item) throw new UserError('That is not in the shop.');
  const w = wallet(db);
  if (w.owned.includes(id)) throw new UserError('You own that already.');
  if (w.coins < item.price) throw new UserError(`You need ${item.price - w.coins} more coins for that.`);
  db.run('INSERT INTO coins (ts, lang_id, amount, reason) VALUES (?, NULL, ?, ?)', now, -item.price, id);
  if (id.startsWith('theme:')) db.setSetting('theme', id);
  return wallet(db);
}

/** Days in a row with any practice, in any language. Uses a bought day off to bridge one missed day. */
export function streak(db: Db, now = Date.now()): { days: number; today: boolean } {
  const active = new Set<number>();
  for (const r of db.all('SELECT ts FROM coins WHERE amount >= 0 AND ts >= ?', now - 800 * 86_400_000)) active.add(dayStart(r.ts));
  for (const r of db.all('SELECT ts FROM reviews WHERE ts >= ?', now - 800 * 86_400_000)) active.add(dayStart(r.ts));
  const start = dayStart(now);
  const before = (d: number) => dayStart(d - 43_200_000);
  const yesterday = before(start);
  if (!active.has(yesterday) && active.has(before(yesterday)) && wallet(db).freezes > 0) {
    db.run("INSERT INTO coins (ts, lang_id, amount, reason) VALUES (?, NULL, 0, 'freeze used')", yesterday + 3_600_000);
    active.add(yesterday);
  }
  let days = 0;
  for (let d = active.has(start) ? start : yesterday; active.has(d); d = before(d)) days++;
  return { days, today: active.has(start) };
}
