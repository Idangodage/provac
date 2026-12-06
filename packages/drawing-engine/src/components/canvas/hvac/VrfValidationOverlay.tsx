'use client';

/**
 * The design checks on the drawing: a small sign per element with checks (an error a red octagon, a warning an
 * amber triangle; notes only when asked), merged into one count where they would overlap and parting as you zoom
 * in (designCheckMarkers.ts). Hovering a sign opens a card: what the check is, on what, why, and Zoom to / Select /
 * Fix. While an Auto route preview is open the checks wait: they describe the drawing before the route.
 *
 * The summary pill and its list are the checks for the whole drawing.
 */
import { Crosshair, MousePointer2, Wrench, X, ZoomIn } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';

import type { HvacElement, Point2D } from '../../../types';
import type { VrfValidationIssue, VrfValidationReport } from '../../../vrf/rules/validation-engine';
import { MM_TO_PX } from '../scale';

import { CheckGlyph } from './checks/CheckGlyph';
import { DesignChecksPanel, DesignChecksPill } from './checks/DesignChecksPanel';
import { checkTitle } from './checks/designCheckCatalog';
import { checkCounts } from './checks/designCheckGroups';
import {
  boundsOfAnchors,
  checkMarkers,
  clusterMarkers,
  elementAnchor,
  type MarkerCluster,
  type ScreenMarker,
} from './checks/designCheckMarkers';
import { goToElement, useDesignCheckUiStore } from './checks/designCheckUiStore';
import { DESIGN_CHECK_COLORS } from './hvacServiceColors';
import { usePlanLabelRegistry } from './labels/planLabelRegistry';
import type { HvacMoveBegin } from './move/hvacMoveSession';
import { toDisplayText } from './units/hvacUnits';
import { useHvacUnitSystem } from './units/useHvacUnits';
import { requestFrameModel } from './viewFrameRequest';
import { resolveVrfValidationIssueElement } from './vrfValidationFixes';

export interface VrfValidationOverlayProps {
  enabled: boolean;
  showMarkers?: boolean;
  showSummary?: boolean;
  /** An Auto route preview is open (or being worked out): the checks describe the drawing before it, so they wait. */
  paused?: boolean;
  width: number;
  height: number;
  viewportZoom: number;
  panOffset: Point2D;
  hvacElements: HvacElement[];
  report: VrfValidationReport;
  /**
   * Selects the element a marker or an issue names. `additive`: Shift, Ctrl or
   * ⌘ was held on a marker, so the element joins the selection (or leaves it),
   * as a click on the canvas does; a marker never blocks multi-select.
   */
  onSelectElement?: (elementId: string, additive?: boolean) => void;
  onApplyFix?: (issue: VrfValidationIssue) => void;
  /** A plain press on a marker arms a move of its element (a drag starting on a marker still moves it). */
  onBeginMove?: (request: HvacMoveBegin) => boolean;
  /** Elements being dragged: their markers wait until the move is stored. */
  hiddenIds?: ReadonlySet<string>;
}

/** Markers nearer than this on screen merge (px): a sign and its count badge. */
const CLUSTER_RADIUS_PX = 30;
/** Taking the user to an element shows at least this much round it (mm). */
const GO_TO_MIN_SPAN_MM = 2500;
const CARD_WIDTH_PX = 300;

/**
 * The selection after a click on a marker: the element alone, or, with Shift,
 * Ctrl or ⌘ held (`additive`), the selection with the element added or taken
 * out, as a click on the canvas does.
 */
export function selectionAfterMarkerClick(current: readonly string[], elementId: string, additive: boolean): string[] {
  if (!additive) return [elementId];
  return current.includes(elementId) ? current.filter((id) => id !== elementId) : [...current, elementId];
}

function issueElement(issue: VrfValidationIssue, elements: HvacElement[]): HvacElement | null {
  return resolveVrfValidationIssueElement(issue, elements);
}

