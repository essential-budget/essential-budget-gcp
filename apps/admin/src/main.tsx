import { createRoot } from 'react-dom/client';
import App from './core/features/app/App';
import { setupIonicReact } from '@ionic/react';
import { ModuleRegistry, AllCommunityModule } from 'ag-grid-community';
import './main.scss';

const container = document.getElementById('root');
const root = createRoot(container!);

// Register AG-Grid modules
ModuleRegistry.registerModules([AllCommunityModule]);

// Ensure consistent CSS across all platforms
setupIonicReact({
  mode: 'md',
});

root.render(<App />);