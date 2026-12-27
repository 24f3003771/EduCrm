import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
export default defineConfig({ plugins: [react()], build: { target: 'es2023', modulePreload: { polyfill: false }, assetsInlineLimit: 0, rollupOptions: { input: { index: 'web/index.html', public: 'web/public.html' } } } })
