export interface ServerEnv {
  nodeEnv: string;
  isProduction: boolean;
  port: number;
  allowedOrigins: string[];
}

function parseOrigins(): string[] {
  const origins = new Set<string>();
  const appUrl = process.env['APP_URL']?.trim();
  const extraOrigins = process.env['ALLOWED_ORIGIN']?.trim();

  if (appUrl && !appUrl.startsWith('MY_')) {
    try {
      origins.add(new URL(appUrl).origin);
    } catch {
      console.warn('Ignoring invalid APP_URL origin value.');
    }
  }

  if (extraOrigins) {
    for (const raw of extraOrigins.split(',')) {
      const candidate = raw.trim();
      if (!candidate) continue;
      try {
        origins.add(new URL(candidate).origin);
      } catch {
        console.warn('Ignoring invalid ALLOWED_ORIGIN entry.');
      }
    }
  }

  if (process.env['NODE_ENV'] !== 'production') {
    origins.add('http://localhost:3000');
    origins.add('http://127.0.0.1:3000');
  }

  return Array.from(origins);
}

export function loadServerEnv(): ServerEnv {
  const nodeEnv = process.env['NODE_ENV'] ?? 'development';
  const rawPort = Number.parseInt(process.env['PORT'] ?? '3000', 10);
  const port = Number.isFinite(rawPort) && rawPort > 0 && rawPort < 65536 ? rawPort : 3000;

  return {
    nodeEnv,
    isProduction: nodeEnv === 'production',
    port,
    allowedOrigins: parseOrigins(),
  };
}
