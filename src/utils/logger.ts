type LogLevel = 'INFO' | 'WARN' | 'ERROR' | 'DEBUG';

function writeLog(
  level: LogLevel,
  writer: (...args: unknown[]) => void,
  message: string,
  meta: Record<string, unknown> = {}
) {
  writer(
    JSON.stringify({
      level,
      timestamp: new Date().toISOString(),
      message,
      ...meta,
    })
  );
}

export const logger = {
  info: (message: string, meta?: Record<string, unknown>) =>
    writeLog('INFO', console.log, message, meta),
  warn: (message: string, meta?: Record<string, unknown>) =>
    writeLog('WARN', console.warn, message, meta),
  error: (message: string, meta?: Record<string, unknown>) =>
    writeLog('ERROR', console.error, message, meta),
  debug: (message: string, meta?: Record<string, unknown>) => {
    if (process.env.NODE_ENV !== 'production') {
      writeLog('DEBUG', console.log, message, meta);
    }
  },
};
