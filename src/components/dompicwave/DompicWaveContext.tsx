import React, { createContext, useContext } from 'react';
import {
  DEFAULT_DOMPIC_THEME,
  DompicWaveParams,
  DompicWaveTheme,
} from '../../types/dompicWave';

export interface DompicWaveUiContextValue {
  trackId: string | null;
  params: DompicWaveParams | null;
  bpm: number;
  theme: DompicWaveTheme;
  onUpdateModAmount?: (modId: string, amount: number) => void;
  onRemoveMod?: (modId: string) => void;
}

const DompicWaveUiContext = createContext<DompicWaveUiContextValue>({
  trackId: null,
  params: null,
  bpm: 120,
  theme: DEFAULT_DOMPIC_THEME,
});

export const DompicWaveUiProvider: React.FC<{
  value: DompicWaveUiContextValue;
  children: React.ReactNode;
}> = ({ value, children }) => (
  <DompicWaveUiContext.Provider value={value}>{children}</DompicWaveUiContext.Provider>
);

export function useDompicWaveUi(): DompicWaveUiContextValue {
  return useContext(DompicWaveUiContext);
}
