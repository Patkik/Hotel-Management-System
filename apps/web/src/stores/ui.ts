import { create } from 'zustand';

export type FrontDeskView = 'floor_map' | 'room_grid' | 'tape_chart' | 'arrivals';

interface UiState {
  navCollapsed: boolean;
  activeFloorId: string | null;
  activeView: FrontDeskView;
  setNavCollapsed: (collapsed: boolean) => void;
  toggleNavCollapsed: () => void;
  setActiveFloorId: (floorId: string | null) => void;
  setActiveView: (view: FrontDeskView) => void;
}

export const useUiStore = create<UiState>()((set) => ({
  navCollapsed: false,
  activeFloorId: null,
  activeView: 'floor_map',
  setNavCollapsed: (collapsed) => set({ navCollapsed: collapsed }),
  toggleNavCollapsed: () => set((state) => ({ navCollapsed: !state.navCollapsed })),
  setActiveFloorId: (floorId) => set({ activeFloorId: floorId }),
  setActiveView: (view) => set({ activeView: view }),
}));
