import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'

export default defineConfig({
  plugins: [react()],
  test: {
    environment: 'jsdom',
    setupFiles: './src/test/setup.ts',
    globals: true,
    pool: 'threads',
    // Slow machines and busy CI runners need room: the suite is large and runs in parallel.
    testTimeout: 30000,
    hookTimeout: 30000,
  },
})
