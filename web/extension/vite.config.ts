import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The extension carries the KeePort release version, taken from package.json.
const { version } = JSON.parse(readFileSync(new URL('./package.json', import.meta.url), 'utf8')) as { version: string }

/**
 * Resolves a path inside the extension folder.
 * @param path - The path relative to this file.
 */
const here = (path: string) => fileURLToPath(new URL(path, import.meta.url))

// Popup, options page, offscreen document (Chromium) and the background script, built into one folder; the manifests
// for Chromium and Firefox are written afterwards by scripts/package.mjs.
export default defineConfig({
  base: './',
  plugins: [react(), tailwindcss()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  resolve: {
    alias: { '@': here('./src'), '@shared': here('../shared') },
    dedupe: ['react', 'react-dom', 'lucide-react']
  },
  build: {
    outDir: 'dist/build',
    emptyOutDir: true,
    // Extension pages may not load code from anywhere but the package; no source maps with vault data in them.
    sourcemap: false,
    modulePreload: false,
    rollupOptions: {
      input: {
        popup: here('./popup.html'),
        options: here('./options.html'),
        offscreen: here('./offscreen.html'),
        background: here('./src/background.ts')
      },
      output: {
        entryFileNames: (chunk) => (chunk.name === 'background' ? 'background.js' : 'assets/[name]-[hash].js')
      }
    }
  }
})
