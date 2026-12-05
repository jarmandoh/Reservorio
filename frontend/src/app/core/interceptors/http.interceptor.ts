import { HttpInterceptorFn, HttpErrorResponse } from '@angular/common/http';
import { inject } from '@angular/core';
import { Router } from '@angular/router';
import { catchError, throwError } from 'rxjs';
import { environment } from '../../../environments/environment';
import { ToastService } from '../services/toast.service';
import { AuthService } from '../services/auth.service';
import { SessionStore } from '../state/session.store';

/** Segundos que el usuario debe esperar tras un 429, si el backend los informa. */
export function retryAfterSeconds(err: HttpErrorResponse): number | null {
  const fromBody = Number(err.error?.retryAfter);
  if (Number.isFinite(fromBody) && fromBody > 0) return Math.ceil(fromBody);

  const retryAfterHeader = err.headers?.get('Retry-After');
  if (retryAfterHeader) {
    const seconds = Number(retryAfterHeader);
    if (Number.isFinite(seconds) && seconds > 0) return Math.ceil(seconds);

    const date = Date.parse(retryAfterHeader);
    if (!Number.isNaN(date)) {
      const diff = Math.ceil((date - Date.now()) / 1000);
      if (diff > 0) return diff;
    }
  }

  const resetHeader = Number(err.headers?.get('RateLimit-Reset'));
  if (Number.isFinite(resetHeader) && resetHeader > 0) return Math.ceil(resetHeader);

  return null;
}

/** Formatea una espera en segundos como texto legible en español. */
export function formatRetryWait(seconds: number): string {
  const total = Math.max(1, Math.round(seconds));
  if (total < 60) return `${total} segundo${total === 1 ? '' : 's'}`;

  const minutes = Math.ceil(total / 60);
  if (minutes < 60) return `${minutes} minuto${minutes === 1 ? '' : 's'}`;

  const hours = Math.floor(minutes / 60);
  const rest = minutes % 60;
  return rest ? `${hours} h ${rest} min` : `${hours} h`;
}

export const authInterceptor: HttpInterceptorFn = (req, next) => {
  const auth = inject(AuthService);

  // Solo para llamadas a la API
  const isApi = req.url.startsWith(environment.apiUrl) || req.url.startsWith('/api');
  if (isApi) {
    const isSessionExchange = req.url.includes('/auth/session');
    if (!isSessionExchange && req.headers.has('Authorization')) {
      req = req.clone({ headers: req.headers.delete('Authorization') });
    }

    const contextKey = auth.getActiveContextKey();
    if (contextKey && !req.headers.has('X-Auth-Context') && !isSessionExchange) {
      req = req.clone({ setHeaders: { 'X-Auth-Context': contextKey } });
    }

    req = req.clone({ withCredentials: true });

    // Propaga/correlaciona X-Request-Id si no existe
    if (!req.headers.has('X-Request-Id')) {
      const id =
        typeof crypto !== 'undefined' && (crypto as unknown as { randomUUID?: () => string }).randomUUID
          ? (crypto as unknown as { randomUUID: () => string }).randomUUID!()
          : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      req = req.clone({ setHeaders: { 'X-Request-Id': id } });
    }
  }

  return next(req);
};

let handlingSessionExpiry = false;

function isLoginAttempt(url: string): boolean {
  // Endpoints donde 401 significa credenciales inválidas, no sesión expirada
  if (url.includes('/auth/me') || url.includes('/auth/session')) return true;
  return (
    url.includes('/auth/admin') ||
    url.includes('/auth/owner/login') ||
    url.includes('/auth/owner/register') ||
    url.includes('/auth/customer/otp/request') ||
    url.includes('/auth/customer/otp/verify') ||
    url.includes('/auth/customer/magic-link/request') ||
    url.includes('/auth/customer/magic-link/verify') ||
    /\/businesses\/[^\/]+\/auth/.test(url)
  );
}

