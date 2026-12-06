'use client';

import { useEffect, useState } from 'react';

import { useSmartDrawingStore } from '../../../store';
import type { ManufacturerRuleProfile } from '../../../vrf/rules';
import { fromMillimeters, getUnitLabel, toMillimeters, type LinearUnit } from '../scale';

import { AutoRouteAction } from './AutoRouteAction';
import type { PairArrangement, PipeRoutingSettings } from './pipeRoutingSettings';
import type { RefrigerantPipeAngleMode, RefrigerantPipeLineMode, RefrigerantPipeMaterial } from './refrigerantPipePairModel';

interface PipeRoutingToolbarProps {
  ruleProfile?: ManufacturerRuleProfile;
  drawing: boolean;
  placingKit: boolean;
  kitKind: 'gas' | 'liquid' | 'both';
  onKitKindChange: (kind: 'gas' | 'liquid' | 'both') => void;
  onPlaceKit: () => void;
  /** Render in the editor's reserved header rather than over its model. */
  docked?: boolean;
}

export interface PipeDrawingControlsProps {
  unit?: LinearUnit;
  /** Continuations inherit their host service; changing it would replace the draft's identity. */
  serviceLocked?: boolean;
  serviceMode?: RefrigerantPipeLineMode;
  elevationMm?: number;
  /** The owning canvas must update the actual drawing plane, not only a route default. */
  onElevationChange?: (elevationMm: number) => void;
  elevationDisabled?: boolean;
}

/** Unpositioned controls for the single contextual drawing bar. */
export function PipeDrawingControls({ unit = 'mm', serviceLocked = false, serviceMode, elevationMm, onElevationChange, elevationDisabled }: PipeDrawingControlsProps) {
  const lineMode = useSmartDrawingStore(state => state.refrigerantPipeLineMode);
  const setLineMode = useSmartDrawingStore(state => state.setRefrigerantPipeLineMode);
  const material = useSmartDrawingStore(state => state.refrigerantPipeDrawMode);
  const setMaterial = useSmartDrawingStore(state => state.setRefrigerantPipeDrawMode);
  const direction = useSmartDrawingStore(state => state.refrigerantPipeAngleMode);
  const setDirection = useSmartDrawingStore(state => state.setRefrigerantPipeAngleMode);
  const level = elevationMm === undefined ? '' : String(Number(fromMillimeters(elevationMm, unit).toFixed(3)));
  const [levelDraft, setLevelDraft] = useState(level);
  useEffect(() => setLevelDraft(level), [level]);
  const selectClass = 'rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-700 outline-none focus:border-teal-500 disabled:cursor-not-allowed disabled:bg-slate-50 disabled:text-slate-400';
  return <div className="flex flex-wrap items-center gap-1.5" data-testid="pipe-drawing-controls">
    <select aria-label="Pipes to draw" value={serviceMode ?? lineMode} disabled={serviceLocked}
      title={serviceLocked ? 'The active route keeps its selected service. Finish or cancel to change it.' : 'Pipe services'}
      onChange={event => setLineMode(event.target.value as 'pair' | 'gas' | 'liquid')} className={selectClass}>
      <option value="pair">Gas + liquid</option><option value="gas">Gas only</option><option value="liquid">Liquid only</option>
    </select>
    <select aria-label="Pipe material" value={material} onChange={event => setMaterial(event.target.value as RefrigerantPipeMaterial)} className={selectClass}>
      <option value="hard">Hard copper</option><option value="flexible">Flexible copper</option>
    </select>
    <select aria-label="Drawing direction" value={direction} title="Direction in the drawing plane. Hold Shift for 90° or Alt for free placement."
      onChange={event => setDirection(event.target.value as RefrigerantPipeAngleMode)} className={selectClass}>
      <option value="auto">Auto direction</option><option value="ortho">90° turns</option><option value="diagonal">45° turns</option><option value="free">Free direction</option>
    </select>
    {onElevationChange && elevationMm !== undefined ? <label className="flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-500">
      Level
      <input aria-label={`Drawing level ${getUnitLabel(unit)}`} type="number" step="any" value={levelDraft} disabled={elevationDisabled}
        title={elevationDisabled ? 'Use the workplane controls to change a tilted plane.' : 'Change the active horizontal drawing plane'}
        onChange={event => setLevelDraft(event.target.value)}
        onBlur={() => {
          const value = levelDraft.trim() ? toMillimeters(Number(levelDraft), unit) : NaN;
          if (!Number.isFinite(value)) { setLevelDraft(level); return; }
          if (levelDraft !== level && value !== elevationMm) onElevationChange(value);
        }}
        onKeyDown={event => {
          event.stopPropagation();
          if (event.key === 'Enter') { event.preventDefault(); event.currentTarget.blur(); }
          if (event.key === 'Escape') { event.preventDefault(); setLevelDraft(level); }
        }}
        className="w-16 bg-transparent py-0.5 text-right text-slate-700 outline-none disabled:text-slate-400" />
      <span className="text-[10px]">{getUnitLabel(unit)}</span>
    </label> : null}
  </div>;
}

