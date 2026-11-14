"use client";

import {
  ChevronDown,
  ChevronRight,
  ClipboardList,
  Copy,
  Plus,
  Trash2,
  Undo2,
  X,
} from "lucide-react";
import React, { useState } from "react";

import { useBOQStore } from "../store";
import { BOQ_UNITS, type BOQItem } from "../types";

interface BOQTableProps {
  className?: string;
  readOnly?: boolean;
}

export function BOQTable({ className = "", readOnly = false }: BOQTableProps) {
  const {
    categories,
    currency,
    selectedItemId,
    toggleCategory,
    updateCategoryName,
    addItem,
    deleteCategory,
    updateItem,
    deleteItem,
    restoreItem,
    duplicateItem,
    selectItem,
    addCategory,
    getSummary,
  } = useBOQStore();
  const [deleteCategoryId, setDeleteCategoryId] = useState<string | null>(null);
  const [deletedItem, setDeletedItem] = useState<{
    categoryId: string;
    item: BOQItem;
    index: number;
  } | null>(null);
  const { subtotal, taxAmount, grandTotal } = getSummary();
  const number = (value: number) =>
    value.toLocaleString(undefined, {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  const cell =
    "min-h-9 w-full rounded-md border border-transparent bg-transparent px-2 py-1.5 text-sm text-slate-700 transition hover:border-slate-200 focus:border-teal-500 focus:bg-white focus:outline-none focus:ring-2 focus:ring-teal-100 disabled:cursor-default disabled:hover:border-transparent";
  const iconButton =
    "inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 disabled:opacity-40";

  return (
    <div className={`space-y-4 ${className}`}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Estimate items
          </h2>
          <p className="mt-1 text-xs text-slate-500">
            {categories.reduce(
              (total, category) => total + category.items.length,
              0,
            )}{" "}
            line items across {categories.length} categories
          </p>
        </div>
        {!readOnly && (
          <button
            type="button"
            onClick={() => addCategory()}
            className="inline-flex min-h-9 items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 text-xs font-semibold text-slate-700 hover:border-teal-300 hover:text-teal-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500"
          >
            <Plus size={14} aria-hidden />
            Add category
          </button>
        )}
      </div>
      {deletedItem && (
        <div
          role="status"
          className="flex items-center justify-between gap-2 rounded-lg border border-teal-200 bg-teal-50 px-3 py-2 text-xs text-teal-900"
        >
          <span className="truncate">Item removed from this estimate.</span>
          <div className="flex shrink-0 items-center gap-1">
            <button
              type="button"
              className="inline-flex min-h-8 items-center gap-1.5 rounded px-2 font-semibold hover:bg-teal-100"
              onClick={() => {
                restoreItem(
                  deletedItem.categoryId,
                  deletedItem.item,
                  deletedItem.index,
                );
                setDeletedItem(null);
              }}
            >
              <Undo2 size={13} aria-hidden />
              Undo
            </button>
            <button
              type="button"
              aria-label="Dismiss undo notification"
              onClick={() => setDeletedItem(null)}
              className="inline-flex h-8 w-8 items-center justify-center rounded hover:bg-teal-100"
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        </div>
      )}
      {categories.length === 0 && (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white px-6 py-14 text-center">
          <span className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-xl bg-teal-50 text-teal-700">
            <ClipboardList size={23} aria-hidden />
          </span>
          <h3 className="font-semibold text-slate-900">
            Start with a clear scope
          </h3>
          <p className="mx-auto mt-2 max-w-sm text-sm leading-relaxed text-slate-500">
            Group your equipment, ductwork, and installation work into
            categories. Your estimate starts empty so every quantity belongs to
            this project.
          </p>
          {!readOnly && (
            <button
              type="button"
              onClick={() => addCategory("Equipment")}
              className="mt-5 inline-flex min-h-10 items-center gap-2 rounded-lg bg-teal-700 px-4 text-sm font-semibold text-white hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-500 focus-visible:ring-offset-2"
            >
              <Plus size={15} aria-hidden />
              Add first category
            </button>
          )}
        </div>
      )}
      {categories.map((category) => (
        <section
          key={category.id}
          aria-label={category.category || "Unnamed category"}
          className="overflow-hidden rounded-xl border border-slate-200 bg-white"
        >
          <div className="flex items-center gap-1 border-b border-slate-100 bg-slate-50/80 px-2 py-2 sm:px-3">
            <button
              type="button"
              onClick={() => toggleCategory(category.id)}
              aria-expanded={category.expanded}
              aria-controls={`category-${category.id}`}
              aria-label={`${category.expanded ? "Collapse" : "Expand"} ${category.category}`}
              className={iconButton}
            >
              {category.expanded ? (
                <ChevronDown size={17} aria-hidden />
              ) : (
                <ChevronRight size={17} aria-hidden />
              )}
            </button>
            <input
              aria-label="Category name"
              value={category.category}
              disabled={readOnly}
              onChange={(event) =>
                updateCategoryName(category.id, event.target.value)
              }
              className="min-w-0 flex-1 rounded-md border border-transparent bg-transparent px-1 py-2 text-sm font-semibold text-slate-800 hover:border-slate-200 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100"
            />
            <span className="hidden shrink-0 rounded-md border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-500 sm:inline">
              {category.items.length} items
            </span>
            {!readOnly && (
              <>
                <button
                  type="button"
                  onClick={() => addItem(category.id)}
                  aria-label={`Add item to ${category.category}`}
                  title="Add item"
                  className={`${iconButton} text-teal-700 hover:bg-teal-50`}
                >
                  <Plus size={17} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDeleteCategoryId(
                      deleteCategoryId === category.id ? null : category.id,
                    )
                  }
                  aria-label={`Delete ${category.category} category`}
                  title="Delete category"
                  className={`${iconButton} hover:bg-red-50 hover:text-red-600`}
                >
                  <Trash2 size={15} aria-hidden />
                </button>
              </>
            )}
          </div>
          {deleteCategoryId === category.id && (
            <div
              role="alert"
              className="flex flex-wrap items-center justify-between gap-2 border-b border-red-100 bg-red-50 px-4 py-3 text-xs text-red-800"
            >
              <p>Delete this category and its {category.items.length} items?</p>
              <div className="flex gap-2">
                <button
                  type="button"
                  className="min-h-8 rounded-md border border-red-200 bg-white px-3 font-medium"
                  onClick={() => setDeleteCategoryId(null)}
                >
                  Keep category
                </button>
                <button
                  type="button"
                  className="min-h-8 rounded-md bg-red-700 px-3 font-semibold text-white"
                  onClick={() => {
                    deleteCategory(category.id);
                    setDeleteCategoryId(null);
                    setDeletedItem(null);
                  }}
                >
                  Delete category
                </button>
              </div>
            </div>
          )}
          {category.expanded && (
            <div
              id={`category-${category.id}`}
              className="max-w-full"
            >
              <div className="space-y-3 p-3 lg:hidden">
                {category.items.map((item, index) => {
                  const label = `${category.category}, item ${index + 1}`;
                  const mobileInput = "mt-1.5 min-h-11 w-full min-w-0 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-800 focus:border-teal-500 focus:outline-none focus:ring-2 focus:ring-teal-100 disabled:bg-slate-50";
                  return (
                    <article key={item.id} aria-label={`${label}: ${item.description}`} onFocus={() => selectItem(item.id)} className={`min-w-0 rounded-xl border p-3 ${selectedItemId === item.id ? "border-teal-200 bg-teal-50/30" : "border-slate-200 bg-white"}`}>
                      <label className="block text-[11px] font-medium text-slate-500">
                        Description
                        <textarea rows={2} aria-label={`${label}: description`} value={item.description} disabled={readOnly} onChange={(event) => updateItem(category.id, item.id, "description", event.target.value)} className={`${mobileInput} resize-y font-medium leading-relaxed`} />
                      </label>
                      <label className="mt-3 block text-[11px] font-medium text-slate-500">
                        Model / reference
                        <input aria-label={`${label}: model or reference`} value={item.model} disabled={readOnly} onChange={(event) => updateItem(category.id, item.id, "model", event.target.value)} className={mobileInput} />
                      </label>
                      <div className="mt-3 grid grid-cols-2 gap-3 sm:grid-cols-4">
                        <label className="min-w-0 text-[11px] font-medium text-slate-500">
                          Quantity
                          <input type="number" inputMode="decimal" min={0} step="any" aria-label={`${label}: quantity`} value={item.quantity} disabled={readOnly} onChange={(event) => updateItem(category.id, item.id, "quantity", Math.max(0, Number(event.target.value) || 0))} className={`${mobileInput} tabular-nums`} />
                        </label>
                        <label className="min-w-0 text-[11px] font-medium text-slate-500">
                          Unit
                          <select aria-label={`${label}: measurement unit`} value={item.unit} disabled={readOnly} onChange={(event) => updateItem(category.id, item.id, "unit", event.target.value)} className={mobileInput}>
                            {!BOQ_UNITS.includes(item.unit as (typeof BOQ_UNITS)[number]) && <option value={item.unit}>{item.unit}</option>}
                            {BOQ_UNITS.map((unit) => <option key={unit} value={unit}>{unit}</option>)}
                          </select>
                        </label>
                        <label className="min-w-0 text-[11px] font-medium text-slate-500">
                          Unit price ({currency})
                          <input type="number" inputMode="decimal" min={0} step="0.01" aria-label={`${label}: unit price in ${currency}`} value={item.unitPrice} disabled={readOnly} onChange={(event) => updateItem(category.id, item.id, "unitPrice", Math.max(0, Number(event.target.value) || 0))} className={`${mobileInput} tabular-nums`} />
                        </label>
                        <label className="min-w-0 text-[11px] font-medium text-slate-500">
                          Tax (%)
                          <input type="number" inputMode="decimal" min={0} max={100} step="0.01" aria-label={`${label}: tax percentage`} value={item.tax} disabled={readOnly} onChange={(event) => updateItem(category.id, item.id, "tax", Math.max(0, Math.min(100, Number(event.target.value) || 0)))} className={`${mobileInput} tabular-nums`} />
                        </label>
                      </div>
                      <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-slate-200/80 pt-3">
                        <div className="min-w-0"><p className="text-[10px] font-medium uppercase tracking-wider text-slate-400">Line total</p><p className="mt-1 break-words text-base font-semibold tabular-nums text-slate-900">{currency} {number(item.total)}</p></div>
                        {!readOnly && <div className="flex shrink-0 gap-1"><button type="button" onClick={() => duplicateItem(category.id, item.id)} aria-label={`Duplicate ${item.description}`} title="Duplicate item" className={`${iconButton} h-11 w-11 border border-slate-200 bg-white`}><Copy size={16} aria-hidden /></button><button type="button" onClick={() => { setDeletedItem({ categoryId: category.id, item, index }); deleteItem(category.id, item.id); }} aria-label={`Delete ${item.description}`} title="Delete item" className={`${iconButton} h-11 w-11 border border-slate-200 bg-white hover:bg-red-50 hover:text-red-600`}><Trash2 size={16} aria-hidden /></button></div>}
                      </div>
                    </article>
                  );
                })}
              </div>
              <div className="hidden max-w-full overflow-x-auto scrollbar-thin lg:block">
              <table className="w-full min-w-[680px] table-fixed border-collapse text-left text-sm">
                <caption className="sr-only">
                  {category.category}: editable quantities, unit prices and
                  taxes in {currency}
                </caption>
                <thead className="border-b border-slate-100 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  <tr>
                    <th scope="col" className="w-[24%] px-3 py-3">
                      Description
                    </th>
                    <th scope="col" className="w-[14%] px-2 py-3">
                      Model / reference
                    </th>
                    <th scope="col" className="w-[9%] px-2 py-3 text-right">
                      Quantity
                    </th>
                    <th scope="col" className="w-[9%] px-2 py-3">
                      Unit
                    </th>
                    <th scope="col" className="w-[13%] px-2 py-3 text-right">
                      Unit price
                    </th>
                    <th scope="col" className="w-[7%] px-2 py-3 text-right">
                      Tax %
                    </th>
                    <th scope="col" className="w-[13%] px-2 py-3 text-right">
                      Total
                    </th>
                    <th scope="col" className="w-[11%] px-2 py-3 text-center">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {category.items.map((item, index) => {
                    const label = `${category.category}, item ${index + 1}`;
                    return (
                      <tr
                        key={item.id}
                        onFocus={() => selectItem(item.id)}
                        className={`border-b border-slate-100 last:border-0 ${selectedItemId === item.id ? "bg-teal-50/40" : "hover:bg-slate-50/60"}`}
                      >
                        <td className="px-2 py-2">
                          <input
                            aria-label={`${label}: description`}
                            title={item.description}
                            value={item.description}
                            disabled={readOnly}
                            onChange={(event) =>
                              updateItem(
                                category.id,
                                item.id,
                                "description",
                                event.target.value,
                              )
                            }
                            className={cell}
                          />
                        </td>
                        <td className="px-1 py-2">
                          <input
                            aria-label={`${label}: model or reference`}
                            title={item.model}
                            value={item.model}
                            disabled={readOnly}
                            onChange={(event) =>
                              updateItem(
                                category.id,
                                item.id,
                                "model",
                                event.target.value,
                              )
                            }
                            className={cell}
                          />
                        </td>
                        <td className="px-1 py-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="any"
                            aria-label={`${label}: quantity`}
                            value={item.quantity}
                            disabled={readOnly}
                            onChange={(event) =>
                              updateItem(
                                category.id,
                                item.id,
                                "quantity",
                                Math.max(0, Number(event.target.value) || 0),
                              )
                            }
                            className={`${cell} text-right tabular-nums`}
                          />
                        </td>
                        <td className="px-1 py-2">
                          <select
                            aria-label={`${label}: measurement unit`}
                            value={item.unit}
                            disabled={readOnly}
                            onChange={(event) =>
                              updateItem(
                                category.id,
                                item.id,
                                "unit",
                                event.target.value,
                              )
                            }
                            className={`${cell} px-1`}
                          >
                            {!BOQ_UNITS.includes(
                              item.unit as (typeof BOQ_UNITS)[number],
                            ) && <option value={item.unit}>{item.unit}</option>}
                            {BOQ_UNITS.map((unit) => (
                              <option key={unit} value={unit}>
                                {unit}
                              </option>
                            ))}
                          </select>
                        </td>
                        <td className="px-1 py-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            step="0.01"
                            aria-label={`${label}: unit price in ${currency}`}
                            value={item.unitPrice}
                            disabled={readOnly}
                            onChange={(event) =>
                              updateItem(
                                category.id,
                                item.id,
                                "unitPrice",
                                Math.max(0, Number(event.target.value) || 0),
                              )
                            }
                            className={`${cell} text-right tabular-nums`}
                          />
                        </td>
                        <td className="px-1 py-2">
                          <input
                            type="number"
                            inputMode="decimal"
                            min={0}
                            max={100}
                            step="0.01"
                            aria-label={`${label}: tax percentage`}
                            value={item.tax}
                            disabled={readOnly}
                            onChange={(event) =>
                              updateItem(
                                category.id,
                                item.id,
                                "tax",
                                Math.max(
                                  0,
                                  Math.min(
                                    100,
                                    Number(event.target.value) || 0,
                                  ),
                                ),
                              )
                            }
                            className={`${cell} text-right tabular-nums`}
                          />
                        </td>
                        <td className="px-3 py-2 text-right font-semibold tabular-nums text-slate-800">
                          {number(item.total)}
                        </td>
                        <td className="px-1 py-2">
                          <div className="flex justify-center">
                            {!readOnly && (
                              <>
                                <button
                                  type="button"
                                  onClick={() =>
                                    duplicateItem(category.id, item.id)
                                  }
                                  aria-label={`Duplicate ${item.description}`}
                                  title="Duplicate item"
                                  className={iconButton}
                                >
                                  <Copy size={14} aria-hidden />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => {
                                    setDeletedItem({
                                      categoryId: category.id,
                                      item,
                                      index,
                                    });
                                    deleteItem(category.id, item.id);
                                  }}
                                  aria-label={`Delete ${item.description}`}
                                  title="Delete item"
                                  className={`${iconButton} hover:bg-red-50 hover:text-red-600`}
                                >
                                  <Trash2 size={14} aria-hidden />
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              </div>
              {category.items.length === 0 && (
                <div className="px-5 py-7 text-sm text-slate-400">
                  No items yet.
                  {!readOnly && (
                    <button
                      type="button"
                      className="ml-2 min-h-8 font-medium text-teal-700 hover:underline"
                      onClick={() => addItem(category.id)}
                    >
                      Add an item
                    </button>
                  )}
                </div>
              )}
            </div>
          )}
        </section>
      ))}
      {categories.length > 0 && (
        <div className="flex justify-end rounded-xl border border-slate-200 bg-white p-5">
          <dl className="w-full max-w-sm space-y-3 text-sm">
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Subtotal</dt>
              <dd className="font-medium tabular-nums text-slate-800">
                {currency} {number(subtotal)}
              </dd>
            </div>
            <div className="flex justify-between gap-4">
              <dt className="text-slate-500">Line-item tax</dt>
              <dd className="font-medium tabular-nums text-slate-800">
                {currency} {number(taxAmount)}
              </dd>
            </div>
            <div className="flex justify-between gap-4 border-t border-slate-200 pt-3">
              <dt className="font-semibold text-slate-900">Estimate total</dt>
              <dd className="text-lg font-semibold tabular-nums text-teal-800">
                {currency} {number(grandTotal)}
              </dd>
            </div>
          </dl>
        </div>
      )}
    </div>
  );
}
