import React, { useEffect, useMemo, useState } from "react";
import BudgetChart from "../components/BudgetChart";
import { api } from "../api.ts";
import { type Budget, type BudgetPeriod, BUDGET_PERIOD_LABELS, getBudgetRange, toLocalDateKey } from "../budget.ts";
import { type Frequency, FREQUENCY_LABELS, generateOccurrences, toISODateString } from "../frequency.ts";

type TransactionRecord = { id: number; name: string; category: string; amount: number | string; date: string };

// Shared shape for both the "recurring bills" and "other income" list entries.
// `transactionIds` is set only for items reconstructed from existing transaction history (vs. freshly drafted
// in this session), and is used to avoid re-creating them and to support removing them for real.
type RecurringItemDraft = {
  name: string;
  category: string;
  amount: string;
  frequency: Frequency;
  customDate: string;
  transactionIds?: number[];
};

const inputCls = "h-10 px-3 border border-gray-200 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-[#0A84FF] focus:border-transparent bg-white";

// Pay is always recurring, so "one-time" and "custom date" don't make sense as paycheck frequencies.
const INCOME_FREQUENCIES: Frequency[] = ["weekly", "bi-weekly", "monthly", "annually"];
const BILL_CATEGORIES = ["Rent/Mortgage", "Utilities", "Insurance", "Groceries", "Entertainment", "Healthcare", "Other"];
const INCOME_CATEGORIES = ["Salary", "Investment", "Freelance", "Gift", "Other"];
const WIZARD_STEP_TITLES = ["Budget timeframe", "Your income", "Recurring bills", "Budget amount"];

// How many times a year each frequency occurs, used to convert amounts onto a common per-budget-period basis.
// "none"/"custom" are one-time and have no yearly rate, so they're left out (summarized separately instead).
const FREQUENCY_OCCURRENCES_PER_YEAR: Partial<Record<Frequency, number>> = {
  daily: 365,
  weekly: 52,
  "bi-weekly": 26,
  monthly: 12,
  annually: 1,
};

const BUDGET_PERIODS_PER_YEAR: Record<BudgetPeriod, number> = {
  weekly: 52,
  "bi-weekly": 26,
  monthly: 12,
};

function formatDay(date: Date) {
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric", year: "numeric" });
}

function emptyItemDraft(category: string): RecurringItemDraft {
  return { name: "", category, amount: "", frequency: "monthly", customDate: toISODateString(new Date()) };
}

// Converts an amount at a given frequency into its equivalent per the chosen budget period.
// Returns null for one-time entries (none/custom), which can't be annualized.
function estimatePerPeriod(amount: number, frequency: Frequency, budgetPeriod: BudgetPeriod): number | null {
  const occurrencesPerYear = FREQUENCY_OCCURRENCES_PER_YEAR[frequency];
  if (!occurrencesPerYear) return null;
  return amount * (occurrencesPerYear / BUDGET_PERIODS_PER_YEAR[budgetPeriod]);
}

type SummaryRow = { name: string; amount: number; perPeriod: number | null };

function summarizeItems(
  items: { name: string; amount: string; frequency: Frequency }[],
  budgetPeriod: BudgetPeriod
): { rows: SummaryRow[]; total: number } {
  let total = 0;
  const rows = items.map((item) => {
    const amount = Number(item.amount) || 0;
    const perPeriod = estimatePerPeriod(amount, item.frequency, budgetPeriod);
    if (perPeriod !== null) total += perPeriod;
    return { name: item.name, amount, perPeriod };
  });
  return { rows, total };
}

// Approximate day-gaps produced by generateOccurrences() for each recurring frequency, used to infer which
// frequency a transaction history was originally created with.
const FREQUENCY_GAP_DAYS: { frequency: Frequency; days: number }[] = [
  { frequency: "daily", days: 1 },
  { frequency: "weekly", days: 7 },
  { frequency: "bi-weekly", days: 14 },
  { frequency: "monthly", days: 30 },
  { frequency: "annually", days: 365 },
];

function inferFrequency(gapDays: number): Frequency {
  let closest = FREQUENCY_GAP_DAYS[0];
  let smallestDiff = Math.abs(gapDays - closest.days);
  for (const candidate of FREQUENCY_GAP_DAYS) {
    const diff = Math.abs(gapDays - candidate.days);
    if (diff < smallestDiff) {
      smallestDiff = diff;
      closest = candidate;
    }
  }
  return closest.frequency;
}

