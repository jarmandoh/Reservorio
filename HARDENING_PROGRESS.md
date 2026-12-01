# HARDENING - Progreso de Implementación

## Puntos Pendientes Técnicos (Hardening Checklist)

### 1. Mover tokens de localStorage a cookies httpOnly + Secure + SameSite ✅ INICIADO

**Estado**: En proceso de implementación

**Qué hace esta mejora**:
- Mitiga ataques XSS (Cross-Site Scripting) impidiendo que JavaScript acceda a tokens sensibles
- Cookies httpOnly no son accesibles desde el lado del cliente, incluso si el sitio está comprometido
- Cookies Secure solo se envían sobre HTTPS en producción
- SameSite=Lax protege contra CSRF (Cross-Site Request Forgery)

**Archivos creados**:
- ✅ `backend/src/middleware/secure-cookie.js` - Configuración de cookies seguras
- ✅ `backend/src/services/auth-cookie.service.js` - Servicio para manejo de tokens en cookies
- ✅ `backend/src/.env` - Variables de entorno con SESSION_SECRET generado
- ✅ `backend/src/.env.example` - Plantilla de configuración

**Instalaciones completadas**:
- ✅ `express-session@1.19.0` - Manejo de sesiones server-side
- ✅ `cookie-parser@1.4.7` - Parseo y manejo de cookies
- ✅ `uuid@14.0.3` - Generación de IDs únicos para tokens

**Archivos en proceso**:
- ⏳ Modificar `backend/src/index.js` para configurar sesión server-side
- ⏳ Actualizar `backend/src/routes/auth.routes.js` para issuance de cookies
- ⏳ Adaptar frontend para leer JWT de cookies en lugar de localStorage

### 2. CSRF Protection (pendiente)
- Implementar double-submit cookie pattern o SameSite=Strict + Secure

### 3. Rotación automática de JWT signing keys (pendiente)
- Implementar Key Management System (KMS) con rotación periódica

### 4. Cifrado en reposo para datos sensibles (pendiente)
- Usar columnas cifradas para PII o campos sensibles
- Configurar pgcrypto

### 5. MFA para administradores y propietarios (pendiente)
- Implementar TOTP/WebAuthn authentication

### 6. Alertas de seguridad (pendiente)
- Integración con monitoring (PagerDuty, Slack webhooks)

### 7. Retención y purga automática de datos (pendiente)
- Policies de retención en cumplimiento GDPR/ISO 27701

### 8. Tests de seguridad DAST (pendiente)
- OWASP ZAP scans en CI pipeline

### 9. npm audit bloqueo en CI (pendiente)
- Fail build si hay vulnerabilidades high/critical

---

**Fecha**: 28/11/2026  
**Punto actual en HARDENING.md**: Punto 1 - Migración de localStorage a cookies seguras
