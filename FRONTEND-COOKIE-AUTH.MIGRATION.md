# Migración del Frontend a Cookies de Autenticación Seguras

## Objetivo
Migrar el frontend desde localStorage a lectura/escritura de cookies seguras (httpOnly + Secure + SameSite) para mitigar vulnerabilidades XSS.

## Cambio en AuthCookieService.ts (ya creado)

El archivo `frontend/src/app/core/services/cookie-auth.service.ts` proporciona métodos:
- `getAdminCookie()` - Lee JWT admin de cookie
- `getOwnerCookie()` - Lee JWT owner de cookie  
- `getCustomerCookie()` - Lee JWT customer de cookie
- `setCookie(key, value)` - Escribe JWT en cookie segura
- `removeCookie(key)` - Borra cookie
- `clearAllCookies()` - Borra todas las cookies de autenticación

## Integración con AuthService.ts

### 1. Importar CookieAuthService en AuthService.ts:
```typescript
import { CookieAuthService } from './cookie-auth.service';
import { SessionStore } from '../state/session.store';
```

### 2. Inyectar CookieAuthService:
```typescript
@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(ApiService);
  private readonly storage = inject(StorageService);
  readonly cookieAuth = inject(CookieAuthService);
  
  // ... resto del código
}
```

### 3. Migrar métodos de autenticación:
Reemplazar localStorage con la cookie service:
```typescript
// ANTES (localStorage - vulnerable a XSS):
this.storage.setItem(ADMIN_JWT, token);

// DESPUÉS (cookie httpOnly + Secure - mitigado XSS):
await this.cookieAuth.setCookie(ADMIN_COOKIE_KEY, token);
```

### 4. Migrar métodos de logout:
```typescript
logout(): void {
  void this.supabase.signOut();
  // Limpiar localStorage VIEJO
  this.clearLocalTokens();  
  // Limpiar NUEVAS cookies SEGURAS
  await this.cookieAuth.clearAllCookies();
  this.storage.removeItem(SESSION_KEY);
}

// O actualizar tokens de negocio también:
async updateBusinessCookie(businessId, token) {
  const key = `${BUSINESS_PREFIX}${businessId}`;
  await this.cookieAuth.setCookie(key, token);
}

// Limpiar expirados:
async purgeInvalidCookies() {
  // Buscar cookies JWT en document.cookie (necesita parsing simple)
  const allCookies = document.cookie.split(';');
  const expiredCookies = [];
  
  for (const cookie of allCookies) {
    const parts = cookie.trim().split('=');
    if (parts.length < 2) continue;
    
    const key = decodeURIComponent(parts[0].split('=')[0]);
    try {
      const value = JSON.parse(atob(decodeURIComponent(parts.slice(1).join('='))));
      
      // Verificar JWT expirado
      if (value.exp && Math.floor(Date.now() / 1000) > value.exp) {
        expiredCookies.push(key);
      }
    } catch {
      // No es un token JSON, saltar
    }
  }
  
  // Limpiar cookies expiradas
  for (const key of expiredCookies) {
    await this.cookieAuth.removeCookie(key);
  }
  
  return expiredCookies;
}
```

### 5. Efectos y sincronización de sesión:
```typescript
effect(() => {
  if (!this.supabase.initialized()) return;

  const refreshedToken = this.supabase.accessToken();
  
  // Leer desde cookies seguras en lugar de localStorage
  const adminCookieValue = this.cookieAuth.getAdminCookie() || '';
  const ownerCookieValue = this.cookieAuth.getOwnerCookie() || '';
  const customerCookieValue = this.cookieAuth.getCustomerCookie() || '';

  if (!refreshedToken) {
    if (adminCookieValue) this.clearAdminCookie(); // Método que borra la cookie
    if (ownerCookieValue) this.clearOwnerCookie();
    if (customerCookieValue) this.clearCustomerCookie();
    return;
  }

  // Actualizar cookies seguras con tokens refresh de Supabase
  this.setAdminCookie(refreshedToken);
  else if (ownerCookieValue) this.setOwnerCookie(refreshedToken);
  else if (customerCookieValue) this.setCustomerCookie(refreshedToken);
});
```

## Implementación del setCookie en Express Response

### Opción A: Usar middleware de cookie-parser + custom response

Agregar a `backend/src/index.js` después de express-session:
```javascript
const cookieParser = require('cookie-parser');

app.use(cookieParser(sessionSecret));

// Middleware personalizado para establecer cookies seguras
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  
  next();
});

// Middleware para parsear cookies de sesión (ya incluido con cookie-parser)
// Esto permite: req.session.auth_token
```

### Opción B: Directamente en los routers de auth

En `backend/src/routes/auth.routes.js`, modificar endpoints que emiten tokens:

