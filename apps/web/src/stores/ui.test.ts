import { describe, expect, it } from 'vitest';
import { useUiStore } from './ui';

describe('useUiStore', () => {
  it('stores UI-only navigation, floor, and view state', () => {
    const initial = useUiStore.getState();
    expect(initial.navCollapsed).toBe(false);
    expect(initial.activeView).toBe('floor_map');

    initial.toggleNavCollapsed();
    initial.setActiveFloorId('floor-2');
    initial.setActiveView('tape_chart');

    const updated = useUiStore.getState();
    expect(updated.navCollapsed).toBe(true);
    expect(updated.activeFloorId).toBe('floor-2');
    expect(updated.activeView).toBe('tape_chart');

    updated.setActiveView('arrivals');
    expect(useUiStore.getState().activeView).toBe('arrivals');
  });
});
