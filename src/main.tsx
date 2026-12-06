import {createRoot} from 'react-dom/client';
import {initAndroidNativeBridge} from './utils/androidBridge';
import {ErrorBoundary} from './components/ErrorBoundary';
import App from './App.tsx';
import './index.css';

initAndroidNativeBridge();

createRoot(document.getElementById('root')!).render(
  <ErrorBoundary>
    <App />
  </ErrorBoundary>
);