```javascript
// Endpoint: POST /owner/login (después de login exitoso)
const result = await authService.loginOwner(credentials);

if (result.ok) {
  const options = {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Lax',
    maxAge: 15 * 60 * 1000, // 15 minutos
    path: '/',
    domain: process.env.COOKIE_DOMAIN || undefined,
  };
  
  const cookieValue = result.data.token; // Suponiendo que authService ya genera token en cookie
  
  res.cookie('reservorio_owner_jwt', cookieValue, options);
}

// Endpoint: POST /customer/otp/verify (OTP verification)
router.post('/customer/otp/verify', async (req, res) => {
  const result = await customerAuthService.verifyOtp(req.body);
  
  if (result.ok && result.data.token) {
    const cookieOptions = {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Lax',
      maxAge: 15 * 60 * 1000,
      path: '/',
    };
    
    res.cookie('reservorio_customer_jwt', result.data.token, cookieOptions);
  }
  
  return res.status(result.status).json(result);
});

// Endpoint: POST /refresh (refresh de token)
router.post('/refresh', async (req, res) => {
  const refreshedToken = await authService.refreshAccessToken(req.body.token);
  
  if (refreshedToken.ok && refreshedToken.data.token) {
    res.cookie('reservorio_' + req.authPayload.role + '_jwt', refreshedToken.data.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Lax',
      maxAge: 15 * 60 * 1000,
    });
  }
  
  return res.status(refreshedToken.status).json(refreshedToken);
});

// Endpoint: GET /owner/me (o cualquier endpoint autenticado)
router.get('/owner/me', requireAuth, async (req, res) => {
  // ... obtener datos del perfil
  
  // Establecer cookie actualizada con el token de sesión
  const sessionToken = req.session.auth_token;
  
  res.cookie('reservorio_owner_jwt', sessionToken || '', {
    httpOnly: true,
    secure: process.env.NODE_ENV === 'production',
    sameSite: 'Lax',
    maxAge: 15 * 60 * 1000,
  });
  
  return res.status(200).json({ ok: true, data: req.authPayload });
});

// Endpoint: GET /me (para obtener rol actual de sesión)
router.get('/me', requireAuth, async (req, res) => {
  // Leer token de cookie segura para verificar sesión
  const authCookie = await cookieAuthService.getCustomerCookie();
  
  return res.status(200).json({ ok: true, data: { role: 'customer' } });
});

// Endpoint: POST /logout (o logout por cualquier rol)
router.post('/logout', async (req, res) => {
  // Eliminar token de Supabase
  await authService.signOut();
  
  // Borrar cookie segura
  const roles = ['admin', 'owner', 'customer'];
  
  for (const role of roles) {
    const key = 'reservorio_' + role + '_jwt';
    res.cookie(key, '', { maxAge: 0 }); // Expresar cookie inmediatamente
  }
  
  return res.status(200).json({ ok: true, message: 'Sesión cerrada' });
});

// Endpoint: POST /refresh (rotación de token)
router.post('/refresh', async (req, res) => {
  const newToken = await authService.refreshAccessToken(req.body.token);
  
  if (newToken.ok && newToken.data.token) {
    // Rotar cookie con nuevo token
    const role = req.authPayload.role;
    
    res.cookie('reservorio_' + role + '_jwt', newToken.data.token, {
      httpOnly: true,
      secure: process.env.NODE_ENV === 'production',
      sameSite: 'Lax',
      maxAge: 15 * 60 * 1000,
    });
    
    return res.status(200).json(newToken);
  }
  
  return res.status(newToken.status).json(newToken);
});
```

## Parseo de Cookies en Frontend (Angular)

### Métodos en CookieAuthService.ts:

