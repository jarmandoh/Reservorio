import { CommonModule } from '@angular/common';
import { Component, DestroyRef, Input, OnChanges, SimpleChanges, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { AdminUser, AdminUserRole } from '../../core/models/admin-user.model';
import { ApiService } from '../../core/services/api.service';

type UserRoleFilter = 'all' | AdminUserRole;

@Component({
  selector: 'app-admin-users',
  standalone: true,
  imports: [CommonModule],
  template: `
    <div class="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 sm:p-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-display text-2xl font-semibold">Administración de usuarios</h2>
          <p class="mt-1 text-sm text-on-surface-variant">
            Edita los datos de contacto y controla el acceso de clientes y propietarios.
          </p>
        </div>
        <button type="button" class="btn-secondary btn-sm gap-2" (click)="load()" [disabled]="loading() || !token">
          <span class="material-icons-round text-base" [class.animate-spin]="loading()" aria-hidden="true"
            >refresh</span
          >
          Actualizar
        </button>
      </header>

      @if (token) {
        <div class="flex flex-wrap gap-x-6 gap-y-2 text-sm text-on-surface-variant" aria-live="polite">
          <span
            ><strong class="text-on-surface">{{ ownerCount() }}</strong> propietarios</span
          >
          <span
            ><strong class="text-on-surface">{{ customerCount() }}</strong> clientes</span
          >
          <span
            ><strong class="text-on-surface">{{ users().length }}</strong> cuentas en total</span
          >
        </div>

        <div class="flex flex-col gap-3 sm:flex-row">
          <label class="icon-field min-w-0 flex-1">
            <span class="material-icons-round" aria-hidden="true">search</span>
            <input
              type="search"
              class="form-input"
              placeholder="Buscar por nombre, correo o teléfono"
              aria-label="Buscar usuarios"
              [value]="query()"
              (input)="setQuery($event)"
            />
          </label>
          <label class="sr-only" for="admin-user-role">Filtrar por tipo de usuario</label>
          <select
            id="admin-user-role"
            class="form-select sm:w-52"
            [value]="roleFilter()"
            (change)="setRoleFilter($event)"
          >
            <option value="all">Todos los tipos</option>
            <option value="owner">Propietarios</option>
            <option value="customer">Clientes</option>
          </select>
        </div>
      }

      @if (!token) {
        <p class="py-8 text-center text-sm text-on-surface-variant" role="status">Validando acceso de administrador…</p>
      } @else if (error()) {
        <div class="rounded-xl bg-error-container p-4 text-sm text-error-on-container" role="alert">
          <p>{{ error() }}</p>
          <button type="button" class="mt-2 font-semibold underline underline-offset-2" (click)="load()">
            Intentar de nuevo
          </button>
        </div>
      } @else if (loading()) {
        <div class="flex flex-col gap-2" role="status" aria-label="Cargando usuarios">
          @for (row of [1, 2, 3, 4]; track row) {
            <div class="skeleton h-16 rounded-xl"></div>
          }
        </div>
      } @else if (!filteredUsers().length) {
        <div class="flex flex-col items-center gap-2 py-14 text-center">
          <span class="material-icons-round text-4xl text-outline-variant" aria-hidden="true">group_off</span>
          <h3 class="font-display font-semibold text-lg">
            {{ users().length ? 'No hay coincidencias' : 'Aún no hay usuarios registrados' }}
          </h3>
          <p class="text-sm text-on-surface-variant">
            {{ users().length ? 'Prueba con otro término o tipo de cuenta.' : 'Las nuevas cuentas aparecerán aquí.' }}
          </p>
        </div>
      } @else {
        @if (actionError()) {
          <p class="rounded-xl bg-error-container p-4 text-sm text-error-on-container" role="alert">
            {{ actionError() }}
          </p>
        }
        <div class="overflow-x-auto rounded-xl border border-outline-variant/30 bg-surface-lowest">
          <table class="w-full min-w-[54rem] text-left text-sm">
            <thead
              class="border-b border-outline-variant/30 bg-surface-low text-xs uppercase tracking-wide text-on-surface-variant"
            >
              <tr>
                <th scope="col" class="px-5 py-3 font-semibold">Usuario</th>
                <th scope="col" class="px-5 py-3 font-semibold">Tipo de cuenta</th>
                <th scope="col" class="px-5 py-3 font-semibold">Teléfono</th>
                <th scope="col" class="px-5 py-3 font-semibold">Estado</th>
                <th scope="col" class="px-5 py-3 font-semibold">Acciones</th>
              </tr>
            </thead>
            <tbody>
              @for (user of filteredUsers(); track user.role + user.id) {
                <tr class="border-b border-outline-variant/20 last:border-0 hover:bg-surface-low">
                  <td class="px-5 py-4">
                    <p class="font-medium text-on-surface">{{ user.name }}</p>
                    <p class="mt-0.5 text-on-surface-variant">{{ user.email }}</p>
                  </td>
                  <td class="px-5 py-4">
                    <span
                      class="inline-flex rounded-full px-2.5 py-1 text-xs font-semibold"
                      [class.bg-primary-fixed]="user.role === 'owner'"
                      [class.text-primary]="user.role === 'owner'"
                      [class.bg-surface-container]="user.role === 'customer'"
                      [class.text-on-surface-variant]="user.role === 'customer'"
                    >
                      {{ user.role === 'owner' ? 'Propietario' : 'Cliente' }}
                    </span>
                  </td>
                  <td class="px-5 py-4 text-on-surface-variant">{{ user.phone || '—' }}</td>
                  <td class="px-5 py-4">
                    <span
                      class="inline-flex rounded-full px-2.5 py-1 text-xs font-semibold"
                      [class.bg-primary-fixed]="user.isActive"
                      [class.text-primary]="user.isActive"
                      [class.bg-error-container]="!user.isActive"
                      [class.text-error-on-container]="!user.isActive"
                    >
                      {{ user.isActive ? 'Activa' : 'Bloqueada' }}
                    </span>
                  </td>
                  <td class="px-5 py-4">
                    <div class="flex items-center gap-3">
                      <button
                        type="button"
                        class="font-semibold text-primary underline underline-offset-2"
                        [disabled]="updatingKey() === userKey(user)"
                        (click)="toggleEditor(user)"
                      >
                        {{ editingUserId() === userKey(user) ? 'Cerrar' : 'Editar' }}
                      </button>
                      <button
                        type="button"
                        class="font-semibold underline underline-offset-2"
                        [class.text-error]="user.isActive"
                        [class.text-primary]="!user.isActive"
                        [disabled]="updatingKey() === userKey(user)"
                        (click)="toggleUserStatus(user)"
                      >
                        {{ user.isActive ? 'Bloquear' : 'Reactivar' }}
                      </button>
                    </div>
                  </td>
                </tr>
                @if (editingUserId() === userKey(user)) {
                  <tr class="border-b border-outline-variant/20 bg-surface-low">
                    <td colspan="5" class="px-5 py-4">
                      <form class="grid gap-3 sm:grid-cols-2 lg:grid-cols-4" (submit)="saveUser($event, user)">
                        <label class="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
                          Nombre
                          <input
                            class="form-input"
                            name="name"
                            type="text"
                            required
                            maxlength="160"
                            [value]="user.name"
                          />
                        </label>
                        <label class="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
                          Correo
                          <input
                            class="form-input"
                            name="email"
                            type="email"
                            required
                            maxlength="254"
                            [value]="user.email"
                          />
                        </label>
                        <label class="flex flex-col gap-1 text-xs font-semibold text-on-surface-variant">
                          Teléfono
                          <input class="form-input" name="phone" type="tel" maxlength="40" [value]="user.phone" />
                        </label>
                        <div class="flex items-end gap-3">
                          <button type="submit" class="btn-primary btn-sm" [disabled]="updatingKey() === userKey(user)">
                            {{ updatingKey() === userKey(user) ? 'Guardando…' : 'Guardar' }}
                          </button>
                          <button
                            type="button"
                            class="btn-secondary btn-sm"
                            [disabled]="updatingKey() === userKey(user)"
                            (click)="editingUserId.set(null)"
                          >
                            Cancelar
                          </button>
                        </div>
                      </form>
                    </td>
                  </tr>
                }
              }
            </tbody>
          </table>
        </div>
        <p class="text-xs text-on-surface-variant">
          Mostrando {{ filteredUsers().length }} de {{ users().length }} usuarios
        </p>
      }
    </div>
  `,
})
export class AdminUsersComponent implements OnChanges {
  @Input() token: string | null = null;

  private readonly api = inject(ApiService);
  private readonly destroyRef = inject(DestroyRef);

  readonly users = signal<AdminUser[]>([]);
  readonly query = signal('');
  readonly roleFilter = signal<UserRoleFilter>('all');
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);
  readonly actionError = signal<string | null>(null);
  readonly editingUserId = signal<string | null>(null);
  readonly updatingKey = signal<string | null>(null);

  readonly ownerCount = computed(() => this.users().filter(user => user.role === 'owner').length);
  readonly customerCount = computed(() => this.users().filter(user => user.role === 'customer').length);
  readonly filteredUsers = computed(() => {
    const query = this.query().trim().toLocaleLowerCase();
    const role = this.roleFilter();
    return this.users().filter(user => {
      const matchesRole = role === 'all' || user.role === role;
      const matchesQuery =
        !query || `${user.name} ${user.email} ${user.phone ?? ''}`.toLocaleLowerCase().includes(query);
      return matchesRole && matchesQuery;
    });
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['token']) {
      if (this.token) this.load();
      else {
        this.users.set([]);
        this.editingUserId.set(null);
      }
    }
  }

  load(): void {
    const token = this.token;
    if (!token) return;

    this.loading.set(true);
    this.error.set(null);
    this.api
      .getAdminUsers(token)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false))
      )
      .subscribe({
        next: users => this.users.set(users),
        error: err => this.error.set(err.message || 'No se pudieron cargar los usuarios. Intenta de nuevo.'),
      });
  }

  userKey(user: AdminUser): string {
    return `${user.role}:${user.id}`;
  }

  toggleEditor(user: AdminUser): void {
    const key = this.userKey(user);
    this.editingUserId.set(this.editingUserId() === key ? null : key);
    this.actionError.set(null);
  }

  saveUser(event: Event, user: AdminUser): void {
    event.preventDefault();
    const token = this.token;
    const form = event.currentTarget as HTMLFormElement;
    if (!token || !form.reportValidity()) return;

    const formData = new FormData(form);
    this.updatingKey.set(this.userKey(user));
    this.actionError.set(null);
    this.api
      .updateAdminUser(
        user.role,
        user.id,
        {
          name: String(formData.get('name') ?? '').trim(),
          email: String(formData.get('email') ?? '').trim(),
          phone: String(formData.get('phone') ?? '').trim(),
        },
        token
      )
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.updatingKey.set(null))
      )
      .subscribe({
        next: response => {
          if (!response.ok || !response.data) {
            this.actionError.set(response.message || 'No se pudo guardar el usuario.');
            return;
          }
          this.replaceUser(response.data);
          this.editingUserId.set(null);
        },
        error: err => this.actionError.set(err.message || 'No se pudo guardar el usuario.'),
      });
  }

  toggleUserStatus(user: AdminUser): void {
    const isActive = !user.isActive;
    if (user.isActive && !window.confirm(`¿Bloquear la cuenta de ${user.name}?`)) return;
    const token = this.token;
    if (!token) return;

    this.updatingKey.set(this.userKey(user));
    this.actionError.set(null);
    this.api
      .setAdminUserActive(user.role, user.id, isActive, token)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.updatingKey.set(null))
      )
      .subscribe({
        next: response => {
          if (!response.ok || !response.data) {
            this.actionError.set(response.message || 'No se pudo cambiar el estado del usuario.');
            return;
          }
          this.replaceUser(response.data);
        },
        error: err => this.actionError.set(err.message || 'No se pudo cambiar el estado del usuario.'),
      });
  }

  private replaceUser(updatedUser: AdminUser): void {
    this.users.update(users =>
      users.map(user => (this.userKey(user) === this.userKey(updatedUser) ? updatedUser : user))
    );
  }

  setQuery(event: Event): void {
    this.query.set((event.target as HTMLInputElement).value);
  }

  setRoleFilter(event: Event): void {
    const value = (event.target as HTMLSelectElement).value;
    if (value === 'all' || value === 'owner' || value === 'customer') this.roleFilter.set(value);
  }
}
