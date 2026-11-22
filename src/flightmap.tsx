import React from 'react';
import { createRoot } from 'react-dom/client';
import LiveFlightMap from './components/live/LiveFlightMap';
import './index.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode><LiveFlightMap /></React.StrictMode>
);
