import { create } from 'zustand';

/** Which screen fills the center stage. Chat stays mounted-by-default; Models and Settings replace it. */
export type MainView = 'chat' | 'models' | 'settings';
export type SettingsSection = 'general' | 'models' | 'cloud' | 'appearance' | 'agent' | 'interface' | 'profiles' | 'voice' | 'about';

interface ViewState {
  view: MainView;
  section: SettingsSection;
  setView: (view: MainView, section?: SettingsSection) => void;
  /** Esc / back: return to the conversation. */
  closeView: () => void;
}

export const useMainView = create<ViewState>(set => ({
  view: 'chat',
  section: 'general',
  setView: (view, section) => set(s => ({ view, section: section ?? s.section })),
  closeView: () => set({ view: 'chat' }),
}));
