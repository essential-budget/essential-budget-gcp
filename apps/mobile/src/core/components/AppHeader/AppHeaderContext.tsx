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

/**
 * Split contexts (R-M2): pages WRITE header config on every search/filter
 * commit, but only header components READ it. With a single combined
 * context, every setConfig re-rendered all page consumers too, and in the
 * budget tracker the layout consumed config as the PARENT of the route
 * Switch, so each commit re-rendered the entire active page subtree
 * (ag-grid included). Pages subscribe to the setter context only (stable
 * identity, never re-renders them); header components subscribe to the
 * value context.
 */
const AppHeaderConfigValueContext = createContext<AppHeaderConfig | undefined>(
  undefined,
);
const AppHeaderSetConfigContext = createContext<
  ((config: AppHeaderConfig) => void) | undefined
>(undefined);

export const AppHeaderProvider: React.FC<{ children: ReactNode }> = ({
  children,
}) => {
  const [config, setConfigState] = useState<AppHeaderConfig>({});

  const setConfig = useCallback((newConfig: AppHeaderConfig) => {
    setConfigState(newConfig);
  }, []);

  return (
    <AppHeaderSetConfigContext.Provider value={setConfig}>
      <AppHeaderConfigValueContext.Provider value={config}>
        {children}
      </AppHeaderConfigValueContext.Provider>
    </AppHeaderSetConfigContext.Provider>
  );
};

/** For pages that publish header config; never re-renders on config reads. */
export const useSetAppHeaderConfig = () => {
  const setConfig = useContext(AppHeaderSetConfigContext);
  if (!setConfig) {
    throw new Error(
      'useSetAppHeaderConfig must be used within AppHeaderProvider',
    );
  }
  return setConfig;
};

/** For header components that render the config. */
export const useAppHeaderConfigValue = () => {
  const config = useContext(AppHeaderConfigValueContext);
  if (config === undefined) {
    throw new Error(
      'useAppHeaderConfigValue must be used within AppHeaderProvider',
    );
  }
  return config;
};

/**
 * Combined accessor, kept for header-side consumers that need both. Page
 * components should use useSetAppHeaderConfig instead: this hook subscribes
 * to config changes.
 */
export const useAppHeaderConfig = () => {
  const config = useAppHeaderConfigValue();
  const setConfig = useSetAppHeaderConfig();
  return { config, setConfig };
};
