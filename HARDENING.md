# Hardening de Reservorio — estado del proyecto

**Revisado:** 2026-12-05
**Alcance:** código, configuración versionada y CI del repositorio. La configuración de producción y las prácticas organizativas requieren verificación con sus responsables.

Este documento es un inventario técnico; no acredita certificación SOC 2, ISO 27001 ni ISO 27701, ni constituye una auditoría completa.

## 1. Controles implementados en el repositorio

### Identidad y autorización

- Supabase Auth se conserva como proveedor de identidad para las cuentas vinculadas. El JWT de Supabase solo se canjea en `/api/auth/session`; las rutas protegidas usan sesiones de Reservorio.
- Las rutas locales de administrador, propietario, negocio y cliente también crean sesiones de Reservorio. El login de propietarios usa bcrypt y el PIN administrativo se compara con bcrypt.
- Las rutas protegidas exigen la cookie de acceso `HttpOnly` y `X-Auth-Context`; el backend rechaza autenticación Bearer legacy. El acceso de 15 minutos es un JWT HS256 ligado a una sesión PostgreSQL activa y a un contexto autorizado.
- La cookie de refresh contiene un secreto opaco; PostgreSQL solo almacena su hash. La renovación rota el secreto de un solo uso y revoca la sesión si detecta replay. Una sesión puede contener contextos simultáneos de admin, propietario, cliente y negocio.
- Las cookies usan `SameSite=Lax`, `HttpOnly` y `Secure` en producción. Las operaciones inseguras que incluyen cookies requieren un `Origin` permitido; CORS permite credenciales y los encabezados de contexto necesarios.
- Las cuentas de propietarios y clientes se comprueban en cada solicitud protegida. Los contextos de admin/negocio tienen 12 horas de inactividad y un máximo de 24 horas; propietarios/clientes, 7 días de inactividad y 30 días de duración máxima.
- `backend/db/init.sql` habilita y fuerza RLS en las tablas de aplicación y de sesiones. El contexto de rol e identidad se configura por conexión desde el backend. Las claves idempotentes de pagos se limitan a reservas accesibles por el cliente o negocio. La eficacia real depende también de que el rol PostgreSQL desplegado no sea superusuario ni tenga `BYPASSRLS`.

### Validación y abuso de solicitudes

- Se usa `express-validator` en las rutas que declaran validadores; existen utilidades de validación y sanitización. No se debe asumir que todas las rutas tienen cobertura idéntica.
- El parser JSON limita el cuerpo a 100 KB por defecto.
- Hay limitación global de solicitudes (60 por IP cada 15 minutos por defecto) y límites más estrictos para login (10), OTP/enlaces (30) y renovación (60). El límite global se puede configurar con `RATE_LIMIT_MAX`.
- Redis puede compartir el estado del rate limiter entre réplicas; sin Redis, el almacenamiento es en memoria por proceso.

### Transporte, cabeceras y CORS

- Express usa Helmet con CSP, HSTS, Referrer-Policy y Permissions-Policy. La CSP permite `unsafe-inline` para scripts y estilos.
- En producción, `/metrics` exige `Authorization: Bearer <METRICS_TOKEN>` y queda deshabilitado (`404`) si no se configura. El token configurado debe tener al menos 32 bytes.
- `frontend/nginx.conf` agrega cabeceras de seguridad y sirve el frontend en el proxy local. TLS se termina en la infraestructura configurada fuera de la aplicación.
- En producción el backend exige `CORS_ORIGINS` y un `FRONTEND_URL` HTTPS. `TRUST_PROXY` configura la confianza en el proxy inverso.
- CORS no sustituye autenticación ni autorización; las rutas protegidas deben validar ambas en el backend.

### Registro, datos personales y operaciones

- Pino emite logs estructurados y redacta campos sensibles conocidos. El middleware de auditoría enmascara correos y redacta claves sensibles; esto no equivale a una detección universal de PII.
- Existen endpoints autenticados para exportar y suprimir/anonimizar datos de cuenta, además de una página de privacidad. Su existencia no demuestra por sí sola el cumplimiento integral de derechos, retención o eliminación en copias secundarias.
- El repositorio incluye scripts de backup/restauración y documentación de simulacros. Programación, protección, copia externa y restauraciones deben configurarse y verificarse en cada entorno.
- El servicio systemd incluye `NoNewPrivileges`, `PrivateTmp`, `ProtectSystem` y `ProtectHome`.

### Pruebas y dependencias

