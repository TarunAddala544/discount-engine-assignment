import { defineConfig, loadEnv } from 'vite'
import react from '@vitejs/plugin-react'
import { createHandler } from './api/parse-rule.js'

export default defineConfig(({ mode }) => {
  // Keep the API key in the Vite server process, outside the browser bundle.
  function mountApi(server) {
    const env = loadEnv(mode, process.cwd(), 'GEMINI_API_KEY')
    server.middlewares.use('/api/parse-rule', createHandler(env.GEMINI_API_KEY?.trim()))
  }

  return {
    // Prevent Vite from reloading the page on the first lazy PDF import.
    optimizeDeps: { include: ['pdfjs-dist/build/pdf.mjs'] },
    plugins: [
      react(),
      { name: 'rule-api', configureServer: mountApi, configurePreviewServer: mountApi },
    ],
  }
})
