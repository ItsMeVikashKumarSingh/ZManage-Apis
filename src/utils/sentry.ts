import * as Sentry from '@sentry/node';
import { env } from '../config/env';

const SENSITIVE_HEADERS = ['authorization', 'cookie', 'x-client-secret', 'x-api-key', 'x-publishable-key'];
let initialized = false;

function isSentryEnabled(): boolean {
    return env.NODE_ENV === 'production' && Boolean(env.SENTRY_DSN);
}

export const initSentry = (app?: any) => {
    if (!isSentryEnabled()) return;
    if (!initialized) {
        try {
            Sentry.init({
                dsn: env.SENTRY_DSN,
                environment: env.NODE_ENV,
                tracesSampleRate: 0.05,
                initialScope: {
                    tags: { service: 'zmanage-apis' }
                },
                beforeSend(event, hint) {
                    const error = hint?.originalException as any;
                    if (error) {
                        const statusCode = error.statusCode || error.status;
                        if (typeof statusCode === 'number' && statusCode >= 400 && statusCode < 500) {
                            return null;
                        }
                        if (error.validation || error.code === 'FST_ERR_VALIDATION') {
                            return null;
                        }
                        const msg = String(error.message || '').toLowerCase();
                        if (msg.includes('required property') || msg.includes('body must have')) {
                            return null;
                        }
                    }
                    if (event?.request?.headers) {
                        for (const header of SENSITIVE_HEADERS) {
                            if (event.request.headers[header]) {
                                event.request.headers[header] = '[Filtered]';
                            }
                        }
                    }
                    return event;
                }
            });
            initialized = true;
            // eslint-disable-next-line no-console
            console.log('[Sentry] Initialized for ZManage-APIs');
        } catch (sentryErr) {
            // eslint-disable-next-line no-console
            console.warn('[Sentry] Initialization skipped:', sentryErr);
        }
    }

    if (app && initialized) {
        Sentry.setupFastifyErrorHandler(app);
    }
};

export const captureException = (error: unknown, extra?: Record<string, unknown>) => {
    if (!isSentryEnabled()) return;
    if (!initialized) initSentry();
    if (error instanceof Error) {
        Sentry.captureException(error, extra ? { extra } : undefined);
    } else if (typeof error === 'string') {
        Sentry.captureMessage(error, { level: 'error', extra });
    } else if (typeof error === 'object' && error !== null) {
        const syntheticError = new Error((error as any).message || 'ZManage-APIs Error');
        Sentry.captureException(syntheticError, {
            extra: { ...(error as Record<string, unknown>), ...extra }
        });
    } else {
        Sentry.captureException(new Error(String(error)), extra ? { extra } : undefined);
    }
};

export const flushSentry = async (timeoutMs = 1500) => {
    if (!initialized || !isSentryEnabled() || !process.env.VERCEL) return;
    try {
        await Sentry.flush(timeoutMs);
    } catch {
        // Ignore flush failures on shutdown
    }
};
