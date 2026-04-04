import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'

const allowedPreviewHosts = process.env.RAILWAY_PUBLIC_DOMAIN
  ? [process.env.RAILWAY_PUBLIC_DOMAIN, '.up.railway.app']
  : ['.up.railway.app']

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  preview: {
    allowedHosts: allowedPreviewHosts,
  },
})
