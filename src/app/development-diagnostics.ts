export const isDevelopmentDiagnostics = typeof window !== 'undefined' && window.location.protocol === 'http:'
  && window.location.hostname === '127.0.0.1'
  && window.location.port === '1420'
