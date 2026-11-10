/**
 * Slabs, roofs and ceilings in the store: one undo per change (walls and room
 * heights that follow included), kept in saved drawings, selectable and
 * deletable like any element.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { defaultCeiling, defaultRoof, defaultSlab } from '../building/buildingCatalog';
import type { BuildingPart } from '../types';

import { useDrawingStore } from './index';

const state = () => useDrawingStore.getState();
const slab: BuildingPart = { ...defaultSlab('roof'), id: 'slab', name: 'Concrete slab', source: { kind: 'building' } };
const roof: BuildingPart = { ...defaultRoof('metal-sheet', 'gable'), id: 'roof', name: 'Metal sheet roof', source: { kind: 'drawn', points: [{ x: 0, y: 0 }, { x: 5000, y: 0 }, { x: 5000, y: 4000 }, { x: 0, y: 4000 }] } };
const ceiling: BuildingPart = { ...defaultCeiling('tile-600'), id: 'ceiling', name: 'Ceiling', source: { kind: 'rooms', rooms: 'all' } };

describe('building parts in the store', () => {
  beforeEach(() => {
    state().loadData({ version: '1.0' });
    state().clearHistory();
  });
  afterEach(() => {
    state().loadData({ version: '1.0' });
  });

  it('a command is one undo step; redo brings it back', () => {
    state().commitBuildingCommand('Apply scenario', { add: [slab, ceiling] });
    expect(state().buildingParts.map((part) => part.id)).toEqual(['slab', 'ceiling']);
    state().commitBuildingCommand('Change the slab', { updates: [{ id: 'slab', updates: { thicknessMm: 200 } }] });
    expect(state().buildingParts[0]).toMatchObject({ thicknessMm: 200 });
    state().undo();
    expect(state().buildingParts[0]).toMatchObject({ thicknessMm: 150 });
    state().undo();
    expect(state().buildingParts).toEqual([]);
    state().redo();
    expect(state().buildingParts.map((part) => part.id)).toEqual(['slab', 'ceiling']);
  });

  it('a ceiling change and the units that go with it are one undo step', () => {
    state().commitBuildingCommand('Add', { add: [ceiling] });
    state().commitHvacElementCommand('Place', { add: [{ id: 'c1', type: 'ceiling-cassette-ac', label: 'C1', position: { x: 0, y: 0 }, rotation: 0, elevation: 2700, width: 840, depth: 840, height: 250, properties: {} } as never] });
    state().commitBuildingCommand('Raise the ceiling', {
      updates: [{ id: 'ceiling', updates: { levelMm: 2750 } }],
      hvac: { updates: [{ id: 'c1', updates: { elevation: 2750 } }] },
    });
    expect(state().buildingParts[0]).toMatchObject({ levelMm: 2750 });
    expect(state().hvacElements.find((element) => element.id === 'c1')?.elevation).toBe(2750);
    state().undo();
    expect(state().buildingParts[0]).toMatchObject({ levelMm: 2700 });
    expect(state().hvacElements.find((element) => element.id === 'c1')?.elevation).toBe(2700);
  });

  it('the ceiling (or room) picked stays picked when the units on it move with it', () => {
    state().commitBuildingCommand('Add', { add: [ceiling] });
    state().commitHvacElementCommand('Place', { add: [{ id: 'c1', type: 'ceiling-cassette-ac', label: 'C1', position: { x: 0, y: 0 }, rotation: 0, elevation: 2700, width: 840, depth: 840, height: 250, properties: {} } as never] });
    state().setSelectedIds(['ceiling', 'room-1', 'c1']);
    state().commitBuildingCommand('Raise the ceiling', {
      updates: [{ id: 'ceiling', updates: { levelMm: 2750 } }],
      hvac: { updates: [{ id: 'c1', updates: { elevation: 2750 } }] },
    });
    expect(state().selectedElementIds).toEqual(['ceiling', 'room-1', 'c1']);
    // An HVAC element the step removes is no longer picked.
    state().commitBuildingCommand('Lower the ceiling', { updates: [{ id: 'ceiling', updates: { levelMm: 2700 } }], hvac: { removeIds: ['c1'] } });
    expect(state().selectedElementIds).toEqual(['ceiling', 'room-1']);
  });

  it('bad values are clamped; a change keeps the part\'s kind and id', () => {
    state().commitBuildingCommand('Add', { add: [roof] });
    state().commitBuildingCommand('Change', { updates: [{ id: 'roof', updates: { pitchDeg: 400, id: 'other', kind: 'slab' } as never }] });
    expect(state().buildingParts[0]).toMatchObject({ id: 'roof', kind: 'roof', pitchDeg: 75 });
  });

  it('saved with the drawing and read back', () => {
    state().commitBuildingCommand('Add', { add: [slab, roof, ceiling] });
    state().setBuildingSettings({ scenarioId: 'slab-tiles' });
    const json = state().exportToJSON();
    state().loadData({ version: '1.0' });
    expect(state().buildingParts).toEqual([]);
    state().importFromJSON(json);
    expect(state().buildingParts.map((part) => part.id)).toEqual(['slab', 'roof', 'ceiling']);
    expect(state().buildingSettings.scenarioId).toBe('slab-tiles');
  });

  it('selected parts are deleted with Delete; undo brings them back', () => {
    state().commitBuildingCommand('Add', { add: [slab, roof] });
    state().setSelectedIds(['roof']);
    state().deleteSelectedElements();
    expect(state().buildingParts.map((part) => part.id)).toEqual(['slab']);
    state().undo();
    expect(state().buildingParts.map((part) => part.id)).toEqual(['slab', 'roof']);
  });

  it('room ceiling heights follow in the same step', () => {
    useDrawingStore.setState({
      rooms: [{ id: 'r1', name: 'Office', vertices: [{ x: 0, y: 0 }, { x: 3000, y: 0 }, { x: 3000, y: 3000 }, { x: 0, y: 3000 }], properties3D: { ceilingHeight: 2400 } } as never],
    });
    state().clearHistory();
    state().commitBuildingCommand('Ceiling', { add: [ceiling], roomUpdates: [{ id: 'r1', ceilingHeight: 2700 }] });
    expect(state().rooms[0]!.properties3D.ceilingHeight).toBe(2700);
    state().undo();
    expect(state().rooms[0]!.properties3D.ceilingHeight).toBe(2400);
    expect(state().buildingParts).toEqual([]);
  });
});