- La CI ejecuta pruebas backend, incluida una suite con PostgreSQL, pruebas y compilación del frontend, y pruebas Playwright. La suite PostgreSQL cubre sesiones con múltiples contextos, rotación/replay, RLS y flujos reales de reservas y pagos.
- La CI ejecuta `pnpm audit --audit-level=moderate` mediante `pnpm run security:check`.
- La CI usa credenciales separadas para migraciones y ejecución; las pruebas RLS usan un rol de aplicación `NOSUPERUSER NOBYPASSRLS` y comprueban aislamiento entre negocios y clientes.
- Validación local del 2026-12-05: 46/46 suites backend y 239/239 pruebas con integración activada contra PostgreSQL 16 desechable; 89/89 pruebas frontend y compilación correctas. El build aún reporta presupuestos de bundles excedidos.

## 2. Riesgos y pendientes técnicos

### Prioridad inmediata

- [x] `.env.production.example` usa el rate limit predeterminado de 60 solicitudes/15 min.
- [x] `/metrics` exige token en producción y se deshabilita si no hay `METRICS_TOKEN`.
- [x] La CI comprueba aislamiento RLS con un rol de aplicación sin `SUPERUSER` ni `BYPASSRLS`.

### Autenticación y sesiones

- [x] **Migrar a cookies de sesión seguras y sesiones revocables.** Las rutas de autenticación emiten cookies HttpOnly; las rutas protegidas validan sesión y contexto contra PostgreSQL, y Bearer legacy queda rechazado.
- [x] **Reemplazar la renovación deslizante.** El refresh opaco se rota, se guarda como hash y un token consumido en replay revoca la sesión. La migración no mantiene una ventana para renovar JWT expirados.
- [ ] **Definir rotación y revocación de claves JWT.** La validación de producción exige `JWT_SECRET` de al menos 32 caracteres, pero el esquema actual no mantiene claves anteriores ni revoca tokens emitidos individualmente.
- [ ] **Evaluar MFA para cuentas administrativas y propietarias.**
- [ ] **Programar una purga periódica de sesiones vencidas/revocadas.** Actualmente la limpieza es oportunista al crear sesiones.

### Datos, monitoreo y proceso

- [ ] **Definir retención y purga verificable** para datos personales, logs, cachés y backups; ensayar exportación y supresión de extremo a extremo.
- [ ] **Verificar cifrado en reposo y gestión de claves** en el proveedor/host PostgreSQL. El repositorio no demuestra por sí solo el cifrado de discos o backups del entorno desplegado.
- [ ] **Considerar SAST/DAST en CI.** `pnpm audit` cubre avisos conocidos de dependencias, no sustituye esas pruebas.
- [ ] **Completar y evidenciar controles organizativos:** gestión y revisión periódica de accesos, respuesta a incidentes, continuidad/recuperación, proveedores, inventario/clasificación de información, formación y revisión de cambios.

## 3. Requisitos de despliegue que deben confirmarse

- [ ] Secretos únicos y fuertes en el gestor de secretos o entorno privado; no usar valores de ejemplo ni almacenar `.env` en Git.
- [ ] En producción, configurar `JWT_SECRET`, un `ADMIN_PIN_HASH` (o un `ADMIN_PIN` fuerte), `CORS_ORIGINS`, `FRONTEND_URL` HTTPS y `OTP_DEBUG=0`; confirmar los valores efectivos y que el arranque aplique las validaciones esperadas.
- [ ] Configurar un `METRICS_TOKEN` aleatorio de al menos 32 bytes si se necesita scraping en producción; confirmar además que el puerto del backend y `/metrics` no queden expuestos fuera de la red de monitoreo.
- [ ] Exponer públicamente solo el frontend y el proxy TLS; mantener PostgreSQL, Redis y el puerto del backend en red privada.
- [ ] Confirmar que el `DATABASE_URL` de producción usa un rol de aplicación de mínimo privilegio sin `SUPERUSER` ni `BYPASSRLS`.
- [ ] Activar Redis para límites compartidos si hay más de una réplica.
- [ ] Programar backups, protegerlos, configurar copia externa y completar simulacros de restauración en staging.
- [ ] Verificar en el entorno publicado cabeceras, TLS, acceso a `/metrics`, límites de solicitudes y permisos del rol PostgreSQL.

## 4. Referencias de implementación

- Backend y middleware: `backend/src/index.js`, `backend/src/middleware/auth.js`, `backend/src/middleware/jwt.js`, `backend/src/middleware/validation.js`.
- Roles y políticas RLS: `backend/src/db.js`, `backend/src/db-context.js`, `backend/db/init.sql`.
- Sesiones/cookies: `backend/src/services/session.service.js`, `backend/src/middleware/auth.js`, `backend/src/routes/auth.routes.js`, `frontend/src/app/core/services/auth.service.ts`, `frontend/src/app/core/services/supabase-auth.service.ts`.
- CI y configuración de despliegue: `.github/workflows/ci.yml`, `.env.production.example`, `frontend/nginx.conf`, `deploy/reservorio-backend.service`.
- Backups y simulacros: `backend/scripts/backup.sh`, `backend/scripts/backup-offsite.sh`, `backend/scripts/restore.sh`, `docs/RESTORE_DRILL.md`.
