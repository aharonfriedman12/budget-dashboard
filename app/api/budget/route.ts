import { NextResponse } from 'next/server';
import { fetchBudgetSheets, buildBudget, BudgetDataError } from '@/lib/budget';

// החישוב עצמו נמצא ב-lib/budget.ts (משותף לדשבורד ולדוח היומי בטלגרם)
export async function GET(request: Request) {
  try {
    const sheets = await fetchBudgetSheets();
    return NextResponse.json(buildBudget(sheets, new URL(request.url).searchParams.get('month')));
  } catch (error: any) {
    const status = error instanceof BudgetDataError ? error.status : 500;
    return NextResponse.json({ error: error.message }, { status });
  }
}
