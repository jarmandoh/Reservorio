# Plan: suscripciones y publicación de negocios

## Objetivo

Publicar negocios únicamente mientras tengan una suscripción vigente, salvo durante los periodos gratuitos configurados por un administrador. El uso del catálogo y la reserva/consulta para clientes seguirá siendo gratuito. Los propietarios podrán crear y administrar productos de sus negocios desde el frontend.

## Seguimiento: directorio, reservas y contactos

- [x] Revisar el flujo existente de reservas, el perfil del negocio y las validaciones de contraseña.
- [x] Desactivar reservas por defecto y crear el flujo de configuración/activación para propietarios.
- [x] Permitir decidir en el módulo de reservas si se cobra al reservar; mantenerlo desactivado por defecto.
- [x] Configurar y respetar los canales de contacto que cada negocio habilite.
- [x] Mantener el producto como directorio de productos y servicios profesionales y artesanales, sin forzar reservas.
- [x] Reducir a 9 caracteres el mínimo de contraseña en formularios y validaciones del backend.
- [x] Ejecutar pruebas de API/UI, build y revisar el diff; actualizar este seguimiento con resultados.

## Estado actual revisado

- Frontend Angular standalone con áreas separadas para administración, propietarios y clientes.
- API Express con PostgreSQL (conexión `pg`) y esquema idempotente en `backend/db/init.sql`; no hay carpeta de migraciones Supabase.
- Existen pagos Stripe para reservas, pero su uso depende de configuración del servidor; se debe reutilizar el patrón de checkout/webhook sin confundir pagos de reservas con pagos de suscripción.
- El esquema ya tiene `products`, endpoints protegidos para crear/editar/desactivar productos, y el panel de administración del negocio ya incluye un formulario de alta/edición con carga de imagen. Se conserva esa implementación y se verifica su compatibilidad con el nuevo control de publicación.
- La publicación pública consulta negocios activos; se debe comprobar la suscripción desde backend, no confiar en controles de interfaz.
- Existe una tabla de notificaciones y autorización de administrador/propietario en el backend.

## Diseño funcional propuesto

1. **Planes de suscripción**
   - Tres compromisos: 1 mes, 6 meses y 12 meses, con renovación manual mensual mediante transferencia.
   - Guardar el precio mensual, moneda, porcentaje de descuento, beneficios y estado habilitado en base de datos, con configuración desde administración. No permitir vender planes sin precio mensual.
   - Descuentos aprobados: 0%, 10% y 20%; mostrar flexibilidad mensual, ahorro semestral y menor costo mensual anual. El importe cobrado será el mensual configurado para el plan, calculado en el servidor.
2. **Cobro y vigencia**
   - Crear pagos de suscripción separados de pagos de reservas, con referencia de transferencia y confirmación/rechazo por un administrador.
   - Cada aprobación cubre un periodo mensual; los planes de 6 y 12 meses conservan su descuento mientras se mantenga el compromiso, con renovación y confirmación manual cada mes.
   - No publicar suscripciones pendientes o vencidas. Mantener el acceso a la administración para renovar y mostrar días restantes al propietario.
3. **Publicación y registro gratuito**
   - Hacer que la consulta pública requiera negocio activo y suscripción vigente, o un periodo de registro/publicación gratuita vigente.
   - El administrador podrá programar el periodo gratuito con fecha/hora de inicio y fin; una fecha única se representa como un rango de ese día.
   - El registro de cuenta de propietario y el acceso de clientes permanecen gratuitos. Si el negocio se crea dentro de la ventana gratuita, recibe un mes de publicación gratuita desde su creación. Los negocios existentes sin suscripción vigente no reciben una gracia automática y deberán activar un plan para mantenerse publicados.
4. **Administración**
   - UI para configurar precios/beneficios de los tres planes, programar la ventana de registro gratuito, revisar/confirmar pagos y enviar notificaciones a propietarios (globales o individuales).
   - Registrar estados de entrega de notificaciones en el patrón existente.
5. **Panel del propietario**
   - Mostrar estado, plan, fecha de expiración y tiempo restante; permitir solicitar/renovar plan y registrar referencia de transferencia.
   - Mantener la gestión de productos existente (alta, edición, activación/desactivación) con la API y carga de imágenes disponibles.
6. **Backend, persistencia y seguridad**
   - Extender el esquema idempotente con planes, suscripciones, pagos de suscripción y configuración de la ventana gratuita; conservar índices, restricciones, RLS y políticas alineadas con los roles usados por `backend/src/db.js`.
   - Añadir endpoints protegidos para planes, checkout/confirmación, lectura de suscripción del propietario, administración de configuración/notificaciones y reglas de publicación.
   - Mantener los negocios y pagos de reservas existentes, sin convertir esos pagos en suscripciones; los negocios existentes sin una suscripción vigente no se consideran pagados por defecto.
7. **Verificación**
   - Pruebas backend para permisos, ventana gratuita, negocio vencido/vigente, idempotencia, importes calculados en servidor y notificaciones.
   - Pruebas frontend para visualización de vigencia, cambio de plan y gestión de productos.
   - Ejecutar pruebas focalizadas y builds de backend/frontend; validar SQL contra la configuración disponible.

## Decisiones aprobadas y configuración operativa

- Método: transferencia con aprobación manual de un administrador; no se reutilizará el pago Stripe de reservas.
- Precios mensuales configurables en el panel; planes no vendibles hasta que el administrador introduzca un precio válido.
- Descuentos acordados: 0%, 10% y 20% para 1, 6 y 12 meses, respectivamente.
- Ventana gratuita acordada: un negocio creado mientras la ventana esté vigente podrá publicarse gratis por un mes desde su creación.
- Los compromisos de 6/12 meses se cobran y renuevan mes a mes por transferencia; el descuento aplica mientras se conserva el compromiso.
- Para recibir y revisar pagos, el despliegue debe configurar `TRANSFER_BANK`, `TRANSFER_BENEFICIARY` y `TRANSFER_IBAN`; sin esos valores los propietarios pueden consultar los planes, pero no enviar solicitudes de pago.

## Orden de implementación

- [x] Añadir persistencia y límites de acceso para los compromisos de suscripción y su renovación mensual.
- [x] Extender esquema y servicios backend con reglas de suscripción/publicación.
- [x] Añadir rutas, validaciones, permisos, revisión manual de pagos y notificaciones.
- [x] Añadir vistas y servicios Angular de administración y propietario.
- [x] Verificar la creación y gestión de productos existente en el panel del propietario.
- [x] Probar el backend (213 pruebas aprobadas, 3 omitidas) y frontend (87 pruebas aprobadas); el build Angular pasa con advertencias de presupuesto de bundles.
- [x] Validar `backend/db/init.sql` contra PostgreSQL antes de desplegar (`pnpm db:migrate` aplicado; `/health` conectado y `GET /api/businesses?page=1&pageSize=12` responde correctamente en local).
