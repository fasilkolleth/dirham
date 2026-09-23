import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'
import path from 'path'

export default defineConfig({
  base: '/',
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.js',
      registerType: 'prompt',
      includeAssets: ['favicon.ico', 'icons/*.png'],
      manifest: false,
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,woff2}'],
      },
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      // Shared SMS parsers — physically live in functions/ (Cloud Functions
      // deploy only packages that folder), but this app is the other reader,
      // so it imports the exact same file rather than a duplicate copy.
      '@sms': path.resolve(__dirname, './functions'),
    },
  },
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id) => {
          if (id.includes('firebase/messaging')) return 'firebase-messaging'
          if (id.includes('node_modules/firebase')) return 'firebase'
          if (id.includes('node_modules/@tanstack')) return 'query'
          if (id.includes('node_modules/@radix-ui')) return 'radix'
          if (id.includes('node_modules/react') || id.includes('node_modules/react-dom') || id.includes('node_modules/react-router')) return 'vendor'
        },
      },
    },
    chunkSizeWarningLimit: 600,
  },
})
