import { vitePreprocess } from '@sveltejs/vite-plugin-svelte';

// Конфиг для инструментов Svelte (vite-plugin-svelte, svelte-check).
// Vite берёт root из vite.config.ts, поэтому файл лежит в web/.
export default {
  preprocess: vitePreprocess(),
};
