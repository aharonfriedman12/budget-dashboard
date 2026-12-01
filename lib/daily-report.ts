// הודעת הבוקר בטלגרם — בניית התוכן (ללא רשת). מפרט: docs/DAILY_REPORT.md
// עיקרון: הקוד סופר, ה-AI כותב. כל מספר כאן מגיע מ-buildBudget (אותה פונקציה של הדשבורד)
// או מהארכיון/ניודים, ולא מחושב בשום מקום אחר.
import { buildBudget, cleanKey, parseCurrency, prevMonthKey, type BudgetSheets } from './budget';
import reportContext from '@/config/report-context.json';

export const DASHBOARD_URL = 'budget-dashboard-ten-teal.vercel.app';
const HEB_DAYS = ['א', 'ב', 'ג', 'ד', 'ה', 'ו', 'ש'];
const HEB_MONTHS = ['ינואר', 'פברואר', 'מרץ', 'אפריל', 'מאי', 'יוני', 'יולי', 'אוגוסט', 'ספטמבר', 'אוקטובר', 'נובמבר', 'דצמבר'];
const TRANSFER_WINDOW_START_DAYS = [15, 25];

// סדר התצוגה בהודעה + תווית קצרה. הזיהוי לפי מילה בשם הקטגוריה (כמו categoryStyle בדשבורד)
const CATS = [
  { key: 'סופר', icon: '🛒', label: 'סופר' },
  { key: 'מסעדות', icon: '🍽', label: 'מסעדות' },
  { key: 'קניות', icon: '🛍', label: 'קניות' },
  { key: 'חופשות', icon: '✈️', label: 'חופשות' },
  { key: 'דלק', icon: '⛽', label: 'תחבורה' },
];
const catMeta = (name: string) => CATS.find(c => name.includes(c.key));
const shortName = (name: string) => catMeta(name)?.label ?? name.trim();
const catOrder = (name: string) => { const i = CATS.findIndex(c => name.includes(c.key)); return i < 0 ? 99 : i; };

const fmt = (n: number) => new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Math.round(n));

export interface IsraelDate { y: number; m: number; d: number; weekday: number }

export function israelDate(date = new Date()): IsraelDate {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Asia/Jerusalem', year: 'numeric', month: 'numeric', day: 'numeric', weekday: 'short',
  }).formatToParts(date);
  const get = (t: string) => parts.find(p => p.type === t)?.value || '';
  const weekday = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'].indexOf(get('weekday'));
  return { y: Number(get('year')), m: Number(get('month')), d: Number(get('day')), weekday };
}

// תאריך מהגיליון (dd/mm/yyyy או מספר סידורי של Sheets) -> 'YYYY-MM-DD'
export function sheetDateKey(val: unknown): string | null {
  const s = String(val ?? '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  if (/^\d{5}$/.test(s)) {
    const dt = new Date(Date.UTC(1899, 11, 30) + Number(s) * 86400000);
    return dt.toISOString().slice(0, 10);
  }
  return null;
}
const isoKey = (y: number, m: number, d: number) => {
  const dt = new Date(Date.UTC(y, m - 1, d));
  return dt.toISOString().slice(0, 10);
};

export interface ReportResult {
  kind: 'daily' | 'closing';
  text: string;          // ההודעה בלי שכבת ה-AI
  aiInput: Record<string, unknown>; // מה שנשלח למודל (רק סכומים לפי קטגוריה)
}

