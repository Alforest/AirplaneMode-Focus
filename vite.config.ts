import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [
    react(),
    {
      name: 'focusflight-google-tag-manager',
      apply: 'build',
      transformIndexHtml(html, { path }) {
        // The standalone legal pages stay free of analytics scripts.
        if (path === '/privacy/index.html' || path === '/terms/index.html') return html
        return [
          {
            tag: 'script',
            attrs: { async: true, src: 'https://www.googletagmanager.com/gtm.js?id=GTM-54DXSD34' },
            injectTo: 'head-prepend',
          },
          {
            tag: 'script',
            children: `window.dataLayer = window.dataLayer || [];
function gtag(){dataLayer.push(arguments);}
gtag('js', new Date());`,
            injectTo: 'head-prepend',
          },
        ]
      },
    },
  ],
  // Relative base works at BOTH alforest.github.io/AirplaneMode-Focus/ and
  // focusflight.io — the site keeps working while DNS/custom-domain is set up
  base: './',
  optimizeDeps: {
    include: ['framer-motion'],
  },
  build: {
    target: 'es2020',
    rollupOptions: {
      input: ['index.html', 'blog/keeping-focusflight-online/index.html', 'privacy/index.html', 'terms/index.html', 'flightmap/index.html', 'study-with-airplane-mode/index.html', 'plan-a-focus-session/index.html'],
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
})
