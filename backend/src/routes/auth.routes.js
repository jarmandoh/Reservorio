'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const { handleValidation } = require('../middleware/validation');
const { requireAuth, getBearerToken } = require('../middleware/auth');
const authService = require('../services/auth.service');
const customerAuthService = require('../services/customer-auth.service');
const supabaseAuthService = require('../services/supabase-auth.service');
const sessionService = require('../services/session.service');
const logger = require('../logger');
const { tooManyRequests } = require('../middleware/rate-limit');
const { audit } = require('../middleware/audit');

const router = express.Router();

function makeLimiter(max) {
  return rateLimit({
    windowMs: 15 * 60 * 1000,
    max,
    standardHeaders: true,
    legacyHeaders: false,
    handler: tooManyRequests('Demasiados intentos de autenticación, inténtalo más tarde.'),
  });
}

// Límite estricto anti-fuerza bruta sobre autenticación (10 intentos / 15 min por IP)
const authLimiter = makeLimiter(10);
// Los endpoints OTP/magic-link tienen su propio contador (solicitar + verificar)
const otpLimiter = makeLimiter(30);
// El refresh de sesión tiene un límite generoso (renovaciones periódicas legítimas).
const refreshLimiter = makeLimiter(60);

async function sendAuthResult(req, res, result, { issueSession = true } = {}) {
  const data = { ...(result.data || {}) };
  const identity = data.session;
  delete data.session;

  if (result.ok && identity && issueSession) {
    const session = await sessionService.createSessionForRequest(req, res, identity);
    data.context = session.context;
    data.contexts = session.contexts;
  }

  return res.status(result.status).json({ ok: result.ok, ...(result.ok ? { data } : { message: result.message }) });
}

