import React from 'react';
import ReactDOM from 'react-dom/client';
import Checkout from './Checkout';
import './styles.css';

ReactDOM.createRoot(document.getElementById('checkout-root')!).render(
  <React.StrictMode>
    <Checkout />
  </React.StrictMode>,
);