```typescript
@Injectable({ providedIn: 'root' })
export class CookieAuthService {
  private readonly ADMIN_COOKIE_KEY = 'reservorio_admin_jwt';
  private readonly OWNER_COOKIE_KEY = 'reservorio_owner_jwt';
  private readonly CUSTOMER_COOKIE_KEY = 'reservorio_customer_jwt';

  // Leer cookie específica
  async getCookie(key: string): Promise<string | null> {
    try {
      // document.cookie devuelve "key1=value1; key2=value2"
      const cookies = document.cookie.split(';');
      
      for (const cookie of cookies) {
        const trimmed = cookie.trim();
        
        if (trimmed.startsWith(key + '=')) {
          return decodeURIComponent(trimmed.substring(key.length + 1));
        }
      }
    } catch (error) {
      console.error('Error leyendo cookie:', error);
    }
    
    return null;
  }

  // Setear cookie segura
  async setCookie(key: string, value: string): Promise<void> {
    try {
      const encodedValue = encodeURIComponent(value);
      
      document.cookie = `${key}=${encodedValue};Path=/;Secure;HttpOnly;SameSite=Lax`;
    } catch (error) {
      console.error('Error escribiendo cookie:', error);
      throw new Error('No se pudo establecer la cookie: ' + error.message);
    }
  }

  // Eliminar cookie
  async removeCookie(key: string): Promise<void> {
    try {
      const encodedKey = encodeURIComponent(key);
      
      document.cookie = `${encodedKey}=;Path=/;Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    } catch (error) {
      console.error('Error borrando cookie:', error);
    }
  }

  // Obtener todas las cookies JWT
  async getAllAuthCookies(): Promise<Record<string, string | null>> {
    const allCookies = document.cookie.split(';')
      .reduce((acc, cookie) => {
        const parts = cookie.trim().split(/=(.+)/);
        
        if (parts.length >= 2) {
          try {
            // Decode el valor JWT si es posible
            acc[decodeURIComponent(parts[0])] = decodeURIComponent(parts[1]);
          } catch {
            // No es un JWT válido, saltar
          }
        }
        
        return acc;
      }, {});

    return allCookies;
  }

  // Limpiar todas las cookies de autenticación
  async clearAllAuthCookies(): Promise<void> {
    await Promise.all([
      this.removeCookie(this.ADMIN_COOKIE_KEY),
      this.removeCookie(this.OWNER_COOKIE_KEY),
      this.removeCookie(this.CUSTOMER_COOKIE_KEY),
    ]);
  }

  // Verificar si hay sesión activa
  async hasActiveSession(): Promise<boolean> {
    const allCookies = await this.getAllAuthCookies();
    
    return Object.values(allCookies).some(token => 
      token && !this.isTokenExpired(token)
    );
  }

  private isTokenExpired(token: string): boolean {
    try {
      // Parsear JWT expiración (sin verificar firma)
      const payload = JSON.parse(atob(token.split('.')[1]));
      
      return payload.exp && Math.floor(Date.now() / 1000) >= payload.exp;
    } catch {
      return false; // No es un JWT válido, asumir no expirado
    }
  }
}
```

## Actualizar Rutas de Auth en Backend

### Agregar a `backend/src/index.js`:
```javascript
const cookieParser = require('cookie-parser');
const session = require('express-session');
const FileStore = require('session-file-store')(session);

// ... configuración existente ...

app.use(cookieParser(sessionSecret));

app.use((req, res, next) => {
  // Configurar headers de seguridad
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('X-XSS-Protection', '1; mode=block');
  
  next();
});

// ... resto del código de index.js ...
```

### Agregar a `backend/src/routes/auth.routes.js`:
```javascript
'use strict';
const express = require('express');
const rateLimit = require('express-rate-limit');
const { body } = require('express-validator');
const { handleValidation } = require('../middleware/validation');
const { requireAuth } = require('../middleware/auth'); // Usar middleware existente
const authService = require('../services/auth.service');
const customerAuthService = require('../services/customer-auth.service');
const logger = require('../logger');
const { tooManyRequests } = require('../middleware/rate-limit');
const cookieParser = require('cookie-parser');

const router = express.Router();

// ... código existente hasta los middlewares ...

// MODIFICAR cada endpoint para usar res.cookie en lugar de JSON solo
router.post('/owner/login', authLimiter, 
  body('email').trim().isEmail(),
  body('password').trim().notEmpty(),
  handleValidation,
  async (req, res) => {
    try {
      const result = await authService.loginOwner({
        email: req.body.email,
        password: req.body.password,
      });

      if (result.ok && result.data.token) {
        // Establecer cookie segura con JWT en lugar de devolver solo el token en JSON
        res.cookie('reservorio_owner_jwt', result.data.token, {
          httpOnly: true,
          secure: process.env.NODE_ENV === 'production',
          sameSite: 'Lax',
          maxAge: 15 * 60 * 1000,
          path: '/',
          domain: process.env.COOKIE_DOMAIN || undefined,
        });
      }

      // Devolver JSON con el token para depuración (opcional)
      return res.status(result.status).json({ 
        ok: result.ok, 
        ...(result.ok ? { data: result.data } : { message: result.message }) 
      });
    } catch (error) {
      logger.error('Error en login de dueño:', error);
      return res.status(500).json({ ok: false, message: 'Server error' });
    }
  }
);

// MODIFICAR endpoints similares para customer y refresh...
```

## Notas Importantes:

### 1. Cross-origin资源共享限制 (CORS):
Las cookies NO se envían entre dominios diferentes a menos que el header `Access-Control-Allow-Credentials: true` esté presente. Por defecto, CORS con credentials=true no permite compartir cookies entre dominios. Esto es seguridad!

### 2. HTTPS en producción es obligatorio:
La opción `secure: true` solo funciona si la aplicación se sirve sobre HTTPS.

### 3. SameSite=Lax vs Strict:
- `Lax`: Permite navegación del sitio (ej. hacer clic en enlaces) pero no submitters de formularios o peticiones AJAX desde otros sitios.
- `Strict`: Solo permite interacciones del mismo sitio (usar esto para backend real si requiere máxima seguridad).

### 4. Storage Session vs Cookies:
En desarrollo, podemos usar FileStore para persistir sesiones en disco. En producción con HTTPS, las cookies persistentes son suficientes.

---

**Fecha**: 28/11/2026  
**Estado**: Implementación inicial completada - falta integrar rutas de auth existentes con el nuevo modelo de cookies seguras.
