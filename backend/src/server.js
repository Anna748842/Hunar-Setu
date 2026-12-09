import { getConfig } from './config.js';
import { createApp } from './app.js';

const config = getConfig();
const app = createApp({ config });

app.listen(config.port, '0.0.0.0', () => {
  const modeLabel = !config.isConfigured
    ? 'unconfigured'
    : config.isTestMode
    ? 'Razorpay TEST mode'
    : 'Razorpay LIVE mode';
  console.log(
    `[Hunar-Setu Payment Backend] Listening on port ${config.port} (${modeLabel}, configured=${config.isConfigured})`
  );
});
