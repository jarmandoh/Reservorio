import { Injectable, signal, computed, inject } from '@angular/core';
import { Observable, firstValueFrom, from, of, throwError } from 'rxjs';
import { catchError, map, tap, switchMap } from 'rxjs/operators';
import { ApiResponse, Customer } from '../models/reservation.model';
import { Business } from '../models/business.model';
import { Owner, OwnerAuthPayload } from '../models/owner.model';
import { SessionStore } from '../state/session.store';
import { ApiService, AuthContext, AuthSessionData } from './api.service';
import { StorageService } from './storage.service';
import { SupabaseAuthService } from './supabase-auth.service';

const SESSION_KEY = 'reservorio_unlocked';
const PIN_KEY = 'reservorio_admin_pin';
const ADMIN_JWT = 'reservorio_admin_jwt';
const OWNER_JWT = 'reservorio_owner_jwt';
const CUSTOMER_JWT = 'reservorio_customer_jwt';
const BUSINESS_PREFIX = 'negocio_jwt_';
const CONTEXTS_KEY = 'reservorio_session_contexts';
const ACTIVE_CONTEXT_KEY = 'reservorio_active_context';
const DEFAULT_PIN = '1234';

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly api = inject(ApiService);
  private readonly sessionStore = inject(SessionStore);
  private readonly storage = inject(StorageService);
  readonly supabase = inject(SupabaseAuthService);
  private _unlocked = signal(this.storage.getItem(SESSION_KEY) === '1');
  private _tokenVersion = signal(0);

  constructor() {
    this.purgeInvalidTokens();
  }

  readonly isUnlocked = computed(() => this._unlocked());
  readonly isOwnerUnlocked = computed(() => (this._tokenVersion(), !!this.getOwnerToken()));
  readonly isCustomerUnlocked = computed(() => (this._tokenVersion(), !!this.getCustomerToken()));

  get storedPin(): string {
    return this.storage.getItem(PIN_KEY, 'local') ?? DEFAULT_PIN;
  }

  login(pin: string): boolean {
    if (pin === this.storedPin) {
      this.storage.setItem(SESSION_KEY, '1');
      this._unlocked.set(true);
      this.sessionStore.setAdminAuthenticated(true);
      this.sessionStore.setAuthenticated(true);
      return true;
    }
    return false;
  }

  logout(): void {
    this.api.logoutSession().subscribe();
    void this.supabase.signOut();
    this.clearAllAuthTokens();
    this.storage.removeItem(SESSION_KEY);
    this._unlocked.set(false);
  }

  /** Elimina del navegador los contextos locales y resetea el store. */
  clearAllAuthTokens(): void {
    this.storage.removeItem(ADMIN_JWT);
    this.storage.removeItem(OWNER_JWT);
    this.storage.removeItem(CUSTOMER_JWT, 'local');
    this.clearAllBusinessTokens();
    this.storage.removeItem(CONTEXTS_KEY, 'local');
    this.storage.removeItem(ACTIVE_CONTEXT_KEY, 'local');
    this._unlocked.set(false);
    this.sessionStore.reset();
    this._tokenVersion.update(version => version + 1);
  }

  hasActiveSession(): boolean {
    return this.isUnlocked() || this.hasStoredContexts();
  }

  /** Elimina todos los contextos de negocio almacenados localmente. */
  clearAllBusinessTokens(): void {
    try {
      const toRemove: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (key?.startsWith(BUSINESS_PREFIX)) toRemove.push(key);
      }
      toRemove.forEach(k => this.storage.removeItem(k));
    } catch {
      // SSR / storage no disponible
    }
  }

  /**
   * Retira credenciales Bearer guardadas por la versión anterior del cliente.
   * Los únicos valores conservados son identificadores de contexto no secretos.
   */
  purgeInvalidTokens(): string[] {
    const purged: string[] = [];

    const check = (key: string, expected: string, storage: 'local' | 'session') => {
      const value = this.storage.getItem(key, storage);
      if (value && value !== expected) {
        this.storage.removeItem(key, storage);
        purged.push(key);
      }
    };

    check(ADMIN_JWT, 'admin', 'session');
    check(OWNER_JWT, 'owner', 'session');
    check(CUSTOMER_JWT, 'customer', 'local');

    try {
      const keys: string[] = [];
      for (let i = 0; i < sessionStorage.length; i++) {
        const k = sessionStorage.key(i);
        if (k?.startsWith(BUSINESS_PREFIX)) keys.push(k!);
      }
      keys.forEach(k => {
        const businessId = k.slice(BUSINESS_PREFIX.length);
        if (this.storage.getItem(k) !== `business:${businessId}`) {
          this.storage.removeItem(k);
          purged.push(k);
        }
      });
    } catch {
      // storage no disponible
    }

    return purged;
  }

  getActiveContextKey(): string | null {
    const active = this.storage.getItem(ACTIVE_CONTEXT_KEY, 'local');
    if (active && this.hasContextKey(active)) return active;
    return (
      this.storage.getItem(ADMIN_JWT) ||
      this.storage.getItem(OWNER_JWT) ||
      this.storage.getItem(CUSTOMER_JWT, 'local') ||
      this.getStoredBusinessContext()
    );
  }

  hasStoredContexts(): boolean {
    return Boolean(
      this.storage.getItem(ADMIN_JWT) ||
      this.storage.getItem(OWNER_JWT) ||
      this.storage.getItem(CUSTOMER_JWT, 'local') ||
      this.getStoredBusinessContext()
    );
  }

  clearContext(contextKey: string): void {
    if (contextKey === 'admin') this.clearAdminToken();
    else if (contextKey === 'owner') this.clearOwnerToken();
    else if (contextKey === 'customer') this.clearCustomerToken();
    else if (contextKey.startsWith('business:')) this.clearBusinessToken(contextKey.slice('business:'.length));
  }

  private rememberSession(data: AuthSessionData): void {
    this.rememberContexts(data.contexts, data.context.contextKey);
  }

  private rememberContexts(contexts: AuthContext[], activeContextKey: string): void {
    this.storage.setItem(CONTEXTS_KEY, JSON.stringify(contexts), 'local');
    this.storage.removeItem(ADMIN_JWT);
    this.storage.removeItem(OWNER_JWT);
    this.storage.removeItem(CUSTOMER_JWT, 'local');
    this.clearAllBusinessTokens();

    for (const context of contexts) {
      if (context.role === 'admin') this.storage.setItem(ADMIN_JWT, context.contextKey);
      else if (context.role === 'owner') this.storage.setItem(OWNER_JWT, context.contextKey);
      else if (context.role === 'customer') this.storage.setItem(CUSTOMER_JWT, context.contextKey, 'local');
      else if (context.businessId) {
        this.storage.setItem(`${BUSINESS_PREFIX}${context.businessId}`, context.contextKey);
      }
    }

    const activeContext = contexts.some(context => context.contextKey === activeContextKey)
      ? activeContextKey
      : contexts[0]?.contextKey;
    if (activeContext) this.storage.setItem(ACTIVE_CONTEXT_KEY, activeContext, 'local');
    else this.storage.removeItem(ACTIVE_CONTEXT_KEY, 'local');
    this.sessionStore.setAdminAuthenticated(contexts.some(context => context.role === 'admin'));
    this.sessionStore.setOwnerAuthenticated(contexts.some(context => context.role === 'owner'));
    this.sessionStore.setAuthenticated(contexts.length > 0);
    this._tokenVersion.update(version => version + 1);
  }

  private storeContext(context: AuthContext): void {
    const contexts = this.getStoredContexts().filter(item => item.contextKey !== context.contextKey);
    this.rememberContexts([...contexts, context], context.contextKey);
  }

  private removeContext(contextKey: string): void {
    const contexts = this.getStoredContexts().filter(context => context.contextKey !== contextKey);
    this.storage.setItem(CONTEXTS_KEY, JSON.stringify(contexts), 'local');
    if (contextKey === 'admin') this.storage.removeItem(ADMIN_JWT);
    else if (contextKey === 'owner') this.storage.removeItem(OWNER_JWT);
    else if (contextKey === 'customer') this.storage.removeItem(CUSTOMER_JWT, 'local');
    else if (contextKey.startsWith('business:')) {
      this.storage.removeItem(`${BUSINESS_PREFIX}${contextKey.slice('business:'.length)}`);
    }

    if (this.storage.getItem(ACTIVE_CONTEXT_KEY, 'local') === contextKey) {
      this.storage.removeItem(ACTIVE_CONTEXT_KEY, 'local');
    }
    this.sessionStore.setAdminAuthenticated(contexts.some(context => context.role === 'admin'));
    this.sessionStore.setOwnerAuthenticated(contexts.some(context => context.role === 'owner'));
    this.sessionStore.setAuthenticated(contexts.length > 0);
    this._tokenVersion.update(version => version + 1);
  }

  private getStoredContexts(): AuthContext[] {
    const stored = this.storage.getItem(CONTEXTS_KEY, 'local');
    if (!stored) return [];
    try {
      const contexts: unknown = JSON.parse(stored);
      return Array.isArray(contexts)
        ? contexts.filter(
            (context): context is AuthContext =>
              !!context &&
              typeof context === 'object' &&
              typeof (context as AuthContext).contextKey === 'string' &&
              typeof (context as AuthContext).role === 'string'
          )
        : [];
    } catch {
      return [];
    }
  }

  private hasContextKey(contextKey: string): boolean {
    return (
      this.getStoredContexts().some(context => context.contextKey === contextKey) ||
      this.storage.getItem(ADMIN_JWT) === contextKey ||
      this.storage.getItem(OWNER_JWT) === contextKey ||
      this.storage.getItem(CUSTOMER_JWT, 'local') === contextKey ||
      (contextKey.startsWith('business:') &&
        this.storage.getItem(`${BUSINESS_PREFIX}${contextKey.slice('business:'.length)}`) === contextKey)
    );
  }

  private getStoredBusinessContext(): string | null {
    try {
      for (let i = 0; i < sessionStorage.length; i++) {
        const key = sessionStorage.key(i);
        if (key?.startsWith(BUSINESS_PREFIX)) {
          const value = this.storage.getItem(key);
          if (value) return value;
        }
      }
    } catch {
      return null;
    }
    return null;
  }

  changePin(current: string, next: string): boolean {
    if (current !== this.storedPin) return false;
    if (!/^\d{4}$/.test(next)) return false;
    this.storage.setItem(PIN_KEY, next, 'local');
    return true;
  }

  // ── Auth flows ───────────────────────────────────────────────────────

  loginAdmin(pin: string): Observable<ApiResponse<AuthSessionData>> {
    return this.api.loginAdmin(pin).pipe(
      tap(res => {
        if (res.data?.context) this.rememberSession(res.data);
      }),
      catchError(err => {
        this.clearAdminToken();
        return throwError(() => err);
      })
    );
  }

  loginBusiness(businessId: string, pin: string): Observable<ApiResponse<AuthSessionData & { business: Business }>> {
    return this.api.loginBusiness(businessId, pin).pipe(
      tap(res => {
        if (res.data?.context) this.rememberSession(res.data);
      }),
      catchError(err => {
        this.clearBusinessToken(businessId);
        return throwError(() => err);
      })
    );
  }

  activateSupabaseSession(): Observable<'customer' | 'owner' | 'admin'> {
    return from(this.supabase.getSession()).pipe(
      switchMap(({ data, error }) => {
        if (error || !data.session?.access_token) return throwError(() => error ?? new Error('No hay sesión activa'));
        return this.api.exchangeSupabaseSession(data.session.access_token).pipe(
          map(response => {
            const session = response.data;
            if (!session) throw new Error('No se pudo crear una sesión de Reservorio');
            this.rememberSession(session);
            const role = session.context.role;
            if (role === 'admin' || role === 'owner' || role === 'customer') return role;
            throw new Error('Tu cuenta no tiene un rol habilitado');
          })
        );
      })
    );
  }

  loginWithGoogle(role: 'customer' | 'owner' | 'admin' = 'customer'): Observable<void> {
    return from(this.supabase.signInWithGoogle(`${window.location.origin}/auth/callback?role=${role}`)).pipe(
      map(({ error }) => {
        if (error) throw error;
        return undefined;
      })
    );
  }

  requestRoleMagicLink(email: string): Observable<void> {
    return from(this.supabase.signInWithMagicLink(email, `${window.location.origin}/auth/callback`, false)).pipe(
      map(({ error }) => {
        if (error) throw error;
        return undefined;
      })
    );
  }

  requestEmailOtp(email: string, shouldCreateUser = false): Observable<void> {
    return from(this.supabase.signInWithOtp(email, shouldCreateUser)).pipe(
      map(({ error }) => {
        if (error) throw error;
        return undefined;
      })
    );
  }

  verifyEmailOtp(email: string, code: string, role: 'customer' | 'owner' | 'admin' = 'customer'): Observable<string> {
    return from(this.supabase.verifyEmailOtp(email, code)).pipe(
      switchMap(({ data, error }) => {
        if (error || !data.session?.access_token)
          return throwError(() => error ?? new Error('No se pudo verificar el código'));
        return this.api.exchangeSupabaseSession(data.session.access_token, role).pipe(
          map(response => {
            const session = response.data;
            if (!session || session.context.role !== role)
              throw new Error('Esta cuenta no tiene permisos para este tipo de acceso.');
            this.rememberSession(session);
            return session.context.contextKey;
          })
        );
      })
    );
  }

  loginWithPassword(
    email: string,
    password: string,
    role: 'customer' | 'owner' | 'admin' = 'customer'
  ): Observable<string> {
    return from(this.supabase.signInWithPassword(email, password)).pipe(
      switchMap(({ data, error }) => {
        if (error?.code === 'invalid_credentials' || error?.message === 'Invalid login credentials') {
          return throwError(
            () =>
              new Error(
                'El correo o la contraseña no coinciden. Si creaste tu cuenta con un código de acceso, restablece tu contraseña.'
              )
          );
        }
        if (error || !data.session?.access_token) return throwError(() => error ?? new Error('Credenciales inválidas'));
        return this.api.exchangeSupabaseSession(data.session.access_token, role).pipe(
          map(response => {
            const session = response.data;
            if (!session || session.context.role !== role)
              throw new Error('Esta cuenta no tiene permisos para este tipo de acceso.');
            this.rememberSession(session);
            return session.context.contextKey;
          })
        );
      })
    );
  }

  loginOwner(email: string, password: string): Observable<ApiResponse<AuthSessionData & { owner?: Owner }>> {
    if (this.supabase.enabled) {
      return this.loginWithPassword(email, password, 'owner').pipe(
        map(() => {
          const contexts = this.getStoredContexts();
          const context = contexts.find(item => item.role === 'owner');
          if (!context) throw new Error('No se pudo recuperar el contexto de propietario');
          return { ok: true, status: 200, data: { context, contexts } };
        }),
        catchError(err => {
          this.clearOwnerToken();
          return throwError(() => err);
        })
      );
    }

    return this.api.loginOwner(email, password).pipe(
      tap(res => {
        if (res.data?.context) this.rememberSession(res.data);
      }),
      catchError(err => {
        this.clearOwnerToken();
        return throwError(() => err);
      })
    );
  }

  registerOwner(
    payload: OwnerAuthPayload
  ): Observable<
    ApiResponse<{ context?: AuthContext; contexts?: AuthContext[]; owner?: Owner; confirmationRequired?: boolean }>
  > {
    if (!this.supabase.enabled) {
      return this.api.registerOwner(payload).pipe(
        tap(res => {
          if (res.data?.context && res.data.contexts) {
            this.rememberSession({ context: res.data.context, contexts: res.data.contexts });
          }
        }),
        catchError(err => {
          this.clearOwnerToken();
          return throwError(() => err);
        })
      );
    }
    return this.api.registerOwner(payload).pipe(
      map(() => payload),
      // Primero se crea el registro interno; después Supabase crea la identidad verificada.
      switchMap(owner =>
        from(this.supabase.signUp(owner.email, owner.password, owner.name)).pipe(
          switchMap(({ data, error }) => {
            if (error) return throwError(() => error);
            if (!data.session?.access_token) {
              return of({
                ok: true,
                status: 201,
                data: { confirmationRequired: true },
              });
            }
            return this.api.exchangeSupabaseSession(data.session.access_token, 'owner').pipe(
              map(session => {
                if (!session.data) throw new Error('No se pudo crear una sesión de Reservorio');
                this.rememberSession(session.data);
                return { ok: true, status: 201, data: { ...session.data, confirmationRequired: false } };
              })
            );
          })
        )
      ),
      catchError(err => {
        this.clearOwnerToken();
        return throwError(() => err);
      })
    );
  }

  registerCustomerWithPassword(
    email: string,
    password: string,
    name: string
  ): Observable<ApiResponse<{ context?: AuthContext; contexts?: AuthContext[]; confirmationRequired?: boolean }>> {
    return from(this.supabase.signUp(email, password, name)).pipe(
      switchMap(({ data, error }) => {
        if (error) return throwError(() => error);
        if (!data.session?.access_token) {
          return of({ ok: true, status: 201, data: { confirmationRequired: true } });
        }
        return this.api.exchangeSupabaseSession(data.session.access_token, 'customer').pipe(
          map(session => {
            if (!session.data) throw new Error('No se pudo crear una sesión de Reservorio');
            this.rememberSession(session.data);
            return { ok: true, status: 201, data: { ...session.data, confirmationRequired: false } };
          })
        );
      })
    );
  }

  resendConfirmation(email: string): Observable<void> {
    return from(this.supabase.resendConfirmation(email)).pipe(
      map(({ error }) => {
        if (error) throw error;
        return undefined;
      }),
      catchError(err => throwError(() => (err instanceof Error ? err : new Error('No se pudo reenviar el correo.'))))
    );
  }

  requestPasswordReset(email: string, role: 'customer' | 'owner' = 'customer'): Observable<void> {
    return from(this.supabase.resetPasswordForEmail(email, role)).pipe(
      map(({ error }) => {
        if (error) throw error;
        return undefined;
      })
    );
  }

  updatePassword(newPassword: string): Observable<void> {
    return from(this.supabase.updatePassword(newPassword)).pipe(
      map(({ error }) => {
        if (error) throw error;
        return undefined;
      }),
      catchError(err =>
        throwError(() => (err instanceof Error ? err : new Error('No se pudo actualizar la contraseña.')))
      )
    );
  }

  requestCustomerOtp(email: string): Observable<ApiResponse<{ message?: string; debugCode?: string }>> {
    if (this.supabase.enabled) {
      return from(this.supabase.signInWithOtp(email, true)).pipe(
        map(({ error }) => {
          if (error) throw error;
          return {
            ok: true,
            status: 200,
            data: { message: 'Si el correo está registrado, recibirás un código de acceso.' },
          };
        })
      );
    }
    return this.api.requestCustomerOtp(email);
  }

  loginCustomerWithOtp(
    email: string,
    code: string
  ): Observable<ApiResponse<AuthSessionData & { customer?: Customer }>> {
    if (this.supabase.enabled) {
      return this.verifyEmailOtp(email, code, 'customer').pipe(
        map(() => {
          const contexts = this.getStoredContexts();
          const context = contexts.find(item => item.role === 'customer');
          if (!context) throw new Error('No se pudo recuperar el contexto de cliente');
          return { ok: true, status: 200, data: { context, contexts } };
        }),
        catchError(err => {
          this.clearCustomerToken();
          return throwError(() => err);
        })
      );
    }
    return this.api.verifyCustomerOtp(email, code).pipe(
      tap(res => {
        if (res.data?.context) this.rememberSession(res.data);
      }),
      catchError(err => {
        this.clearCustomerToken();
        return throwError(() => err);
      })
    );
  }

  requestCustomerMagicLink(email: string): Observable<ApiResponse<{ message?: string; debugToken?: string }>> {
    if (this.supabase.enabled) {
      return from(this.supabase.signInWithMagicLink(email, `${window.location.origin}/customer/verify`, true)).pipe(
        map(({ error }) => {
          if (error) throw error;
          return {
            ok: true,
            status: 200,
            data: { message: 'Si el correo está registrado, recibirás un enlace de acceso.' },
          };
        }),
        catchError(err => throwError(() => err))
      );
    }
    return this.api.requestCustomerMagicLink(email);
  }

  redeemCustomerMagicLink(token: string): Observable<ApiResponse<AuthSessionData & { customer?: Customer }>> {
    if (this.supabase.enabled) {
      return from(this.supabase.getSession()).pipe(
        switchMap(({ data, error }) => {
          if (error || !data.session?.access_token) throw error ?? new Error('El enlace no pudo validarse');
          return this.api.exchangeSupabaseSession(data.session.access_token, 'customer').pipe(
            map(session => {
              if (!session.data) throw new Error('No se pudo crear una sesión de Reservorio');
              this.rememberSession(session.data);
              return session;
            })
          );
        })
      );
    }
    return this.api.verifyCustomerMagicLink(token).pipe(
      tap(res => {
        if (res.data?.context) this.rememberSession(res.data);
      }),
      catchError(err => {
        this.clearCustomerToken();
        return throwError(() => err);
      })
    );
  }

  // ── Context references (not credentials) ──────────────────────────────

  getAdminToken(): string | null {
    return this.storage.getItem(ADMIN_JWT) === 'admin' ? 'admin' : null;
  }

  setAdminToken(_credential: string): void {
    this.storeContext({ contextKey: 'admin', role: 'admin' });
    this.sessionStore.setAdminAuthenticated(true);
  }

  clearAdminToken(): void {
    this.removeContext('admin');
    this.storage.removeItem(SESSION_KEY);
    this._unlocked.set(false);
    this.sessionStore.setAdminAuthenticated(false);
    if (!this.hasStoredContexts()) {
      this.sessionStore.setAuthenticated(false);
    }
  }

  getOwnerToken(): string | null {
    return this.storage.getItem(OWNER_JWT) === 'owner' ? 'owner' : null;
  }

  setOwnerToken(_credential: string): void {
    this.storeContext({ contextKey: 'owner', role: 'owner' });
    this.sessionStore.setOwnerAuthenticated(true);
  }

  clearOwnerToken(): void {
    this.removeContext('owner');
    this.sessionStore.setOwnerAuthenticated(false);
    if (!this.hasStoredContexts()) {
      this.sessionStore.setAuthenticated(false);
    }
  }

  getOwnerPayload(): { ownerId?: string; role?: string; [key: string]: unknown } | null {
    if (!this.getOwnerToken()) return null;
    const context = this.getStoredContexts().find(item => item.contextKey === 'owner');
    return context ? { ...context } : { role: 'owner' };
  }

  // ── Customer context ──────────────────────────────────────────────────

  getCustomerToken(): string | null {
    return this.storage.getItem(CUSTOMER_JWT, 'local') === 'customer' ? 'customer' : null;
  }

  setCustomerToken(_credential: string): void {
    this.storeContext({ contextKey: 'customer', role: 'customer' });
  }

  clearCustomerToken(): void {
    this.removeContext('customer');
    if (!this.hasStoredContexts()) {
      this.sessionStore.setAuthenticated(false);
    }
  }

  getCustomerPayload(): { customerId?: string; role?: string; [key: string]: unknown } | null {
    if (!this.getCustomerToken()) return null;
    const context = this.getStoredContexts().find(item => item.contextKey === 'customer');
    return context ? { ...context } : { role: 'customer' };
  }

  // ── Business context ──────────────────────────────────────────────────

  getBusinessToken(businessId: string): string | null {
    const contextKey = `business:${businessId}`;
    return this.storage.getItem(`${BUSINESS_PREFIX}${businessId}`) === contextKey ? contextKey : null;
  }

  setBusinessToken(businessId: string, _credential: string): void {
    this.storeContext({ contextKey: `business:${businessId}`, role: 'business-admin', businessId });
  }

  clearBusinessToken(businessId: string): void {
    this.removeContext(`business:${businessId}`);
    if (!this.hasStoredContexts()) {
      this.sessionStore.setAuthenticated(false);
    }
  }

  isBusinessUnlocked(businessId: string): boolean {
    return !!this.getBusinessToken(businessId);
  }

  // ── Session lifecycle ─────────────────────────────────────────────────

  refreshSession(): Observable<void> {
    const contextKey = this.getActiveContextKey();
    if (!contextKey) return of(undefined);

    if (typeof navigator !== 'undefined' && navigator.locks) {
      return from(
        navigator.locks.request('reservorio-session-refresh', async () => {
          await firstValueFrom(this.rotateSession(contextKey));
        })
      );
    }

    return this.rotateSession(contextKey);
  }

  private rotateSession(contextKey: string): Observable<void> {
    return this.api.refreshToken(contextKey).pipe(
      tap(res => {
        if (res.data?.contexts) this.rememberContexts(res.data.contexts, contextKey);
      }),
      map(() => undefined),
      catchError(err => {
        if (err?.status === 401) this.clearContext(contextKey);
        return err?.status === 401 ? of(undefined) : throwError(() => err);
      })
    );
  }
}
