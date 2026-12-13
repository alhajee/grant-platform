import vinext from "vinext";
import { defineConfig } from "vite";
import { readExecutionProfile } from "./scripts/execution-profile.mjs";

const managedLinux = readExecutionProfile() === "managed-linux";

// UBEC296 (client, December 2026: some users only have old computers or phones): build for the oldest browsers that can
// still run the app. Chrome and Edge 109 are the last versions on Windows 7 and 8, Firefox 115 is the ESR those systems
// keep, and Safari 15.4 (iOS 15.4) is the first with the cascade layers Tailwind v4's CSS needs. JS syntax and CSS (oklch
// colours, nesting) are lowered for them; anything older sees the "update your browser" notice (components/old-browser.tsx).
const legacyTargets = ["chrome109", "edge109", "firefox115", "safari15.4"];

const localBindingConfig = {
  main: "vinext/server/fetch-handler",
  compatibility_flags: ["nodejs_compat"],
};

export default defineConfig(async ({ command }) => {
  // Use Miniflare's local Request.cf placeholder unless fetching is requested.
  process.env.CLOUDFLARE_CF_FETCH_ENABLED ??= "false";
  process.env.WRANGLER_SEND_METRICS ??= "false";

  // Keep Wrangler and Miniflare state project-local. These are non-secret tool
  // settings; application environment belongs in ignored `.env*` files.
  process.env.WRANGLER_WRITE_LOGS ??= "false";
  process.env.WRANGLER_LOG_PATH ??= ".wrangler/logs";
  process.env.WRANGLER_REGISTRY_PATH ??= ".wrangler/dev-registry";
  process.env.MINIFLARE_REGISTRY_PATH ??= ".wrangler/registry";

  // Wrangler snapshots its log path while the Cloudflare plugin is imported.
  const { cloudflare } = await import("@cloudflare/vite-plugin");

  return {
    build: { target: legacyTargets, cssTarget: legacyTargets },
    server: {
      ...(managedLinux ? { host: "0.0.0.0", allowedHosts: ["terminal.local"] } : {}),
    },
    plugins: [
      vinext(),
      // Local dev only. Production is the Node standalone server (Dockerfile); since vinext 1.4 the Cloudflare plugin
      // in a build makes a Workers bundle instead, which Node cannot start.
      ...(command === "serve" ? [cloudflare({
        viteEnvironment: { name: "rsc", childEnvironments: ["ssr"] },
        inspectorPort: false,
        config: localBindingConfig,
      })] : []),
    ],
  };
});
