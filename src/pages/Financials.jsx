import { aiFetch } from '@/api/aiFetch'
import React, { useState, useEffect, useRef } from "react";
import { isStorageReady } from "@/api/supabaseStorage";
import { createPortal } from "react-dom";
import {
  TrendingUp, TrendingDown, Wallet,
  Plus, Trash2, Send, Loader2, Sparkles,
  AlertCircle, Pencil, Check, X, CheckSquare, Square,
  ChevronLeft, ChevronRight, Calendar, Repeat, History,
  Paperclip, Image,
} from "lucide-react";
import { cn } from "@/lib/utils";
import SectionTabs from '@/components/ui/section-tabs';
import { useViewPreference } from '@/lib/useViewPreference';
import { getUserPrefix } from "@/lib/userStore";
import { supabaseStorage } from "@/api/supabaseStorage";
import ChatHistoryPanel from "@/components/ChatHistoryPanel";
import { loadConversations, saveConversation, deleteConversation, newConversation, migrateFlat } from "@/lib/chatHistory";

// ── Storage ────────────────────────────────────────────────────────────────────
const getStorageKey = () => `${getUserPrefix()}accountable_financials_v2`;
const getChatKey    = () => `${getUserPrefix()}accountable_financials_chat`;

const EMPTY_FIN = () => ({ income_sources: [], recurring_expenses: [], wishlist_expenses: [], one_time_expenses: [], savings_deposits: [], fines_expenses: [], savings_withdrawals: [], currency: "EUR" });

// Tag any items that predate the month-aware system with the current month
function _migrateItems(fin) {
  // Keep this in the user's local month. toISOString() can select the wrong
  // month around midnight in non-UTC time zones.
  const now = toYYYYMM(new Date());
  const tag = items => (items || []).map(item => item.month ? item : { ...item, month: now });
  return {
    ...fin,
    income_sources:      tag(fin.income_sources),
    recurring_expenses:  tag(fin.recurring_expenses),
    wishlist_expenses:   tag(fin.wishlist_expenses),
    one_time_expenses:   tag(fin.one_time_expenses),
    savings_deposits:    tag(fin.savings_deposits),
    fines_expenses:      tag(fin.fines_expenses || []),
    savings_withdrawals: tag(fin.savings_withdrawals || []),
  };
}

function loadFin() {
  const empty = EMPTY_FIN();

  let remote = null;
  let local = null;
  try {
    const raw = supabaseStorage.getItem(getStorageKey());
    if (raw) remote = JSON.parse(raw);
  } catch {}
  try {
    const raw = localStorage.getItem(getStorageKey());
    if (raw) local = JSON.parse(raw);
  } catch {}

  // If we have both, merge them (union by id) so no items are lost
  if (remote && local) {
    const mergeArr = (a, b) => {
      const map = new Map();
      [...(b || []), ...(a || [])].forEach(item => { if (item?.id) map.set(item.id, item); });
      return [...map.values()];
    };
    const merged = {
      ...empty,
      income_sources:     mergeArr(local.income_sources, remote.income_sources),
      recurring_expenses: mergeArr(local.recurring_expenses, remote.recurring_expenses),
      wishlist_expenses:  mergeArr(local.wishlist_expenses, remote.wishlist_expenses),
      one_time_expenses:  mergeArr(local.one_time_expenses, remote.one_time_expenses),
      savings_deposits:   mergeArr(local.savings_deposits, remote.savings_deposits),
      fines_expenses:     mergeArr(local.fines_expenses || [], remote.fines_expenses || []),
      savings_withdrawals:mergeArr(local.savings_withdrawals || [], remote.savings_withdrawals || []),
      currency:           remote.currency || local.currency || "EUR",
    };
    const result = _migrateItems(merged);
    // Persist the merged version so both sources stay in sync
    const json = JSON.stringify(result);
    supabaseStorage.setItem(getStorageKey(), json);
    try { localStorage.setItem(getStorageKey(), json); } catch {}
    return result;
  }

  if (remote) return _migrateItems({ ...empty, ...remote });
  if (local) {
    supabaseStorage.setItem(getStorageKey(), JSON.stringify(local));
    return _migrateItems({ ...empty, ...local });
  }
  return empty;
}
function saveFin(d) {
  const json = JSON.stringify(d);
  supabaseStorage.setItem(getStorageKey(), json);
  try { localStorage.setItem(getStorageKey(), json); } catch {}
}
function loadChat() {
  try {
    const raw = supabaseStorage.getItem(getChatKey());
    if (raw) return JSON.parse(raw) || [];
    const legacy = localStorage.getItem(getChatKey());
    if (legacy) {
      supabaseStorage.setItem(getChatKey(), legacy);
      return JSON.parse(legacy) || [];
    }
  } catch {}
  return [];
}
function saveChat(m) { supabaseStorage.setItem(getChatKey(), JSON.stringify(m.slice(-60))); }
function uid() { return Math.random().toString(36).slice(2) + Date.now().toString(36); }

// ── Auto-populate monthly items into a new month ──────────────────────────────
// Clones the most recent prior month's items for a given category array.
// Returns the same array reference if no copy is needed.
function autoPopulateCategory(items, month) {
  if (items.some(e => e.month === month)) return items;
  const priorMonths = [...new Set(items.map(e => e.month).filter(m => m && m < month))].sort();
  if (priorMonths.length === 0) return items;
  const sourceMonth = priorMonths[priorMonths.length - 1];
  const newItems = items.filter(e => e.month === sourceMonth).map(item => ({ ...item, id: uid(), month }));
  return [...items, ...newItems];
}

// Carries forward recurring expenses and income explicitly marked recurring.
// Wishlist entries, one-time payments, and fines remain in the month they were added.
// Returns the same fin object if nothing changed.
function autoPopulateMonthly(fin, month) {
  // Income: only copy items the user flagged as recurring
  let income = fin.income_sources;
  if (!income.some(e => e.month === month)) {
    const recurringIncome = income.filter(e => e.recurring);
    if (recurringIncome.length > 0) {
      const priorMonths = [...new Set(recurringIncome.map(e => e.month).filter(m => m && m < month))].sort();
      if (priorMonths.length > 0) {
        const src = priorMonths[priorMonths.length - 1];
        const newItems = recurringIncome.filter(e => e.month === src).map(item => ({ ...item, id: uid(), month }));
        income = [...income, ...newItems];
      }
    }
  }
  const recurring = autoPopulateCategory(fin.recurring_expenses, month);
  // Optional purchases and fines are not monthly commitments. Copying them
  // forward silently turned a one-off item into a new future expense.
  if (income === fin.income_sources && recurring === fin.recurring_expenses) return fin;
  return { ...fin, income_sources: income, recurring_expenses: recurring };
}

// ── Currency config ───────────────────────────────────────────────────────────
const CURRENCY_CONFIG = {
  EUR: { symbol: "\u20AC", locale: "de-DE" },
  USD: { symbol: "$", locale: "en-US" },
  GBP: { symbol: "\u00A3", locale: "en-GB" },
  TRY: { symbol: "\u20BA", locale: "tr-TR" },
};
function getCurrencyInfo(fin) { return CURRENCY_CONFIG[fin?.currency] || CURRENCY_CONFIG.EUR; }
const cs = (fin) => getCurrencyInfo(fin).symbol;

// ── Number / date helpers ──────────────────────────────────────────────────────
const fmt = (n, fin) => { const { locale } = getCurrencyInfo(fin); return (parseFloat(n) || 0).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 }); };
const fmtWhole = (n, fin) => { const { locale } = getCurrencyInfo(fin); return (parseFloat(n) || 0).toLocaleString(locale, { minimumFractionDigits: 0, maximumFractionDigits: 0 }); };
const sum = (arr) => arr.reduce((s, e) => s + (parseFloat(e.amount) || 0), 0);
const validAmount = (value) => {
  const amount = typeof value === "number" ? value : Number(String(value).trim());
  return Number.isFinite(amount) && amount > 0 ? amount : null;
};
const validDay = (value) => {
  if (value === undefined || value === null || value === "" || Number(value) === 0) return null;
  const day = Number(value);
  return Number.isInteger(day) && day >= 1 && day <= 31 ? day : null;
};
function ordinal(n) {
  const s = ["th","st","nd","rd"], v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

// ── Month navigation helpers ──────────────────────────────────────────────────
// Use LOCAL date parts — never toISOString() which converts to UTC and can
// roll back a month in negative-offset timezones.
function toYYYYMM(date) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}
function monthLabel(yyyymm) {
  const [y, m] = yyyymm.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleString('en-US', { month: 'long', year: 'numeric' });
}
function shiftMonth(yyyymm, delta) {
  const [y, m] = yyyymm.split('-').map(Number);
  return toYYYYMM(new Date(y, m - 1 + delta, 1));
}

function MonthNavigator({ value, onChange }) {
  return (
    <div className="month-navigator">
      <button
        type="button"
        onClick={() => onChange(shiftMonth(value, -1))}
        className="icon-control"
        aria-label="Previous month"
      >
        <ChevronLeft className="w-4 h-4" />
      </button>
      <span className="text-sm font-semibold text-slate-700 min-w-[130px] text-center select-none">
        {monthLabel(value)}
      </span>
      <button
        type="button"
        onClick={() => onChange(shiftMonth(value, 1))}
        className="icon-control"
        aria-label="Next month"
      >
        <ChevronRight className="w-4 h-4" />
      </button>
    </div>
  );
}

