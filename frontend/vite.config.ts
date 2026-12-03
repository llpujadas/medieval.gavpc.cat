import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

// En desenvolupament, /api es redirigeix al backend (uvicorn)
const API = process.env.VITE_API_TARGET || 'http://localhost:8010'

export default defineConfig({
  plugins: [react()],
  server: {
    port: 5173,
    host: true,
    proxy: {
      '/api': { target: API, changeOrigin: true, ws: true },
    },
  },
})
