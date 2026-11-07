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
import { useEffect, useMemo, useRef, useState } from 'react';

import type { HvacElement, Point2D } from '../../../types';
import type {
  ValidationLevel,
  VrfValidationIssue,
  VrfValidationReport,
} from '../../../vrf/rules/validation-engine';
import { MM_TO_PX } from '../scale';

import { CheckGlyph } from './checks/CheckGlyph';
import { checkTitle } from './checks/designCheckCatalog';
import {
  boundsOfAnchors,
  checkMarkers,
  clusterMarkers,
  elementBounds,
  LEVEL_RANK,
  type MarkerCluster,
  type ScreenMarker,
} from './checks/designCheckMarkers';
import { useDesignCheckUiStore } from './checks/designCheckUiStore';
import { DESIGN_CHECK_COLORS } from './hvacServiceColors';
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

function grown(bounds: { minX: number; minY: number; maxX: number; maxY: number }, minSpanMm: number) {
  const growX = Math.max(0, minSpanMm - (bounds.maxX - bounds.minX)) / 2;
  const growY = Math.max(0, minSpanMm - (bounds.maxY - bounds.minY)) / 2;
  return { minX: bounds.minX - growX, minY: bounds.minY - growY, maxX: bounds.maxX + growX, maxY: bounds.maxY + growY };
}