// ── Calendar day-of-month picker — portal-based so overflow-hidden can't clip it
function DayPicker({ value, onChange, label = "Set date" }) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState({ top: 0, left: 0, openAbove: false });
  const [display, setDisplay] = useState(() => { const d = new Date(); d.setDate(1); return d; });
  const btnRef = useRef(null);

  // Position the portal popup under the button
  const openPicker = () => {
    if (btnRef.current) {
      const r = btnRef.current.getBoundingClientRect();
      const popupHeight = 320;
      const openAbove = r.bottom + popupHeight > window.innerHeight && r.top > popupHeight;
      setCoords({
        top: openAbove ? r.top - 8 : r.bottom + 8,
        left: Math.max(8, Math.min(r.left, window.innerWidth - 248)),
        openAbove,
      });
    }
    setOpen(o => !o);
  };

  // Close on outside click
  useEffect(() => {
    if (!open) return;
    const handler = (e) => {
      if (btnRef.current?.contains(e.target)) return;
      if (document.getElementById("fin-day-picker")?.contains(e.target)) return;
      setOpen(false);
    };
    document.addEventListener("mousedown", handler);
    return () => document.removeEventListener("mousedown", handler);
  }, [open]);

  const year = display.getFullYear();
  const month = display.getMonth();
  const monthName = display.toLocaleString("en-US", { month: "long", year: "numeric" });
  const firstWeekday = new Date(year, month, 1).getDay();
  const daysInMonth  = new Date(year, month + 1, 0).getDate();

  const popup = open && createPortal(
    <div
      id="fin-day-picker"
      style={{ position: "fixed", top: coords.top, left: coords.left, zIndex: 9999, transform: coords.openAbove ? "translateY(-100%)" : undefined }}
      className="bg-white border border-slate-200 rounded-2xl shadow-2xl p-4 w-60"
    >
      {/* Month nav */}
      <div className="flex items-center justify-between mb-3">
        <button type="button" aria-label="Previous month" onClick={() => setDisplay(new Date(year, month - 1, 1))} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition">
          <ChevronLeft className="w-4 h-4" />
        </button>
        <span className="text-sm font-semibold text-slate-700">{monthName}</span>
        <button type="button" aria-label="Next month" onClick={() => setDisplay(new Date(year, month + 1, 1))} className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 transition">
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Weekday headers */}
      <div className="grid grid-cols-7 mb-1">
        {["Su","Mo","Tu","We","Th","Fr","Sa"].map(d => (
          <div key={d} className="text-center text-xs text-slate-400 font-medium py-1">{d}</div>
        ))}
      </div>

      {/* Day grid */}
      <div className="grid grid-cols-7 gap-y-0.5">
        {Array.from({ length: firstWeekday }, (_, i) => <div key={`e${i}`} />)}
        {Array.from({ length: daysInMonth }, (_, i) => {
          const day = i + 1;
          const sel = value === day;
          return (
            <button
              key={day}
              type="button"
              onClick={() => { onChange(day); setOpen(false); }}
              className={cn(
                "h-8 w-8 mx-auto rounded-full text-sm transition flex items-center justify-center",
                sel ? "bg-indigo-600 text-white font-semibold" : "text-slate-700 hover:bg-indigo-50 hover:text-indigo-600"
              )}
            >
              {day}
            </button>
          );
        })}
      </div>

      {value && (
        <button type="button" onClick={() => { onChange(null); setOpen(false); }} className="w-full mt-3 text-xs text-slate-400 hover:text-red-400 transition text-center">
          Clear date
        </button>
      )}
    </div>,
    document.body
  );

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        onClick={openPicker}
        aria-expanded={open}
        aria-controls="fin-day-picker"
        className={cn(
          "flex items-center gap-1.5 px-3 py-2.5 rounded-xl border text-sm bg-white transition whitespace-nowrap",
          value ? "border-indigo-300 text-indigo-700 font-medium" : "border-slate-200 text-slate-400 hover:border-indigo-300"
        )}
      >
        <Calendar className="w-3.5 h-3.5 flex-shrink-0" />
        {value ? ordinal(value) : label}
      </button>
      {popup}
    </>
  );
}

// ── Build financial system prompt for AI ──────────────────────────────────────
const spendingCategories = ["Food", "Transport", "Shopping", "Housing", "Health", "Entertainment", "Travel", "Education", "Gifts", "Other"];
const spendingCategory = value => spendingCategories.includes(value) ? value : "Other";
const spendingField = {
  type: "string", enum: spendingCategories,
  description: "Spending category for one-time payments only. Groceries, restaurants and takeaway are Food. Use Other if unclear.",
};

function CategoryPicker({value, onChange}) {
  return <label className="flex-1 min-w-[145px]">
    <span className="block text-xs font-semibold text-slate-600 mb-1">Category</span>
    <select value={value} onChange={event => onChange(event.target.value)}
      className="w-full min-h-[44px] bg-white rounded-xl border border-slate-200 px-2 text-base focus:ring-2 focus:ring-blue-200">
      {spendingCategories.map(label => <option key={label}>{label}</option>)}
    </select>
  </label>;
}

function SpendingBreakdown({items,fin}) {
  const groups = spendingCategories.map(label => {
    const entries = items.filter(item => spendingCategory(item.spending_category) === label);
    return { label, count: entries.length, amount: sum(entries) };
  }).filter(group => group.count).sort((a,b) => b.amount - a.amount);
  return <details className="text-sm border-t border-slate-100">
    <summary className="py-3 cursor-pointer text-blue-700 font-medium">Spending by category</summary>
    {groups.map(group => <div key={group.label} className="flex justify-between pb-3 gap-2">
      <span>{group.label} <span className="text-slate-500">({group.count})</span></span>
      <strong className="tabular-nums">{cs(fin)}{fmt(group.amount,fin)}</strong>
    </div>)}
  </details>;
}

function buildFinancialSystemPrompt(fin, selectedMonth) {
  const m = selectedMonth || toYYYYMM(new Date());
  const byMonth = arr => (arr || []).filter(e => e.month === m);
  const sym = cs(fin);
  const income    = sum(byMonth(fin.income_sources));
  const recurring = sum(byMonth(fin.recurring_expenses));
  const fines     = sum(byMonth(fin.fines_expenses || []));
  const wishlist  = sum(byMonth(fin.wishlist_expenses));
  const oneTimeItems = byMonth(fin.one_time_expenses);
  const oneTime   = sum(oneTimeItems);
  const totalExpenses = recurring + oneTime + fines;
  const savings = income - totalExpenses;
  const rate = income > 0 ? ((savings / income) * 100).toFixed(1) : '0.0';
  const fmtItem = (i) => `${i.name}: ${sym}${fmt(i.amount, fin)}${i.day ? ` (due ${ordinal(i.day)})` : ""}`;

  const savedItems = byMonth(fin.savings_deposits);
  const savedTotal = sum(savedItems);
  const allTimeSaved = sum(fin.savings_deposits || []) - sum(fin.savings_withdrawals || []);

  return `You are a sharp financial advisor who blends the wisdom of Warren Buffett, Charlie Munger, and Dave Ramsey. From Buffett and Munger: long-term thinking, compounding, only buy what you understand, patience over speculation, moats, and rational decision-making. From Ramsey: zero debt, baby steps, gazelle intensity on paying off debt, emergency fund first, live below your means, and no debt is good debt except maybe a mortgage. When the user has debt, channel Ramsey's urgency. When talking about investing and wealth building, bring in Buffett and Munger's principles. Be direct and specific — use the user's real numbers when you respond. Challenge unrealistic assumptions about income or spending honestly. Talk like a smart, no-nonsense person, not a report. No markdown headers, no bullet lists, no bold text. Just straight talk in natural sentences. Use the tools immediately when asked to change financial data. After using a tool, confirm what you changed by stating the item name, amount, and category. If something fails, say so honestly.

SCREENSHOT/IMAGE HANDLING: When the user uploads a screenshot or photo (receipt, bank statement, transaction list, bill, invoice, etc.), you MUST:
1. Read and extract ALL expenses/transactions visible in the image
2. For each one, immediately use the add_expense tool to add it to their finances
3. Choose the right category: "recurring" for monthly bills, "one_time" for individual purchases, "wishlist" for optional items they're considering, "fines" for penalties/tickets/fines
4. Confirm what you added with the amounts
5. If you can't read something clearly, ask for clarification rather than guessing

Viewing month: ${monthLabel(m)}. Currency: ${fin.currency || 'EUR'}. User's finances for this month: income ${sym}${fmt(income, fin)} (${byMonth(fin.income_sources).map(fmtItem).join(", ") || "none"}), recurring expenses ${sym}${fmt(recurring, fin)} (${byMonth(fin.recurring_expenses).map(fmtItem).join(", ") || "none"}), fines/must-pay ${sym}${fmt(fines, fin)} (${byMonth(fin.fines_expenses || []).map(fmtItem).join(", ") || "none"}), one-time payments ${sym}${fmt(oneTime, fin)} (${oneTimeItems.map(item => fmtItem(item) + " [" + spendingCategory(item.spending_category) + "]").join(", ") || "none"}), optional/wishlist (NOT spent, considering) ${sym}${fmt(wishlist, fin)} (${byMonth(fin.wishlist_expenses).map(fmtItem).join(", ") || "none"}), net surplus ${sym}${fmt(savings, fin)} (${rate}% savings rate). Savings deposits this month: ${sym}${fmt(savedTotal, fin)} (${savedItems.map(fmtItem).join(", ") || "none"}). Total saved all time: ${sym}${fmt(allTimeSaved, fin)}.

Current date: ${new Date().toLocaleDateString('en-US', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' })}`;
}

