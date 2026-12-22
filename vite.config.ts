import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { aviationPreview } from './scripts/aviationPreview'
import { stripeBillingState } from './scripts/stripeBillingState'
import { stripePreview } from './scripts/stripePreview'

export default defineConfig(({ command, mode }) => ({
  define: {
    'import.meta.env.VITE_PREMIUM_HOSTED': JSON.stringify(loadEnv(mode, '.', 'VITE_').VITE_PREMIUM_HOSTED === 'true' ? 'true' : 'false'),
  },
  plugins: command === 'serve' ? (() => {
    const env = loadEnv(mode, '.', '');
    const billing = stripeBillingState(env);
    return [react(), aviationPreview(env, billing.hasPremium), stripePreview(env, billing)];
  })() : [react()],
  // Relative base works at BOTH alforest.github.io/AirplaneMode-Focus/ and
  // focusflight.io — the site keeps working while DNS/custom-domain is set up
  base: './',
  optimizeDeps: {
    include: ['framer-motion'],
  },
  build: {
    target: 'es2020',
    rollupOptions: {
      input: ['index.html', 'privacy/index.html', 'terms/index.html', 'flightmap/index.html', 'study-with-airplane-mode/index.html', 'plan-a-focus-session/index.html'],
      output: {
        manualChunks(id) {
          if (id.includes('/src/data/')) return 'flight-data';
          // mapbox-gl is deliberately NOT a manual chunk: manual chunks get
          // <link rel="modulepreload"> in index.html, defeating the lazy
          // import of MapView/FlightGlobe. Rollup splits it naturally.
          if (id.includes('node_modules/framer-motion')) return 'framer';
          if (id.includes('node_modules/zustand')) return 'zustand';
          if (id.includes('node_modules/react')) return 'react-vendor';
        },
      },
    },
  },
}))
