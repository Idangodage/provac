/**
 * The 3D model through the 2D -> 3D handover: while the plan sheet fades over it the model wears the plan's own
 * colours, drawn flat as the plan is; as it rises it eases into its own materials and lighting. The crossfade then
 * shows one picture, and the colours change together with the walls and units going up, not before them.
 *
 * - The lights: a flat light that shows every lit material at its own colour (an ambient of π: three.js lights are
 *   physical, irradiance / π × albedo) hands over to the scene's lighting rig as the model rises (planLightWeights).
 * - The materials: a dressed part draws with a copy of its material (as the faded runs do), one per material and
 *   tone, so a material shared by parts of different plan colours stays shared otherwise. Copies hold the plan
 *   colour (planTone.ts) while the sheet fades and ease to the original's values as the model rises. Metal reads
 *   as metal only in the rig's light: the copies draw it flat first. Parts not on the plan stay unseen until then.
 * - Nothing of the scene's own changes: the originals are put back exactly once the model has risen or the view is
 *   flat, and before any code rebuilds or restyles the scene (undress()).
 */
import * as THREE from 'three';

import type { PlanTone, PlanToneResolution } from './planTone';

/** Where the handover is: the plan sheet's opacity (1 → 0 as it fades) and the model's rise (0 → 1 after it). */
export interface PlanToneState {
  sheet: number;
  rise: number;
}

/** How much of each light the scene draws with: the flat light while the model is flat, the rig once it stands. */
export function planLightWeights(rise: number): { flat: number; rig: number } {
  const k = Math.min(Math.max(rise, 0), 1);
  return { flat: Math.PI * (1 - k), rig: k };
}

/** A lit material whose metalness is below this reads near enough its own colour in flat light: left as it is. */
const FLAT_METALNESS = 0.1;

const PAPER = new THREE.Color('#ffffff');

type Dressable = THREE.Mesh | THREE.Line | THREE.Points;
type ColorMaterial = THREE.Material & { color: THREE.Color };
type MetalMaterial = THREE.Material & { metalness: number };

function hasColor(material: THREE.Material): material is ColorMaterial {
  return (material as Partial<ColorMaterial>).color instanceof THREE.Color;
}

function hasMetalness(material: THREE.Material): material is MetalMaterial {
  return typeof (material as Partial<MetalMaterial>).metalness === 'number';
}

function isDressable(object: THREE.Object3D): object is Dressable {
  return (object instanceof THREE.Mesh || object instanceof THREE.Line || object instanceof THREE.Points) && Boolean(object.material);
}

interface ToneCopy {
  copy: THREE.Material;
  tone: PlanTone | null;
  /** The plan colour (linear), for a paint or a tint. */
  plan: THREE.Color | null;
  /** The original's colour, metalness and opacity, as the copy eases back to them. */
  color: THREE.Color | null;
  metalness: number | null;
  opacity: number;
}

/** Whether a material needs a copy for this tone at all: a plan colour, unseen, or metal drawn flat. */
function needsCopy(material: THREE.Material, tone: PlanTone | null): boolean {
  if (tone?.kind === 'absent') return true;
  if (tone && hasColor(material)) return true;
  return hasMetalness(material) && material.metalness > FLAT_METALNESS;
}

function toneKey(tone: PlanTone | null): string {
  if (!tone) return 'flat';
  return tone.kind === 'absent' ? 'absent' : `${tone.kind}:${tone.color}`;
}

function makeCopy(original: THREE.Material, tone: PlanTone | null): ToneCopy {
  const copy = original.clone();
  copy.name = `${original.name || original.type}|plan-tone`;
  // Unseen first: a part that drew opaque fades in, so its copy blends (prepare() compiles the variant early).
  if (tone?.kind === 'absent') copy.transparent = true;
  return {
    copy,
    tone,
    plan: tone && tone.kind !== 'absent' ? new THREE.Color(tone.color) : null,
    color: hasColor(original) ? original.color.clone() : null,
    metalness: hasMetalness(original) ? original.metalness : null,
    opacity: original.opacity,
  };
}

/** The copy's look at this point of the handover. */
function applyState(entry: ToneCopy, state: PlanToneState): void {
  const k = Math.min(Math.max(state.rise, 0), 1);
  const { copy, tone } = entry;
  if (entry.color && hasColor(copy)) {
    if (entry.plan && tone) {
      // A tint comes up out of the paper's white as the sheet over it fades (the sheet's own fill is that tint).
      const shown = tone.kind === 'tint' ? copy.color.copy(PAPER).lerp(entry.plan, 1 - state.sheet) : copy.color.copy(entry.plan);
      shown.lerp(entry.color, k);
    } else {
      copy.color.copy(entry.color);
    }
  }
  if (entry.metalness !== null && hasMetalness(copy)) copy.metalness = entry.metalness * k;
  if (tone?.kind === 'absent') copy.opacity = entry.opacity * k;
}

export class PlanToneMorph {
  /** The material(s) each dressed part had, to put back. */
  private readonly dressed = new Map<Dressable, THREE.Material | THREE.Material[]>();
  /** One copy per original material and tone. */
  private readonly copies = new Map<THREE.Material, Map<string, ToneCopy>>();
  /** What each part resolved to (parts are replaced, not changed, when the drawing changes). */
  private readonly resolved = new WeakMap<THREE.Object3D, PlanToneResolution>();
  private readonly watched = new WeakSet<THREE.Material>();
  /** Every copy this morph made (a part wearing one is dressed). */
  private readonly own = new WeakSet<THREE.Material>();
  private dressedVersion: number | null = null;
  private appliedKey = '';

