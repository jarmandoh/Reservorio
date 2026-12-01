'use strict';

const crypto = require('crypto');
const jwt = require('jsonwebtoken');
const session = require('express-session');

/**
 * Servicio para manejar tokens en cookies seguras.
 * Reemplaza localStorage con cookies httpOnly, Secure y SameSite.
 */

class AuthCookieService {
  constructor(options = {}) {
    this.signingKey = options.signingKey || process.env.JWT_SIGNING_KEY || crypto.randomBytes(64).toString('hex');
    this.issuer = options.issuer || 'reservorio';
    this.jwtLifetimeMs = options.jwtLifetimeMs || 15 * 60 * 1000; // 15 minutos para tokens de sesión
    this.refreshKey = options.refreshKey || this.signingKey + '.refresh';
    
    // Clave para cifrado y verificación (HS256)
    this.cryptoKey = crypto.scryptSync(this.signingKey, 'salt', 32).toString('hex');
  }

  /**
   * Genera un JWT seguro que se almacena en cookie httpOnly
   */
  generateSecureToken(payload, tokenType = 'access') {
    const payloadWithClaims = {
      ...payload,
      iat: Math.floor(Date.now() / 1000),
      exp: Math.floor((Date.now() + this.jwtLifetimeMs) / 1000),
      jti: crypto.randomBytes(16).toString('hex'), // ID único para cada token
    };

    const token = jwt.sign(payloadWithClaims, this.signingKey, {
      algorithm: 'HS256',
    });

    return token;
  }

  /**
   * Verifica y descripta un token JWT desde cookie
   */
  verifySecureToken(token) {
    try {
      const decoded = jwt.verify(token, this.signingKey, { issuer: this.issuer });
      
      // Validaciones adicionales de seguridad
      if (decoded.jti && !decoded.iat || decoded.exp - decoded.iat > 60 * 60 * 24) {
        throw new Error('Token inválido o caducado');
      }

      return decoded;
    } catch (error) {
      console.error('Error verificando token:', error.message);
      throw new Error('Token inválido o expirado');
    }
  }

  /**
   * Genera un token de sesión y lo devuelve junto con las opciones seguras de cookie
   */
  generateSessionToken(payload) {
    const token = this.generateSecureToken(payload);
    
    return {
      token,
      options: {
        httpOnly: true, // Bloquea acceso JS - mitiga XSS
        secure: process.env.NODE_ENV === 'production', // Solo HTTPS en prod
        sameSite: 'Lax', // Protege CSRF (usa StrictMode en backend real)
        path: '/',
        maxAge: 15 * 60 * 1000, // 15 minutos
        domain: process.env.COOKIE_DOMAIN || undefined,
      },
    };
  }

  /**
   * Genera un token refresh que se almacena en HTTP Only cookie diferente
   */
  generateRefreshToken(userId) {
    const payload = {
      userId,
      type: 'refresh',
    };
    
    // El refresh también puede ir en cookie para máxima seguridad
    const token = jwt.sign(payload, this.refreshKey, {
      algorithm: 'HS256',
      expiresIn: 7 * 24 * 60 * 60, // 7 días
      issuer: `${this.issuer}.refresh`,
    });

    return token;
  }

  /**
   * Actualiza el token en la cookie (para refresh)
   */
  rotateRefreshToken(oldToken) {
    try {
      const decoded = jwt.verify(oldToken, this.refreshKey);
      
      // Generar nuevo token refresh rotado
      const newToken = jwt.sign(
        {
          userId: decoded.userId,
          type: 'refresh',
          jti: crypto.randomBytes(16).toString('hex'),
        },
        this.refreshKey,
        { expiresIn: 7 * 24 * 60 * 60 }
      );

      return newToken;
    } catch (error) {
      throw new Error('No se pudo rotar el token de refresh');
    }
  }

  /**
   * Limpia sesión al cerrar
   */
  clearSession() {
    // El session middleware handle automáticamente esto con destroy()
    return true;
  }

  /**
   * Middleware para establecer cookie en respuesta express
   */
  static setCookieWithSecureOptions(res, token) {
    res.cookie('auth_token', token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Lax',
      maxAge: 15 * 60 * 1000,
      domain: process.env.COOKIE_DOMAIN || undefined,
    });
  }

  /**
   * Obtener token del middleware session en request
   */
  static getTokenFromRequest(req) {
    return req.session?.auth_token || null;
  }
}

module.exports = AuthCookieService;
