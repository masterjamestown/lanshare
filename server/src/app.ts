import path from 'node:path';
import express, { type Express } from 'express';
import type { Context } from './context.js';
import { errorHandler, identifyClient, rateLimit, requireAuth, requireCustomHeader, securityHeaders, trackClient } from './http.js';
import { HttpError } from './errors.js';
import { appRoutes, publicRoutes } from './routes/core.js';
import { libraryRoutes } from './routes/library.js';
import { downloadRoutes } from './routes/download.js';
import { uploadRoutes } from './routes/upload.js';

export function createApp(ctx: Context): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('etag', false);
  app.use(securityHeaders);

  const api = express.Router();
  api.use(rateLimit(3000, 60_000));
  api.use(identifyClient);
  api.use(requireCustomHeader);
  api.use(express.json({ limit: '100kb' }));
  api.use(publicRoutes(ctx));
  api.use(requireAuth(ctx));
  api.use(trackClient(ctx));
  api.use(appRoutes(ctx));
  api.use(libraryRoutes(ctx));
  api.use(uploadRoutes(ctx));
  api.use(downloadRoutes(ctx));
  api.use((_req, _res, next) => next(new HttpError(404, 'not_found', 'Unknown API endpoint')));
  app.use('/api', api);

  const staticDir = ctx.config.staticDir;
  if (staticDir) {
    app.use(express.static(staticDir, { index: false, maxAge: '1h', setHeaders: (res, file) => { if (file.endsWith('index.html')) res.set('Cache-Control', 'no-cache'); } }));
    app.get(/^(?!\/api\/).*/, (_req, res) => {
      res.set('Cache-Control', 'no-cache');
      res.sendFile(path.join(staticDir, 'index.html'));
    });
  } else {
    app.get('/', (_req, res) => {
      res.status(200).type('text/plain').send('LANSHARE API is running. The web interface has not been built (run "npm run build").');
    });
  }

  app.use(errorHandler(ctx.config.silent));
  return app;
}
