import http, { type IncomingMessage, type ServerResponse } from 'node:http';
import { afterAll, beforeAll } from 'vitest';
import {
  getCategoryIcalFeed,
  getPublicStorefrontSnapshot,
  paymongoWebhook,
} from '../src/index';
import { PROJECT_ID } from './helpers';

interface AugmentedRequest extends IncomingMessage {
  rawBody?: Buffer;
  body?: unknown;
  query?: Record<string, string>;
  header?: (name: string) => string | undefined;
}

interface AugmentedResponse extends ServerResponse {
  status?: (code: number) => AugmentedResponse;
  set?: (field: string, value: string) => AugmentedResponse;
  json?: (payload: unknown) => AugmentedResponse;
  send?: (payload: unknown) => AugmentedResponse;
}

type HttpHandler = (req: AugmentedRequest, res: AugmentedResponse) => void | Promise<void>;

let startedServer: http.Server | null = null;

function readRawBody(req: IncomingMessage): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on('data', (chunk: Buffer | string) => {
      chunks.push(typeof chunk === 'string' ? Buffer.from(chunk) : chunk);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}

async function handleRequest(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://127.0.0.1');
  const rawBody = await readRawBody(req);

  const augReq = req as AugmentedRequest;
  augReq.rawBody = rawBody;
  augReq.body = rawBody.toString('utf8');
  augReq.query = Object.fromEntries(url.searchParams.entries());
  augReq.header = (name: string): string | undefined => {
    const value = req.headers[name.toLowerCase()];
    return Array.isArray(value) ? value[0] : value;
  };

  const augRes = res as AugmentedResponse;
  augRes.status = (code: number) => {
    res.statusCode = code;
    return augRes;
  };
  augRes.set = (field: string, value: string) => {
    res.setHeader(field, value);
    return augRes;
  };
  augRes.json = (payload: unknown) => {
    if (!res.headersSent) {
      res.setHeader('Content-Type', 'application/json');
    }
    res.end(JSON.stringify(payload));
    return augRes;
  };
  augRes.send = (payload: unknown) => {
    if (Buffer.isBuffer(payload) || typeof payload === 'string') {
      res.end(payload);
    } else {
      if (!res.headersSent) {
        res.setHeader('Content-Type', 'application/json');
      }
      res.end(JSON.stringify(payload));
    }
    return augRes;
  };

  const routes = new Map<string, HttpHandler>([
    ['/demo-hms/us-central1/paymongoWebhook', paymongoWebhook as unknown as HttpHandler],
    [`/${PROJECT_ID}/us-central1/paymongoWebhook`, paymongoWebhook as unknown as HttpHandler],
    [
      '/demo-hms/us-central1/getPublicStorefrontSnapshot',
      getPublicStorefrontSnapshot as unknown as HttpHandler,
    ],
    [
      `/${PROJECT_ID}/us-central1/getPublicStorefrontSnapshot`,
      getPublicStorefrontSnapshot as unknown as HttpHandler,
    ],
    [
      '/demo-hms/us-central1/getCategoryIcalFeed',
      getCategoryIcalFeed as unknown as HttpHandler,
    ],
    [
      `/${PROJECT_ID}/us-central1/getCategoryIcalFeed`,
      getCategoryIcalFeed as unknown as HttpHandler,
    ],
  ]);

  const handler = routes.get(url.pathname);
  if (!handler) {
    augRes.status(404).json({ error: `Not found: ${url.pathname}` });
    return;
  }

  await handler(augReq, augRes);
}

async function ensureInProcessHttpServer(): Promise<void> {
  if (process.env.HMS_FUNCTIONS_IN_PROCESS !== '1' || startedServer) {
    return;
  }

  const port = Number(process.env.HMS_INPROCESS_HTTP_PORT ?? '5099');
  const server = http.createServer((req, res) => {
    void handleRequest(req, res).catch((err) => {
      if (!res.headersSent) {
        res.statusCode = 500;
        res.setHeader('Content-Type', 'application/json');
        res.end(JSON.stringify({ error: err instanceof Error ? err.message : 'Internal error' }));
      }
    });
  });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        resolve();
      } else {
        reject(err);
      }
    });
    server.listen(port, '127.0.0.1', () => {
      startedServer = server;
      server.unref();
      resolve();
    });
  });
}

beforeAll(async () => {
  await ensureInProcessHttpServer();
});

afterAll(async () => {
  if (startedServer) {
    const srv = startedServer;
    startedServer = null;
    await new Promise<void>((resolve) => srv.close(() => resolve()));
  }
});