// ---------- יום רגיל ----------
export function buildDailyReport(sheets: BudgetSheets, today: IsraelDate): ReportResult {
  const data = buildBudget(sheets, null); // החודש הנוכחי — בדיוק מה שהדשבורד מציג
  const daysInMonth = new Date(today.y, today.m, 0).getDate();
  const dayOfMonth = today.d;
  // אותן נוסחאות כמו ב-page.tsx
  const timeProgress = Math.round((dayOfMonth / daysInMonth) * 100);
  const expectedByNow = Math.round((data.totalBudget || 0) * dayOfMonth / daysInMonth);

  const cats = [...data.categories].sort((a, b) => catOrder(a.name) - catOrder(b.name));
  const lines: string[] = [];
  lines.push(`☀️ יום ${HEB_DAYS[today.weekday]}' ${dayOfMonth}.${today.m} · יום ${dayOfMonth} מתוך ${daysInMonth} (${timeProgress}% מהחודש)`);
  lines.push('');
  lines.push(`סה"כ: ${fmt(data.totalSpent)} ₪ מתוך ${fmt(data.totalBudget)} · קצב מתוכנן להיום: ${fmt(expectedByNow)} ₪`);
  for (const c of cats) {
    const meta = catMeta(c.name);
    const red = c.pct > timeProgress + 10; // אותו כלל של כרטיסי הקטגוריות בדשבורד
    const amount = c.left < 0 ? `חריגה ${fmt(-c.left)}` : `${fmt(c.left)} נותרו`;
    const detail = red ? ` (${c.pct}% נוצלו · ${timeProgress}% מהחודש עבר)` : '';
    lines.push(`${meta?.icon ?? '•'} ${shortName(c.name)}${red ? ' 🔴' : ''} · ${amount}${detail}`);
  }
  lines.push('');

  // אתמול
  const yDate = new Date(Date.UTC(today.y, today.m - 1, today.d - 1));
  const yKey = yDate.toISOString().slice(0, 10);
  const txs = data.recentTransactions.map(t => ({ ...t, key: sheetDateKey(t.date) }));
  const yTx = txs.filter(t => t.key === yKey);
  const yTotal = yTx.reduce((s, t) => s + t.amount, 0);
  lines.push(yTx.length === 0 ? 'אתמול לא נרשמו הוצאות' : `אתמול: ${yTx.length === 1 ? 'הוצאה אחת' : `${yTx.length} הוצאות`} · ${fmt(yTotal)} ₪`);

  // ניוד שבוצע אתמול
  const yTransfers = sheets.transferRows.filter(r => sheetDateKey(r?.[0]) === yKey && r?.[2] && r?.[3]);
  for (const r of yTransfers) {
    lines.push(`ניוד: ${fmt(parseCurrency(r[4]))} ₪ מ${shortName(String(r[2]))} ל${shortName(String(r[3]))}`);
  }
  if (TRANSFER_WINDOW_START_DAYS.includes(dayOfMonth)) lines.push('חלון הניודים פתוח היום ומחר');

  // 7 ימים אחרונים (אתמול ו-6 לפניו) — הקשר למודל בלבד
  const weekKeys = new Set(Array.from({ length: 7 }, (_, i) => isoKey(today.y, today.m, today.d - 1 - i)));
  const byCat = (list: typeof txs) => {
    const out: Record<string, number> = {};
    for (const t of list) { const n = shortName(t.category); out[n] = (out[n] || 0) + t.amount; }
    return out;
  };

  const aiInput = {
    kind: 'daily',
    dayOfMonth, daysInMonth, timeProgressPct: timeProgress,
    totals: { target: data.totalBudget, spent: data.totalSpent, left: data.totalLeft, plannedPaceToday: expectedByNow },
    categories: cats.map(c => ({
      name: shortName(c.name), targetUpdated: c.target, spent: c.spent, left: c.left,
      pctUsed: c.pct, quarterlyAvg: c.avg, aheadOfTime: c.pct > timeProgress + 10,
    })),
    yesterday: { count: yTx.length, total: yTotal, byCategory: byCat(yTx) },
    last7Days: { windowDays: 7, byCategory: byCat(txs.filter(t => t.key && weekKeys.has(t.key))) },
    transfersYesterday: yTransfers.map(r => ({ from: shortName(String(r[2])), to: shortName(String(r[3])), amount: parseCurrency(r[4]) })),
    context: reportContext,
  };
  return { kind: 'daily', text: lines.join('\n'), aiInput };
}

