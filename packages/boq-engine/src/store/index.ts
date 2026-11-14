/**
 * BOQ Store
 * Zustand store for managing BOQ state
 */

import { nanoid } from "nanoid";
import { create } from "zustand";
import { immer } from "zustand/middleware/immer";

import type { BOQCategory, BOQItem, BOQData, BOQSummary } from "../types";

interface BOQState {
  // Data
  categories: BOQCategory[];
  currency: string;
  taxRate: number;
  projectId: string;

  // UI State
  selectedItemId: string | null;
  isDirty: boolean;
  lastSaved: Date | null;

  // Actions
  initialize: (data: Partial<BOQData>) => void;
  reset: () => void;

  // Category actions
  addCategory: (name?: string) => void;
  updateCategoryName: (categoryId: string, name: string) => void;
  deleteCategory: (categoryId: string) => void;
  toggleCategory: (categoryId: string) => void;

  // Item actions
  addItem: (categoryId: string) => void;
  updateItem: (
    categoryId: string,
    itemId: string,
    field: keyof BOQItem,
    value: unknown,
  ) => void;
  deleteItem: (categoryId: string, itemId: string) => void;
  restoreItem: (categoryId: string, item: BOQItem, index: number) => void;
  duplicateItem: (categoryId: string, itemId: string) => void;

  // Selection
  selectItem: (itemId: string | null) => void;

  // Settings
  setCurrency: (currency: string) => void;
  setTaxRate: (rate: number) => void;

  // Save state
  markSaved: () => void;
  markDirty: () => void;

  // Computed
  getSummary: () => BOQSummary;
  getData: () => BOQData;
}

const calculateItemTotal = (item: BOQItem): number => {
  const subtotal = item.quantity * item.unitPrice;
  return subtotal * (1 + item.tax / 100);
};

export const useBOQStore = create<BOQState>()(
  immer((set, get) => ({
    // Initial state
    categories: [],
    currency: "USD",
    taxRate: 0,
    projectId: "",
    selectedItemId: null,
    isDirty: false,
    lastSaved: null,

    // Initialize
    initialize: (data) =>
      set((state) => {
        state.categories = (data.categories ?? []).map((category) => ({
          ...category,
          items: category.items.map((item) => ({
            ...item,
            total: calculateItemTotal(item),
          })),
        }));
        state.currency = data.currency || "USD";
        state.taxRate = data.taxRate ?? 0;
        state.projectId = data.projectId ?? "";
        state.selectedItemId = null;
        state.lastSaved =
          data.savedAt && Number.isFinite(Date.parse(data.savedAt))
            ? new Date(data.savedAt)
            : null;
        state.isDirty = false;
      }),

    reset: () =>
      set((state) => {
        state.categories = [];
        state.currency = "USD";
        state.taxRate = 0;
        state.projectId = "";
        state.selectedItemId = null;
        state.isDirty = false;
        state.lastSaved = null;
      }),

    // Category actions
    addCategory: (name = "New Category") =>
      set((state) => {
        state.categories.push({
          id: `cat-${nanoid()}`,
          category: name,
          expanded: true,
          items: [],
        });
        state.isDirty = true;
      }),

    updateCategoryName: (categoryId, name) =>
      set((state) => {
        const cat = state.categories.find((c) => c.id === categoryId);
        if (cat) {
          cat.category = name;
          state.isDirty = true;
        }
      }),

    deleteCategory: (categoryId) =>
      set((state) => {
        state.categories = state.categories.filter((c) => c.id !== categoryId);
        state.isDirty = true;
      }),

    toggleCategory: (categoryId) =>
      set((state) => {
        const cat = state.categories.find((c) => c.id === categoryId);
        if (cat) {
          cat.expanded = !cat.expanded;
        }
      }),

    // Item actions
    addItem: (categoryId) =>
      set((state) => {
        const cat = state.categories.find((c) => c.id === categoryId);
        if (cat) {
          const newItem: BOQItem = {
            id: `item-${nanoid()}`,
            description: "New Item",
            model: "-",
            quantity: 1,
            unit: "Nos",
            unitPrice: 0,
            tax: state.taxRate,
            total: 0,
          };
          cat.items.push(newItem);
          state.isDirty = true;
        }
      }),

    updateItem: (categoryId, itemId, field, value) =>
      set((state) => {
        const cat = state.categories.find((c) => c.id === categoryId);
        if (cat) {
          const item = cat.items.find((i) => i.id === itemId);
          if (item) {
            (item as Record<string, unknown>)[field] = value;
            item.total = calculateItemTotal(item);
            state.isDirty = true;
          }
        }
      }),

    deleteItem: (categoryId, itemId) =>
      set((state) => {
        const cat = state.categories.find((c) => c.id === categoryId);
        if (cat) {
          cat.items = cat.items.filter((i) => i.id !== itemId);
          state.isDirty = true;
        }
      }),

    restoreItem: (categoryId, item, index) =>
      set((state) => {
        const category = state.categories.find(
          (entry) => entry.id === categoryId,
        );
        if (category && !category.items.some((entry) => entry.id === item.id)) {
          category.items.splice(
            Math.max(0, Math.min(index, category.items.length)),
            0,
            { ...item, total: calculateItemTotal(item) },
          );
          state.isDirty = true;
        }
      }),

    duplicateItem: (categoryId, itemId) =>
      set((state) => {
        const cat = state.categories.find((c) => c.id === categoryId);
        if (cat) {
          const item = cat.items.find((i) => i.id === itemId);
          if (item) {
            const newItem: BOQItem = {
              ...item,
              id: `item-${nanoid()}`,
              description: `${item.description} (Copy)`,
            };
            cat.items.push(newItem);
            state.isDirty = true;
          }
        }
      }),

    // Selection
    selectItem: (itemId) =>
      set((state) => {
        state.selectedItemId = itemId;
      }),

    // Settings
    setCurrency: (currency) =>
      set((state) => {
        state.currency = currency;
        state.isDirty = true;
      }),

    setTaxRate: (rate) =>
      set((state) => {
        state.taxRate = rate;
        state.isDirty = true;
      }),

    // Save state
    markSaved: () =>
      set((state) => {
        state.isDirty = false;
        state.lastSaved = new Date();
      }),

    markDirty: () =>
      set((state) => {
        state.isDirty = true;
      }),

    // Computed
    getSummary: () => {
      const state = get();
      const subtotal = state.categories.reduce(
        (acc, cat) =>
          acc +
          cat.items.reduce(
            (sum, item) => sum + item.quantity * item.unitPrice,
            0,
          ),
        0,
      );
      const taxAmount = state.categories.reduce(
        (acc, cat) =>
          acc +
          cat.items.reduce(
            (sum, item) =>
              sum + (item.quantity * item.unitPrice * item.tax) / 100,
            0,
          ),
        0,
      );
      const totalItems = state.categories.reduce(
        (acc, cat) => acc + cat.items.length,
        0,
      );

      return {
        subtotal,
        taxAmount,
        grandTotal: subtotal + taxAmount,
        totalItems,
        totalCategories: state.categories.length,
      };
    },

    getData: () => {
      const state = get();
      return {
        categories: state.categories,
        currency: state.currency,
        taxRate: state.taxRate,
        projectId: state.projectId,
        savedAt: state.lastSaved?.toISOString(),
      };
    },
  })),
);

export type { BOQState };
