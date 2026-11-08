import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  base: './',
  plugins: [react()],
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Coverage runs (c8 sets NODE_V8_COVERAGE) map the bundle back to src/,
    // which needs it unminified.
    sourcemap: !!process.env.NODE_V8_COVERAGE,
    minify: !process.env.NODE_V8_COVERAGE,
    rolldownOptions: {
      output: {
        // React in a chunk of its own, so the size warning tracks the app's code.
        codeSplitting: {
          groups: [{ name: 'react', test: /[\\/]node_modules[\\/](react|react-dom|scheduler)[\\/]/ }],
        },
      },
    },
  },
});
