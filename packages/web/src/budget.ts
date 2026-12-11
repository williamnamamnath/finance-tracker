export type BudgetPeriod = "weekly" | "bi-weekly" | "monthly";

export const BUDGET_PERIOD_LABELS: Record<BudgetPeriod, string> = {
  weekly: "Weekly",
  "bi-weekly": "Bi-weekly",
  monthly: "Monthly",
};

export type Budget = {
  amount: number;
  period: BudgetPeriod;
  startDate: string; // YYYY-MM-DD
};

export type BudgetRange = { start: Date; end: Date }; // end is exclusive

const DAY_MS = 86400000;

function pad(n: number) {
  return String(n).padStart(2, "0");
}

export function toLocalDateKey(date: Date): string {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

function addDays(date: Date, days: number): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days);
}

// Monthly periods keep the anchor's day of month, clamped to the last day of shorter months.
function monthPeriodStart(year: number, month: number, anchorDay: number): Date {
  const base = new Date(year, month, 1);
  const daysInMonth = new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
  return new Date(base.getFullYear(), base.getMonth(), Math.min(anchorDay, daysInMonth));
}

/**
 * Returns the budget period that contains `today`. Periods repeat from the
 * user's chosen start date. Before the start date, the first period is returned.
 */
export function getBudgetRange(budget: Budget, today: Date = new Date()): BudgetRange {
  const [year, month, day] = budget.startDate.split("-").map(Number);
  const anchor = new Date(year, month - 1, day);
  const todayMidnight = new Date(today.getFullYear(), today.getMonth(), today.getDate());

  if (budget.period === "monthly") {
    let index = (todayMidnight.getFullYear() - year) * 12 + (todayMidnight.getMonth() - (month - 1));
    if (todayMidnight < monthPeriodStart(year, month - 1 + index, day)) index -= 1;
    index = Math.max(0, index);
    return {
      start: monthPeriodStart(year, month - 1 + index, day),
      end: monthPeriodStart(year, month - 1 + index + 1, day),
    };
  }

  const length = budget.period === "weekly" ? 7 : 14;
  const elapsedDays = Math.round((todayMidnight.getTime() - anchor.getTime()) / DAY_MS);
  const index = Math.max(0, Math.floor(elapsedDays / length));
  const start = addDays(anchor, index * length);
  return { start, end: addDays(start, length) };
}
