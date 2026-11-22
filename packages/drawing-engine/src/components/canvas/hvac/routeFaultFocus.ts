/**
 * The rule whose faults the review points at (a row hovered or opened): the plan marks those and quietens the others
 * (RouteFaultMarks.tsx).
 */
import { create } from 'zustand';

export const useRouteFaultFocusStore = create<{ code: string | null; setCode: (code: string | null) => void }>((set) => ({
  code: null,
  setCode: (code) => set({ code }),
}));
