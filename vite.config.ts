import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), ['HOST', 'PORT']);
  return {
    plugins: [react()],
    server: {
      host: env.HOST || '127.0.0.1',
      port: 5173,
      strictPort: true,
      proxy: { '/api': `http://127.0.0.1:${env.PORT || '4000'}` },
    },
    build: { outDir: 'dist/client' },
  };
});