// Reconstructs recurring bill/income drafts from flat transaction history, since recurring items aren't
// stored separately from the individual occurrence rows the wizard creates for them. Transactions are
// grouped by name+category; groups with only one transaction are treated as unrelated one-off entries
// (not recurring bills/income) and are left out, matching what the wizard itself would have created.
function groupRecurringItems(transactions: TransactionRecord[]): RecurringItemDraft[] {
  const groups = new Map<string, TransactionRecord[]>();
  for (const t of transactions) {
    const key = `${t.name}|${t.category}`;
    const list = groups.get(key) ?? [];
    list.push(t);
    groups.set(key, list);
  }

  const drafts: RecurringItemDraft[] = [];
  groups.forEach((group) => {
    if (group.length < 2) return;
    const sorted = [...group].sort((a, b) => new Date(a.date).getTime() - new Date(b.date).getTime());
    const gapDays = (new Date(sorted[1].date).getTime() - new Date(sorted[0].date).getTime()) / 86400000;
    const latest = sorted[sorted.length - 1];
    drafts.push({
      name: latest.name,
      category: latest.category,
      amount: String(Number(latest.amount)),
      frequency: inferFrequency(gapDays),
      customDate: toISODateString(new Date(latest.date)),
      transactionIds: sorted.map((t) => t.id),
    });
  });
  return drafts;
}

