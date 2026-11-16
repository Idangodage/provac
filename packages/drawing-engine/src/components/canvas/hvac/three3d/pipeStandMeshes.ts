/**
 * The 3D of the pipe stands and portals (stands/pipeStandLayout.ts): every stand and portal of the scene's runs over
 * roofs and the ground, part by part (stands/pipeStandDetails.ts), merged per material into a few meshes. Rebuilt with
 * the scene: derived from the runs, they follow every edit.
 */
import * as THREE from 'three';

import type { HvacElement } from '../../../../types';
import { pipePortalPrimitives, pipeStandPrimitives } from '../stands/pipeStandDetails';
import { layoutPipeStands } from '../stands/pipeStandLayout';

import { buildSupportDetailMeshes } from './supportDetailMeshes';

/** The scene's stands and portals as one group (null: none). */
export function buildPipeStandGroup(elements: readonly HvacElement[]): THREE.Group | null {
  const layout = layoutPipeStands(elements);
  if (!layout.stands.length && !layout.portals.length) return null;
  const primitives = [...layout.stands.flatMap(pipeStandPrimitives), ...layout.portals.flatMap(pipePortalPrimitives)];
  const group = new THREE.Group();
  for (const mesh of buildSupportDetailMeshes(primitives, 'pipe-stands')) group.add(mesh);
  group.userData.pipeStands = layout.stands.length;
  group.userData.pipePortals = layout.portals.length;
  return group;
}
