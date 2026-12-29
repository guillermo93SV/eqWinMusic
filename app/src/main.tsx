import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { App } from './App';
import { StudioErrorBoundary } from './components/StudioErrorBoundary';
import './styles/theme.css';
import './styles/components.css';
import './styles/rack.css';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <StudioErrorBoundary>
      <App />
    </StudioErrorBoundary>
  </StrictMode>,
);
