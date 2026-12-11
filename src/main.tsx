import { createRoot } from 'react-dom/client';
import { installApiTokenFetch } from './utils/apiTokenFetch';
import { initAndroidNativeBridge } from './utils/androidBridge';
import { ErrorBoundary } from './components/ErrorBoundary';
import App from './App.tsx';
import './index.css';

initAndroidNativeBridge();
installApiTokenFetch();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
