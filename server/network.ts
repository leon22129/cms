import { networkInterfaces } from 'node:os';

export function localNetworkAddresses() {
  return [
    ...new Set(
      Object.values(networkInterfaces()).flatMap((entries) =>
        (entries || [])
          .filter(
            (entry) =>
              entry.family === 'IPv4' &&
              !entry.internal &&
              /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(entry.address),
          )
          .map((entry) => entry.address),
      ),
    ),
  ];
}

/** Network access is opt-in via HOST. Production keeps its explicit HTTPS origin. */
export function trustedOrigins(
  production: boolean,
  config: Partial<Pick<NodeJS.ProcessEnv, 'APP_ORIGIN' | 'HOST' | 'PORT'>> = process.env,
  addresses = localNetworkAddresses(),
) {
  const origins = new Set([config.APP_ORIGIN || 'http://127.0.0.1:5173']);
  if (production) return origins;
  const ports = [...new Set([config.PORT || '4000', '4000', '4001', '5173', '5174', '5175'])];
  for (const hostname of ['127.0.0.1', 'localhost']) {
    for (const port of ports) origins.add(`http://${hostname}:${port}`);
  }
  const host = config.HOST || '127.0.0.1';
  for (const address of addresses) {
    if (host === '0.0.0.0' || host === '::' || host === address) {
      for (const port of ports) origins.add(`http://${address}:${port}`);
    }
  }
  return origins;
}
