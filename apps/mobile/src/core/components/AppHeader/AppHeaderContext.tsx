import React, {
  createContext,
  useContext,
  useState,
  useCallback,
  ReactNode,
} from 'react';

export interface AppHeaderConfig {
  onSearch?: (query: string) => void;
  searchQuery?: string;
  filteredCount?: number;
  additionalToolbar?: ReactNode;
  /** Feature name to show as main title (e.g., 'Budgets', 'Themes', 'Icon Sets') */
  featureName?: string;
  /** Context name to show below title (e.g., budget name, icon set name, theme name) */
  contextName?: string;
  /** Action button to render next to the context name (e.g., edit button) */
  contextActionButton?: ReactNode;
  /** Extra buttons to render in the header toolbar */
  extraButtons?: ReactNode;
}

interface AppHeaderContextType {
  config: AppHeaderConfig;
  setConfig: (config: AppHeaderConfig) => void;
}

const AppHeaderContext = createContext<AppHeaderContextType | undefined>(
  undefined,
);

export const AppHeaderProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [config, setConfigState] = useState<AppHeaderConfig>({});

  const setConfig = useCallback((newConfig: AppHeaderConfig) => {
    setConfigState(newConfig);
  }, []);

  return (
    <AppHeaderContext.Provider value={{ config, setConfig }}>
      {children}
    </AppHeaderContext.Provider>
  );
};

export const useAppHeaderConfig = () => {
  const context = useContext(AppHeaderContext);
  if (!context) {
    throw new Error('useAppHeaderConfig must be used within AppHeaderProvider');
  }
  return context;
};
