"use client";

import { CircleDollarSign } from "lucide-react";
import React from "react";

import { useBOQStore } from "../store";
import { BOQ_CURRENCIES } from "../types";

interface BOQSidebarProps {
  className?: string;
  readOnly?: boolean;
}

export function BOQSidebar({
  className = "",
  readOnly = false,
}: BOQSidebarProps) {
  const { categories, currency, taxRate, setCurrency, setTaxRate, getSummary } =
    useBOQStore();
  const { grandTotal, totalItems, totalCategories } = getSummary();
  const unpriced = categories.reduce(
    (count, category) =>
      count +
      category.items.filter((item) => item.unitPrice === 0 && item.quantity > 0)
        .length,
    0,
  );
  const input =
    "mt-2 min-h-10 w-full rounded-lg border border-slate-200 bg-white px-3 text-sm text-slate-700 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50";

  return (
    <div className={`space-y-6 p-5 ${className}`}>
      <div>
        <p className="text-[10px] font-semibold uppercase tracking-[0.16em] text-slate-400">
          Estimate summary
        </p>
        <div className="mt-3 flex items-center gap-2 text-teal-800">
          <CircleDollarSign size={20} aria-hidden />
          <span className="text-xs font-semibold">{currency}</span>
        </div>
        <p className="mt-1 break-words text-3xl font-semibold tracking-tight text-slate-900 tabular-nums">
          {grandTotal.toLocaleString(undefined, {
            minimumFractionDigits: 2,
            maximumFractionDigits: 2,
          })}
        </p>
        <p className="mt-2 text-xs text-slate-500">Including line-item tax</p>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="text-xl font-semibold text-slate-900">
            {totalCategories}
          </p>
          <p className="mt-1 text-xs text-slate-500">Categories</p>
        </div>
        <div className="rounded-lg border border-slate-200 bg-slate-50 p-3">
          <p className="text-xl font-semibold text-slate-900">{totalItems}</p>
          <p className="mt-1 text-xs text-slate-500">Line items</p>
        </div>
      </div>
      {unpriced > 0 && (
        <div
          role="status"
          className="rounded-lg border border-amber-200 bg-amber-50 p-3 text-xs leading-relaxed text-amber-900"
        >
          <span className="font-semibold">
            {unpriced} unpriced {unpriced === 1 ? "item" : "items"}
          </span>
          <p className="mt-1 text-amber-800">
            Review zero rates before preparing your proposal.
          </p>
        </div>
      )}
      <div className="space-y-4 border-t border-slate-100 pt-5">
        <h2 className="text-xs font-semibold text-slate-800">
          Estimate settings
        </h2>
        <div>
          <label
            htmlFor="boq-currency"
            className="text-xs font-medium text-slate-600"
          >
            Currency
          </label>
          <select
            id="boq-currency"
            value={currency}
            disabled={readOnly}
            onChange={(event) => setCurrency(event.target.value)}
            className={input}
          >
            {!BOQ_CURRENCIES.some((entry) => entry.code === currency) && (
              <option value={currency}>{currency}</option>
            )}
            {BOQ_CURRENCIES.map((entry) => (
              <option key={entry.code} value={entry.code}>
                {entry.code} · {entry.name}
              </option>
            ))}
          </select>
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            Changing currency does not convert existing rates.
          </p>
        </div>
        <div>
          <label
            htmlFor="boq-default-tax"
            className="text-xs font-medium text-slate-600"
          >
            Default tax for new items (%)
          </label>
          <input
            id="boq-default-tax"
            type="number"
            inputMode="decimal"
            min={0}
            max={100}
            step="0.01"
            value={taxRate}
            disabled={readOnly}
            onChange={(event) =>
              setTaxRate(
                Math.max(0, Math.min(100, Number(event.target.value) || 0)),
              )
            }
            className={input}
          />
          <p className="mt-1.5 text-[11px] leading-relaxed text-slate-400">
            Existing items keep their individual tax rates.
          </p>
        </div>
      </div>
      {categories.length > 0 && (
        <div className="border-t border-slate-100 pt-5">
          <h2 className="mb-4 text-xs font-semibold text-slate-800">
            Cost by category
          </h2>
          <div className="space-y-4">
            {categories.map((category) => {
              const amount = category.items.reduce(
                (sum, item) => sum + item.total,
                0,
              );
              return (
                <div key={category.id}>
                  <div className="mb-2 flex items-center justify-between gap-3 text-xs">
                    <span
                      className="min-w-0 truncate text-slate-500"
                      title={category.category}
                    >
                      {category.category}
                    </span>
                    <span className="shrink-0 font-medium tabular-nums text-slate-700">
                      {amount.toLocaleString(undefined, {
                        maximumFractionDigits: 0,
                      })}
                    </span>
                  </div>
                  <div className="h-1.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-teal-600"
                      style={{
                        width: `${grandTotal > 0 ? Math.min(100, (amount / grandTotal) * 100) : 0}%`,
                      }}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
