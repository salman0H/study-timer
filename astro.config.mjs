import { defineConfig } from 'astro/config';

// Deployed to GitHub Pages at https://salman0h.github.io/study-timer/
export default defineConfig({
  site: 'https://salman0h.github.io',
  base: '/study-timer',
  trailingSlash: 'ignore',
  vite: {
    plugins: [
      {
        name: 'strip-console-on-build',
        apply: 'build',
        config: () => ({
          esbuild: {
            drop: ['console', 'debugger'],
          },
        }),
      },
    ],
  },
});
