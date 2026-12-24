import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import { App } from './App';
import { AuthProvider } from './auth/AuthContext';
import { startDepartments } from './live/department';
import { startPageCode } from './live/pages';
import { installLoadTimer } from './lib/load-timer';
import './index.css';

installLoadTimer();
// These do not have to wait for the sign-in check.
startPageCode(window.location.pathname);
if (/^\/admin(\/|$)/.test(window.location.pathname)) startDepartments();

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <BrowserRouter>
      <AuthProvider>
        <App />
      </AuthProvider>
    </BrowserRouter>
  </StrictMode>,
);
