import crypto from 'crypto';
import type { NextFunction, Request, Response } from 'express';
import { getServerEnv } from '../config/env.ts';

export interface RequestWithId extends Request {
  requestId?: string;
}

export function attachRequestLogger(
  req: RequestWithId,
  res: Response,
  next: NextFunction
): void {
  const incomingId = req.headers['x-request-id'];
  const requestId =
    typeof incomingId === 'string' && /^[a-zA-Z0-9_-]{8,64}$/.test(incomingId)
      ? incomingId
      : `req_${crypto.randomBytes(6).toString('hex')}`;
  req.requestId = requestId;
  res.setHeader('X-Request-Id', requestId);

  const startedAt = Date.now();
  res.on('finish', () => {
    const env = getServerEnv();
    if (env.NODE_ENV === 'test') return;
    if (!req.path.startsWith('/api/')) return;
    const durationMs = Date.now() - startedAt;
    const logLine = {
      level: res.statusCode >= 500 ? 'error' : res.statusCode >= 400 ? 'warn' : 'info',
      requestId,
      method: req.method,
      path: req.path,
      statusCode: res.statusCode,
      durationMs,
      timestamp: new Date().toISOString(),
    };
    console.log(JSON.stringify(logLine));
  });

  next();
}

export async function reportBackendError(
  error: unknown,
  context: { requestId?: string; route?: string }
): Promise<void> {
  const message = error instanceof Error ? error.message : String(error);
  const env = getServerEnv();
  if (env.NODE_ENV !== 'test') {
    console.error(
      JSON.stringify({
        level: 'error',
        requestId: context.requestId ?? 'internal',
        route: context.route ?? 'unknown',
        message,
        timestamp: new Date().toISOString(),
      })
    );
  }
  if (env.SENTRY_DSN) {
    try {
      await fetch(env.SENTRY_DSN, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          requestId: context.requestId,
          route: context.route,
          message,
          timestamp: new Date().toISOString(),
        }),
      });
    } catch {
      // Never block request lifecycle if error webhook fails
    }
  }
}