function DefaultDistance({ label, value, min, max, onCommit, unit = 'mm', badge }: {
  label: string;
  value: number;
  min: number;
  max: number;
  onCommit: (value: number) => void;
  unit?: string;
  /** Where the value comes from, when it is a practice value (shown beside the label). */
  badge?: string;
}) {
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  const commit = () => {
    const number = draft.trim() ? Number(draft) : NaN;
    if (!Number.isFinite(number) || number < min || number > max) {
      setDraft(String(value));
      return;
    }
    if (number !== value) onCommit(number);
  };
  return (
    <label className="flex items-center justify-between gap-4 text-xs text-slate-600">
      <span>{label}{badge ? <span className="ml-1 rounded bg-slate-100 px-1 text-[10px] text-slate-600" title={badge}>practice</span> : null}</span>
      <span className="flex shrink-0 items-center gap-1.5 text-slate-400">
        <input
          type="number" min={min} max={max} step="any" value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onBlur={commit}
          onKeyDown={(event) => {
            event.stopPropagation();
            if (event.key === 'Enter') event.currentTarget.blur();
            if (event.key === 'Escape') { event.preventDefault(); setDraft(String(value)); }
          }}
          className="h-7 w-20 rounded-md border border-slate-200 px-2 text-right text-slate-800 outline-none focus:border-teal-500"
        />
        {unit}
      </span>
    </label>
  );
}

