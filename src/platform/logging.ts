export interface LoggerOptions {
  level: string;
}

export function createLoggerOptions(level: string): LoggerOptions {
  return { level };
}

