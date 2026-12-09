import { loadConfig, VERSION } from './config.js';
import { startServer } from './server.js';
import { lanAddresses } from './netinfo.js';

async function main() {
  const config = loadConfig();
  let running;
  try {
    running = await startServer(config);
  } catch (err) {
    const e = err as NodeJS.ErrnoException;
    if (e.code === 'EADDRINUSE') console.error(`Port ${config.port} is already in use. Stop the other program or change "port" in lanshare.config.json.`);
    else if (e.code === 'EADDRNOTAVAIL') console.error(`This computer has no network address ${config.host}. Check the IPv4 configuration or set "host" to 0.0.0.0.`);
    else console.error('Failed to start LANSHARE:', e.message);
    process.exit(1);
  }

  console.log(`LANSHARE ${VERSION} - Files. Connected. Shared.`);
  console.log(`Listening on ${config.host}:${running.port}`);
  console.log(`Data directory: ${config.dataDir}`);
  console.log(config.staticDir ? 'Web interface: built' : 'Web interface: NOT BUILT (run "npm run build")');
  console.log('Open from this computer: http://localhost:' + running.port);
  for (const a of lanAddresses(config.host)) {
    console.log(`Open from other laptops: http://${a.address}:${running.port}   (${a.interface}${a.linkLocal ? ', link-local - check IP settings' : ''})`);
  }
  if (!running.ctx.settings.get().protectionEnabled) {
    console.log('WARNING: access protection is OFF. Anyone on the network can read and change files. Enable it in Settings.');
  }

  let shuttingDown = false;
  const shutdown = async (signal: string) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`\n${signal} received, shutting down...`);
    await running.stop();
    console.log('Stopped cleanly.');
    process.exit(0);
  };
  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGBREAK', () => void shutdown('SIGBREAK'));
}

void main();
