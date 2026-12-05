import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { of, throwError } from 'rxjs';
import { firstValueFrom } from 'rxjs';
import { AuthService } from './auth.service';
import { ApiService } from './api.service';
import { SupabaseAuthService } from './supabase-auth.service';

describe('AuthService auth flows', () => {
  let service: AuthService;
  let loginOwnerSpy: ReturnType<typeof vi.fn>;
  let exchangeSessionSpy: ReturnType<typeof vi.fn>;
  let api: ApiService;
  let supabaseAuth: {
    enabled: boolean;
    accessToken: ReturnType<typeof signal<string | null>>;
    initialized: ReturnType<typeof signal<boolean>>;
    signInWithPassword: ReturnType<typeof vi.fn>;
  };

  beforeEach(() => {
    sessionStorage.clear();
    localStorage.clear();
    loginOwnerSpy = vi.fn();
    exchangeSessionSpy = vi.fn();
    api = {
      loginOwner: loginOwnerSpy,
      exchangeSupabaseSession: exchangeSessionSpy,
    } as unknown as ApiService;
    supabaseAuth = {
      enabled: false,
      accessToken: signal<string | null>(null),
      initialized: signal(true),
      signInWithPassword: vi.fn(),
    };

    TestBed.configureTestingModule({
      providers: [
        AuthService,
        { provide: ApiService, useValue: api },
        { provide: SupabaseAuthService, useValue: supabaseAuth },
      ],
    });
  });

  it('stores only the owner context after a successful login', () => {
    service = TestBed.inject(AuthService);
    const contexts = [{ contextKey: 'owner', role: 'owner', ownerId: 'owner-1' }];
    loginOwnerSpy.mockReturnValue(of({ data: { context: contexts[0], contexts }, ok: true, status: 200 } as any));

    service.loginOwner('owner@example.com', 'secret123').subscribe();

    expect(sessionStorage.getItem('reservorio_owner_jwt')).toBe('owner');
    expect(localStorage.getItem('reservorio_session_contexts')).toContain('owner-1');
  });

  it('purges an owner bearer token left by the legacy client', () => {
    sessionStorage.setItem('reservorio_owner_jwt', createToken(Date.now() / 1000 + 60));
    service = TestBed.inject(AuthService);

    expect(service.getOwnerToken()).toBeNull();
    expect(sessionStorage.getItem('reservorio_owner_jwt')).toBeNull();
  });

  it('removes a customer bearer token left by the legacy client', () => {
    localStorage.setItem('reservorio_customer_jwt', createToken(Date.now() / 1000 + 60));
    service = TestBed.inject(AuthService);

    expect(service.getCustomerToken()).toBeNull();
    expect(localStorage.getItem('reservorio_customer_jwt')).toBeNull();
  });

  it('clears a previous owner token and propagates login errors', () => {
    sessionStorage.setItem('reservorio_owner_jwt', 'owner');
    service = TestBed.inject(AuthService);
    const loginError = new Error('Credenciales incorrectas');
    loginOwnerSpy.mockReturnValue(throwError(() => loginError));
    const errorHandler = vi.fn();

    service.loginOwner('owner@example.com', 'incorrect').subscribe({ error: errorHandler });

    expect(sessionStorage.getItem('reservorio_owner_jwt')).toBeNull();
    expect(errorHandler).toHaveBeenCalledWith(loginError);
  });

  it('exchanges the Supabase token and stores only backend context metadata', async () => {
    supabaseAuth.enabled = true;
    supabaseAuth.signInWithPassword.mockResolvedValue({
      data: { session: { access_token: 'provider-secret-token' } },
      error: null,
    });
    exchangeSessionSpy.mockReturnValue(
      of({
        data: {
          context: { contextKey: 'owner', role: 'owner', ownerId: 'owner-1' },
          contexts: [{ contextKey: 'owner', role: 'owner', ownerId: 'owner-1' }],
        },
      })
    );
    service = TestBed.inject(AuthService);

    await firstValueFrom(service.loginWithPassword('ana@example.com', 'password123', 'owner'));

    expect(exchangeSessionSpy).toHaveBeenCalledWith('provider-secret-token', 'owner');
    expect(sessionStorage.getItem('reservorio_owner_jwt')).toBe('owner');
    expect(localStorage.getItem('reservorio_session_contexts')).not.toContain('provider-secret-token');
    expect(service.getOwnerPayload()?.ownerId).toBe('owner-1');
  });

  it('purges a Supabase bearer token instead of restoring it from browser storage', () => {
    const storedToken = createSupabaseToken(Date.now() / 1000 + 60);
    sessionStorage.setItem('reservorio_owner_jwt', storedToken);
    service = TestBed.inject(AuthService);

    expect(sessionStorage.getItem('reservorio_owner_jwt')).toBeNull();
  });

  it('explains how to recover when Supabase rejects valid-password login credentials', async () => {
    supabaseAuth.enabled = true;
    supabaseAuth.signInWithPassword.mockResolvedValue({
      data: { session: null },
      error: { code: 'invalid_credentials', message: 'Invalid login credentials' },
    });
    service = TestBed.inject(AuthService);

    await expect(firstValueFrom(service.loginWithPassword('ana@example.com', 'password123'))).rejects.toThrow(
      'Si creaste tu cuenta con un código de acceso, restablece tu contraseña.'
    );
  });
});

function createToken(exp: number): string {
  const payload = btoa(JSON.stringify({ exp })).replace(/=/g, '').replace(/\+/g, '-').replace(/\//g, '_');
  return `header.${payload}.signature`;
}

function createSupabaseToken(exp: number): string {
  const payload = btoa(JSON.stringify({ exp, iss: 'https://project.supabase.co/auth/v1' }))
    .replace(/=/g, '')
    .replace(/\+/g, '-')
    .replace(/\//g, '_');
  return `header.${payload}.signature`;
}
