import { createRoot } from 'react-dom/client';
import App from './core/features/app/App';
import { setupIonicReact } from '@ionic/react';
import { ModuleRegistry, AllCommunityModule } from 'ag-grid-community';
import './main.scss';

const container = document.getElementById('root');
const root = createRoot(container!);

// TODO: Register only the modules that are needed to reduce the bundle size
ModuleRegistry.registerModules([AllCommunityModule]);

// Ensure the same CSS on iPhone, Android and Desktop
setupIonicReact({
  mode: 'md',
});

root.render(
  // <React.StrictMode>
  <App />,
  // </React.StrictMode>,
);