function CardButton({ onClick, children, primary = false, label }: { onClick: () => void; children: React.ReactNode; primary?: boolean; label?: string }) {
  return (
    <button type="button" onClick={(event) => { event.stopPropagation(); onClick(); }} aria-label={label}
      className={`inline-flex h-7 items-center gap-1 rounded-lg px-2.5 text-[11px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-teal-600 ${primary
        ? 'bg-teal-700 text-white shadow-sm hover:bg-teal-800' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
      {children}
    </button>
  );
}

/** The card a hovered sign opens: its checks in words, and where to go from there. */
function CheckCard({ cluster, width, height, text, onEnter, onLeave, onClose, onGoTo, onSelect, onFix }: {
  cluster: MarkerCluster; width: number; height: number; text: (message: string) => string;
  onEnter: () => void; onLeave: () => void; onClose: () => void;
  onGoTo: (marker: ScreenMarker) => void; onSelect: (marker: ScreenMarker) => void; onFix?: (issue: VrfValidationIssue) => void;
}) {
  const right = cluster.x + 20 + CARD_WIDTH_PX <= width - 8;
  const left = right ? cluster.x + 20 : Math.max(8, cluster.x - 20 - CARD_WIDTH_PX);
  const top = Math.max(8, Math.min(cluster.y - 22, height - 240));
  const single = cluster.members.length === 1 ? cluster.members[0]! : null;
  return (
    <div role="dialog" aria-label={single ? `Checks on ${single.element.label}` : `${cluster.issueCount} checks here`}
      data-testid="design-check-card"
      className="pointer-events-auto absolute z-[2] overflow-hidden rounded-2xl border border-slate-200/90 bg-white/96 text-slate-700 shadow-[0_20px_48px_-12px_rgba(15,23,42,0.26),0_4px_12px_-2px_rgba(15,23,42,0.08)] backdrop-blur-xl"
      style={{ left, top, width: CARD_WIDTH_PX, maxHeight: Math.max(160, height - top - 8) }}
      onPointerEnter={onEnter} onPointerLeave={onLeave} onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <div className="flex items-start justify-between gap-2 border-b border-slate-100 px-3.5 py-2.5">
        <div className="min-w-0">
          <p className="truncate text-[12.5px] font-semibold tracking-tight text-slate-900">{single ? single.element.label || 'Element' : `${cluster.issueCount} checks here`}</p>
          <p className="text-[10.5px] text-slate-500">{single
            ? `${single.issues.length} check${single.issues.length === 1 ? '' : 's'}`
            : `on ${cluster.members.length} items · zoom in to see each`}</p>
        </div>
        <button type="button" aria-label="Close" onClick={(event) => { event.stopPropagation(); onClose(); }}
          className="-mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"><X size={13} /></button>
      </div>
      <div className="max-h-[260px] overflow-y-auto scrollbar-thin scrollbar-thumb-slate-300">
        {single ? single.issues.slice(0, 4).map((issue) => (
          <div key={issue.id} className="flex gap-2.5 px-3.5 py-2.5 [&+&]:border-t [&+&]:border-slate-100">
            <CheckGlyph level={issue.level} size={15} className="mt-[1px] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[11.5px] font-semibold leading-4 text-slate-900">{checkTitle(issue.code)}</p>
              <p className="mt-0.5 text-[11px] leading-4 text-slate-600">{text(issue.message)}</p>
              {issue.suggestedFix ? <p className="mt-0.5 text-[10.5px] leading-4 text-slate-500">{text(issue.suggestedFix)}</p> : null}
              {issue.fix && onFix ? (
                <button type="button" onClick={(event) => { event.stopPropagation(); onFix(issue); }}
                  className="mt-1.5 inline-flex items-center gap-1 rounded-md bg-teal-50 px-2 py-0.5 text-[10.5px] font-semibold text-teal-800 ring-1 ring-inset ring-teal-200/80 transition-colors hover:bg-teal-100"
                  aria-label={`Fix: ${checkTitle(issue.code)}`}><Wrench size={11} aria-hidden="true" /> Fix</button>
              ) : null}
            </div>
          </div>
        )) : cluster.members.slice(0, 6).map((member) => (
          <button key={member.element.id} type="button" onClick={(event) => { event.stopPropagation(); onGoTo(member); }}
            className="flex w-full items-start gap-2.5 px-3.5 py-2 text-left transition-colors hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
            <CheckGlyph level={member.level} size={14} className="mt-[1px] shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11.5px] font-medium text-slate-900">{checkTitle(member.issues[0]!.code)}{member.issues.length > 1 ? ` +${member.issues.length - 1}` : ''}</span>
              <span className="block truncate text-[10.5px] text-slate-500">{member.element.label || 'Element'}</span>
            </span>
          </button>
        ))}
        {single && single.issues.length > 4 ? <p className="px-3.5 pb-2 text-[10.5px] text-slate-500">and {single.issues.length - 4} more in Design checks</p> : null}
        {!single && cluster.members.length > 6 ? <p className="px-3.5 pb-2 text-[10.5px] text-slate-500">and {cluster.members.length - 6} more</p> : null}
      </div>
      <div className="flex flex-wrap gap-1.5 border-t border-slate-100 bg-slate-50/80 px-3.5 py-2">
        {single ? (
          <>
            <CardButton primary onClick={() => onGoTo(single)}><Crosshair size={12} aria-hidden="true" /> Zoom to</CardButton>
            <CardButton onClick={() => onSelect(single)}><MousePointer2 size={12} aria-hidden="true" /> Select</CardButton>
          </>
        ) : (
          <CardButton primary onClick={() => requestFrameModel(boundsOfAnchors(cluster.members, GO_TO_MIN_SPAN_MM))}><ZoomIn size={12} aria-hidden="true" /> Zoom in</CardButton>
        )}
      </div>
    </div>
  );
}

/** Lightweight marker layer; validation remains headless and renderer-agnostic. */
export function VrfValidationOverlay({
  enabled,
  showMarkers = true,
  showSummary = true,
  paused = false,
  width,
  height,
  viewportZoom,
  panOffset,
  hvacElements,
  report,
  onSelectElement,
  onApplyFix,
  onBeginMove,
  hiddenIds,
}: VrfValidationOverlayProps): JSX.Element | null {
  const expanded = useDesignCheckUiStore((state) => state.panelOpen);
  const setExpanded = useDesignCheckUiStore((state) => state.setPanelOpen);
  // The checks' figures in the document's unit system (in IP each with its IP value).
  const system = useHvacUnitSystem();
  const text = (message: string) => toDisplayText(message, system);
  const showNotes = useDesignCheckUiStore((state) => state.showNotes);
  const showOnDrawing = useDesignCheckUiStore((state) => state.showOnDrawing);
  const collapsedButtonRef = useRef<HTMLButtonElement | null>(null);
  const collapseButtonRef = useRef<HTMLButtonElement | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const closeTimer = useRef<number | null>(null);
  const pulseRequest = useDesignCheckUiStore((state) => state.pulse);
  const [pulseShown, setPulseShown] = useState<string | null>(null);
  const counts = useMemo(() => checkCounts(report.issues), [report]);
  const total = counts.error + counts.warning + counts.advisory;
  const resolve = useCallback((issue: VrfValidationIssue) => issueElement(issue, hvacElements), [hvacElements]);
  const markers = useMemo(() => checkMarkers(report.issues, resolve, { showNotes }), [report, resolve, showNotes]);
  const clusters = useMemo(() => {
    if (!showMarkers || !showOnDrawing || paused) return [];
    const reach = 17;
    const onScreen: ScreenMarker[] = [];
    for (const marker of markers) {
      if (hiddenIds?.has(marker.element.id)) continue;
      const x = -panOffset.x * viewportZoom + marker.anchor.x * MM_TO_PX * viewportZoom;
      const y = -panOffset.y * viewportZoom + marker.anchor.y * MM_TO_PX * viewportZoom;
      if (x < -reach || x > width + reach || y < -reach || y > height + reach) continue;
      onScreen.push({ ...marker, x, y });
    }
    return clusterMarkers(onScreen, CLUSTER_RADIUS_PX);
  }, [markers, hiddenIds, panOffset.x, panOffset.y, viewportZoom, width, height, showMarkers, showOnDrawing, paused]);
  const hovered = hoverKey ? clusters.find((cluster) => cluster.key === hoverKey) ?? null : null;
  // The plan's other labels keep off the signs (planLabelRegistry.ts); only the layer that draws them says where.
  useEffect(() => {
    if (showSummary) return;
    usePlanLabelRegistry.getState().setMarkers(enabled
      ? clusters.map((cluster) => ({ anchor: cluster.members[0]!.anchor, radiusPx: cluster.members.length > 1 ? 24 : 15 }))
      : []);
  }, [clusters, enabled, showSummary]);

  const cancelClose = () => {
    if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
    closeTimer.current = null;
  };
  const open = (key: string) => {
    cancelClose();
    setHoverKey(key);
  };
  const closeSoon = () => {
    cancelClose();
    closeTimer.current = window.setTimeout(() => setHoverKey(null), 180);
  };
  useEffect(() => () => cancelClose(), []);
  // The element just gone to (from a card or the panel) pulses for a moment.
  useEffect(() => {
    if (!pulseRequest) return undefined;
    setPulseShown(pulseRequest.elementId);
    const timer = window.setTimeout(() => setPulseShown(null), 1800);
    return () => window.clearTimeout(timer);
  }, [pulseRequest]);
  // (Only the layer that shows the summary closes the panel: the marker layer has none.)
  useEffect(() => {
    if (showSummary && (!enabled || total === 0 || paused)) {
      setExpanded(false);
    }
  }, [enabled, showSummary, total, paused, setExpanded]);

  const goTo = (marker: ScreenMarker) => goToElement(marker.element, GO_TO_MIN_SPAN_MM);

  if (
    !enabled
    || paused
    || total === 0
    || (!showSummary && (!showMarkers || clusters.length === 0))
  ) return null;
  const pulseElement = pulseShown && showMarkers ? hvacElements.find((element) => element.id === pulseShown) ?? null : null;
  const pulseAnchor = pulseElement ? elementAnchor(pulseElement) : null;
  const pulseAt = pulseAnchor ? {
    x: -panOffset.x * viewportZoom + pulseAnchor.x * MM_TO_PX * viewportZoom,
    y: -panOffset.y * viewportZoom + pulseAnchor.y * MM_TO_PX * viewportZoom,
  } : null;
  return (
    <div
      className="pointer-events-none absolute left-0 top-0 z-[12] overflow-hidden"
      style={{ width, height }}
      aria-label={`${total} design check${total === 1 ? '' : 's'}`}
    >
      {pulseAt ? (
        <span className="pointer-events-none absolute h-10 w-10 -translate-x-1/2 -translate-y-1/2" style={{ left: pulseAt.x, top: pulseAt.y }} aria-hidden="true">
          <span className="absolute inset-0 animate-ping rounded-full border-2 border-sky-500" />
          <span className="absolute inset-2 rounded-full border-2 border-sky-500/70" />
        </span>
      ) : null}
      {clusters.map((cluster) => {
        const { level } = cluster;
        if (cluster.members.length > 1) {
          return (
            <button
              type="button"
              key={`cluster-${cluster.key}`}
              data-check-cluster={level}
              className="pointer-events-auto absolute flex h-6 -translate-x-1/2 -translate-y-1/2 items-center gap-1 rounded-full border bg-white/95 pl-1 pr-2 text-[11px] font-semibold tabular-nums text-slate-800 shadow-md backdrop-blur transition-colors hover:bg-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
              style={{ left: cluster.x, top: cluster.y, borderColor: DESIGN_CHECK_COLORS[level].border }}
              onPointerEnter={() => open(cluster.key)}
              onPointerLeave={closeSoon}
              onFocus={() => open(cluster.key)}
              onBlur={closeSoon}
              onPointerDown={(event) => event.stopPropagation()}
              onClick={(event) => {
                event.stopPropagation();
                requestFrameModel(boundsOfAnchors(cluster.members, GO_TO_MIN_SPAN_MM));
              }}
              onKeyDown={(event) => { if (event.key === 'Escape') setHoverKey(null); }}
              aria-label={`${cluster.issueCount} checks on ${cluster.members.length} items here: zoom in`}
            >
              <CheckGlyph level={level} size={15} />
              {cluster.issueCount}
            </button>
          );
        }
        const marker = cluster.members[0]!;
        const { element, issues } = marker;
        const titles = issues.map((issue) => checkTitle(issue.code)).join('; ');
        return (
          <button
            type="button"
            key={element.id}
            data-check-marker={level}
            className="pointer-events-auto absolute flex h-6 w-6 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500"
            style={{ left: cluster.x, top: cluster.y, filter: 'drop-shadow(0 1px 1.5px rgba(15,23,42,0.35))' }}
            onPointerEnter={() => open(cluster.key)}
            onPointerLeave={closeSoon}
            onFocus={() => open(cluster.key)}
            onBlur={closeSoon}
            onPointerDown={(event) => {
              // A drag that starts on the marker moves its element (the click still selects it).
              if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || !onBeginMove) return;
              if (onBeginMove({ pressedId: element.id, clientX: event.clientX, clientY: event.clientY })) event.stopPropagation();
            }}
            onClick={(event) => {
              event.stopPropagation();
              onSelectElement?.(element.id, event.shiftKey || event.ctrlKey || event.metaKey);
            }}
            onKeyDown={(event) => { if (event.key === 'Escape') setHoverKey(null); }}
            aria-label={`${DESIGN_CHECK_COLORS[level].label} on ${element.label}: ${titles}`}
          >
            <CheckGlyph level={level} size={18} />
            {issues.length > 1 ? (
              <span className="absolute -right-1.5 -top-1.5 min-w-[14px] rounded-full bg-slate-900 px-[3px] text-center text-[9px] font-bold leading-[14px] text-white ring-1 ring-white">{issues.length}</span>
            ) : null}
          </button>
        );
      })}
      {hovered ? (
        <CheckCard cluster={hovered} width={width} height={height} text={text}
          onEnter={cancelClose} onLeave={closeSoon} onClose={() => setHoverKey(null)}
          onGoTo={goTo}
          onSelect={(marker) => onSelectElement?.(marker.element.id)}
          onFix={onApplyFix} />
      ) : null}
      {showSummary && (!expanded ? (
        <DesignChecksPill counts={counts} buttonRef={collapsedButtonRef}
          onOpen={() => {
            setExpanded(true);
            window.requestAnimationFrame(() => collapseButtonRef.current?.focus());
          }} />
      ) : (
        <DesignChecksPanel issues={report.issues} resolve={resolve} height={height} text={text} closeButtonRef={collapseButtonRef}
          onClose={() => {
            setExpanded(false);
            window.requestAnimationFrame(() => collapsedButtonRef.current?.focus());
          }}
          onSelectElement={(elementId) => onSelectElement?.(elementId)}
          onApplyFix={onApplyFix} />
      ))}
    </div>
  );
}