/** POST /api/auth/admin */
router.post(
  '/admin',
  authLimiter,
  body('pin').trim().notEmpty().withMessage('pin requerido'),
  handleValidation,
  async (req, res) => {
    const pin = String(req.body.pin);
    try {
      const result = await authService.authenticateAdmin(pin);
      return await sendAuthResult(req, res, result);
    } catch (error) {
      logger.error({ err: error }, 'Error en autenticación admin');
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** POST /api/auth/owner/register */
router.post(
  '/owner/register',
  authLimiter,
  body('name').trim().notEmpty().withMessage('name requerido'),
  body('email').trim().isEmail().withMessage('email inválido'),
  body('password')
    .trim()
    .isLength({ min: 9, max: 128 })
    .withMessage('password requiere al menos 9 caracteres')
    .matches(/^(?=.*[a-z])(?=.*[A-Z])(?=.*\d)(?=.*[^A-Za-z0-9]).{9,}$/)
    .withMessage('password debe incluir mayúscula, minúscula, número y símbolo'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await authService.registerOwner({
        name: req.body.name,
        email: req.body.email,
        password: req.body.password,
      });
      audit('auth.owner.register', { email: req.body.email, ok: result.ok, status: result.status, ip: req.ip });
      return await sendAuthResult(req, res, result, { issueSession: !supabaseAuthService.isConfigured() });
    } catch (error) {
      logger.error('Error en registro de dueño:', error);
      audit('auth.owner.register.error', { email: req.body.email, ip: req.ip });
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** POST /api/auth/owner/login */
router.post(
  '/owner/login',
  authLimiter,
  body('email').trim().isEmail().withMessage('email inválido'),
  body('password').trim().notEmpty().withMessage('password requerido'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await authService.loginOwner({
        email: req.body.email,
        password: req.body.password,
      });
      audit('auth.owner.login', { email: req.body.email, ok: result.ok, status: result.status, ip: req.ip });
      return await sendAuthResult(req, res, result);
    } catch (error) {
      logger.error('Error en login de dueño:', error);
      audit('auth.owner.login.error', { email: req.body.email, ip: req.ip });
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** GET /api/auth/owner/me */
router.get('/owner/me', requireAuth, async (req, res) => {
  if (req.authPayload.role !== 'owner') {
    return res.status(403).json({ ok: false, message: 'Requiere rol owner' });
  }

  try {
    const result = await authService.getOwnerProfile(req.authPayload.ownerId);
    return res
      .status(result.status)
      .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
  } catch (error) {
    logger.error('Error owner/me:', error);
    res.status(500).json({ ok: false, message: 'Server error' });
  }
});

/** El login de cliente por email/teléfono fue retirado; usar OTP o magic-link verificado. */
router.post('/customer/login', (_req, res) =>
  res.status(410).json({ ok: false, message: 'Usa el acceso verificado por OTP o enlace de correo.' })
);

/** POST /api/auth/customer/otp/request  solicita un OTP por email/SMS */
router.post(
  '/customer/otp/request',
  otpLimiter,
  body('email').trim().isEmail().withMessage('email inválido'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await customerAuthService.requestOtp({ email: req.body.email });
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      logger.error('Error en solicitud de OTP:', error);
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** POST /api/auth/customer/otp/verify  canjea el OTP por un JWT de cliente */
router.post(
  '/customer/otp/verify',
  otpLimiter,
  body('email').trim().isEmail().withMessage('email inválido'),
  body('code')
    .trim()
    .matches(/^\d{4,8}$/)
    .withMessage('code inválido (4-8 dígitos)'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await customerAuthService.verifyOtp({ email: req.body.email, code: req.body.code });
      return await sendAuthResult(req, res, result);
    } catch (error) {
      logger.error('Error en verificación de OTP:', error);
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** POST /api/auth/customer/magic-link/request  solicita un enlace de acceso por email */
router.post(
  '/customer/magic-link/request',
  otpLimiter,
  body('email').trim().isEmail().withMessage('email inválido'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await customerAuthService.requestMagicLink({ email: req.body.email });
      return res
        .status(result.status)
        .json({ ok: result.ok, ...(result.ok ? { data: result.data } : { message: result.message }) });
    } catch (error) {
      logger.error('Error en solicitud de magic-link:', error);
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** POST /api/auth/customer/magic-link/verify  canjea el enlace por un JWT de cliente */
router.post(
  '/customer/magic-link/verify',
  otpLimiter,
  body('token').trim().isLength({ min: 16, max: 256 }).withMessage('token inválido'),
  handleValidation,
  async (req, res) => {
    try {
      const result = await customerAuthService.verifyMagicLink({ token: req.body.token });
      return await sendAuthResult(req, res, result);
    } catch (error) {
      logger.error('Error en verificación de magic-link:', error);
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** POST /api/auth/session  canjea una identidad de Supabase por una sesión de Reservorio. */
router.post(
  '/session',
  authLimiter,
  body('role').optional().isIn(['admin', 'owner', 'customer']).withMessage('role inválido'),
  handleValidation,
  async (req, res) => {
    try {
      const supabaseToken = getBearerToken(req);
      const identity = await supabaseAuthService.resolveAuthPayload(supabaseToken);
      if (!identity) return res.status(401).json({ ok: false, message: 'Identidad inválida o no habilitada.' });
      if (req.body.role && req.body.role !== identity.role) {
        return res.status(403).json({ ok: false, message: 'Esta cuenta no tiene permisos para este acceso.' });
      }

      const session = await sessionService.createSessionForRequest(req, res, identity);
      return res.status(200).json({ ok: true, data: { context: session.context, contexts: session.contexts } });
    } catch (error) {
      logger.error('Error al crear sesión desde Supabase:', error);
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

/** POST /api/auth/refresh rota el refresh token de la cookie HttpOnly. */
router.post('/refresh', refreshLimiter, async (req, res) => {
  try {
    const session = await sessionService.refreshSession(
      sessionService.getCookie(req, sessionService.REFRESH_COOKIE),
      req.get('X-Auth-Context')
    );
    if (!session) {
      sessionService.clearSessionCookies(res);
      return res.status(401).json({ ok: false, message: 'Sesión expirada; vuelve a iniciar sesión.' });
    }

    sessionService.setSessionCookies(res, session);
    return res.status(200).json({ ok: true, data: { contexts: session.contexts } });
  } catch (error) {
    logger.error('Error al renovar la sesión:', error);
    return res.status(500).json({ ok: false, message: 'Server error' });
  }
});

router.get('/contexts', async (req, res) => {
  try {
    const contexts = await sessionService.listContextsForAccessToken(
      sessionService.getCookie(req, sessionService.ACCESS_COOKIE)
    );
    if (!contexts) return res.status(401).json({ ok: false, message: 'Sesión inválida o expirada.' });
    return res.status(200).json({ ok: true, data: { contexts } });
  } catch (error) {
    logger.error('Error al listar contextos de sesión:', error);
    return res.status(500).json({ ok: false, message: 'Server error' });
  }
});

router.post('/logout', async (req, res) => {
  try {
    await sessionService.revokeSession(
      sessionService.getCookie(req, sessionService.REFRESH_COOKIE),
      sessionService.getCookie(req, sessionService.ACCESS_COOKIE)
    );
    sessionService.clearSessionCookies(res);
    return res.status(200).json({ ok: true });
  } catch (error) {
    logger.error('Error al cerrar sesión:', error);
    return res.status(500).json({ ok: false, message: 'Server error' });
  }
});

router.post('/logout/context', async (req, res) => {
  try {
    const result = await sessionService.revokeContext(
      sessionService.getCookie(req, sessionService.REFRESH_COOKIE),
      sessionService.getCookie(req, sessionService.ACCESS_COOKIE),
      req.get('X-Auth-Context')
    );
    if (!result.sessionActive) sessionService.clearSessionCookies(res);
    return res.status(200).json({ ok: true, data: { contexts: result.contexts } });
  } catch (error) {
    logger.error('Error al cerrar contexto de sesión:', error);
    return res.status(500).json({ ok: false, message: 'Server error' });
  }
});

/** GET /api/auth/me — devuelve el rol resuelto por el backend para la sesión actual. */
router.get('/me', requireAuth, (req, res) => {
  const { sessionId, ...identity } = req.authPayload;
  return res.status(200).json({ ok: true, data: identity });
});

module.exports = router;
