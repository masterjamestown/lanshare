import http from 'node:http';
import type { AddressInfo } from 'node:net';
import { createContext, type Context } from './context.js';
import { createApp } from './app.js';
import type { AppConfig } from './config.js';

export interface RunningServer {
  ctx: Context;
  server: http.Server;
  port: number;
  stop(): Promise<void>;
}

export async function startServer(config: AppConfig): Promise<RunningServer> {
  const ctx = createContext(config);
  const app = createApp(ctx);
  const server = http.createServer(app);
  server.requestTimeout = 0;
  server.timeout = 0;
  server.headersTimeout = 30_000;
  server.keepAliveTimeout = 5_000;

  try {
    await new Promise<void>((resolve, reject) => {
      server.once('error', reject);
      server.listen(config.port, config.host, () => {
        server.off('error', reject);
        resolve();
      });
    });
  } catch (err) {
    ctx.close();
    throw err;
  }
  const port = (server.address() as AddressInfo).port;
  config.port = port;
  ctx.activity.log('server.start', `Server started on ${config.host}:${port}`);

  let stopped = false;
  return {
    ctx,
    server,
    port,
    async stop() {
      if (stopped) return;
      stopped = true;
      ctx.hub.closeAll();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeIdleConnections();
        setTimeout(() => server.closeAllConnections(), 1500).unref();
      });
      ctx.close();
    },
  };
}