export default function BudgetPage() {
  const token = localStorage.getItem("token");
  const [budget, setBudget] = useState<Budget | null>(null);
  const [expenses, setExpenses] = useState<TransactionRecord[]>([]);
  const [incomeTransactions, setIncomeTransactions] = useState<TransactionRecord[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [loadError, setLoadError] = useState("");
  const [isEditing, setIsEditing] = useState(false);

  useEffect(() => {
    if (!token) {
      setIsLoading(false);
      return;
    }
    const headers = { Authorization: `Bearer ${token}` };
    Promise.all([
      api.get("/api/budget", { headers }),
      api.get("/api/transactions", { headers }),
    ])
      .then(([budgetRes, transactionsRes]) => {
        setBudget(budgetRes.data.budget);
        setExpenses(transactionsRes.data.transactions.filter((t: any) => t.type === "EXPENSE"));
        setIncomeTransactions(transactionsRes.data.transactions.filter((t: any) => t.type === "INCOME"));
      })
      .catch((err: any) => setLoadError(err?.response?.data?.error || err?.message || "Failed to load budget."))
      .finally(() => setIsLoading(false));
  }, []);

  const range = useMemo(() => (budget ? getBudgetRange(budget) : null), [budget]);

  // Only expenses dated up to now count, so future scheduled entries don't reduce the budget yet.
  const periodExpenses = useMemo(() => {
    if (!range) return [];
    const now = Date.now();
    return expenses
      .filter((t) => {
        const time = new Date(t.date).getTime();
        return time >= range.start.getTime() && time < range.end.getTime() && time <= now;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [expenses, range]);

  // Only income dated up to now count, matching the expense-side filtering above.
  const periodIncome = useMemo(() => {
    if (!range) return [];
    const now = Date.now();
    return incomeTransactions
      .filter((t) => {
        const time = new Date(t.date).getTime();
        return time >= range.start.getTime() && time < range.end.getTime() && time <= now;
      })
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  }, [incomeTransactions, range]);

  const spent = periodExpenses.reduce((sum, t) => sum + Number(t.amount), 0);
  const earned = periodIncome.reduce((sum, t) => sum + Number(t.amount), 0);
  const remaining = budget ? budget.amount - spent : 0;

  // Multi-step "set up budget" wizard, used both the first time a user creates a budget and whenever they edit it.
  const [wizardStep, setWizardStep] = useState(0);
  const [wizardPeriod, setWizardPeriod] = useState<BudgetPeriod>("monthly");
  const [wizardStartDate, setWizardStartDate] = useState(toLocalDateKey(new Date()));
  const [incomeAmount, setIncomeAmount] = useState("");
  const [incomeFrequency, setIncomeFrequency] = useState<Frequency>("monthly");
  // Tracks the paycheck's underlying transaction ids (when reconstructed from history) and its original
  // values, so saving only re-creates the paycheck transactions if the user actually changed something.
  const [paycheckTransactionIds, setPaycheckTransactionIds] = useState<number[]>([]);
  const [originalPaycheck, setOriginalPaycheck] = useState<{ amount: string; frequency: Frequency } | null>(null);
  const [otherIncomes, setOtherIncomes] = useState<RecurringItemDraft[]>([]);
  const [otherIncomeDraft, setOtherIncomeDraft] = useState<RecurringItemDraft>(emptyItemDraft(INCOME_CATEGORIES[1]));
  const [bills, setBills] = useState<RecurringItemDraft[]>([]);
  const [billDraft, setBillDraft] = useState<RecurringItemDraft>(emptyItemDraft(BILL_CATEGORIES[0]));
  const [wizardAmount, setWizardAmount] = useState("");
  const [wizardError, setWizardError] = useState("");
  const [isCreating, setIsCreating] = useState(false);

  // Summarized income and recurring bills, converted onto the chosen budget period, to help size the budget amount.
  const wizardIncomeSummary = useMemo(() => {
    const items: { name: string; amount: string; frequency: Frequency }[] = [];
    if (incomeAmount && Number(incomeAmount) > 0) {
      items.push({ name: "Paycheck", amount: incomeAmount, frequency: incomeFrequency });
    }
    otherIncomes.forEach((income) => items.push({ name: income.name, amount: income.amount, frequency: income.frequency }));
    return summarizeItems(items, wizardPeriod);
  }, [incomeAmount, incomeFrequency, otherIncomes, wizardPeriod]);

  const wizardBillsSummary = useMemo(() => summarizeItems(bills, wizardPeriod), [bills, wizardPeriod]);

  function resetWizard() {
    setWizardStep(0);
    setWizardPeriod("monthly");
    setWizardStartDate(toLocalDateKey(new Date()));
    setIncomeAmount("");
    setIncomeFrequency("monthly");
    setPaycheckTransactionIds([]);
    setOriginalPaycheck(null);
    setOtherIncomes([]);
    setOtherIncomeDraft(emptyItemDraft(INCOME_CATEGORIES[1]));
    setBills([]);
    setBillDraft(emptyItemDraft(BILL_CATEGORIES[0]));
    setWizardAmount("");
    setWizardError("");
  }

  // Re-opens the wizard for an existing budget. The timeframe and amount are pre-filled from the current
  // budget, and the income/bills steps are pre-filled by reconstructing recurring entries from transaction
  // history, so anything entered the first time (like a recurring car payment) is still visible here.
  function startEditing() {
    if (budget) {
      setWizardPeriod(budget.period);
      setWizardStartDate(budget.startDate);
      setWizardAmount(String(budget.amount));
    }
    setWizardStep(0);

    const incomeGroups = groupRecurringItems(incomeTransactions);
    const paycheckGroup = incomeGroups.find((g) => g.name === "Income" && g.category === "Salary");
    if (paycheckGroup) {
      setIncomeAmount(paycheckGroup.amount);
      setIncomeFrequency(paycheckGroup.frequency);
      setPaycheckTransactionIds(paycheckGroup.transactionIds ?? []);
      setOriginalPaycheck({ amount: paycheckGroup.amount, frequency: paycheckGroup.frequency });
    } else {
      setIncomeAmount("");
      setIncomeFrequency("monthly");
      setPaycheckTransactionIds([]);
      setOriginalPaycheck(null);
    }
    setOtherIncomes(incomeGroups.filter((g) => g !== paycheckGroup));
    setOtherIncomeDraft(emptyItemDraft(INCOME_CATEGORIES[1]));

    setBills(groupRecurringItems(expenses));
    setBillDraft(emptyItemDraft(BILL_CATEGORIES[0]));

    setWizardError("");
    setIsEditing(true);
  }

  function cancelEditing() {
    setIsEditing(false);
    setWizardError("");
  }

  function goToNextStep() {
    setWizardError("");
    if (wizardStep === 0 && !wizardStartDate) {
      setWizardError("Choose a period start date.");
      return;
    }
    setWizardStep((s) => Math.min(s + 1, WIZARD_STEP_TITLES.length - 1));
  }

  function goToPreviousStep() {
    setWizardError("");
    setWizardStep((s) => Math.max(s - 1, 0));
  }

  function addOtherIncome() {
    if (!otherIncomeDraft.name || !otherIncomeDraft.amount) {
      setWizardError("Enter a name and amount for the income source.");
      return;
    }
    setWizardError("");
    setOtherIncomes((prev) => [...prev, otherIncomeDraft]);
    setOtherIncomeDraft(emptyItemDraft(INCOME_CATEGORIES[1]));
  }

  // Deletes the underlying transaction rows for a reconstructed recurring item, so "removing" it in the
  // wizard actually removes it rather than just hiding it from this list.
  async function deleteTransactions(ids: number[]) {
    if (ids.length === 0 || !token) return;
    const headers = { Authorization: `Bearer ${token}` };
    await Promise.all(ids.map((id) => api.delete(`/api/transactions/${id}`, { headers })));
  }

  async function removeOtherIncome(index: number) {
    const item = otherIncomes[index];
    if (item.transactionIds && item.transactionIds.length > 0) {
      await deleteTransactions(item.transactionIds);
      setIncomeTransactions((prev) => prev.filter((t) => !item.transactionIds!.includes(t.id)));
    }
    setOtherIncomes((prev) => prev.filter((_, i) => i !== index));
  }

  function addBill() {
    if (!billDraft.name || !billDraft.amount) {
      setWizardError("Enter a name and amount for the bill.");
      return;
    }
    setWizardError("");
    setBills((prev) => [...prev, billDraft]);
    setBillDraft(emptyItemDraft(BILL_CATEGORIES[0]));
  }

  async function removeBill(index: number) {
    const item = bills[index];
    if (item.transactionIds && item.transactionIds.length > 0) {
      await deleteTransactions(item.transactionIds);
      setExpenses((prev) => prev.filter((t) => !item.transactionIds!.includes(t.id)));
    }
    setBills((prev) => prev.filter((_, i) => i !== index));
  }

  async function handleCreateBudget(e: React.FormEvent) {
    e.preventDefault();
    if (isCreating || !token) return;
    const parsedAmount = Number(wizardAmount);
    if (!Number.isFinite(parsedAmount) || parsedAmount <= 0) {
      setWizardError("Enter a valid budget amount.");
      return;
    }
    setIsCreating(true);
    setWizardError("");
    const headers = { Authorization: `Bearer ${token}` };
    try {
      const budgetRes = await api.put(
        "/api/budget",
        { amount: parsedAmount, period: wizardPeriod, startDate: wizardStartDate },
        { headers }
      );

      // Only (re)create paycheck transactions if this is a new paycheck or its amount/frequency changed —
      // otherwise the existing ones (reconstructed above) are left untouched.
      const paycheckChanged = incomeAmount !== (originalPaycheck?.amount ?? "") || incomeFrequency !== (originalPaycheck?.frequency ?? "monthly");
      if (paycheckTransactionIds.length > 0 && (paycheckChanged || !incomeAmount)) {
        await deleteTransactions(paycheckTransactionIds);
        setIncomeTransactions((prev) => prev.filter((t) => !paycheckTransactionIds.includes(t.id)));
      }
      if (incomeAmount && Number(incomeAmount) > 0 && (paycheckTransactionIds.length === 0 || paycheckChanged)) {
        const occurrences = generateOccurrences(toISODateString(new Date()), incomeFrequency);
        const createdPaycheck: TransactionRecord[] = [];
        for (const dateKey of occurrences) {
          const res = await api.post(
            "/api/transactions",
            { name: "Income", category: "Salary", amount: Number(incomeAmount), type: "INCOME", date: new Date(dateKey + "T12:00:00").toISOString() },
            { headers }
          );
          createdPaycheck.push(res.data.transaction);
        }
        setIncomeTransactions((prev) => [...createdPaycheck, ...prev]);
      }

      // Other income/bill entries reconstructed from history (transactionIds set) already exist and are
      // left as-is; only freshly drafted entries from this session are created.
      const newIncomeTransactions: TransactionRecord[] = [];
      for (const income of otherIncomes) {
        if (income.transactionIds && income.transactionIds.length > 0) continue;
        const startKey = income.frequency === "custom" ? income.customDate : toISODateString(new Date());
        const occurrences = generateOccurrences(startKey, income.frequency);
        for (const dateKey of occurrences) {
          const res = await api.post(
            "/api/transactions",
            { name: income.name, category: income.category, amount: Number(income.amount), type: "INCOME", date: new Date(dateKey + "T12:00:00").toISOString() },
            { headers }
          );
          newIncomeTransactions.push(res.data.transaction);
        }
      }
      setIncomeTransactions((prev) => [...newIncomeTransactions, ...prev]);

      const newExpenses: TransactionRecord[] = [];
      for (const bill of bills) {
        if (bill.transactionIds && bill.transactionIds.length > 0) continue;
        const startKey = bill.frequency === "custom" ? bill.customDate : toISODateString(new Date());
        const occurrences = generateOccurrences(startKey, bill.frequency);
        for (const dateKey of occurrences) {
          const res = await api.post(
            "/api/transactions",
            { name: bill.name, category: bill.category, amount: Number(bill.amount), type: "EXPENSE", date: new Date(dateKey + "T12:00:00").toISOString() },
            { headers }
          );
          if (new Date(res.data.transaction.date) <= new Date()) newExpenses.push(res.data.transaction);
        }
      }

      setExpenses((prev) => [...newExpenses, ...prev]);
      setBudget(budgetRes.data.budget);
      resetWizard();
      setIsEditing(false);
    } catch (err: any) {
      setWizardError(err?.response?.data?.error || `Failed to ${isEditing ? "save" : "create"} your budget. Please try again.`);
    } finally {
      setIsCreating(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F7F7F8]">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 py-8">
        <h1 className="text-2xl font-bold text-gray-900 mb-6">Budget</h1>

        {isLoading && <p className="text-sm text-gray-400">Loading budget…</p>}
        {loadError && <p className="text-sm text-red-500 mb-4">{loadError}</p>}

        {!isLoading && (!budget || isEditing) && (
          <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 mb-8 max-w-xl">
            <div className="flex items-center justify-between mb-1">
              <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">
                {isEditing ? "Edit Your Budget" : "Set Your Budget"}
              </h2>
              <div className="flex items-center gap-3">
                <span className="text-xs font-semibold text-gray-400">Step {wizardStep + 1} of {WIZARD_STEP_TITLES.length}</span>
                {isEditing && (
                  <button
                    type="button"
                    onClick={cancelEditing}
                    className="text-xs font-medium text-gray-400 hover:text-gray-600 transition-colors"
                  >
                    Cancel
                  </button>
                )}
              </div>
            </div>
            <div className="flex gap-1 mb-4">
              {WIZARD_STEP_TITLES.map((_, i) => (
                <span key={i} className={`h-1 flex-1 rounded-full ${i <= wizardStep ? "bg-[#0A84FF]" : "bg-gray-100"}`} />
              ))}
            </div>

            <form onSubmit={handleCreateBudget} className="flex flex-col gap-3">
              {wizardStep === 0 && (
                <>
                  <h3 className="text-base font-bold text-gray-900">How long will your budget be for?</h3>
                  <label className="flex flex-col gap-1 text-xs font-semibold text-gray-600">
                    Budget period
                    <select
                      value={wizardPeriod}
                      onChange={(e) => setWizardPeriod(e.target.value as BudgetPeriod)}
                      className={inputCls}
                    >
                      {(Object.keys(BUDGET_PERIOD_LABELS) as BudgetPeriod[]).map((p) => (
                        <option key={p} value={p}>{BUDGET_PERIOD_LABELS[p]}</option>
                      ))}
                    </select>
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold text-gray-600">
                    Period start date
                    <input
                      type="date"
                      value={wizardStartDate}
                      onChange={(e) => setWizardStartDate(e.target.value)}
                      className={inputCls}
                      required
                    />
                    <span className="font-normal text-gray-400">The period repeats from this date.</span>
                  </label>
                </>
              )}

              {wizardStep === 1 && (
                <>
                  <h3 className="text-base font-bold text-gray-900">What's your income?</h3>
                  {isEditing && (
                    <p className="text-xs text-gray-400 -mt-1">
                      Income you already added is shown below. Adjust it, remove it, or add something new.
                    </p>
                  )}
                  <label className="flex flex-col gap-1 text-xs font-semibold text-gray-600">
                    Paycheck amount
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      value={incomeAmount}
                      onChange={(e) => setIncomeAmount(e.target.value)}
                      className={inputCls}
                      placeholder="e.g. 3000"
                    />
                  </label>
                  <label className="flex flex-col gap-1 text-xs font-semibold text-gray-600">
                    How often do you get paid?
                    <select
                      value={incomeFrequency}
                      onChange={(e) => setIncomeFrequency(e.target.value as Frequency)}
                      className={inputCls}
                    >
                      {INCOME_FREQUENCIES.map((f) => (
                        <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>
                      ))}
                    </select>
                    <span className="font-normal text-gray-400">Leave the amount blank to skip adding a paycheck for now.</span>
                  </label>

                  <div className="pt-2 border-t border-gray-100">
                    <p className="text-xs font-semibold text-gray-600 mb-1">Other income</p>
                    <p className="text-xs text-gray-400 mb-2">Add any other income, like a side job, investments, or gifts.</p>
                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                      <input
                        placeholder="Name"
                        value={otherIncomeDraft.name}
                        onChange={(e) => setOtherIncomeDraft((d) => ({ ...d, name: e.target.value }))}
                        className={`${inputCls} col-span-2 sm:col-span-1`}
                      />
                      <select
                        value={otherIncomeDraft.category}
                        onChange={(e) => setOtherIncomeDraft((d) => ({ ...d, category: e.target.value }))}
                        className={inputCls}
                      >
                        {INCOME_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                      </select>
                      <input
                        placeholder="Amount"
                        type="number"
                        min="0"
                        step="0.01"
                        value={otherIncomeDraft.amount}
                        onChange={(e) => setOtherIncomeDraft((d) => ({ ...d, amount: e.target.value }))}
                        className={inputCls}
                      />
                      <select
                        value={otherIncomeDraft.frequency}
                        onChange={(e) => setOtherIncomeDraft((d) => ({ ...d, frequency: e.target.value as Frequency }))}
                        className={inputCls}
                      >
                        {(Object.keys(FREQUENCY_LABELS) as Frequency[]).map((f) => (
                          <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>
                        ))}
                      </select>
                      {otherIncomeDraft.frequency === "custom" && (
                        <input
                          type="date"
                          value={otherIncomeDraft.customDate}
                          onChange={(e) => setOtherIncomeDraft((d) => ({ ...d, customDate: e.target.value }))}
                          className={`${inputCls} col-span-2 sm:col-span-4`}
                        />
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={addOtherIncome}
                      className="h-9 px-4 mt-2 bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-lg transition-colors"
                    >
                      + Add income source
                    </button>
                    {otherIncomes.length > 0 && (
                      <ul className="mt-2 divide-y divide-gray-50 border border-gray-100 rounded-lg">
                        {otherIncomes.map((income, i) => (
                          <li key={i} className="px-3 py-2 flex items-center justify-between gap-2 text-sm">
                            <div className="min-w-0">
                              <p className="font-semibold text-gray-800 truncate">{income.name}</p>
                              <p className="text-xs text-gray-400">{income.category} · {FREQUENCY_LABELS[income.frequency]}</p>
                            </div>
                            <div className="flex items-center gap-3 flex-shrink-0">
                              <span className="font-semibold text-emerald-600 tabular-nums">${Number(income.amount).toFixed(2)}</span>
                              <button type="button" onClick={() => removeOtherIncome(i)} className="text-xs font-medium text-red-400 hover:text-red-600 transition-colors">Remove</button>
                            </div>
                          </li>
                        ))}
                      </ul>
                    )}
                  </div>
                </>
              )}

              {wizardStep === 2 && (
                <>
                  <h3 className="text-base font-bold text-gray-900">Any recurring bills?</h3>
                  {isEditing && (
                    <p className="text-xs text-gray-400 -mt-1">
                      Bills you already added are shown below. Remove any that no longer apply, or add something new.
                    </p>
                  )}
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <input
                      placeholder="Name"
                      value={billDraft.name}
                      onChange={(e) => setBillDraft((b) => ({ ...b, name: e.target.value }))}
                      className={`${inputCls} col-span-2 sm:col-span-1`}
                    />
                    <select
                      value={billDraft.category}
                      onChange={(e) => setBillDraft((b) => ({ ...b, category: e.target.value }))}
                      className={inputCls}
                    >
                      {BILL_CATEGORIES.map((c) => <option key={c}>{c}</option>)}
                    </select>
                    <input
                      placeholder="Amount"
                      type="number"
                      min="0"
                      step="0.01"
                      value={billDraft.amount}
                      onChange={(e) => setBillDraft((b) => ({ ...b, amount: e.target.value }))}
                      className={inputCls}
                    />
                    <select
                      value={billDraft.frequency}
                      onChange={(e) => setBillDraft((b) => ({ ...b, frequency: e.target.value as Frequency }))}
                      className={inputCls}
                    >
                      {(Object.keys(FREQUENCY_LABELS) as Frequency[]).map((f) => (
                        <option key={f} value={f}>{FREQUENCY_LABELS[f]}</option>
                      ))}
                    </select>
                    {billDraft.frequency === "custom" && (
                      <input
                        type="date"
                        value={billDraft.customDate}
                        onChange={(e) => setBillDraft((b) => ({ ...b, customDate: e.target.value }))}
                        className={`${inputCls} col-span-2 sm:col-span-4`}
                      />
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={addBill}
                    className="h-9 px-4 self-start bg-gray-100 hover:bg-gray-200 text-gray-700 text-xs font-semibold rounded-lg transition-colors"
                  >
                    + Add bill
                  </button>
                  {bills.length > 0 && (
                    <ul className="divide-y divide-gray-50 border border-gray-100 rounded-lg">
                      {bills.map((bill, i) => (
                        <li key={i} className="px-3 py-2 flex items-center justify-between gap-2 text-sm">
                          <div className="min-w-0">
                            <p className="font-semibold text-gray-800 truncate">{bill.name}</p>
                            <p className="text-xs text-gray-400">{bill.category} · {FREQUENCY_LABELS[bill.frequency]}</p>
                          </div>
                          <div className="flex items-center gap-3 flex-shrink-0">
                            <span className="font-semibold text-gray-700 tabular-nums">${Number(bill.amount).toFixed(2)}</span>
                            <button type="button" onClick={() => removeBill(i)} className="text-xs font-medium text-red-400 hover:text-red-600 transition-colors">Remove</button>
                          </div>
                        </li>
                      ))}
                    </ul>
                  )}
                  <span className="text-xs font-normal text-gray-400">Add any bills that repeat, like rent or subscriptions. You can skip this if you don't have any.</span>
                </>
              )}

              {wizardStep === 3 && (
                <>
                  <h3 className="text-base font-bold text-gray-900">Set your budget amount</h3>

                  <div className="rounded-lg border border-gray-100 bg-gray-50 p-3 flex flex-col gap-3">
                    <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">
                      Estimated {BUDGET_PERIOD_LABELS[wizardPeriod].toLowerCase()} summary
                    </p>
                    {wizardIncomeSummary.rows.length === 0 && wizardBillsSummary.rows.length === 0 ? (
                      <p className="text-xs text-gray-400">You haven't added any income or recurring bills yet.</p>
                    ) : (
                      <>
                        {wizardIncomeSummary.rows.length > 0 && (
                          <div>
                            <p className="text-xs font-semibold text-gray-600 mb-1">Income</p>
                            <ul className="space-y-0.5">
                              {wizardIncomeSummary.rows.map((row, i) => (
                                <li key={i} className="flex justify-between gap-2 text-xs text-gray-600">
                                  <span className="truncate">{row.name}</span>
                                  <span className="font-semibold text-emerald-600 tabular-nums flex-shrink-0">
                                    {row.perPeriod !== null ? `+$${row.perPeriod.toFixed(2)}` : `+$${row.amount.toFixed(2)} (one-time)`}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        {wizardBillsSummary.rows.length > 0 && (
                          <div>
                            <p className="text-xs font-semibold text-gray-600 mb-1">Recurring bills</p>
                            <ul className="space-y-0.5">
                              {wizardBillsSummary.rows.map((row, i) => (
                                <li key={i} className="flex justify-between gap-2 text-xs text-gray-600">
                                  <span className="truncate">{row.name}</span>
                                  <span className="font-semibold text-red-500 tabular-nums flex-shrink-0">
                                    {row.perPeriod !== null ? `-$${row.perPeriod.toFixed(2)}` : `-$${row.amount.toFixed(2)} (one-time)`}
                                  </span>
                                </li>
                              ))}
                            </ul>
                          </div>
                        )}
                        <div className="pt-2 border-t border-gray-200 flex justify-between items-center">
                          <span className="text-xs font-semibold text-gray-700">Est. income left after bills</span>
                          <span className={`text-sm font-bold tabular-nums ${wizardIncomeSummary.total - wizardBillsSummary.total < 0 ? "text-red-500" : "text-emerald-600"}`}>
                            ${(wizardIncomeSummary.total - wizardBillsSummary.total).toFixed(2)}
                          </span>
                        </div>
                        <p className="text-xs font-normal text-gray-400">
                          One-time entries aren't recurring, so they're excluded from this {BUDGET_PERIOD_LABELS[wizardPeriod].toLowerCase()} estimate.
                        </p>
                      </>
                    )}
                  </div>

                  <label className="flex flex-col gap-1 text-xs font-semibold text-gray-600">
                    Budget amount
                    <input
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={wizardAmount}
                      onChange={(e) => setWizardAmount(e.target.value)}
                      className={inputCls}
                      placeholder="e.g. 1500"
                      required
                    />
                    <span className="font-normal text-gray-400">
                      How much do you want to spend for each {BUDGET_PERIOD_LABELS[wizardPeriod].toLowerCase()} period?
                    </span>
                  </label>
                </>
              )}

              {wizardError && <p className="text-xs text-red-500">{wizardError}</p>}

              <div className="flex gap-2 pt-1">
                {wizardStep > 0 && (
                  <button
                    type="button"
                    onClick={goToPreviousStep}
                    className="h-10 px-5 flex-1 bg-gray-100 hover:bg-gray-200 text-gray-600 text-sm font-semibold rounded-lg transition-colors"
                  >
                    Back
                  </button>
                )}
                {wizardStep < WIZARD_STEP_TITLES.length - 1 ? (
                  <button
                    key="next"
                    type="button"
                    onClick={goToNextStep}
                    className="h-10 px-5 flex-1 bg-[#0A84FF] hover:bg-blue-600 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    Next
                  </button>
                ) : (
                  <button
                    key="submit"
                    type="submit"
                    disabled={isCreating}
                    className="h-10 px-5 flex-1 bg-[#0A84FF] hover:bg-blue-600 disabled:opacity-60 text-white text-sm font-semibold rounded-lg transition-colors"
                  >
                    {isCreating ? (isEditing ? "Saving…" : "Creating…") : (isEditing ? "Save budget" : "Create budget")}
                  </button>
                )}
              </div>
            </form>
          </div>
        )}

        {!isLoading && budget && range && !isEditing && (
          <>
            <div className="bg-white rounded-2xl p-5 shadow-sm border border-gray-100 mb-8">
              <div className="flex flex-col sm:flex-row sm:items-center gap-6">
                <BudgetChart budget={budget.amount} spent={spent} />
                <div className="flex-1 text-center sm:text-left">
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide">
                    {BUDGET_PERIOD_LABELS[budget.period]} budget · {formatDay(range.start)} – {formatDay(new Date(range.end.getFullYear(), range.end.getMonth(), range.end.getDate() - 1))}
                  </p>
                  <p className="text-xs font-semibold text-gray-400 uppercase tracking-wide mt-4">Remaining</p>
                  <p className={`text-4xl font-bold tabular-nums ${remaining < 0 ? "text-red-500" : "text-emerald-600"}`}>
                    {remaining < 0 ? "-" : ""}${Math.abs(remaining).toFixed(2)}
                  </p>
                  {remaining < 0 && <p className="text-sm text-red-500 font-semibold mt-1">You are over budget for this period.</p>}
                  <p className="text-sm text-gray-500 mt-4">
                    Spent <span className="font-semibold text-gray-800">${spent.toFixed(2)}</span> of <span className="font-semibold text-gray-800">${budget.amount.toFixed(2)}</span>
                  </p>
                  <button
                    onClick={startEditing}
                    className="mt-4 text-xs font-medium text-[#0A84FF] hover:text-blue-700 transition-colors"
                  >
                    Edit budget
                  </button>
                </div>
              </div>
            </div>

            <div className="grid sm:grid-cols-2 gap-6">
              <div className="bg-white rounded-2xl shadow-sm border border-gray-100">
                <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Income This Period</h2>
                  <span className="text-sm font-bold text-emerald-600 tabular-nums flex-shrink-0">+${earned.toFixed(2)}</span>
                </div>
                {periodIncome.length === 0 ? (
                  <p className="text-gray-400 text-sm text-center py-10">No income in this budget period yet.</p>
                ) : (
                  <ul className="divide-y divide-gray-50">
                    {periodIncome.map((t) => (
                      <li key={t.id} className="px-5 py-4 flex justify-between items-center gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900 truncate">{t.name}</p>
                          <p className="text-xs text-gray-400">{t.category} · {new Date(t.date).toLocaleDateString()}</p>
                        </div>
                        <span className="font-bold text-base text-emerald-600 tabular-nums flex-shrink-0">+${Number(t.amount).toFixed(2)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div className="bg-white rounded-2xl shadow-sm border border-gray-100">
                <div className="px-5 py-4 border-b border-gray-100 flex items-center justify-between gap-3">
                  <h2 className="text-sm font-semibold text-gray-500 uppercase tracking-wide">Expenses This Period</h2>
                  <span className="text-sm font-bold text-red-500 tabular-nums flex-shrink-0">-${spent.toFixed(2)}</span>
                </div>
                {periodExpenses.length === 0 ? (
                  <p className="text-gray-400 text-sm text-center py-10">No expenses in this budget period yet.</p>
                ) : (
                  <ul className="divide-y divide-gray-50">
                    {periodExpenses.map((t) => (
                      <li key={t.id} className="px-5 py-4 flex justify-between items-center gap-3">
                        <div className="min-w-0">
                          <p className="font-semibold text-gray-900 truncate">{t.name}</p>
                          <p className="text-xs text-gray-400">{t.category} · {new Date(t.date).toLocaleDateString()}</p>
                        </div>
                        <span className="font-bold text-base text-red-500 tabular-nums flex-shrink-0">-${Number(t.amount).toFixed(2)}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
