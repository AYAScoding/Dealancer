// Verify a fresh production build in installed Chrome; normal tests keep Edge/Vite.
import config from "./playwright.config.js";

const port = new URL(config.use.baseURL).port;

export default {
  ...config,
  use: {
    ...config.use,
    channel: "chrome",
  },
  webServer: {
    ...config.webServer,
    command: `npm run build && npm run preview -- --host 127.0.0.1 --port ${port} --strictPort`,
    reuseExistingServer: false,
  },
};
