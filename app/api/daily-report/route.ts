import { NextResponse } from 'next/server';
import { fetchBudgetSheets } from '@/lib/budget';
import {
  buildReport, israelDate, validateAiText, AI_SYSTEM_PROMPT, DASHBOARD_URL,
} from '@/lib/daily-report';

// הודעת בוקר יומית בטלגרם. מופעל ע"י Vercel Cron (vercel.json) ב-07:30 שעון ישראל.
// מפרט: docs/DAILY_REPORT.md. קריאה בלבד מהגיליון; לא עובר דרך Make.
//
// פרמטרים (כולם דורשים את הסוד):
//   ?dry=1               מחזיר את ההודעה כ-JSON בלי לשלוח לטלגרם
//   ?mode=daily|closing  כופה סוג הודעה (לבדיקה)
export const dynamic = 'force-dynamic';
export const maxDuration = 30;

const GEMINI_TIMEOUT_MS = 10_000;

// מודל ראשי, ובמקרה של עומס/שגיאה — מודלים חלופיים לפי הסדר. הכל בתוך תקציב של 10 שניות.
// ניסיון 1.12.2026: 2.5-flash סגור למשתמשים חדשים (404), 3.6/3.8-flash בעומס (503, 3.8 נתקע ~9 שניות).
// ברירת מחדל: 3.5-flash-lite. עקיפה בלי פריסת קוד: משתנה GEMINI_MODEL ב-Vercel.
// 15.12.2026 (הסמל): 3.6-flash ראשי בשביל איכות כתיבה, lite כגיבוי. לניסיון ראשון מקסימום 6 שניות.
const DEFAULT_MODEL = 'gemini-3.6-flash';
const FALLBACK_MODELS = ['gemini-3.5-flash-lite'];
const FIRST_ATTEMPT_MS = 6_000;

async function callGemini(model: string, key: string, input: Record<string, unknown>, timeoutMs: number) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: AI_SYSTEM_PROMPT }] },
        contents: [{ role: 'user', parts: [{ text: JSON.stringify(input) }] }],
        generationConfig: { temperature: 0.8, maxOutputTokens: 2048 },
      }),
      signal: controller.signal,
    });
    if (!res.ok) {
      // הודעת השגיאה של גוגל (קצרה) — לאבחון בלוג. לא מכילה את המפתח.
      let msg = '';
      try { msg = String((await res.json())?.error?.message || '').slice(0, 120); } catch {}
      return { status: res.status, raw: null as string | null, msg };
    }
    const json = await res.json();
    const raw: string = (json?.candidates?.[0]?.content?.parts || [])
      .map((p: { text?: string; thought?: boolean }) => (p.thought ? '' : p.text || '')).join('').trim();
    return { status: 200, raw, msg: '' };
  } finally {
    clearTimeout(timer);
  }
}

async function aiLayer(input: Record<string, unknown>): Promise<{ text: string | null; note: string }> {
  const key = process.env.GEMINI_API_KEY;
  if (!key) return { text: null, note: 'אין GEMINI_API_KEY' };
  const primary = process.env.GEMINI_MODEL || DEFAULT_MODEL;
  const models = [primary, ...FALLBACK_MODELS.filter(m => m !== primary)];
  const deadline = Date.now() + GEMINI_TIMEOUT_MS;
  const notes: string[] = [];
  for (const model of models) {
    const left = Math.min(deadline - Date.now(), model === models[0] ? FIRST_ATTEMPT_MS : Infinity);
    if (left < 1500) { notes.push('timeout'); break; }
    try {
      const r = await callGemini(model, key, input, left);
      if (r.status !== 200 || !r.raw) {
        notes.push(`${model} ${r.status}${r.msg ? ` (${r.msg})` : ''}`);
        continue; // מנסים את המודל הבא
      }
      const check = validateAiText(r.raw, input);
      if (!check.ok) return { text: null, note: `שכבת AI נזרקה (${model}): ${check.reason}` };
      return { text: check.text, note: model === primary ? 'ok' : `ok (${model})` };
    } catch (e: any) {
      notes.push(e?.name === 'AbortError' ? `${model} timeout` : `${model} error: ${e?.message}`);
      break;
    }
  }
  return { text: null, note: `Gemini: ${notes.join(' | ')}` };
}

async function sendTelegram(text: string) {
  const token = process.env.TELEGRAM_BOT_TOKEN;
  const chatId = process.env.TELEGRAM_CHAT_ID;
  if (!token || !chatId) throw new Error('חסרים TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID');
  const res = await fetch(`https://api.telegram.org/bot${token}/sendMessage`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ chat_id: chatId, text, disable_web_page_preview: true }),
  });
  if (!res.ok) throw new Error(`Telegram ${res.status}: ${(await res.text()).slice(0, 200)}`);
}

export async function GET(request: Request) {
  // הרשאה: Vercel Cron שולח Authorization: Bearer <CRON_SECRET> אוטומטית
  // trim: הגנה מרווח/ירידת שורה שנכנסו בטעות בהדבקה ב-Vercel או בטרמינל
  const secret = process.env.CRON_SECRET?.trim();
  // שורת לוג בכל קריאה — כדי שאפשר יהיה לראות ב-Vercel אם ה-Cron רץ ומי קרא (cron/ידני)
  const ua = request.headers.get('user-agent') || '';
  console.log(`[daily-report] invoked by=${ua.includes('vercel-cron') ? 'cron' : 'manual'}`);
  if (!secret) { console.error('[daily-report] CRON_SECRET missing'); return NextResponse.json({ error: 'CRON_SECRET לא מוגדר' }, { status: 500 }); }
  if ((request.headers.get('authorization') || '').trim() !== `Bearer ${secret}`) {
    console.warn('[daily-report] unauthorized (secret mismatch)');
    return NextResponse.json({ error: 'unauthorized' }, { status: 401 });
  }

  const url = new URL(request.url);
  const dry = url.searchParams.get('dry') === '1';
  const modeParam = url.searchParams.get('mode');
  const mode = modeParam === 'daily' || modeParam === 'closing' ? modeParam : undefined;

  if (!dry && process.env.DAILY_REPORT_ENABLED !== 'true') {
    console.log('[daily-report] disabled (DAILY_REPORT_ENABLED != true)');
    return NextResponse.json({ skipped: true, reason: 'DAILY_REPORT_ENABLED אינו true' });
  }

  let report;
  try {
    const sheets = await fetchBudgetSheets();
    report = buildReport(sheets, israelDate(), mode);
  } catch (e: any) {
    const msg = `⚠️ הדוח היומי נכשל: ${String(e?.message || e).slice(0, 150)}`;
    console.error('[daily-report] data error', e);
    if (!dry) { try { await sendTelegram(msg); } catch (te) { console.error('[daily-report] telegram error', te); } }
    return NextResponse.json({ error: msg }, { status: 500 });
  }

  const ai = await aiLayer(report.aiInput);
  const text = [report.text, ...(ai.text ? ['', `🧠 ${ai.text}`] : []), '', `🔗 ${DASHBOARD_URL}`].join('\n');
  console.log(`[daily-report] kind=${report.kind} ai=${ai.note}`);

  if (dry) return NextResponse.json({ kind: report.kind, ai: ai.note, text, aiInput: report.aiInput });

  try {
    await sendTelegram(text);
  } catch (e: any) {
    console.error('[daily-report] telegram error', e);
    return NextResponse.json({ error: e?.message }, { status: 502 });
  }
  return NextResponse.json({ sent: true, kind: report.kind, ai: ai.note });
}