// ── Financial AI tools ─────────────────────────────────────────────────────────
const FINANCIAL_TOOLS = [
  {
    name: "add_income_source",
    description: "Add a new income source to the user's financials.",
    input_schema: {
      type: "object",
      properties: {
        name:   { type: "string", description: "Name of the income source (e.g. 'Salary', 'Freelance')" },
        amount: { type: "number", description: "Monthly amount in dollars" },
        day:    { type: "number", description: "Day of month when received (1-31), optional" },
      },
      required: ["name", "amount"],
    },
  },
  {
    name: "add_expense",
    description: "Add a new expense. Use category 'recurring' for essential monthly costs, 'wishlist' for optional/nice-to-have, 'one_time' for a one-off payment this month, 'fines' for mandatory penalties/tickets/fines.",
    input_schema: {
      type: "object",
      properties: {
        name:     { type: "string", description: "Name of the expense (e.g. 'Dinner', 'Netflix')" },
        amount:   { type: "number", description: "Amount" },
        spending_category: spendingField,
        category: { type: "string", enum: ["recurring", "wishlist", "one_time", "fines"], description: "recurring = essential monthly, wishlist = optional, one_time = single payment, fines = mandatory penalties/tickets" },
        day:      { type: "number", description: "Day of month when due (1-31), optional" },
      },
      required: ["name", "amount", "category"],
    },
  },
  {
    name: "delete_income_source",
    description: "Delete an income source by name.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name of the income source to delete (partial match)" },
      },
      required: ["name"],
    },
  },
  {
    name: "delete_expense",
    description: "Delete an expense by name.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name of the expense to delete (partial match)" },
      },
      required: ["name"],
    },
  },
  {
    name: "update_expense",
    description: "Update an existing expense or income source — change its name, amount, or due day.",
    input_schema: {
      type: "object",
      properties: {
        name:       { type: "string", description: "Current name of the item to update (partial match)" },
        new_name:   { type: "string", description: "New name, if changing" },
        spending_category: { ...spendingField, description: "Only supply to recategorize a one-time expense in the selected month." },
        new_amount: { type: "number", description: "New amount, if changing" },
        new_day:    { type: "number", description: "New day of month (1-31), if changing" },
      },
      required: ["name"],
    },
  },
  {
    name: "add_savings_deposit",
    description: "Record a savings deposit — money the user has set aside into savings, investments, emergency fund, etc.",
    input_schema: {
      type: "object",
      properties: {
        name:   { type: "string", description: "Description (e.g. 'Emergency fund', '401k contribution', 'Index fund')" },
        amount: { type: "number", description: "Amount saved in dollars" },
        day:    { type: "number", description: "Day of month (1-31), optional" },
      },
      required: ["name", "amount"],
    },
  },
  {
    name: "delete_savings_deposit",
    description: "Delete a savings deposit entry by name.",
    input_schema: {
      type: "object",
      properties: {
        name: { type: "string", description: "Name of the savings deposit to delete (partial match)" },
      },
      required: ["name"],
    },
  },
  {
    name: "withdraw_savings",
    description: "Record a savings withdrawal — money taken out of savings.",
    input_schema: {
      type: "object",
      properties: {
        name:   { type: "string", description: "Reason for withdrawal (e.g. 'Emergency car repair')" },
        amount: { type: "number", description: "Amount withdrawn" },
        day:    { type: "number", description: "Day of month (1-31), optional" },
      },
      required: ["name", "amount"],
    },
  },
  {
    name: "list_financials",
    description: "List all current income sources, expenses, and savings deposits.",
    input_schema: { type: "object", properties: {} },
  },
];

function executeFinancialTool(name, input, fin, update, selectedMonth) {
  const month = selectedMonth || toYYYYMM(new Date());
  const change = (patch) => {
    const nextFin = { ...fin, ...patch };
    update(patch);
    return nextFin;
  };
  const outcome = (result, nextFin = fin) => ({ result, nextFin });
  const createItem = () => {
    const amount = validAmount(input.amount);
    if (amount === null) return null;
    return { id: uid(), name: String(input.name || "").trim(), amount, day: validDay(input.day), month };
  };
  switch (name) {
    case "add_income_source": {
      const item = createItem();
      if (!item?.name) return outcome({ error: "Provide a name and an amount greater than zero." });
      const nextFin = change({ income_sources: [...fin.income_sources, item] });
      return outcome({ success: true, added: { name: item.name, amount: item.amount } }, nextFin);
    }
    case "add_expense": {
      const item = createItem();
      if (!item?.name) return outcome({ error: "Provide a name and an amount greater than zero." });
      if (input.category === "one_time") {
        item.spending_category = spendingCategory(input.spending_category);
        const nextFin = change({ one_time_expenses: [...(fin.one_time_expenses || []), item] });
        return outcome({ success: true, added: { name: item.name, amount: item.amount, category: input.category, spending_category: item.spending_category } }, nextFin);
      } else if (input.category === "fines") {
        const nextFin = change({ fines_expenses: [...(fin.fines_expenses || []), item] });
        return outcome({ success: true, added: { name: item.name, amount: item.amount, category: input.category } }, nextFin);
      } else {
        const key = input.category === "wishlist" ? "wishlist_expenses" : "recurring_expenses";
        const nextFin = change({ [key]: [...fin[key], item] });
        return outcome({ success: true, added: { name: item.name, amount: item.amount, category: input.category } }, nextFin);
      }
    }
    case "delete_income_source": {
      const match = fin.income_sources.find(s => s.name.toLowerCase().includes(input.name.toLowerCase()));
      if (!match) return outcome({ error: `No income source found matching "${input.name}"` });
      const nextFin = change({ income_sources: fin.income_sources.filter(s => s.id !== match.id) });
      return outcome({ success: true, deleted: match.name }, nextFin);
    }
    case "delete_expense": {
      const match = [...fin.recurring_expenses, ...fin.wishlist_expenses, ...(fin.one_time_expenses || []), ...(fin.fines_expenses || [])].find(e => e.name.toLowerCase().includes(input.name.toLowerCase()));
      if (!match) return outcome({ error: `No expense found matching "${input.name}"` });
      const nextFin = change({
        recurring_expenses: fin.recurring_expenses.filter(e => e.id !== match.id),
        wishlist_expenses:  fin.wishlist_expenses.filter(e => e.id !== match.id),
        one_time_expenses:  (fin.one_time_expenses || []).filter(e => e.id !== match.id),
        fines_expenses:     (fin.fines_expenses || []).filter(e => e.id !== match.id),
      });
      return outcome({ success: true, deleted: match.name }, nextFin);
    }
    case "update_expense": {
      const needle = input.name.toLowerCase();
      const amount = input.new_amount !== undefined ? validAmount(input.new_amount) : undefined;
      if (amount === null) return outcome({ error: "The updated amount must be greater than zero." });
      const applyUpdate = item => ({
        ...item,
        ...(input.new_name   !== undefined ? { name: input.new_name } : {}),
        ...(amount !== undefined ? { amount } : {}),
        ...(input.new_day    !== undefined ? { day: validDay(input.new_day) } : {}),
      });
      if (input.spending_category !== undefined) {
        const items = fin.one_time_expenses || [];
        const candidates = items.filter(e => e.month === month && e.name.toLowerCase().includes(needle));
        const exact = candidates.filter(e => e.name.toLowerCase() === needle);
        const matches = exact.length ? exact : candidates;
        if (!needle.trim() || matches.length !== 1 || !spendingCategories.includes(input.spending_category))
          return outcome({ error: "Select one matching one-time payment and a valid spending category." });
        const updated = { ...applyUpdate(matches[0]), spending_category: input.spending_category };
        return outcome({ success:true, updated }, change({ one_time_expenses: items.map(e => e.id === updated.id ? updated : e) }));
      }
      // Try income sources first, then recurring, then wishlist
      let matched = fin.income_sources.find(s => s.name.toLowerCase().includes(needle));
      if (matched) {
        const nextFin = change({ income_sources: fin.income_sources.map(s => s.id === matched.id ? applyUpdate(s) : s) });
        return outcome({ success: true, updated: matched.name }, nextFin);
      }
      matched = fin.recurring_expenses.find(e => e.name.toLowerCase().includes(needle));
      if (matched) {
        const nextFin = change({ recurring_expenses: fin.recurring_expenses.map(e => e.id === matched.id ? applyUpdate(e) : e) });
        return outcome({ success: true, updated: matched.name }, nextFin);
      }
      matched = fin.wishlist_expenses.find(e => e.name.toLowerCase().includes(needle));
      if (matched) {
        const nextFin = change({ wishlist_expenses: fin.wishlist_expenses.map(e => e.id === matched.id ? applyUpdate(e) : e) });
        return outcome({ success: true, updated: matched.name }, nextFin);
      }
      matched = (fin.one_time_expenses || []).find(e => e.name.toLowerCase().includes(needle));
      if (matched) {
        const nextFin = change({ one_time_expenses: (fin.one_time_expenses || []).map(e => e.id === matched.id ? applyUpdate(e) : e) });
        return outcome({ success: true, updated: matched.name }, nextFin);
      }
      matched = (fin.fines_expenses || []).find(e => e.name.toLowerCase().includes(needle));
      if (matched) {
        const nextFin = change({ fines_expenses: (fin.fines_expenses || []).map(e => e.id === matched.id ? applyUpdate(e) : e) });
        return outcome({ success: true, updated: matched.name }, nextFin);
      }
      return outcome({ error: `No income or expense found matching "${input.name}"` });
    }
    case "add_savings_deposit": {
      const item = createItem();
      if (!item?.name) return outcome({ error: "Provide a name and an amount greater than zero." });
      const nextFin = change({ savings_deposits: [...(fin.savings_deposits || []), item] });
      return outcome({ success: true, added: { name: item.name, amount: item.amount } }, nextFin);
    }
    case "delete_savings_deposit": {
      const match = (fin.savings_deposits || []).find(s => s.name.toLowerCase().includes(input.name.toLowerCase()));
      if (!match) return outcome({ error: `No savings deposit found matching "${input.name}"` });
      const nextFin = change({ savings_deposits: (fin.savings_deposits || []).filter(s => s.id !== match.id) });
      return outcome({ success: true, deleted: match.name }, nextFin);
    }
    case "withdraw_savings": {
      const item = createItem();
      if (!item?.name) return outcome({ error: "Provide a name and an amount greater than zero." });
      const nextFin = change({ savings_withdrawals: [...(fin.savings_withdrawals || []), item] });
      return outcome({ success: true, added: { name: item.name, amount: item.amount, type: "withdrawal" } }, nextFin);
    }
    case "list_financials":
      return outcome({ income_sources: fin.income_sources, recurring_expenses: fin.recurring_expenses, wishlist_expenses: fin.wishlist_expenses, one_time_expenses: fin.one_time_expenses || [], fines_expenses: fin.fines_expenses || [], savings_deposits: fin.savings_deposits || [], savings_withdrawals: fin.savings_withdrawals || [] });
    default:
      return outcome({ error: `Unknown tool: ${name}` });
  }
}