/** Advanced defaults are disclosed on demand; each numeric change commits once, on blur/Enter. */
export function PipeRoutingToolbar(props: PipeRoutingToolbarProps) {
  const settings = useSmartDrawingStore((state) => state.pipeRoutingSettings);
  const setSettings = useSmartDrawingStore((state) => state.setPipeRoutingSettings);
  const [showDefaults, setShowDefaults] = useState(false);
  const update = (key: keyof PipeRoutingSettings) => (value: number) => setSettings({ [key]: value });

  return (
    <div
      className={props.docked
        ? 'w-full min-w-0 border-b border-slate-200/90 bg-white text-slate-700'
        : 'absolute left-10 top-12 max-w-[calc(100%-48px)] rounded-2xl border border-slate-200/90 bg-white/95 text-slate-700 shadow-[0_12px_32px_-8px_rgba(15,23,42,0.16)] backdrop-blur-md'}
      style={{ pointerEvents: 'auto', zIndex: 20 }}
      onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => event.stopPropagation()}
      data-testid="pipe-routing-toolbar"
    >
      <div className={props.docked ? 'flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-1' : ''}>
      <div role="toolbar" aria-label="Refrigerant routing" className={props.docked ? 'flex max-w-full flex-wrap items-center gap-1' : 'flex flex-wrap items-center gap-1 p-1.5'}>
        <span className="px-1 text-[11px] font-semibold uppercase tracking-[0.06em] text-slate-400">{props.docked ? 'Routing' : 'Refrigerant'}</span>
        {props.drawing ? <PipeDrawingControls /> : null}
        <button type="button" aria-expanded={showDefaults} aria-controls="pipe-route-defaults" onClick={() => setShowDefaults(!showDefaults)}
          className={`inline-flex h-7 shrink-0 items-center gap-1 whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${showDefaults ? 'border-teal-500 bg-teal-50 text-teal-800' : 'border-slate-200/90 bg-white text-slate-600 hover:border-slate-300 hover:bg-slate-50 hover:text-slate-900'}`}>
          Route defaults <span aria-hidden="true">{showDefaults ? '▴' : '▾'}</span>
        </button>
        <button type="button" aria-pressed={props.placingKit} onClick={props.onPlaceKit}
          title="Place a copper branch fitting at an open compatible pipe end"
          className={`inline-flex h-7 shrink-0 items-center whitespace-nowrap rounded-lg border px-2.5 text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${props.placingKit ? 'border-teal-700 bg-teal-700 text-white shadow-sm' : 'border-slate-200/90 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50'}`}>
          {props.placingKit ? 'Cancel placement' : 'Branch kit'}
        </button>
        {props.placingKit ? (
          <select aria-label="Branch kit services" value={props.kitKind}
            onChange={(event) => props.onKitKindChange(event.target.value as 'gas' | 'liquid' | 'both')}
            className="h-7 max-w-full rounded-md border border-slate-200 bg-white px-2 text-xs">
            <option value="both">Gas + liquid kits</option>
            <option value="gas">Gas kit</option>
            <option value="liquid">Liquid kit</option>
          </select>
        ) : null}
      </div>
      {/* One Auto route for every service; the ticks double as the colour legend. */}
      <div role="toolbar" aria-label="Auto route" className={props.docked ? 'contents' : 'flex flex-wrap items-center gap-1.5 border-t border-slate-100 p-1.5'}>
        <AutoRouteAction profile={props.ruleProfile} disabled={props.placingKit} docked={props.docked} />
      </div>
      </div>
      {showDefaults ? (
        <div id="pipe-route-defaults" className="border-t border-slate-100 bg-slate-50/60 px-3 py-2">
          <div className="grid max-w-4xl grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] items-start gap-x-6 gap-y-2 [&_select]:h-7 [&_select]:max-w-full [&_select]:min-w-0 [&_select]:py-0 [&_input[type=checkbox]]:shrink-0">
          <p className="col-span-full text-xs leading-4 text-slate-500">Defaults for new routes. Equipment connections keep their actual port levels.</p>
          <DefaultDistance label="Clear gap outside insulation" value={settings.defaultPipeGapMm} min={0} max={600} onCommit={update('defaultPipeGapMm')} />
          <DefaultDistance label="Clearance at service crossings" value={settings.zOffsetClearanceMm} min={0} max={600} onCommit={update('zOffsetClearanceMm')} />
          <DefaultDistance label="Free route level above floor" value={settings.defaultPipeElevationMm} min={0} max={100000} onCommit={update('defaultPipeElevationMm')} />
          <DefaultDistance label="Straight length at unit port" value={settings.minimumPortStubMm} min={0} max={2000} onCommit={update('minimumPortStubMm')} />
          <label className="flex items-center justify-between gap-4 text-xs text-slate-600">
            Fitting view
            <select aria-label="Fitting view" value={settings.fittingDisplay}
              onChange={event => setSettings({ fittingDisplay: event.target.value as 'copper' | 'insulated', fittingDisplayChosen: true })}
              className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-slate-800">
              <option value="copper">Copper detail</option>
              <option value="insulated">Insulated</option>
            </select>
          </label>
          <p className="col-span-full text-[11px] leading-4 text-slate-500">90° and 45° turns use C×C socket elbows where they fit. Copper detail hides fitting covers for inspection. Planning profiles still need project part selection.</p>
          <DefaultDistance label="Straight off a branch kit" value={settings.defaultBranchKitClearanceMm} min={0} max={2000} onCommit={update('defaultBranchKitClearanceMm')}
            badge="Auto route keeps it and the checks ask for it, until the maker's figure is loaded." />
          <label className="flex items-center justify-between gap-4 text-xs text-slate-600">
            Auto route lays the pair
            <select aria-label="Pair arrangement" value={settings.pairArrangement}
              onChange={event => setSettings({ pairArrangement: event.target.value as PairArrangement })}
              className="rounded-md border border-slate-200 bg-white px-2 py-1.5 text-slate-800">
              <option value="two-levels">On two levels, low in the void</option>
              <option value="one-level-low">On one level, low in the void</option>
              <option value="one-level-high">On one level, high in the void</option>
              <option value="stacked">Stacked, from the units' levels</option>
            </select>
          </label>
          {settings.pairArrangement === 'two-levels' ? (
            <>
              <DefaultDistance label="Level gap between gas and liquid, at least" value={settings.pairLevelGapMinMm} min={0} max={1000}
                onCommit={update('pairLevelGapMinMm')} badge="0: the insulations just clear of each other, by the gap between pipes. Never taken as less than touching." />
              <DefaultDistance label="…and at most" value={settings.pairLevelGapMaxMm} min={0} max={1500}
                onCommit={update('pairLevelGapMaxMm')} badge="No more of the void than the crossing needs: a practice value." />
            </>
          ) : null}
          <label className="flex items-center justify-between gap-4 text-xs text-slate-600">
            Soft copper from the last branch kit to the indoor unit: formed bends, no elbows
            <input type="checkbox" aria-label="Soft copper branches" checked={settings.softCopperBranches}
              onChange={(event) => setSettings({ softCopperBranches: event.target.checked })} />
          </label>
          {settings.softCopperBranches ? (
            <>
              <DefaultDistance label="…for tube up to" value={settings.softCopperMaxDiameterMm} min={6} max={54}
                onCommit={update('softCopperMaxDiameterMm')} badge="Soft copper comes in coils up to about 16 mm (5/8 in.); larger tube is hard, in lengths." />
              <DefaultDistance label="Soft copper coil length" value={settings.softCopperCoilLengthMm} min={3000} max={50000}
                onCommit={update('softCopperCoilLengthMm')} badge="The bill of materials cuts each soft line, one piece without a joint, from coils this long: set it to what your supplier sells." />
            </>
          ) : null}
          <DefaultDistance label="Hard copper length" value={settings.hardCopperStockLengthMm} min={1000} max={6000}
            onCommit={update('hardCopperStockLengthMm')} badge="The bill of materials cuts hard tube from straight lengths this long: set it to what your supplier sells." />
          <div className="col-span-full grid grid-cols-[repeat(auto-fit,minmax(min(100%,20rem),1fr))] items-start gap-x-6 gap-y-2 border-t border-slate-200 pt-2" data-testid="auto-turn-settings">
            <label className="flex items-center justify-between gap-4 text-xs text-slate-600">
              Auto route turns units: 4-way cassettes for shorter runs, ducted units to face their terminals
              <input type="checkbox" aria-label="Auto route turns units" checked={settings.autoTurnCassettes}
                onChange={(event) => setSettings({ autoTurnCassettes: event.target.checked })} />
            </label>
            {settings.autoTurnCassettes ? (
              <>
                <DefaultDistance label="Clear space at the connection side" value={settings.cassetteConnectionClearanceMm} min={0} max={3000}
                  onCommit={update('cassetteConnectionClearanceMm')} badge="Site practice for fitting and service access, not a maker's figure: replace with the unit's installation manual." />
                <DefaultDistance label="Turn when it saves at least" value={settings.autoTurnMinGainMm} min={0} max={20000}
                  onCommit={update('autoTurnMinGainMm')} badge="A turn must be worth it: practice threshold." />
                <DefaultDistance label="…and at least" value={settings.autoTurnMinGainPercent} min={0} max={100} unit="%"
                  onCommit={update('autoTurnMinGainPercent')} badge="Of the approach as placed: practice threshold." />
                <p className="col-span-full text-[11px] leading-4 text-slate-500">Quarter turns on the unit's centre, square to the ceiling grid. Units turned by hand, locked, or piped by hand are kept.</p>
              </>
            ) : null}
          </div>
          </div>
        </div>
      ) : null}
    </div>
  );
}
