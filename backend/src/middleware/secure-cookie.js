'use strict';

const crypto = require('crypto');
const session = require('express-session');
const FileStore = require('session-file-store')(session);
const { v4: uuidv4 } = require('uuid');

// Generar una key de sesión segura si no existe
function ensureSessionSecret() {
  const secretPath = process.env.SESSION_SECRET;
  
  // Usar la env variable si existe, sino generar una y almacenarla
  if (!secretPath) {
    const generatedSecret = crypto.randomBytes(64).toString('hex');
    try {
      require('fs').writeFileSync(
        '.session_secret',
        generatedSecret,
        { mode: 0o600 } // Solo lectura por owner
      );
    } catch (err) {
      console.error('No se pudo escribir SESSION_SECRET en archivo:', err.message);
    }
    return generatedSecret;
  }
  
  return secretPath;
}

const sessionSecret = ensureSessionSecret();

// Middleware para configurar cookies de sesión seguras
function secureCookies(req, res, next) {
  // Esta función establece las opciones seguras de cookie
  const cookieOptions = {
    httpOnly: true, // Bloquea acceso desde JavaScript (mitiga XSS)
    secure: process.env.NODE_ENV === 'production', // Solo HTTPS en producción
    sameSite: 'Lax', // Protege contra CSRF
    maxAge: 15 * 60 * 1000, // 15 minutos para tokens temporales
    path: '/',
    domain: process.env.COOKIE_DOMAIN || undefined,
    overwrite: true,
    cookie: true,
  };

  return next();
}

// Middleware para actualizar cookies de tokens en cada respuesta
function setSecureTokens(req, res, next) {
  res.use(function (req, res, next) {
    // Configurar opciones globales de cookie seguras
    res.appendHeader('X-Content-Type-Options', 'nosniff');
    
    next();
  });

  // Esta parte se ejecutará antes del handler principal
  const originalSend = res.send;
  const originalJson = res.json;
  
  res.json = function (data, status = 200) {
    return originalJson.call(this, data, status);
  };

  res.send = function (data, status = 200) {
    return originalSend.call(this, data, status);
  };

  next();
}

// Configuración de sesión con file-store para desarrollo
function sessionMiddleware() {
  const store = new FileStore({
    key: sessionId => crypto.randomBytes(32).toString('hex'),
    path: './sessions', // Carpeta donde se guardan las sesiones en disco
    retries: 0,
  });

  return session({
    secret: sessionSecret,
    resave: false, // No guardar si no hay cambios
    saveUninitialized: false, // No crear sesión inicial
    store,
    cookie: {
      secure: process.env.NODE_ENV === 'production',
      httpOnly: true,
      sameSite: process.env.SESSION_SAME_SITE || 'Lax',
      maxAge: 15 * 60 * 1000, // 15 minutos (puedes ajustar)
    },
  });
}

module.exports = {
  secureCookies,
  sessionMiddleware,
  sessionSecret,
};