function CardButton({ onClick, children, primary = false, label }: { onClick: () => void; children: React.ReactNode; primary?: boolean; label?: string }) {
  return (
    <button type="button" onClick={(event) => { event.stopPropagation(); onClick(); }} aria-label={label}
      className={`inline-flex h-7 items-center gap-1 rounded-md px-2 text-[11px] font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 ${primary
        ? 'bg-slate-900 text-white hover:bg-slate-700' : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'}`}>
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
      className="pointer-events-auto absolute z-[2] overflow-hidden rounded-xl border border-slate-200 bg-white text-slate-700 shadow-xl"
      style={{ left, top, width: CARD_WIDTH_PX, maxHeight: Math.max(160, height - top - 8) }}
      onPointerEnter={onEnter} onPointerLeave={onLeave} onPointerDown={(event) => event.stopPropagation()}
      onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); onClose(); } }}>
      <div className="flex items-start justify-between gap-2 border-b border-slate-100 px-3 py-2">
        <div className="min-w-0">
          <p className="truncate text-[12px] font-semibold text-slate-900">{single ? single.element.label || 'Element' : `${cluster.issueCount} checks here`}</p>
          <p className="text-[10.5px] text-slate-500">{single
            ? `${single.issues.length} check${single.issues.length === 1 ? '' : 's'}`
            : `on ${cluster.members.length} items · zoom in to see each`}</p>
        </div>
        <button type="button" aria-label="Close" onClick={(event) => { event.stopPropagation(); onClose(); }}
          className="-mr-1 inline-flex h-6 w-6 shrink-0 items-center justify-center rounded text-slate-400 hover:bg-slate-100 hover:text-slate-700"><X size={13} /></button>
      </div>
      <div className="max-h-[260px] overflow-y-auto">
        {single ? single.issues.slice(0, 4).map((issue) => (
          <div key={issue.id} className="flex gap-2 px-3 py-2 [&+&]:border-t [&+&]:border-slate-100">
            <CheckGlyph level={issue.level} size={15} className="mt-[1px] shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-[11.5px] font-semibold leading-4 text-slate-900">{checkTitle(issue.code)}</p>
              <p className="mt-0.5 text-[11px] leading-4 text-slate-600">{text(issue.message)}</p>
              {issue.suggestedFix ? <p className="mt-0.5 text-[10.5px] leading-4 text-slate-500">{text(issue.suggestedFix)}</p> : null}
              {issue.fix && onFix ? (
                <button type="button" onClick={(event) => { event.stopPropagation(); onFix(issue); }}
                  className="mt-1 inline-flex items-center gap-1 rounded-md bg-sky-50 px-2 py-0.5 text-[10.5px] font-semibold text-sky-800 hover:bg-sky-100"
                  aria-label={`Fix: ${checkTitle(issue.code)}`}><Wrench size={11} aria-hidden="true" /> Fix</button>
              ) : null}
            </div>
          </div>
        )) : cluster.members.slice(0, 6).map((member) => (
          <button key={member.element.id} type="button" onClick={(event) => { event.stopPropagation(); onGoTo(member); }}
            className="flex w-full items-start gap-2 px-3 py-1.5 text-left hover:bg-slate-50 focus-visible:bg-slate-50 focus-visible:outline-none">
            <CheckGlyph level={member.level} size={14} className="mt-[1px] shrink-0" />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-[11.5px] font-medium text-slate-900">{checkTitle(member.issues[0]!.code)}{member.issues.length > 1 ? ` +${member.issues.length - 1}` : ''}</span>
              <span className="block truncate text-[10.5px] text-slate-500">{member.element.label || 'Element'}</span>
            </span>
          </button>
        ))}
        {single && single.issues.length > 4 ? <p className="px-3 pb-2 text-[10.5px] text-slate-500">and {single.issues.length - 4} more in Design checks</p> : null}
        {!single && cluster.members.length > 6 ? <p className="px-3 pb-2 text-[10.5px] text-slate-500">and {cluster.members.length - 6} more</p> : null}
      </div>
      <div className="flex flex-wrap gap-1.5 border-t border-slate-100 bg-slate-50/70 px-3 py-2">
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
  const [expanded, setExpanded] = useState(false);
  // The checks' figures in the document's unit system (in IP each with its IP value).
  const system = useHvacUnitSystem();
  const text = (message: string) => toDisplayText(message, system);
  const showNotes = useDesignCheckUiStore((state) => state.showNotes);
  const showOnDrawing = useDesignCheckUiStore((state) => state.showOnDrawing);
  const collapsedButtonRef = useRef<HTMLButtonElement | null>(null);
  const collapseButtonRef = useRef<HTMLButtonElement | null>(null);
  const [hoverKey, setHoverKey] = useState<string | null>(null);
  const closeTimer = useRef<number | null>(null);
  const [pulse, setPulse] = useState<{ elementId: string; anchor: Point2D } | null>(null);
  const visibleIssues = useMemo(
    () => report.issues
      .filter((issue) => issue.level !== 'information')
      .sort((left, right) => LEVEL_RANK[left.level] - LEVEL_RANK[right.level]),
    [report],
  );
  const markers = useMemo(
    () => checkMarkers(report.issues, (issue) => issueElement(issue, hvacElements), { showNotes }),
    [hvacElements, report, showNotes],
  );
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
  useEffect(() => {
    if (!pulse) return undefined;
    const timer = window.setTimeout(() => setPulse(null), 1800);
    return () => window.clearTimeout(timer);
  }, [pulse]);
  useEffect(() => {
    if (!enabled || !showSummary || visibleIssues.length === 0 || paused) {
      setExpanded(false);
    }
  }, [enabled, showSummary, visibleIssues.length, paused]);

  const goTo = (marker: ScreenMarker) => {
    requestFrameModel(grown(elementBounds(marker.element), GO_TO_MIN_SPAN_MM));
    setPulse({ elementId: marker.element.id, anchor: marker.anchor });
  };

  if (
    !enabled
    || paused
    || visibleIssues.length === 0
    || (!showSummary && (!showMarkers || clusters.length === 0))
  ) return null;
  const pulseAt = pulse ? {
    x: -panOffset.x * viewportZoom + pulse.anchor.x * MM_TO_PX * viewportZoom,
    y: -panOffset.y * viewportZoom + pulse.anchor.y * MM_TO_PX * viewportZoom,
  } : null;
  return (
    <div
      className="pointer-events-none absolute left-0 top-0 z-[12] overflow-hidden"
      style={{ width, height }}
      aria-label={`${visibleIssues.length} design check${visibleIssues.length === 1 ? '' : 's'}`}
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
        <button
          ref={collapsedButtonRef}
          type="button"
          className={`pointer-events-auto absolute right-3 top-16 flex items-center gap-2 rounded-full border bg-white/95 px-3 py-1.5 text-[11px] font-semibold shadow-sm backdrop-blur transition-colors hover:bg-white ${
            report.commitBlocked
              ? 'border-rose-200 text-rose-700'
              : 'border-amber-200 text-amber-700'
          }`}
          onClick={(event) => {
            event.stopPropagation();
            setExpanded(true);
            window.requestAnimationFrame(() => collapseButtonRef.current?.focus());
          }}
          aria-expanded={false}
          aria-controls="vrf-validation-issues"
          title={`${report.counts.error} errors, ${report.counts.warning} warnings. Show VRF checks.`}
        >
          <span
            className={`h-2 w-2 rounded-full ${
              report.commitBlocked ? 'bg-rose-600' : 'bg-amber-500'
            }`}
          />
          <span>VRF checks</span>
          <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[10px] text-slate-700">
            {visibleIssues.length}
          </span>
        </button>
      ) : (
        <section
          id="vrf-validation-issues"
          className="pointer-events-auto absolute right-3 top-16 w-72 max-w-[calc(100%-1.5rem)] overflow-hidden rounded-lg border border-slate-200 bg-white/95 text-slate-700 shadow-lg backdrop-blur"
          aria-label="VRF validation issues"
        >
          <div className="flex items-center justify-between border-b border-slate-100 px-3 py-2">
            <div>
              <div className="text-xs font-semibold uppercase tracking-wide text-slate-600">VRF checks</div>
              <div className="text-[11px] text-slate-500">
                {report.counts.error} errors · {report.counts.warning} warnings
              </div>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className={`rounded-full px-2 py-0.5 text-[10px] font-semibold ${
                  report.commitBlocked
                    ? 'bg-rose-100 text-rose-700'
                    : 'bg-amber-100 text-amber-700'
                }`}
              >
                {report.commitBlocked ? 'Action needed' : 'Review'}
              </span>
              <button
                ref={collapseButtonRef}
                type="button"
                className="rounded px-1.5 py-0.5 text-sm leading-none text-slate-500 hover:bg-slate-100 hover:text-slate-800"
                onClick={(event) => {
                  event.stopPropagation();
                  setExpanded(false);
                  window.requestAnimationFrame(() => collapsedButtonRef.current?.focus());
                }}
                aria-label="Collapse VRF checks"
                aria-expanded
                aria-controls="vrf-validation-issues"
              >
                ×
              </button>
            </div>
          </div>
          <div className="max-h-44 overflow-y-auto py-1">
            {visibleIssues.map((issue) => {
              const element = issueElement(issue, hvacElements);
              return (
                <div
                  key={issue.id}
                  className="flex items-start gap-1 px-1 hover:bg-slate-50"
                  title={text(issue.suggestedFix ?? issue.message)}
                >
                  <button
                    type="button"
                    disabled={!element}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (element) onSelectElement?.(element.id);
                    }}
                    className="flex min-w-0 flex-1 items-start gap-2 px-2 py-1.5 text-left disabled:cursor-default"
                  >
                    <span
                      className="mt-1 h-2 w-2 shrink-0 rounded-full"
                      style={{ background: DESIGN_CHECK_COLORS[issue.level as ValidationLevel].fill }}
                    />
                    <span className="min-w-0">
                      <span className="block text-[10px] font-semibold text-slate-500">{checkTitle(issue.code)}</span>
                      <span className="block text-[11px] leading-4 text-slate-700">{text(issue.message)}</span>
                    </span>
                  </button>
                  {issue.fix && onApplyFix && (
                    <button
                      type="button"
                      onClick={(event) => {
                        event.stopPropagation();
                        onApplyFix(issue);
                      }}
                      className="mt-1.5 shrink-0 rounded bg-sky-50 px-2 py-1 text-[10px] font-semibold text-sky-700 hover:bg-sky-100"
                      title={issue.suggestedFix ? text(issue.suggestedFix) : 'Apply deterministic fix'}
                      aria-label={`Apply fix for ${issue.code}: ${text(issue.message)}`}
                    >
                      Fix
                    </button>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      ))}
    </div>
  );
}