// ---------- ה-1 לחודש: סגירת החודש הקודם ----------
export function buildClosingReport(sheets: BudgetSheets, today: IsraelDate): ReportResult {
  const current = `${String(today.m).padStart(2, '0')}-${today.y}`;
  const month = prevMonthKey(current);
  const [mm, yyyy] = month.split('-').map(Number);

  const transfersOf = (key: string) => sheets.transferRows
    .filter(r => cleanKey(r?.[1]) === key && r?.[2] && r?.[3])
    .map(r => ({ from: String(r[2]).trim(), to: String(r[3]).trim(), amount: parseCurrency(r[4]) }));
  const transfers = transfersOf(month);

  const rows = sheets.archiveRows.filter(r => cleanKey(r?.[0]) === month && r?.[1]);
  if (rows.length === 0) throw new Error(`אין שורות בארכיון לחודש ${month}`);

  const cats = rows.map(r => {
    const name = String(r[1]).trim();
    const targetOriginal = parseCurrency(r[2]);
    const out = transfers.filter(t => t.from === name).reduce((s, t) => s + t.amount, 0);
    const inn = transfers.filter(t => t.to === name).reduce((s, t) => s + t.amount, 0);
    const targetUpdated = targetOriginal - out + inn; // כמו עמודה G בסיכום_מצב
    const actual = parseCurrency(r[3]);
    return { name, targetOriginal, targetUpdated, actual, diff: targetUpdated - actual, avg3: parseCurrency(r[5]) };
  }).sort((a, b) => catOrder(a.name) - catOrder(b.name));

  const totalTarget = cats.reduce((s, c) => s + c.targetUpdated, 0);
  const totalActual = cats.reduce((s, c) => s + c.actual, 0);
  const totalLeft = totalTarget - totalActual;

  const lines: string[] = [];
  lines.push(`📊 סגירת ${HEB_MONTHS[mm - 1]} ${yyyy}`);
  lines.push('');
  lines.push(`יעד מעודכן ${fmt(totalTarget)} · בפועל ${fmt(totalActual)} · ${totalLeft < 0 ? `חריגה ${fmt(-totalLeft)}` : `נותרו ${fmt(totalLeft)}`}`);
  for (const c of cats) {
    const over = c.actual > c.targetUpdated;
    lines.push(`${catMeta(c.name)?.icon ?? '•'} ${shortName(c.name)}${over ? ' 🔴' : ''} · ${fmt(c.actual)} / ${fmt(c.targetUpdated)}${over ? ` (חריגה ${fmt(c.actual - c.targetUpdated)})` : ''}`);
  }
  const tSum = transfers.reduce((s, t) => s + t.amount, 0);
  lines.push(transfers.length ? `ניודים בחודש: ${transfers.length} (סה"כ ${fmt(tSum)} ₪)` : 'ניודים בחודש: אין');

  // קטגוריה שמקבלת ניודים שוב ושוב — רק בסיכום החודשי (החלטה מ-25.11)
  const last3 = [month, prevMonthKey(month), prevMonthKey(prevMonthKey(month))];
  const repeatReceivers = cats
    .map(c => ({ name: c.name, months: last3.filter(k => transfersOf(k).some(t => t.to === c.name)).length }))
    .filter(x => x.months >= 2);
  for (const r of repeatReceivers) {
    lines.push(`⚠️ ${shortName(r.name)} קיבלה ניוד ב-${r.months} מתוך 3 החודשים האחרונים. ייתכן שהיעד נמוך מדי.`);
  }

  const aiInput = {
    kind: 'closing',
    month: `${HEB_MONTHS[mm - 1]} ${yyyy}`,
    totals: { targetUpdated: totalTarget, actual: totalActual, left: totalLeft },
    categories: cats.map(c => ({
      name: shortName(c.name), targetOriginal: c.targetOriginal, targetUpdated: c.targetUpdated,
      actual: c.actual, leftOrOver: c.diff, quarterlyAvg: c.avg3,
    })),
    transfers: { count: transfers.length, total: tSum, list: transfers.map(t => ({ from: shortName(t.from), to: shortName(t.to), amount: t.amount })) },
    repeatReceivers: repeatReceivers.map(r => ({ name: shortName(r.name), monthsOutOf3: r.months })),
    context: reportContext,
  };
  return { kind: 'closing', text: lines.join('\n'), aiInput };
}

