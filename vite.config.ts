import { defineConfig, type Plugin } from "vite";
import solid from "vite-plugin-solid";
import tailwindcss from "@tailwindcss/vite";

// @ts-expect-error process is a nodejs global
const host = process.env.TAURI_DEV_HOST;

// Hot reloading a store makes a second one next to the one that's in use, and parts of the app
// then show different songs. So a change to anything but a component reloads the whole page
const reloadForStores: Plugin = {
  name: "reload-for-stores",
  hotUpdate({ file }) {
    if (!/\/src\/.*\.ts$/.test(file)) return;
    this.environment.hot.send({ type: "full-reload" });
    return [];
  },
};

// https://vitejs.dev/config/
export default defineConfig(async () => ({
  plugins: [solid(),
    tailwindcss(),
    reloadForStores,
  ],

  // the popout player is a page of its own, see src/popout.tsx
  build: {
    rollupOptions: { input: ["index.html", "popout.html"] },
  },

  // Vite options tailored for Tauri development and only applied in `tauri dev` or `tauri build`
  //
  // 1. prevent vite from obscuring rust errors
  clearScreen: false,
  // 2. tauri expects a fixed port, fail if that port is not available
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host
      ? {
          protocol: "ws",
          host,
          port: 1421,
        }
      : undefined,
    watch: {
      // 3. tell vite to ignore watching `src-tauri`
      ignored: ["**/src-tauri/**"],
    },
  },
}));
