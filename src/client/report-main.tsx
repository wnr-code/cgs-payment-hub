import React from 'react';
import ReactDOM from 'react-dom/client';
import '@fontsource-variable/plus-jakarta-sans';
import '@fontsource-variable/jetbrains-mono';
import BugReport from './BugReport';
import './report.css';

ReactDOM.createRoot(document.getElementById('report-root')!).render(
  <React.StrictMode>
    <BugReport />
  </React.StrictMode>,
);