function getRedirectForExpiry(router: Router, role?: string, businessId?: string): string[] | null {
  const current = router.url || '/';

  // Si ya está en home, no redirigir de nuevo
  if (current === '/' || current === '') {
    return null;
  }

  // Al expirar la sesión de cliente, el destino coherente es su login. Evita
  // competir con CustomerHistoryComponent, que también gestiona el 401.
  if (
    role === 'customer' ||
    current.startsWith('/customer') ||
    current.startsWith('/dashboard') ||
    current.startsWith('/historial') ||
    current.startsWith('/favoritos') ||
    current.startsWith('/perfil')
  ) {
    return ['/usuario/auth'];
  }

  // Para las demás rutas protegidas, salir al inicio.
  if (
    role === 'admin' ||
    role === 'owner' ||
    role === 'customer' ||
    role === 'business-admin' ||
    current.startsWith('/admin') ||
    current.startsWith('/propietario') ||
    current.startsWith('/customer') ||
    current.startsWith('/negocio')
  ) {
    return ['/'];
  }

  // Para rutas públicas con sesión expirada en segundo plano, también redirige a home si había sesión
  // Si no había sesión (anónimo), el caller ya filtró hasRawSession, así que aquí siempre redirigimos a home
  return ['/'];
}

export const errorInterceptor: HttpInterceptorFn = (req, next) => {
  const router = inject(Router);
  const toast = inject(ToastService);
  const auth = inject(AuthService);
  const sessionStore = inject(SessionStore);

  return next(req).pipe(
    catchError((err: unknown) => {
      if (err instanceof HttpErrorResponse) {
        if (err.status === 401) {
          const url = req.url;
          const isRefresh = url.includes('/auth/refresh');
          const isLogin = isLoginAttempt(url);

          // Solo cerrar sesión si no es un intento de login fallido con credenciales incorrectas
          const shouldCloseSession = isRefresh || !isLogin;

          if (shouldCloseSession) {
            const contextKey = req.headers.get('X-Auth-Context') || auth.getActiveContextKey();
            if (!contextKey) {
              if (auth.hasStoredContexts()) {
                auth.clearAllAuthTokens();
                sessionStore.reset();
              }
              return throwError(() => err);
            }

            const role =
              contextKey === 'admin'
                ? 'admin'
                : contextKey === 'owner'
                  ? 'owner'
                  : contextKey === 'customer'
                    ? 'customer'
                    : 'business-admin';
            const businessId = contextKey.startsWith('business:') ? contextKey.slice('business:'.length) : undefined;
            if (contextKey) auth.clearContext(contextKey);
            if (!auth.hasStoredContexts()) sessionStore.reset();

            // Evita navegación y toast duplicados si varias peticiones responden 401.
            if (!handlingSessionExpiry) {
              handlingSessionExpiry = true;
              setTimeout(() => (handlingSessionExpiry = false), 2000);

              // Solo mostrar toast si realmente había sesión que cerrar.
              const redirect = getRedirectForExpiry(router, role || undefined, businessId || undefined);
              const message =
                err.error?.message || 'Token inválido o expirado. Sesión cerrada, vuelve a iniciar sesión.';

              toast.show(message, 'error');

              if (redirect) {
                router.navigate(redirect, { replaceUrl: true }).catch(() => {});
              }
            }
          } else {
            // Login fallido (credenciales incorrectas) -> no cerrar sesión, solo propagar error
            // El componente de login mostrará su propio mensaje
          }
        } else if (err.status === 429) {
          const waitSeconds = retryAfterSeconds(err);
          const baseMessage = err.error?.message || 'Demasiadas peticiones, inténtalo más tarde';
          const message = waitSeconds
            ? `${baseMessage} Podrás reintentarlo en ${formatRetryWait(waitSeconds)}.`
            : baseMessage;
          const duration = waitSeconds ? Math.min(15000, Math.max(6000, waitSeconds * 1000)) : 6000;

          toast.show(message, 'error', duration);
        } else if (err.status >= 500) {
          // Evita spam en GETs públicos cacheables
          if (!req.url.includes('/businesses') || req.method !== 'GET') {
            toast.show('Error del servidor, intenta de nuevo', 'error');
          }
        }
      }
      return throwError(() => err);
    })
  );
};
