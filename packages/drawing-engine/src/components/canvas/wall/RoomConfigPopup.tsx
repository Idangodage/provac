/**
 * RoomConfigPopup
 *
 * Configuration popup for room creation shortcut.
 * Allows setting width, height, wall thickness, and material.
 */

import React from 'react';

import type { RoomConfig, WallMaterial } from '../../../types';

// =============================================================================
// Types
// =============================================================================

export interface RoomConfigPopupProps {
  config: RoomConfig;
  onChange: (config: Partial<RoomConfig>) => void;
  onConfirm: () => void;
  onCancel: () => void;
  position?: { x: number; y: number };
}

// =============================================================================
// Component
// =============================================================================

export function RoomConfigPopup({
  config,
  onChange,
  onConfirm,
  onCancel,
  position = { x: 100, y: 100 },
}: RoomConfigPopupProps): React.ReactElement {
  const handleWidthChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseFloat(e.target.value);
    if (!isNaN(value) && value > 0) {
      onChange({ width: value });
    }
  };

  const handleHeightChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseFloat(e.target.value);
    if (!isNaN(value) && value > 0) {
      onChange({ height: value });
    }
  };

  const handleThicknessChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const value = parseFloat(e.target.value);
    if (!isNaN(value) && value > 0) {
      onChange({ wallThickness: value });
    }
  };

  const handleMaterialChange = (e: React.ChangeEvent<HTMLSelectElement>) => {
    onChange({ material: e.target.value as WallMaterial });
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Enter') {
      onConfirm();
    } else if (e.key === 'Escape') {
      onCancel();
    }
  };

  return (
    <div
      style={{
        position: 'absolute',
        left: position.x,
        top: position.y,
        zIndex: 1000,
      }}
      className="min-w-[292px] rounded-2xl border border-slate-200/90 bg-white/96 p-4 text-slate-700 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.26),0_4px_12px_-2px_rgba(15,23,42,0.08)] backdrop-blur-xl"
      onKeyDown={handleKeyDown}
    >
      <div className="mb-3 flex items-center justify-between gap-2">
        <div>
          <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-slate-400">Quick Room</p>
          <h3 className="text-[13.5px] font-semibold tracking-tight text-slate-900">
            Room Configuration
          </h3>
        </div>
        <span className="rounded-full bg-teal-50 px-2.5 py-0.5 text-[11px] font-semibold tabular-nums text-teal-800 ring-1 ring-inset ring-teal-200/80">
          {((config.width * config.height) / 1_000_000).toFixed(1)} m²
        </span>
      </div>

      <div className="space-y-2.5">
        {/* Width */}
        <label className="flex items-center justify-between gap-3 text-xs">
          <span className="font-medium text-slate-600">Width</span>
          <span className="flex items-center gap-1.5">
            <input
              type="number"
              value={config.width}
              onChange={handleWidthChange}
              min={100}
              step={100}
              className="h-8 w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-right text-xs font-medium tabular-nums text-slate-800 outline-none transition-colors focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
              autoFocus
            />
            <span className="w-6 text-[11px] text-slate-400">mm</span>
          </span>
        </label>

        {/* Height */}
        <label className="flex items-center justify-between gap-3 text-xs">
          <span className="font-medium text-slate-600">Depth</span>
          <span className="flex items-center gap-1.5">
            <input
              type="number"
              value={config.height}
              onChange={handleHeightChange}
              min={100}
              step={100}
              className="h-8 w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-right text-xs font-medium tabular-nums text-slate-800 outline-none transition-colors focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
            />
            <span className="w-6 text-[11px] text-slate-400">mm</span>
          </span>
        </label>

        {/* Wall Thickness */}
        <label className="flex items-center justify-between gap-3 text-xs">
          <span className="font-medium text-slate-600">Wall thickness</span>
          <span className="flex items-center gap-1.5">
            <input
              type="number"
              value={config.wallThickness}
              onChange={handleThicknessChange}
              min={50}
              step={10}
              className="h-8 w-28 rounded-lg border border-slate-200 bg-white px-2.5 text-right text-xs font-medium tabular-nums text-slate-800 outline-none transition-colors focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
            />
            <span className="w-6 text-[11px] text-slate-400">mm</span>
          </span>
        </label>

        {/* Material */}
        <label className="flex items-center justify-between gap-3 text-xs">
          <span className="font-medium text-slate-600">Material</span>
          <select
            value={config.material}
            onChange={handleMaterialChange}
            className="h-8 w-[142px] rounded-lg border border-slate-200 bg-white px-2.5 text-xs font-medium text-slate-800 outline-none transition-colors focus:border-teal-600 focus:ring-2 focus:ring-teal-600/15"
          >
            <option value="brick">Brick</option>
            <option value="concrete">Concrete</option>
            <option value="partition">Partition</option>
          </select>
        </label>
      </div>

      {/* Preview info */}
      <div className="mt-3 flex items-center justify-between rounded-xl border border-slate-100 bg-slate-50/90 px-3 py-2 text-[11px] text-slate-500">
        <span>Footprint</span>
        <span className="font-semibold tabular-nums text-slate-800">
          {(config.width / 1000).toFixed(2)} m × {(config.height / 1000).toFixed(2)} m
        </span>
      </div>

      {/* Buttons */}
      <div className="mt-3.5 flex gap-2">
        <button
          type="button"
          onClick={onConfirm}
          className="flex-1 rounded-xl bg-teal-700 px-3.5 py-2 text-xs font-semibold text-white shadow-sm transition-colors hover:bg-teal-800 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 focus-visible:ring-offset-1"
        >
          Create Room
        </button>
        <button
          type="button"
          onClick={onCancel}
          className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-600 transition-colors hover:bg-slate-50 hover:text-slate-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600"
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
