import path from 'node:path'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { defineConfig } from 'vite'

const api = new URL(process.env.GLITCH_API_URL ?? 'http://127.0.0.1:8080')
const loopback = ['localhost', '127.0.0.1', '[::1]']

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: { '@': path.resolve(import.meta.dirname, './src') },
  },
  server: {
    proxy: {
      '/api': {
        target: api.href,
        changeOrigin: true,
        configure(proxy) {
          if (api.protocol !== 'http:' || !loopback.includes(api.hostname)) return
          proxy.on('proxyReq', (upstream, request) => {
            const { host, origin } = request.headers
            const { localPort, remoteAddress } = request.socket
            if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(remoteAddress ?? '')) return
            if (!loopback.some(name => host === `${name}:${localPort}`)) return
            if (origin === `http://${host}`) upstream.setHeader('origin', api.origin)
          })
        },
      },
    },
  },
})