async function financialAgenticLoop(history, fin, update, selectedMonth) {
  const systemPrompt = buildFinancialSystemPrompt(fin, selectedMonth);

  // Build messages, supporting image attachments in user messages
  let messages = history.map(m => {
    if (m.role === 'user' && m._attachments && m._attachments.length > 0) {
      const content = [];
      for (const att of m._attachments) {
        if (att.mediaType?.startsWith('image/') && att.data) {
          content.push({ type: 'image', source: { type: 'base64', media_type: att.mediaType, data: att.data } });
        }
      }
      content.push({ type: 'text', text: m.content });
      return { role: 'user', content };
    }
    return { role: m.role, content: m.content };
  });

  let workingFin = fin;
  for (let turn = 0; turn < 8; turn++) {
    const response = await aiFetch('/api/claude', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 2048,
        system: systemPrompt,
        tools: FINANCIAL_TOOLS,
        messages,
      }),
    });
    if (!response.ok) throw new Error(`Claude API error ${response.status}: ${await response.text()}`);
    const data = await response.json();
    if (data.stop_reason !== 'tool_use') {
      return data.content.find(b => b.type === 'text')?.text ?? '';
    }
    messages = [...messages, { role: 'assistant', content: data.content }];
    const toolResults = [];
    for (const block of data.content) {
      if (block.type === 'tool_use') {
        const { result, nextFin } = executeFinancialTool(block.name, block.input, workingFin, update, selectedMonth);
        workingFin = nextFin;
        toolResults.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify(result) });
      }
    }
    messages = [...messages, { role: 'user', content: toolResults }];
  }
  return "I ran into an issue. Please try again.";
}

// ── Inline add row ─────────────────────────────────────────────────────────────
function AddRow({ placeholder, onAdd, dayLabel = "Day", month, showRecurring = false, fin, oneTime = false }) {
  const [category, setCategory] = useState("Other");
  const [name, setName] = useState("");
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState(null);
  const [recurring, setRecurring] = useState(false);
  const sym = cs(fin);

  const submit = () => {
    const parsedAmount = validAmount(amount);
    if (!name.trim() || parsedAmount === null) return;
    // Duplicate detection across all categories for this month
    if (fin) {
      const allItems = [
        ...(fin.income_sources || []),
        ...(fin.recurring_expenses || []),
        ...(fin.wishlist_expenses || []),
        ...(fin.one_time_expenses || []),
        ...(fin.fines_expenses || []),
        ...(fin.savings_deposits || []),
      ].filter(e => e.month === month);
      const duplicate = allItems.find(e =>
        e.name.toLowerCase().trim() === name.trim().toLowerCase() &&
        Math.abs((parseFloat(e.amount) || 0) - parseFloat(amount)) < 0.01
      );
      if (duplicate) {
        const confirmed = window.confirm(
          `"${duplicate.name}" already exists with amount ${sym}${fmt(duplicate.amount, fin)} this month. Add anyway?`
        );
        if (!confirmed) return;
      }
    }
    const item = { id: uid(), name: name.trim(), amount: parsedAmount, day: validDay(day), month: month || toYYYYMM(new Date()) };
    if (showRecurring) item.recurring = recurring;
    if (oneTime) item.spending_category = category;
    setCategory("Other");
    onAdd(item);
    setName(""); setAmount(""); setDay(null); setRecurring(false);
  };

  return (
    <form className="fin-add-row" onSubmit={event => { event.preventDefault(); submit(); }}>
      <label className="fin-name-field"><span>Description</span>
      <input
        value={name}
        onChange={e => setName(e.target.value)}
        placeholder={placeholder}
        className="flex-1 min-w-[140px] text-sm rounded-xl border border-slate-200 px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-indigo-200 bg-white"
      />
      </label>
      <label className="fin-amount-field"><span>Amount</span><div className="relative">
        <span className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400 text-sm">{sym}</span>
        <input
          type="number"
          inputMode="decimal"
          min="0"
          step="0.01"
          value={amount}
          onChange={e => setAmount(e.target.value)}
          placeholder="0.00"
          className="w-28 pl-6 pr-3 py-2.5 text-sm rounded-xl border border-slate-200 focus:outline-none focus:ring-2 focus:ring-indigo-200 bg-white"
        />
      </div></label>
      {oneTime && <CategoryPicker value={category} onChange={setCategory}/>}
      <DayPicker
        value={day || null}
        onChange={v => setDay(v)}
        label={`${dayLabel} (optional)`}
      />
      {showRecurring && (
        <button
          type="button"
          onClick={() => setRecurring(r => !r)}
          className={cn(
            "flex items-center gap-1.5 px-3 py-2.5 rounded-xl border text-sm transition whitespace-nowrap",
            recurring
              ? "border-emerald-300 bg-emerald-50 text-emerald-700 font-medium"
              : "border-slate-200 text-slate-400 hover:border-slate-300 hover:text-slate-600"
          )}
        >
          <Repeat className="w-3.5 h-3.5" />
          {recurring ? "Recurring" : "One-time"}
        </button>
      )}
      <button
        type="submit"
        disabled={!name.trim() || validAmount(amount) === null}
        className="px-4 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-sm font-medium disabled:opacity-30 transition flex items-center gap-1.5"
      >
        <Plus className="w-4 h-4" /> Add
      </button>
    </form>
  );
}

// ── Editable item row ──────────────────────────────────────────────────────────
function ItemRow({ item, onDelete, onUpdate, dayLabel = "Due", showPerMonth = true, fin, oneTime = false }) {
  const [category, setCategory] = useState(null);
  const [editing, setEditing] = useState(false);
  const [name, setName] = useState(item.name);
  const [amount, setAmount] = useState(item.amount);
  const [day, setDay] = useState(item.day || "");
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const confirmTimerRef = React.useRef(null);
  useEffect(() => () => clearTimeout(confirmTimerRef.current), []);

  // Keep local state in sync with incoming prop changes (e.g. Supabase merge,
  // auto-populate, or external edits) so the edit form always starts fresh.
  React.useEffect(() => {
    if (!editing) {
      setName(item.name);
      setAmount(item.amount);
      setDay(item.day || "");
    }
  }, [item.name, item.amount, item.day, editing]);

  const handleDeleteClick = () => {
    if (confirmingDelete) {
      clearTimeout(confirmTimerRef.current);
      setConfirmingDelete(false);
      onDelete(item.id);
    } else {
      setConfirmingDelete(true);
      confirmTimerRef.current = setTimeout(() => setConfirmingDelete(false), 3000);
    }
  };

  const save = () => {
    const parsedAmount = validAmount(amount);
    if (!name.trim() || parsedAmount === null) return;
    onUpdate({ ...item, name: name.trim(), amount: parsedAmount, day: validDay(day),
      ...(oneTime && category !== null ? {spending_category:category} : {}) });
    setEditing(false);
  };

  if (editing) {
    return (
      <div className="flex flex-wrap gap-2 items-center py-3 border-b border-slate-100">
        <input aria-label="Edit description" value={name} onChange={e => setName(e.target.value)}
          className="flex-1 min-w-[120px] text-sm rounded-lg border border-indigo-200 px-2.5 py-1.5 focus:outline-none focus:ring-2 focus:ring-indigo-200" />
        <div className="relative">
          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-slate-400 text-sm">{cs(fin)}</span>
          <input aria-label="Edit amount" inputMode="decimal" type="number" min="0" step="0.01" value={amount} onChange={e => setAmount(e.target.value)}
            className="w-24 pl-5 pr-2 py-1.5 text-sm rounded-lg border border-indigo-200 focus:outline-none focus:ring-2 focus:ring-indigo-200" />
        </div>
        {oneTime && <CategoryPicker value={category ?? spendingCategory(item.spending_category)} onChange={setCategory}/>}
        <DayPicker
          value={day || null}
          onChange={v => setDay(v)}
          label="No date"
        />
        <button aria-label="Save changes" onClick={save} className="icon-control bg-blue-50 text-blue-700"><Check className="w-4 h-4" /></button>
        <button onClick={() => { setEditing(false); setName(item.name); setAmount(item.amount); setDay(item.day || ""); }}
          aria-label="Cancel editing" className="icon-control"><X className="w-4 h-4" /></button>
      </div>
    );
  }

  return (
    <div className="finance-item">
      <div className="finance-item-details">
        <span className="finance-item-name">{item.name}</span>
        {oneTime && <span className="text-xs font-medium bg-sky-50 text-sky-800 px-2 py-0.5 rounded-full">{spendingCategory(item.spending_category)}</span>}
        {item.recurring && (
          <span className="finance-item-meta text-emerald-700">
            <Repeat className="w-2.5 h-2.5 inline" /> recurring
          </span>
        )}
        {item.day && (
          <span className="finance-item-meta">
            {dayLabel} {ordinal(item.day)}
          </span>
        )}
        {item.target_date && (
          <span className="finance-item-meta">
            Target: {item.target_date}
          </span>
        )}
      </div>
      <div className="finance-item-value">
        <span className="font-semibold tabular-nums">{cs(fin)}{fmt(item.amount, fin)}{showPerMonth && <span className="text-slate-500 font-normal text-xs"> /mo</span>}</span>
        <div className="finance-item-actions">
          <button aria-label={`Edit ${item.name}`} onClick={() => { setName(item.name); setAmount(item.amount); setDay(item.day || ""); setCategory(null); setEditing(true); }} className="icon-control"><Pencil className="w-4 h-4" /></button>
          {confirmingDelete ? (
            <button aria-label={`Confirm delete ${item.name}`} onClick={handleDeleteClick} className="icon-control bg-red-50 text-red-700 text-xs font-semibold">
              Delete?
            </button>
          ) : (
            <button aria-label={`Delete ${item.name}`} onClick={handleDeleteClick} className="icon-control hover:text-red-600"><Trash2 className="w-4 h-4" /></button>
          )}
        </div>
      </div>
    </div>
  );
}

// ── INCOME TAB ────────────────────────────────────────────────────────────────
function IncomeTab({ fin, update, selectedMonth }) {
  const items = fin.income_sources.filter(s => s.month === selectedMonth);
  return (
    <div className="space-y-6">
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100">
          <h3 className="font-semibold text-slate-800 text-base">Income Sources</h3>
          <p className="text-xs text-slate-400 mt-0.5">Add all sources of income for {monthLabel(selectedMonth)}</p>
        </div>

        <div className="px-6 pb-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-slate-400">
              <p className="text-sm">No income recorded for {monthLabel(selectedMonth)}</p>
              <p className="text-xs mt-1">Add your salary, freelance income, side hustle, etc.</p>
            </div>
          ) : (
            <div>
              {items.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  fin={fin}
                  dayLabel="Received"
                  showPerMonth={Boolean(item.recurring)}
                  onDelete={id => update(prev => ({ income_sources: prev.income_sources.filter(s => s.id !== id) }))}
                  onUpdate={updated => update(prev => ({ income_sources: prev.income_sources.map(s => s.id === updated.id ? updated : s) }))}
                />
              ))}
              <div className="flex items-center justify-between py-3 font-semibold text-sm">
                <span className="text-slate-600">Total Income</span>
                <span className="text-emerald-600 text-base">{cs(fin)}{fmt(sum(items), fin)}</span>
              </div>
            </div>
          )}
          <AddRow
            placeholder="e.g. Salary, Freelance, Side hustle..."
            dayLabel="Received"
            month={selectedMonth}
            showRecurring={true}
            fin={fin}
            onAdd={item => update(prev => ({ income_sources: [...prev.income_sources, item] }))}
          />
          <div className="pb-4" />
        </div>
      </div>
    </div>
  );
}