  constructor(private readonly resolve: (part: THREE.Object3D) => PlanToneResolution) {}

  /** Whether any part wears a copy now. */
  get isDressed(): boolean {
    return this.dressed.size > 0;
  }

  /**
   * Dress `roots` for this point of the handover, or undress them (null state, or the model fully risen). The parts
   * are walked again only when `contentVersion` changes; otherwise only the copies' values follow the state.
   */
  update(roots: readonly THREE.Object3D[], state: PlanToneState | null, contentVersion: number): void {
    if (!state || state.rise >= 1) {
      this.undress();
      return;
    }
    if (this.dressedVersion !== contentVersion) {
      this.dress(roots);
      this.dressedVersion = contentVersion;
      this.appliedKey = '';
    }
    const key = `${state.sheet}|${state.rise}`;
    if (key === this.appliedKey) return;
    this.appliedKey = key;
    for (const byTone of this.copies.values()) for (const entry of byTone.values()) applyState(entry, state);
  }

  /** Put every part's own material back (before a rebuild or restyle of the scene, and once the model has risen). */
  undress(): void {
    for (const [part, original] of this.dressed) {
      if (this.isOurs(part.material)) part.material = original;
    }
    this.dressed.clear();
    this.dressedVersion = null;
    this.appliedKey = '';
  }

  /**
   * Resolve every part's tone and make the copies `roots` will need ahead of the handover (so its first frame only
   * swaps materials), and hand the copies that draw differently from their originals (a part that fades in from
   * unseen) to `compile`, so their shaders are ready before the first tilt.
   */
  prepare(roots: readonly THREE.Object3D[], compile: (materials: THREE.Material[]) => void): void {
    const fresh: THREE.Material[] = [];
    this.walk(roots, (_part, material, tone) => {
      const before = this.copies.get(material)?.has(toneKey(tone)) ?? false;
      const entry = this.copyFor(material, tone);
      if (!before && entry.copy.transparent !== material.transparent) fresh.push(entry.copy);
    });
    if (fresh.length) compile(fresh);
  }

  dispose(): void {
    this.undress();
    for (const byTone of this.copies.values()) for (const entry of byTone.values()) entry.copy.dispose();
    this.copies.clear();
  }

  private dress(roots: readonly THREE.Object3D[]): void {
    // Parts dressed before but gone from the scene: drop them (their meshes were disposed with their materials).
    for (const part of [...this.dressed.keys()]) {
      if (!roots.some((root) => isDescendant(part, root))) this.dressed.delete(part);
    }
    this.walkParts(roots, (part) => {
      if (this.dressed.has(part) && this.isOurs(part.material)) return;
      // Someone gave it a material of its own since (a restyle): that one is now the one to put back.
      this.dressed.delete(part);
      const originals = Array.isArray(part.material) ? part.material : [part.material];
      const tone = this.toneOf(part);
      if (tone === 'leave' || !originals.some((material) => needsCopy(material, tone))) return;
      const copies = originals.map((material) => (needsCopy(material, tone) ? this.copyFor(material, tone).copy : material));
      this.dressed.set(part, part.material);
      part.material = Array.isArray(part.material) ? copies : copies[0]!;
    });
  }

  private walkParts(roots: readonly THREE.Object3D[], visit: (part: Dressable) => void): void {
    for (const root of roots) {
      root.traverse((node) => {
        if (isDressable(node)) visit(node);
      });
    }
  }

  private walk(roots: readonly THREE.Object3D[], visit: (part: Dressable, material: THREE.Material, tone: PlanTone | null) => void): void {
    this.walkParts(roots, (part) => {
      const tone = this.toneOf(part);
      if (tone === 'leave') return;
      const originals = this.dressed.get(part) ?? part.material;
      for (const material of Array.isArray(originals) ? originals : [originals]) {
        if (needsCopy(material, tone)) visit(part, material, tone);
      }
    });
  }

  private toneOf(part: THREE.Object3D): PlanToneResolution {
    let tone = this.resolved.get(part);
    if (tone === undefined) {
      tone = this.resolve(part);
      this.resolved.set(part, tone);
    }
    return tone;
  }

  private copyFor(original: THREE.Material, tone: PlanTone | null): ToneCopy {
    let byTone = this.copies.get(original);
    if (!byTone) {
      byTone = new Map();
      this.copies.set(original, byTone);
    }
    const key = toneKey(tone);
    let entry = byTone.get(key);
    if (!entry) {
      entry = makeCopy(original, tone);
      byTone.set(key, entry);
      this.own.add(entry.copy);
      this.watchOriginal(original);
    }
    return entry;
  }

  /** A disposed original takes its copies with it. */
  private watchOriginal(original: THREE.Material): void {
    if (this.watched.has(original)) return;
    this.watched.add(original);
    const onDispose = () => {
      original.removeEventListener('dispose', onDispose);
      this.watched.delete(original);
      const byTone = this.copies.get(original);
      if (!byTone) return;
      for (const entry of byTone.values()) entry.copy.dispose();
      this.copies.delete(original);
    };
    original.addEventListener('dispose', onDispose);
  }

  private isOurs(material: THREE.Material | THREE.Material[]): boolean {
    if (!Array.isArray(material)) return this.own.has(material);
    return material.some((item) => this.own.has(item));
  }
}

function isDescendant(object: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let node: THREE.Object3D | null = object; node; node = node.parent) if (node === root) return true;
  return false;
}