export function buildReport(sheets: BudgetSheets, today: IsraelDate, mode?: 'daily' | 'closing'): ReportResult {
  const kind = mode ?? (today.d === 1 ? 'closing' : 'daily');
  return kind === 'closing' ? buildClosingReport(sheets, today) : buildDailyReport(sheets, today);
}

// ---------- בדיקת שכבת ה-AI ----------
// כל מספר בטקסט של המודל חייב להופיע בקלט. אחרת — זורקים את השכבה.
export function collectNumbers(obj: unknown, out = new Set<number>()): Set<number> {
  if (typeof obj === 'number' && Number.isFinite(obj)) { out.add(obj); out.add(Math.round(obj)); out.add(Math.abs(Math.round(obj))); }
  else if (typeof obj === 'string') { (obj.match(/\d+/g) || []).forEach(d => out.add(Number(d))); }
  else if (Array.isArray(obj)) obj.forEach(v => collectNumbers(v, out));
  else if (obj && typeof obj === 'object') {
    for (const v of Object.values(obj)) collectNumbers(v, out);
  }
  return out;
}

export function validateAiText(text: string, input: unknown): { ok: boolean; reason?: string; text: string } {
  // אימוג'י אסורים בטקסט — מסירים (לא סיבה לזרוק)
  let clean = text.replace(/[\p{Extended_Pictographic}\u{FE0F}\u{200D}]/gu, '').replace(/[ \t]+/g, ' ').trim();
  clean = clean.replace(/\*\*/g, '');
  if (!clean) return { ok: false, reason: 'ריק', text: '' };
  if (/כל הכבוד/.test(clean)) return { ok: false, reason: 'מחמאה', text: clean };
  const allowed = collectNumbers(input);
  const found = clean.match(/\d[\d,]*(?:\.\d+)?/g) || [];
  for (const raw of found) {
    const n = Number(raw.replace(/,/g, ''));
    if (!allowed.has(n)) return { ok: false, reason: `מספר שלא בקלט: ${raw}`, text: clean };
  }
  return { ok: true, text: clean };
}

export const AI_SYSTEM_PROMPT = `אתה יועץ פיננסי חד של אהרן, שמנהל תקציב חודשי לקראת פרישה.
תקבל JSON עם מספרים שכבר חושבו בקוד. כתוב שכבת ביקורת קצרה להודעת הבוקר שלו בטלגרם.
כללים:
- עברית, 3–4 משפטים, גוף שני, טון חד וישיר. טקסט רציף, בלי כותרות ובלי רשימות.
- בקר התנהגות מול יעד, לא את האדם.
- חבר את מה שקורה למציאות של הפרישה: פנסיה של pensionMonthly ₪ מול מסגרת קבועים של fixedFrameMonthly ₪ (מתוך context).
- אם categoryFloors ריק — אסור להציע יעד חדש, לנעול יעד או להזכיר סכום כיעד לחודש הבא (היעדים כבר נקבעו באפליקציה). דבר רק על התנהגות. אם יש רצפה — לעולם אל תציע לרדת מתחתיה.
- אל תשפוט אופי ("חוסר משמעת" וכדומה). חריגה בודדת יכולה להיות אירוע חד-פעמי — תאר את הפער, לא את האדם.
- סיים בפעולה אחת קונקרטית להיום (בסיכום חודשי: לחודש הקרוב). לא רשימה.
- השתמש רק במספרים שמופיעים ב-JSON. אסור לחשב מספר חדש (לא הפרשים, לא אחוזים, לא סכומים). כתוב סכומים עם פסיק אלפים (10,700) ותאריכים כפי שהם.
- אסור: מחמאות, "כל הכבוד", אימוג'י.`;