// ── EXPENSES TAB ──────────────────────────────────────────────────────────────
function ExpensesTab({ fin, update, selectedMonth }) {
  const recurringItems = fin.recurring_expenses.filter(e => e.month === selectedMonth);
  const finesItems     = (fin.fines_expenses || []).filter(e => e.month === selectedMonth);
  const wishlistItems  = fin.wishlist_expenses.filter(e => e.month === selectedMonth);
  const oneTimeItems   = (fin.one_time_expenses || []).filter(e => e.month === selectedMonth);
  const recurringTotal = sum(recurringItems);
  const finesTotal     = sum(finesItems);
  const wishlistTotal  = sum(wishlistItems);
  const oneTimeTotal   = sum(oneTimeItems);
  const sym = cs(fin);

  return (
    <div className="finance-expense-grid">
      {/* Recurring / Fixed */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100">
          <h3 className="font-semibold text-slate-800 text-base">Recurring Expenses</h3>
          <p className="text-xs text-slate-400 mt-0.5">Fixed monthly bills — rent, subscriptions, insurance, loan payments…</p>
        </div>
        <div className="px-6 pb-2">
          {recurringItems.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-sm">No recurring expenses for {monthLabel(selectedMonth)}</div>
          ) : (
            <div>
              {recurringItems.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  fin={fin}
                  onDelete={id => update(prev => ({ recurring_expenses: prev.recurring_expenses.filter(e => e.id !== id) }))}
                  onUpdate={u => update(prev => ({ recurring_expenses: prev.recurring_expenses.map(e => e.id === u.id ? u : e) }))}
                />
              ))}
              <div className="flex items-center justify-between py-3 font-semibold text-sm border-t border-slate-100">
                <span className="text-slate-600">Total Recurring</span>
                <span className="text-rose-500 text-base">{sym}{fmt(recurringTotal, fin)}</span>
              </div>
            </div>
          )}
          <AddRow
            placeholder="e.g. Rent, Netflix, Gym membership..."
            month={selectedMonth}
            fin={fin}
            onAdd={item => update(prev => ({ recurring_expenses: [...prev.recurring_expenses, item] }))}
          />
          <div className="pb-4" />
        </div>
      </div>

      {/* One-time payments this month */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-slate-800 text-base">One-time Payments</h3>
            <span className="text-xs px-2 py-0.5 bg-sky-100 text-sky-600 rounded-full font-medium">{monthLabel(selectedMonth)}</span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">Single purchases or payments this month — doctor visits, car repair, clothing…</p>
        </div>
        <div className="px-6 pb-2">
          {oneTimeItems.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-sm">No one-time payments for {monthLabel(selectedMonth)}</div>
          ) : (
            <div>
              {oneTimeItems.map(item => (
                <ItemRow oneTime
                  key={item.id}
                  item={item}
                  fin={fin}
                  showPerMonth={false}
                  dayLabel="On"
                  onDelete={id => update(prev => ({ one_time_expenses: (prev.one_time_expenses || []).filter(e => e.id !== id) }))}
                  onUpdate={u => update(prev => ({ one_time_expenses: (prev.one_time_expenses || []).map(e => e.id === u.id ? u : e) }))}
                />
              ))}
              <div className="flex items-center justify-between py-3 font-semibold text-sm border-t border-slate-100">
                <span className="text-slate-600">Total One-time</span>
                <span className="text-sky-600 text-base">{sym}{fmt(oneTimeTotal, fin)}</span>
              </div>
              <SpendingBreakdown items={oneTimeItems} fin={fin}/>
            </div>
          )}
          <AddRow
            oneTime key={selectedMonth}
            placeholder="e.g. Groceries, lunch, train ticket…"
            dayLabel="Day"
            month={selectedMonth}
            fin={fin}
            onAdd={item => update(prev => ({ one_time_expenses: [...(prev.one_time_expenses || []), item] }))}
          />
          <div className="pb-4" />
        </div>
      </div>

      {/* Fines / Must-Pay */}
      <div className="bg-white rounded-2xl border border-amber-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-amber-100">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-amber-800 text-base">Fines / Must-Pay</h3>
            <span className="text-xs px-2 py-0.5 bg-amber-100 text-amber-600 rounded-full font-medium">mandatory</span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">Traffic fines, parking tickets, penalties, installments…</p>
        </div>
        <div className="px-6 pb-2">
          {finesItems.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-sm">No fines for {monthLabel(selectedMonth)}</div>
          ) : (
            <div>
              {finesItems.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  fin={fin}
                  showPerMonth={false}
                  dayLabel="Due"
                  onDelete={id => update(prev => ({ fines_expenses: (prev.fines_expenses || []).filter(e => e.id !== id) }))}
                  onUpdate={u => update(prev => ({ fines_expenses: (prev.fines_expenses || []).map(e => e.id === u.id ? u : e) }))}
                />
              ))}
              <div className="flex items-center justify-between py-3 font-semibold text-sm border-t border-amber-100">
                <span className="text-slate-600">Total Fines</span>
                <span className="text-amber-600 text-base">{sym}{fmt(finesTotal, fin)}</span>
              </div>
            </div>
          )}
          <AddRow
            placeholder="e.g. Vespa fine, Parking ticket..."
            dayLabel="Due"
            month={selectedMonth}
            fin={fin}
            onAdd={item => update(prev => ({ fines_expenses: [...(prev.fines_expenses || []), item] }))}
          />
          <div className="pb-4" />
        </div>
      </div>

      {/* Wishlist / Optional */}
      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100">
          <div className="flex items-center gap-2">
            <h3 className="font-semibold text-slate-800 text-base">Wishlist / Optional</h3>
            <span className="text-xs px-2 py-0.5 bg-violet-100 text-violet-600 rounded-full font-medium">not counted as spending</span>
          </div>
          <p className="text-xs text-slate-400 mt-0.5">Things you want but haven't committed to — these don't count as expenses</p>
        </div>
        <div className="px-6 pb-2">
          {wishlistItems.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-sm">No wishlist items for {monthLabel(selectedMonth)}</div>
          ) : (
            <div>
              {wishlistItems.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  fin={fin}
                  showPerMonth={false}
                  onDelete={id => update(prev => ({ wishlist_expenses: prev.wishlist_expenses.filter(e => e.id !== id) }))}
                  onUpdate={u => update(prev => ({ wishlist_expenses: prev.wishlist_expenses.map(e => e.id === u.id ? u : e) }))}
                />
              ))}
              <div className="flex items-center justify-between py-3 font-semibold text-sm border-t border-slate-100">
                <span className="text-slate-600">Total Wishlist</span>
                <span className="text-violet-500 text-base">{sym}{fmt(wishlistTotal, fin)}</span>
              </div>
            </div>
          )}
          <AddRow
            placeholder="e.g. New laptop, Vacation, Nose job..."
            month={selectedMonth}
            fin={fin}
            onAdd={item => update(prev => ({ wishlist_expenses: [...prev.wishlist_expenses, item] }))}
          />
          <div className="pb-4" />
        </div>
      </div>
    </div>
  );
}

// ── SAVINGS TAB ──────────────────────────────────────────────────────────────
function SavingsTab({ fin, update, selectedMonth }) {
  const items = (fin.savings_deposits || []).filter(s => s.month === selectedMonth);
  const total = sum(items);
  const withdrawalItems = (fin.savings_withdrawals || []).filter(s => s.month === selectedMonth);
  const withdrawalTotal = sum(withdrawalItems);
  const sym = cs(fin);

  // Calculate total saved across all months (deposits - withdrawals)
  const allTimeSavings = sum(fin.savings_deposits || []) - sum(fin.savings_withdrawals || []);

  return (
    <div className="space-y-6">
      {/* Total saved banner */}
      <div className={cn("rounded-2xl p-6 border", allTimeSavings > 0 ? "bg-emerald-50 border-emerald-200" : "bg-slate-50 border-slate-200")}>
        <p className="text-sm font-medium text-slate-500">Total Saved (All Time)</p>
        <p className={cn("text-3xl font-extrabold mt-1", allTimeSavings > 0 ? "text-emerald-600" : "text-slate-400")}>{sym}{fmt(allTimeSavings, fin)}</p>
        {allTimeSavings > 0 && (
          <p className="text-xs text-emerald-500 mt-1">Across {new Set((fin.savings_deposits || []).map(d => d.month)).size} month(s)</p>
        )}
      </div>

      <div className="bg-white rounded-2xl border border-slate-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-slate-100">
          <h3 className="font-semibold text-slate-800 text-base">Savings Deposits</h3>
          <p className="text-xs text-slate-400 mt-0.5">Track money saved in {monthLabel(selectedMonth)}</p>
        </div>

        <div className="px-6 pb-2">
          {items.length === 0 ? (
            <div className="py-10 text-center text-slate-400">
              <Wallet className="w-8 h-8 mx-auto mb-2 text-slate-300" />
              <p className="text-sm">No savings recorded for {monthLabel(selectedMonth)}</p>
              <p className="text-xs mt-1">Add money you've set aside — emergency fund, investments, etc.</p>
            </div>
          ) : (
            <div>
              {items.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  fin={fin}
                  dayLabel="On"
                  showPerMonth={false}
                  onDelete={id => update(prev => ({ savings_deposits: (prev.savings_deposits || []).filter(s => s.id !== id) }))}
                  onUpdate={updated => update(prev => ({ savings_deposits: (prev.savings_deposits || []).map(s => s.id === updated.id ? updated : s) }))}
                />
              ))}
              <div className="flex items-center justify-between py-3 font-semibold text-sm border-t border-slate-100">
                <span className="text-slate-600">Total This Month</span>
                <span className="text-emerald-600 text-base">{sym}{fmt(total, fin)}</span>
              </div>
            </div>
          )}
          <AddRow
            placeholder="e.g. Emergency fund, 401k, Index fund..."
            dayLabel="Date"
            month={selectedMonth}
            fin={fin}
            onAdd={item => update(prev => ({ savings_deposits: [...(prev.savings_deposits || []), item] }))}
          />
          <div className="pb-4" />
        </div>
      </div>

      {/* Withdrawals */}
      <div className="bg-white rounded-2xl border border-rose-200 overflow-hidden">
        <div className="px-6 py-5 border-b border-rose-100">
          <h3 className="font-semibold text-rose-700 text-base">Withdrawals</h3>
          <p className="text-xs text-slate-400 mt-0.5">Money taken out of savings in {monthLabel(selectedMonth)}</p>
        </div>
        <div className="px-6 pb-2">
          {withdrawalItems.length === 0 ? (
            <div className="py-8 text-center text-slate-400 text-sm">No withdrawals for {monthLabel(selectedMonth)}</div>
          ) : (
            <div>
              {withdrawalItems.map(item => (
                <ItemRow
                  key={item.id}
                  item={item}
                  fin={fin}
                  dayLabel="On"
                  showPerMonth={false}
                  onDelete={id => update(prev => ({ savings_withdrawals: (prev.savings_withdrawals || []).filter(s => s.id !== id) }))}
                  onUpdate={updated => update(prev => ({ savings_withdrawals: (prev.savings_withdrawals || []).map(s => s.id === updated.id ? updated : s) }))}
                />
              ))}
              <div className="flex items-center justify-between py-3 font-semibold text-sm border-t border-rose-100">
                <span className="text-slate-600">Total Withdrawn</span>
                <span className="text-rose-500 text-base">-{sym}{fmt(withdrawalTotal, fin)}</span>
              </div>
            </div>
          )}
          <AddRow
            placeholder="e.g. Emergency expense, Moved to checking..."
            dayLabel="Date"
            month={selectedMonth}
            fin={fin}
            onAdd={item => update(prev => ({ savings_withdrawals: [...(prev.savings_withdrawals || []), item] }))}
          />
          <div className="pb-4" />
        </div>
      </div>
    </div>
  );
}

