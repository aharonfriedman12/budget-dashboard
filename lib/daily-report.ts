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

// תאריך מהגיליון (dd/mm/yyyy, yyyy-mm-dd או מספר סידורי של Sheets) -> 'YYYY-MM-DD'
export function sheetDateKey(val: unknown): string | null {
  const s = String(val ?? '').trim();
  const m = s.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (m) return `${m[3]}-${m[2].padStart(2, '0')}-${m[1].padStart(2, '0')}`;
  const iso = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (iso) return `${iso[1]}-${iso[2].padStart(2, '0')}-${iso[3].padStart(2, '0')}`;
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

// ---------- עזרי "הסמל" (גרסה 2, 15.12.2026) ----------
// מילים שמסמנות הוצאה משפחתית/מתנה — מוצגת כסיבה, לא מותקפת
const FAMILY_WORDS = ['יום הולדת', 'מתנה', 'ליאור', 'עמית', 'ליעד', 'אמא', 'אבא', 'בנות', 'חוג', 'שובר'];
const isFamily = (desc: string) => FAMILY_WORDS.some(w => desc.includes(w));
// נרמול תיאור לזיהוי הרגל חוזר: "40 סיגריות" = "סיגריות"
const normDesc = (desc: string) => desc.replace(/[\d₪.,]+/g, ' ').replace(/\s+/g, ' ').trim();
const WEEKDAY_ANGLES = ['weekly', 'danger', 'habit', 'yesterday', 'retirement', 'weekend', 'yesterday'] as const;
type Angle = typeof WEEKDAY_ANGLES[number];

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

  // --- נתונים לסמל: כל המספרים מחושבים כאן, המודל רק מנסח ---
  const daysLeft = daysInMonth - dayOfMonth + 1;          // כולל היום
  const daysElapsed = Math.max(dayOfMonth - 1, 1);        // ימים מלאים שעברו
  const showProjection = dayOfMonth >= 6;                 // לפני כן התחזית רועשת
  const monthTx = txs.filter(t => t.key && t.key.slice(0, 7) === isoKey(today.y, today.m, 1).slice(0, 7) && t.amount > 0);
  const catTarget = (name: string) => cats.find(c => shortName(c.name) === shortName(name))?.target || 0;
  const isOneOff = (t: { amount: number; category: string }) => {
    const tg = catTarget(t.category);
    return tg > 0 && t.amount >= tg * 0.4;                // הוצאה בודדת ≥40% מיעד הקטגוריה
  };
  const oneOffs = monthTx.filter(isOneOff).map(t => ({ desc: t.desc, category: shortName(t.category), amount: t.amount, date: t.date }));

  const catInfo = cats.map(c => {
    const name = shortName(c.name);
    const catTx = monthTx.filter(t => shortName(t.category) === name);
    const oneOffSum = catTx.filter(t => isOneOff(t)).reduce((s, t) => s + t.amount, 0);
    const familySum = catTx.filter(t => !isOneOff(t) && isFamily(String(t.desc))).reduce((s, t) => s + t.amount, 0);
    const projected = showProjection ? Math.round((c.spent / daysElapsed) * daysInMonth) : null;
    // תחזית "שגרתית": בלי חד-פעמיות ובלי הוצאות משפחה/מתנות — רק ההתנהגות היומיומית
    const projectedRecurring = showProjection ? Math.round(((c.spent - oneOffSum - familySum) / daysElapsed) * daysInMonth) : null;
    return {
      name, targetUpdated: c.target, spent: c.spent, left: c.left, pctUsed: c.pct,
      perDayLeft: c.left > 0 ? Math.round(c.left / daysLeft) : 0,
      projectedMonthEnd: projected,
      projectedPct: projected !== null && c.target > 0 ? Math.round((projected / c.target) * 100) : null,
      // מסוכנת = צפויה לסיים מעל 120% גם בלי ההוצאות החד-פעמיות
      dangerous: projectedRecurring !== null && c.target > 0 && projectedRecurring > c.target * 1.2,
      oneOffSpent: oneOffSum,
      familySpent: familySum,
      quarterlyAvg: c.avg,
    };
  });
  const dangerCats = catInfo.filter(c => c.dangerous).sort((a, b) => (b.projectedPct || 0) - (a.projectedPct || 0)).map(c => c.name);

  // הרגלים: תיאור שחוזר 3+ פעמים ב-14 הימים האחרונים
  const keys14 = new Set(Array.from({ length: 14 }, (_, i) => isoKey(today.y, today.m, today.d - 1 - i)));
  const groups = new Map<string, { desc: string; count: number; total14: number; monthTotal: number; category: string }>();
  for (const t of txs.filter(t => t.amount > 0 && t.key && keys14.has(t.key))) {
    const k = normDesc(String(t.desc));
    if (!k) continue;
    const g = groups.get(k) || { desc: k, count: 0, total14: 0, monthTotal: 0, category: shortName(t.category) };
    g.count += 1; g.total14 += t.amount; groups.set(k, g);
  }
  for (const t of monthTx) { const g = groups.get(normDesc(String(t.desc))); if (g) g.monthTotal += t.amount; }
  // סופר לא נחשב "הרגל" — זה צורך, לא התנהגות לתקוף
  const habits = [...groups.values()].filter(g => g.count >= 3 && !isFamily(g.desc) && g.category !== 'סופר').sort((a, b) => b.total14 - a.total14).slice(0, 5);

  // שבוע מול שבוע קודם
  const prevWeekKeys = new Set(Array.from({ length: 7 }, (_, i) => isoKey(today.y, today.m, today.d - 8 - i)));
  const lastWeek = byCat(txs.filter(t => t.key && weekKeys.has(t.key)));
  const prevWeek = byCat(txs.filter(t => t.key && prevWeekKeys.has(t.key)));
  const sum = (o: Record<string, number>) => Object.values(o).reduce((a, b) => a + b, 0);

  // זווית היום — מתחלפת לפי יום בשבוע (סמל תמיד מזכיר קטגוריה מסוכנת במשפט אחד)
  let angle: Angle = WEEKDAY_ANGLES[today.weekday];
  if (angle === 'habit' && habits.length === 0) angle = 'yesterday';
  if (angle === 'danger' && dangerCats.length === 0) angle = 'yesterday';
  if (angle === 'yesterday' && yTx.length === 0) angle = dangerCats.length ? 'danger' : 'weekly';

  const aiInput = {
    kind: 'daily',
    angle,
    dayOfMonth, daysInMonth, daysLeft, timeProgressPct: timeProgress,
    totals: { target: data.totalBudget, spent: data.totalSpent, left: data.totalLeft, plannedPaceToday: expectedByNow },
    categories: catInfo,
    dangerousCategories: dangerCats,
    yesterdayTransactions: yTx.slice(0, 20).map(t => ({ desc: t.desc, category: shortName(t.category), amount: t.amount, family: isFamily(String(t.desc)), oneOff: isOneOff(t) })),
    oneOffsThisMonth: oneOffs,
    habits14Days: habits,
    week: angle === 'weekly' ? { last7: lastWeek, last7Total: sum(lastWeek), prev7: prevWeek, prev7Total: sum(prevWeek) } : undefined,
    transfersYesterday: yTransfers.map(r => ({ from: shortName(String(r[2])), to: shortName(String(r[3])), amount: parseCurrency(r[4]) })),
    transferWindowOpen: TRANSFER_WINDOW_START_DAYS.includes(dayOfMonth) || TRANSFER_WINDOW_START_DAYS.includes(dayOfMonth - 1),
    // מספרי הפרישה רק ביום "פרישה" — אחרת כל הודעה נפתחת באותו משפט
    retirement: angle === 'retirement' ? reportContext : undefined,
    categoryFloors: reportContext.categoryFloors,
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

  // הרגלים חוזרים בחודש שנסגר (3+ פעמים), בלי מתנות/משפחה
  const closedTx = sheets.transactionRows
    .map(r => ({ key: sheetDateKey(r?.[0]), desc: String(r?.[3] || ''), category: String(r?.[2] || '').trim(), amount: parseCurrency(r?.[4]) }))
    .filter(t => t.key && t.key.slice(0, 7) === `${yyyy}-${String(mm).padStart(2, '0')}` && t.amount > 0);
  const hg = new Map<string, { desc: string; count: number; total: number; category: string }>();
  for (const t of closedTx) {
    const k = normDesc(t.desc); if (!k) continue;
    const g = hg.get(k) || { desc: k, count: 0, total: 0, category: shortName(t.category) };
    g.count += 1; g.total += t.amount; hg.set(k, g);
  }
  const monthHabits = [...hg.values()].filter(g => g.count >= 3 && !isFamily(g.desc) && g.category !== 'סופר').sort((a, b) => b.total - a.total).slice(0, 5);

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
    habitsOfMonth: monthHabits,
    retirement: reportContext,
    categoryFloors: reportContext.categoryFloors,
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
  for (let i = 0; i <= 10; i++) allowed.add(i); // מספרים קטנים ("3 פעמים", "פי 2") — לא מסוכנים
  const found = clean.match(/\d[\d,]*(?:\.\d+)?/g) || [];
  for (const raw of found) {
    const n = Number(raw.replace(/,/g, ''));
    if (!allowed.has(n)) return { ok: false, reason: `מספר שלא בקלט: ${raw}`, text: clean };
  }
  return { ok: true, text: clean };
}

export const AI_SYSTEM_PROMPT = `אתה "הסמל": מפקד ציני וחד שמחזיק את אהרן בתקציב לקראת הפרישה שלו. אהרן ביקש במפורש שתרד עליו.
תקבל JSON עם נתונים שכבר חושבו בקוד, כולל תיאורי העסקאות. כתוב שכבת ביקורת להודעת הבוקר שלו בטלגרם.

הזווית: השדה angle קובע את הנושא המרכזי של היום. אל תכתוב על נושא אחר כנושא מרכזי.
- weekly: 7 הימים האחרונים מול השבוע שלפניהם (week).
- danger: הקטגוריה הראשונה ב-dangerousCategories — תחזית סוף חודש ו"נשאר ליום".
- habit: ההרגל הראשון ב-habits14Days — כמה פעמים, כמה כסף, ובאיזו קטגוריה הוא יושב.
- yesterday: העסקאות של אתמול (yesterdayTransactions) — מה בלט.
- retirement: חבר את המצב לפרישה (retirement: pensionMonthly מול fixedFrameMonthly, retirementStart).
- weekend: סוף השבוע לפניך — מה נשאר ליום (perDayLeft) בקטגוריות שבסיכון.
- closing (kind=closing): החודש שנסגר — איפה חרג, ההרגלים של החודש (habitsOfMonth), ומה לקחת לחודש הבא.
אם dangerousCategories לא ריק והזווית אחרת — הוסף עליה משפט אחד בלבד.

הטון:
- ציני, עוקצני, ישיר. 3–5 משפטים בגוף שני. טקסט רציף, בלי כותרות ובלי רשימות. מותר לצטט תיאור עסקה ("ארוחת ערב ברנה").
- יורד על התנהגות ועל כסף — לא על ערך עצמי. בלי קללות. בלי הטפות בריאות (סיגריות = שורת הוצאה, לא נאום).
- עסקה עם family=true (מתנות, יום הולדת, אירוע משפחתי) — מותר להזכיר כסיבה לפער, אסור לתקוף אותה או להציע לוותר עליה.
- עסקה עם oneOff=true או ב-oneOffsThisMonth — הוצאה חד-פעמית. הזכר אותה לכל היותר כהסבר, אל תתקוף ואל תחזור אליה.
- המשפט האחרון: פקודה אחת להיום (בסגירה: לחודש הקרוב). לא רשימה.

איסורים:
- השתמש רק במספרים שמופיעים ב-JSON, כפי שהם. אסור לחשב מספר חדש (לא הפרשים, לא אחוזים, לא סכומים, לא מכפלות). סכומים עם פסיק אלפים (2,226).
- אסור להציע יעד חדש, לנעול יעד או להזכיר סכום כיעד לחודש הבא — היעדים נקבעים באפליקציה. אם categoryFloors לא ריק — לעולם אל תציע לרדת מתחת לרצפה.
- אסור: מחמאות, "כל הכבוד", אימוג'י, פתיחה ב"אהרן,".`;
