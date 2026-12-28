import { defineConfig } from "vite";

// Relative base so the build works under github.io/<repo>/ whatever the repo is called.
export default defineConfig({ base: "./" });