// ── OVERVIEW TAB ──────────────────────────────────────────────────────────────
function OverviewTab({ fin, selectedMonth }) {
  const [yearly, setYearly] = useState(false);
  const byMonth = arr => (arr || []).filter(e => e.month === selectedMonth);
  const currentYear = selectedMonth.slice(0, 4);
  const byYear  = arr => (arr || []).filter(e => e.month && e.month.startsWith(currentYear));
  const sym = cs(fin);

  const incomeItems  = byMonth(fin.income_sources);
  const income       = yearly ? sum(byYear(fin.income_sources))    : sum(incomeItems);
  const recurring    = yearly ? sum(byYear(fin.recurring_expenses)) : sum(byMonth(fin.recurring_expenses));
  const fines        = yearly ? sum(byYear(fin.fines_expenses || [])) : sum(byMonth(fin.fines_expenses));
  const oneTime      = yearly ? sum(byYear(fin.one_time_expenses || [])) : sum(byMonth(fin.one_time_expenses));
  const totalExp     = recurring + oneTime + fines;
  const savings      = income - totalExp;
  const rate = income > 0
    ? ((savings / income) * 100).toFixed(1)
    : 0;

  return (
    <div className="space-y-5">
      {/* Breakdown */}
      <div className="bg-white rounded-2xl border border-slate-200 p-6">
        <div className="flex items-center justify-between mb-5">
          <h3 className="font-semibold text-slate-800">{yearly ? "Yearly" : "Monthly"} Breakdown</h3>
          <div className="flex items-center gap-1 bg-slate-100 rounded-xl p-1">
            <button
              onClick={() => setYearly(false)}
              className={cn("px-3 py-1.5 rounded-lg text-xs font-medium transition", !yearly ? "bg-white shadow text-slate-800" : "text-slate-500 hover:text-slate-700")}
            >Monthly</button>
            <button
              onClick={() => setYearly(true)}
              className={cn("px-3 py-1.5 rounded-lg text-xs font-medium transition", yearly ? "bg-white shadow text-slate-800" : "text-slate-500 hover:text-slate-700")}
            >Yearly</button>
          </div>
        </div>
        <div className="space-y-3">
          <div className="flex justify-between items-center py-2.5 border-b border-slate-100">
            <span className="text-sm text-slate-500 flex items-center gap-2 flex-shrink-0"><TrendingUp className="w-4 h-4 text-emerald-500" />{yearly ? `Income (${currentYear})` : "Total Income"}</span>
            <span className="text-sm font-bold text-emerald-600 whitespace-nowrap ml-2">+{sym}{fmt(income, fin)}</span>
          </div>
          <div className="flex justify-between items-center py-2.5 border-b border-slate-100">
            <span className="text-sm text-slate-500 flex items-center gap-2 flex-shrink-0"><TrendingDown className="w-4 h-4 text-rose-500" />{yearly ? `Recurring (${currentYear})` : "Fixed Expenses"}</span>
            <span className="text-sm font-bold text-rose-500 whitespace-nowrap ml-2">-{sym}{fmt(recurring, fin)}</span>
          </div>
          {oneTime > 0 && (
            <div className="flex justify-between items-center py-2.5 border-b border-slate-100">
              <span className="text-sm text-slate-500 flex items-center gap-2 flex-shrink-0"><TrendingDown className="w-4 h-4 text-sky-500" />{yearly ? `One-time (${currentYear})` : "One-time Payments"}</span>
              <span className="text-sm font-bold text-sky-500 whitespace-nowrap ml-2">-{sym}{fmt(oneTime, fin)}</span>
            </div>
          )}
          {fines > 0 && (
            <div className="flex justify-between items-center py-2.5 border-b border-slate-100">
              <span className="text-sm text-slate-500 flex items-center gap-2 flex-shrink-0"><TrendingDown className="w-4 h-4 text-amber-500" />{yearly ? `Fines (${currentYear})` : "Fines / Must-Pay"}</span>
              <span className="text-sm font-bold text-amber-500 whitespace-nowrap ml-2">-{sym}{fmt(fines, fin)}</span>
            </div>
          )}
          <div className={cn("flex justify-between items-center rounded-xl p-4 mt-2", savings >= 0 ? "bg-emerald-50 border border-emerald-200" : "bg-red-50 border border-red-200")}>
            <div>
              <p className={cn("font-bold text-sm", savings >= 0 ? "text-emerald-700" : "text-red-600")}>{savings >= 0 ? `${yearly ? "Yearly" : "Monthly"} surplus` : `${yearly ? "Yearly" : "Monthly"} deficit`}</p>
              {sum(fin.income_sources) > 0 && <p className="text-xs text-slate-400 mt-0.5">{savings >= 0 ? `${rate}% savings rate` : `${rate}% savings rate`}</p>}
            </div>
            <span className={cn("text-xl font-extrabold", savings >= 0 ? "text-emerald-600" : "text-red-600")}>{savings < 0 ? "-" : ""}{sym}{fmt(Math.abs(savings), fin)}</span>
          </div>
          {(() => {
            const savedItems = (fin.savings_deposits || []).filter(e => yearly ? e.month?.startsWith(currentYear) : e.month === selectedMonth);
            const savedTotal = sum(savedItems);
            if (savedTotal <= 0) return null;
            return (
              <div className="flex justify-between items-center py-2.5 border-b border-slate-100 mt-1">
                <span className="text-sm text-slate-500 flex items-center gap-2 flex-shrink-0"><Wallet className="w-4 h-4 text-emerald-400" />{yearly ? `Saved (${currentYear})` : "Saved This Month"}</span>
                <span className="text-sm font-bold text-emerald-600 whitespace-nowrap ml-2">{sym}{fmt(savedTotal, fin)}</span>
              </div>
            );
          })()}
        </div>
      </div>

      {/* Buffett banner */}
      {income > 0 && (
        <div className="flex gap-3 items-start bg-amber-50 border border-amber-200 rounded-2xl p-4">
          <AlertCircle className="w-5 h-5 text-amber-500 flex-shrink-0 mt-0.5" />
          <div>
            <p className="text-sm font-semibold text-amber-800">Buffett's Rule</p>
            <p className="text-sm text-amber-700 mt-0.5">
              "Don't save what's left after spending — spend what's left after saving."
              {parseFloat(rate) < 20
                ? ` Your ${rate}% savings rate is below the recommended 20%. Switch to the AI Advisor tab to get a plan.`
                : ` Your ${rate}% savings rate is solid — keep compounding.`}
            </p>
          </div>
        </div>
      )}

      {/* Income sources breakdown */}
      {incomeItems.length > 0 && (
        <div className="bg-white rounded-2xl border border-slate-200 p-6">
          <h3 className="font-semibold text-slate-800 mb-4">Income Sources</h3>
          {incomeItems.map(s => (
            <div key={s.id} className="flex items-center justify-between py-2 border-b border-slate-100 last:border-0 text-sm">
              <div className="flex items-center gap-2 min-w-0 flex-1 mr-3">
                <span className="text-slate-600 truncate">{s.name}</span>
                {s.day && <span className="text-xs px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-600 font-medium flex-shrink-0 hidden sm:inline">Received {ordinal(s.day)}</span>}
              </div>
              <span className="font-semibold text-slate-800 whitespace-nowrap flex-shrink-0">{sym}{fmt(s.amount, fin)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ── AI ADVISOR TAB ────────────────────────────────────────────────────────────
function readFileAsBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = (e) => resolve(e.target.result.split(',')[1]);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function AdvisorTab({ fin, update, selectedMonth }) {
  const [messages, setMessages] = useState(loadChat);
  const [input, setInput] = useState("");
  const [loading, setLoading] = useState(false);
  const [isSelectionMode, setIsSelectionMode] = useState(false);
  const [selectedIds, setSelectedIds] = useState(new Set());
  const [showHistory, setShowHistory] = useState(false);
  const [currentConvId, setCurrentConvId] = useState(null);
  const [conversations, setConversations] = useState([]);
  const [attachments, setAttachments] = useState([]);
  const bottomRef = useRef(null);
  const textareaRef = useRef(null);
  const fileInputRef = useRef(null);

  useEffect(() => {
    const oldMsgs = loadChat();
    const migrated = migrateFlat('financials', oldMsgs);
    const convs = loadConversations('financials');
    setConversations(convs);
    if (migrated) {
      setCurrentConvId(migrated.id);
      setMessages(migrated.messages);
    } else if (convs.length > 0) {
      setCurrentConvId(convs[0].id);
      setMessages(convs[0].messages);
    } else {
      const conv = newConversation();
      setCurrentConvId(conv.id);
    }
  }, []);

  function saveCurrentConv(msgs) {
    saveChat(msgs);
    if (!currentConvId) return;
    const conv = { id: currentConvId, title: '', createdAt: Date.now(), updatedAt: Date.now(), messages: msgs };
    saveConversation('financials', conv);
    setConversations(loadConversations('financials'));
  }

  function handleNewChat() {
    const conv = newConversation();
    setCurrentConvId(conv.id);
    setMessages([]);
    saveConversation('financials', conv);
    setConversations(loadConversations('financials'));
    setShowHistory(false);
  }

  function handleSelectConv(conv) {
    setCurrentConvId(conv.id);
    setMessages(conv.messages);
    saveChat(conv.messages);
    setShowHistory(false);
  }

  function handleDeleteConv(id) {
    deleteConversation('financials', id);
    setConversations(loadConversations('financials'));
    if (id === currentConvId) {
      const remaining = loadConversations('financials');
      if (remaining.length > 0) {
        setCurrentConvId(remaining[0].id);
        setMessages(remaining[0].messages);
      } else {
        handleNewChat();
      }
    }
  }

  useEffect(() => {
    bottomRef.current?.scrollIntoView({ behavior: "smooth" });
  }, [messages]);

  const handleFileSelect = async (e) => {
    for (const file of Array.from(e.target.files || [])) {
      const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
      if (!allowed.includes(file.type)) continue;
      if (file.size > 10 * 1024 * 1024) continue;
      try {
        const data = await readFileAsBase64(file);
        const preview = URL.createObjectURL(file);
        setAttachments(prev => [...prev, { name: file.name, mediaType: file.type, data, preview }]);
      } catch {}
    }
    e.target.value = '';
  };

  const send = async (text) => {
    if ((!text.trim() && attachments.length === 0) || loading) return;
    setInput("");
    const currentAttachments = [...attachments];
    setAttachments([]);
    if (textareaRef.current) { textareaRef.current.style.height = "44px"; }

    const userMsg = {
      role: "user",
      content: text.trim() || (currentAttachments.length > 0 ? "I uploaded a screenshot. Extract and add the expenses from it." : ""),
      ...(currentAttachments.length > 0 && {
        _attachments: currentAttachments.map(a => ({ name: a.name, mediaType: a.mediaType, data: a.data })),
        _attachmentPreviews: currentAttachments.map(a => a.preview),
      }),
    };
    const updated = [...messages, userMsg];
    setMessages(updated);
    saveCurrentConv(updated);
    setLoading(true);

    try {
      const reply = await financialAgenticLoop(updated, fin, update, selectedMonth);
      const withReply = [...updated, { role: "assistant", content: reply }];
      setMessages(withReply);
      saveCurrentConv(withReply);
    } catch (err) {
      const errMsg = { role: "assistant", content: `Something went wrong: ${err.message}` };
      const withErr = [...updated, errMsg];
      setMessages(withErr);
      saveCurrentConv(withErr);
    } finally {
      setLoading(false);
    }
  };

  const handleToggleSelect = (idx) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(idx)) next.delete(idx); else next.add(idx);
      return next;
    });
  };

  const handleDeleteSelected = () => {
    const next = messages.filter((_, i) => !selectedIds.has(i));
    setMessages(next);
    saveCurrentConv(next);
    setSelectedIds(new Set());
    setIsSelectionMode(false);
  };

  const quickPrompts = [
    "Analyze my savings rate — am I on track?",
    "Which expenses should I cut first?",
    "How do I build a 6-month emergency fund?",
    "Give me a wealth-building plan based on my income",
  ];

  return (
    <div className="flex flex-col bg-white rounded-2xl border border-slate-200 overflow-hidden" style={{ height: "calc(100vh - 340px)", minHeight: 480 }}>
      <ChatHistoryPanel
        open={showHistory}
        onClose={() => setShowHistory(false)}
        conversations={conversations}
        onSelect={handleSelectConv}
        onDelete={handleDeleteConv}
        onNewChat={handleNewChat}
      />

      {/* Header */}
      <div className="flex items-center gap-3 px-6 py-4 border-b border-slate-100 flex-shrink-0">
        <div className="w-9 h-9 rounded-xl bg-amber-100 flex items-center justify-center">
          <Sparkles className="w-5 h-5 text-amber-600" />
        </div>
        <div className="flex-1">
          <p className="font-semibold text-slate-800">Financial Advisor</p>
          <p className="text-xs text-slate-400">Powered by Buffett & Munger principles · Has full access to your financial data</p>
        </div>
        <button
          onClick={() => setShowHistory(true)}
          className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-sm text-slate-600 hover:bg-slate-100 transition font-medium"
        >
          <History className="w-4 h-4" /> History
        </button>
      </div>

      {/* Selection toolbar */}
      {isSelectionMode && (
        <div className="px-6 py-3 bg-indigo-50 border-b border-indigo-200 flex items-center justify-between flex-shrink-0">
          <button
            onClick={() => {
              if (selectedIds.size === messages.length) setSelectedIds(new Set());
              else setSelectedIds(new Set(messages.map((_, i) => i)));
            }}
            className="flex items-center gap-2 text-sm text-indigo-700 hover:text-indigo-800 font-medium"
          >
            {selectedIds.size === messages.length
              ? <CheckSquare className="w-4 h-4" />
              : <Square className="w-4 h-4" />}
            {selectedIds.size === messages.length ? "Deselect All" : "Select All"}
          </button>
          <div className="flex items-center gap-2">
            <span className="text-xs text-indigo-600">{selectedIds.size} selected</span>
            <button
              onClick={handleDeleteSelected}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-500 text-white text-sm font-medium hover:bg-red-600 transition"
            >
              <Trash2 className="w-4 h-4" /> Delete
            </button>
            <button
              onClick={() => { setIsSelectionMode(false); setSelectedIds(new Set()); }}
              className="px-3 py-1.5 rounded-lg bg-white text-slate-700 text-sm font-medium border border-slate-200 hover:bg-slate-50 transition"
            >
              Cancel
            </button>
          </div>
        </div>
      )}

      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-6 py-5 space-y-4">
        {messages.length === 0 && (
          <div className="space-y-4">
            <div className="text-center py-6">
              <div className="w-14 h-14 rounded-2xl bg-amber-50 flex items-center justify-center mx-auto mb-3">
                <Sparkles className="w-7 h-7 text-amber-500" />
              </div>
              <p className="font-semibold text-slate-700">Your Financial Advisor</p>
              <p className="text-sm text-slate-400 mt-1 max-w-sm mx-auto">
                Add your income and expenses first, then ask anything. I have full access to your financial data.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              {quickPrompts.map(q => (
                <button
                  key={q}
                  onClick={() => send(q)}
                  className="text-left text-sm px-4 py-3 rounded-xl border border-slate-200 hover:border-amber-300 hover:bg-amber-50 text-slate-600 hover:text-amber-800 transition"
                >
                  {q}
                </button>
              ))}
            </div>
          </div>
        )}

        {messages.map((msg, i) => (
          <div
            key={i}
            className={cn("flex gap-3 group", msg.role === "user" ? "justify-end" : "justify-start")}
            onContextMenu={e => { e.preventDefault(); setIsSelectionMode(true); handleToggleSelect(i); }}
          >
            {isSelectionMode && (
              <button
                onClick={() => handleToggleSelect(i)}
                className="flex-shrink-0 self-center text-slate-400 hover:text-indigo-600 transition"
              >
                {selectedIds.has(i)
                  ? <CheckSquare className="w-4 h-4 text-indigo-600" />
                  : <Square className="w-4 h-4" />}
              </button>
            )}
            {msg.role === "assistant" && (
              <div className="w-8 h-8 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0 mt-1">
                <Sparkles className="w-4 h-4 text-amber-600" />
              </div>
            )}
            <div className={cn(
              "max-w-[78%] rounded-2xl px-4 py-3 text-sm leading-relaxed whitespace-pre-wrap",
              msg.role === "user"
                ? "bg-indigo-600 text-white rounded-tr-sm"
                : "bg-slate-100 text-slate-800 rounded-tl-sm",
              selectedIds.has(i) && "ring-2 ring-indigo-400 ring-offset-1"
            )}>
              {msg._attachmentPreviews && msg._attachmentPreviews.length > 0 && (
                <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 8 }}>
                  {msg._attachmentPreviews.map((src, j) => (
                    <img key={j} src={src} alt="" style={{ width: 120, borderRadius: 8, border: '2px solid rgba(255,255,255,0.3)' }} />
                  ))}
                </div>
              )}
              {msg._attachments && !msg._attachmentPreviews && msg._attachments.length > 0 && (
                <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 6 }}>
                  {msg._attachments.map((att, j) => (
                    <span key={j} style={{ display: 'inline-flex', alignItems: 'center', gap: 4, background: 'rgba(255,255,255,0.15)', borderRadius: 6, padding: '2px 8px', fontSize: 11 }}>
                      <Image style={{ width: 12, height: 12 }} /> {att.name}
                    </span>
                  ))}
                </div>
              )}
              {msg.content}
            </div>
          </div>
        ))}

        {loading && (
          <div className="flex gap-3">
            <div className="w-8 h-8 rounded-xl bg-amber-100 flex items-center justify-center flex-shrink-0">
              <Sparkles className="w-4 h-4 text-amber-600" />
            </div>
            <div className="bg-slate-100 rounded-2xl rounded-tl-sm px-4 py-3">
              <div className="flex gap-1.5">
                {[0, 150, 300].map(d => (
                  <div key={d} className="w-2 h-2 bg-slate-400 rounded-full animate-bounce" style={{ animationDelay: `${d}ms` }} />
                ))}
              </div>
            </div>
          </div>
        )}
        <div ref={bottomRef} />
      </div>

      {/* Attachment preview */}
      {attachments.length > 0 && (
        <div className="flex gap-2 flex-wrap px-6 py-2 border-t border-slate-50">
          {attachments.map((att, i) => (
            <div key={i} className="relative">
              <img src={att.preview} alt="" style={{ width: 56, height: 56, borderRadius: 8, objectFit: 'cover', border: '2px solid #e2e8f0' }} />
              <button
                onClick={() => setAttachments(prev => prev.filter((_, j) => j !== i))}
                style={{ position: 'absolute', top: -6, right: -6, background: '#ef4444', color: '#fff', border: 'none', borderRadius: '50%', width: 18, height: 18, fontSize: 10, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center' }}
              >
                <X style={{ width: 10, height: 10 }} />
              </button>
            </div>
          ))}
        </div>
      )}

      <input type="file" ref={fileInputRef} onChange={handleFileSelect} multiple
        accept="image/jpeg,image/png,image/gif,image/webp" style={{ display: 'none' }} />

      {/* Input */}
      <div className="flex gap-3 px-6 py-4 border-t border-slate-100 flex-shrink-0">
        <button
          onClick={() => fileInputRef.current?.click()}
          disabled={loading}
          className="flex items-center justify-center px-2 rounded-xl text-slate-400 hover:text-slate-600 transition"
          title="Attach screenshot"
        >
          <Paperclip className="w-5 h-5" />
        </button>
        <textarea
          ref={textareaRef}
          value={input}
          onChange={e => setInput(e.target.value)}
          onKeyDown={e => { if (e.key === "Enter" && !e.shiftKey) { e.preventDefault(); send(input); } }}
          onInput={e => { e.target.style.height = "44px"; e.target.style.height = Math.min(e.target.scrollHeight, 120) + "px"; }}
          placeholder="Ask your advisor or upload a receipt/screenshot..."
          rows={1}
          disabled={loading}
          className="flex-1 resize-none rounded-xl border border-slate-200 bg-slate-50 px-4 py-3 text-sm focus:outline-none focus:ring-2 focus:ring-amber-300 focus:border-amber-300 placeholder:text-slate-400 transition"
          style={{ minHeight: "44px", maxHeight: "120px" }}
        />
        <button
          onClick={() => send(input)}
          disabled={(!input.trim() && attachments.length === 0) || loading}
          className="px-4 rounded-xl bg-amber-500 hover:bg-amber-600 text-white disabled:opacity-30 transition flex items-center justify-center"
        >
          {loading ? <Loader2 className="w-5 h-5 animate-spin" /> : <Send className="w-5 h-5" />}
        </button>
      </div>
    </div>
  );
}

// ── TOP SUMMARY CARDS ──────────────────────────────────────────────────────────
function SummaryCards({ fin, selectedMonth }) {
  const byMonth   = arr => (arr || []).filter(e => e.month === selectedMonth);
  const sym       = cs(fin);
  const income    = sum(byMonth(fin.income_sources));
  const recurring = sum(byMonth(fin.recurring_expenses));
  const oneTime   = sum(byMonth(fin.one_time_expenses));
  const finesAmt  = sum(byMonth(fin.fines_expenses || []));
  const totalExp  = recurring + oneTime + finesAmt;
  const savings   = income - totalExp;
  const rate      = income > 0 ? ((savings / income) * 100).toFixed(0) : 0;
  const saved     = sum(byMonth(fin.savings_deposits));

  const cards = [
    { label: "Income",        value: `${sym}${fmt(income, fin)}`,    color: "text-emerald-600", icon: TrendingUp,   iconColor: "text-emerald-400" },
    { label: "Expenses",      value: `${sym}${fmt(totalExp, fin)}`,  color: "text-rose-500",    icon: TrendingDown, iconColor: "text-rose-400" },
    { label: "Saved",         value: `${sym}${fmt(saved, fin)}`,     color: "text-emerald-600", icon: Wallet,       iconColor: "text-emerald-400" },
    { label: "Unspent income",  value: `${rate}%`,   color: parseFloat(rate) >= 0 ? "text-emerald-600" : "text-rose-500",   icon: Wallet,       iconColor: "text-slate-400" },
  ];

  return (
    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 sm:gap-4 mb-8">
      {cards.map(c => (
        <div key={c.label} className="bg-white rounded-2xl border border-slate-200 px-3 py-3 sm:px-5 sm:py-4">
          <div className="flex items-start justify-between gap-1">
            <p className="text-xs sm:text-sm text-slate-500 leading-tight">{c.label}</p>
            <c.icon className={cn("w-4 h-4 sm:w-5 sm:h-5 flex-shrink-0", c.iconColor)} />
          </div>
          <p className={cn("text-lg sm:text-2xl font-bold mt-2 break-all", c.color)}>{c.value}</p>
        </div>
      ))}
    </div>
  );
}

// ── MAIN PAGE ──────────────────────────────────────────────────────────────────
const TABS = ["Overview", "Income", "Expenses", "Savings", "AI Advisor"];

export default function Financials() {
  const [fin, setFin] = useState(loadFin);
  const [activeTab, setActiveTab] = useViewPreference('finance-section', 'Income', value => TABS.includes(value));
  const [selectedMonth, setSelectedMonth] = useState(() => toYYYYMM(new Date()));

  // Keep a ref so the Supabase-ready callback (which has an empty dep array) can
  // always read the current selectedMonth without a stale closure.
  const selectedMonthRef = useRef(selectedMonth);
  useEffect(() => { selectedMonthRef.current = selectedMonth; }, [selectedMonth]);

  // Merge-reload from supabaseStorage once it finishes hydrating from Supabase.
  // We MERGE (union by id) rather than overwrite so that items added locally
  // before Supabase finishes syncing are never lost.
  useEffect(() => {
    const mergeAndSet = () => {
      const loaded = loadFin();
      setFin(prev => {
        const mergeArr = (a, b) => {
          const map = new Map();
          // b (remote) first so a (local, more recent) wins on id collision
          [...(b || []), ...(a || [])].forEach(item => map.set(item.id, item));
          return [...map.values()];
        };
        const merged = {
          income_sources:      mergeArr(prev.income_sources,             loaded.income_sources),
          recurring_expenses:  mergeArr(prev.recurring_expenses,         loaded.recurring_expenses),
          wishlist_expenses:   mergeArr(prev.wishlist_expenses,          loaded.wishlist_expenses),
          one_time_expenses:   mergeArr(prev.one_time_expenses || [],    loaded.one_time_expenses || []),
          savings_deposits:    mergeArr(prev.savings_deposits || [],     loaded.savings_deposits || []),
          fines_expenses:      mergeArr(prev.fines_expenses || [],       loaded.fines_expenses || []),
          savings_withdrawals: mergeArr(prev.savings_withdrawals || [],  loaded.savings_withdrawals || []),
          currency:            loaded.currency || prev.currency || "EUR",
        };
        // After remote data arrives, auto-populate recurring expenses for the
        // currently-viewed month if it still has none.
        const populated = autoPopulateMonthly(merged, selectedMonthRef.current);
        if (populated !== merged) saveFin(populated);
        return populated;
      });
    };
    if (isStorageReady()) { mergeAndSet(); return; }
    window.addEventListener('supabase-storage-ready', mergeAndSet);
    return () => window.removeEventListener('supabase-storage-ready', mergeAndSet);
  }, []);

  // Auto-populate recurring expenses whenever the user navigates to a month
  // that has no recurring data yet — clones the most recent prior month's items.
  useEffect(() => {
    setFin(prev => {
      const populated = autoPopulateMonthly(prev, selectedMonth);
      if (populated === prev) return prev;
      saveFin(populated);
      return populated;
    });
  }, [selectedMonth]);

  // update() accepts either a plain patch object OR a function (prev => patch)
  // so callers can avoid stale-closure bugs on rapid successive updates.
  const update = (patchOrFn) => {
    setFin(prev => {
      const patch = typeof patchOrFn === 'function' ? patchOrFn(prev) : patchOrFn;
      const next = {
        income_sources:      prev.income_sources,
        recurring_expenses:  prev.recurring_expenses,
        wishlist_expenses:   prev.wishlist_expenses,
        one_time_expenses:   prev.one_time_expenses || [],
        savings_deposits:    prev.savings_deposits || [],
        fines_expenses:      prev.fines_expenses || [],
        savings_withdrawals: prev.savings_withdrawals || [],
        currency:            prev.currency || "EUR",
        ...patch,
      };
      saveFin(next);
      return next;
    });
  };

  return (
    <div className="app-page finance-page">
      {/* Header */}
      <div className="finance-heading">
        <div className="page-heading">
          <p className="eyebrow">A CLEARER PICTURE</p>
          <h1>Your money, organised.</h1>
          <p>Income, spending, and savings. All in one place.</p>
        </div>
        <div className="flex w-full sm:w-auto items-center justify-between sm:justify-end gap-2">
          <select
            aria-label="Currency"
            value={fin.currency || "EUR"}
            onChange={e => {
              const next = { ...fin, currency: e.target.value };
              setFin(next);
              saveFin(next);
            }}
            className="h-11 text-sm border border-slate-200 rounded-xl px-3 bg-white text-slate-600 focus:ring-2 focus:ring-blue-200"
          >
            <option value="EUR">EUR</option>
            <option value="USD">USD</option>
            <option value="GBP">GBP</option>
            <option value="TRY">TRY</option>
          </select>
          <MonthNavigator value={selectedMonth} onChange={setSelectedMonth} />
        </div>
      </div>

      {/* Summary cards */}
      <SummaryCards fin={fin} selectedMonth={selectedMonth} />

      {/* Tab bar */}
      <SectionTabs id="finance" items={TABS} value={activeTab} onChange={setActiveTab} label="Financial sections" />

      {/* Tab content */}
      <div id="finance-panel" role="tabpanel" aria-labelledby={`finance-tab-${TABS.indexOf(activeTab)}`} tabIndex={0}>
      {activeTab === "Overview"    && <OverviewTab fin={fin} selectedMonth={selectedMonth} />}
      {activeTab === "Income"      && <IncomeTab fin={fin} update={update} selectedMonth={selectedMonth} />}
      {activeTab === "Expenses"    && <ExpensesTab fin={fin} update={update} selectedMonth={selectedMonth} />}
      {activeTab === "Savings"     && <SavingsTab fin={fin} update={update} selectedMonth={selectedMonth} />}
      {activeTab === "AI Advisor"  && <AdvisorTab fin={fin} update={update} selectedMonth={selectedMonth} />}
      </div>
    </div>
  );
}
