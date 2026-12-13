import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// https://vite.dev/config/
export default defineConfig({
  plugins: [react()],
  build: {
    rollupOptions: {
      output: {
        // Perf/cache: react e supabase mudam raramente; em chunks próprios
        // (com Cache-Control immutable de 1 ano no vercel.json), um deploy
        // só do app não obriga o celular a baixar o vendor de novo.
        // livekit/peerjs/lottie já ficam fora do inicial via lazy import.
        manualChunks(id) {
          if (id.includes('node_modules/react') || id.includes('node_modules/scheduler')) {
            return 'vendor-react'
          }
          if (id.includes('node_modules/@supabase')) {
            return 'vendor-supabase'
          }
          return undefined
        },
      },
    },
  },
})
