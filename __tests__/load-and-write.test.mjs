/**
 * A load can take many requests, and a member can save in the middle of one.
 * These run the page's own code, cut from index.html, against a hub that
 * answers when the test says so.
 */
import { readFileSync } from "node:fs";
import { describe, it, expect } from "vitest";
import * as logic from "../src/logic.js";

const src = readFileSync(new URL("../src/index.html", import.meta.url), "utf8");
const cut = (from, to) => {
  const a = src.indexOf(from), b = src.indexOf(to, a);
  if (a < 0 || b < 0) throw new Error(`not found in index.html: ${a < 0 ? from : to}`);
  return src.slice(a, b);
};

const code = cut("let writes = 0;", "const RECURRING_SQL") + cut("async function agreeOnServer", "function renderHeaderSub")
  + cut("async function loadData(", "function recompute()");

/** `onRead(table)` runs once a read's rows are taken, before they are answered. */
function page(tables, onRead) {
  const answer = (json) => ({ ok: true, status: 200, json: async () => json });
  const fetch = async (url, { body }) => {
    if (url.endsWith("/api/agree")) {
      tables.reimbursement_agreements.push({ id: "r1", payer_agreed: 1, requester_agreed: 1 });
      return answer({});
    }
    const { sql, statements } = JSON.parse(body);
    if (statements) {
      tables.expenses.push({ id: "e2", date: "2026-01-02", created_at: "2" });
      tables.expense_splits.push({ id: "s2", expense_id: "e2" });
      return answer({ results: [] });
    }
    const name = /app_expense_splitter__(\w+)/.exec(sql)[1];
    const rows = [...(tables[name] ?? [])];
    await onRead(name);
    return answer({ rows });
  };
  return new Function("fetch", "logic", `
    const { makeRowReader, agreementFor, reimbursementStatus, reimbursementTerms, handleMap } = logic;
    const DB = "/db", APP_ID = "expense-splitter", IS_ADULT = true, RECURRING_SQL = "";
    let expenses = [], splits = [], settlements = [], recurring = [], categorySplits, paymentHandles, handles,
      requests = [], requestsFailed, handlesFailed, recurringFailed, recurringPending;
    ${code}
    return { dbBatch, agreeOnServer, loadData, state: () => ({ expenses, splits, requests }) };
  `)(fetch, logic);
}
const tables = () => ({
  expenses: [{ id: "e1", date: "2026-01-01", created_at: "1" }],
  expense_splits: [{ id: "s1", expense_id: "e1" }],
  reimbursements: [{ id: "r1", amount_cents: 100, note: "", created_at: "1" }],
  reimbursement_agreements: [],
});
const once = (name, run) => { let done = false; return async (t) => { if (t === name && !done) { done = true; await run(); } }; };

describe("writing while the ledger loads", () => {
  it("shows an expense saved meanwhile, with its splits", async () => {
    let p;
    p = page(tables(), once("expense_splits", () => p.dbBatch([{ sql: "INSERT" }])));
    await p.loadData();
    expect(p.state().expenses.map((e) => e.id)).toEqual(["e2", "e1"]);
    expect(p.state().splits.map((s) => s.id)).toEqual(["s1", "s2"]);
  });

  it("shows a request confirmed meanwhile as confirmed", async () => {
    let p;
    p = page(tables(), once("reimbursement_agreements", () => p.agreeOnServer("r1", true)));
    await p.loadData();
    expect(p.state().requests[0]).toMatchObject({ payer_agreed: 1, requester_agreed: 1 });
  });
});
