import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import SupportDevelopers from './SupportDevelopers';
import './support.css';

ReactDOM.createRoot(document.getElementById('support-root')!).render(
  <React.StrictMode>
    <SupportDevelopers />
  </React.StrictMode>,
);
