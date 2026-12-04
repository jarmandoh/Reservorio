import { CommonModule } from '@angular/common';
import { Component, DestroyRef, EventEmitter, Input, Output, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Business } from '../../core/models/business.model';
import { BusinessAdminService } from '../../core/services/business-admin.service';
import { ToastService } from '../../core/services/toast.service';

type SetupTab = 'servicios' | 'perfil' | 'google';

@Component({
  selector: 'app-business-reservation-settings',
  standalone: true,
  imports: [CommonModule],
  template: `
    <section class="card flex flex-col gap-5" aria-labelledby="reservation-settings-title">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="reservation-settings-title" class="font-display font-semibold text-xl">Reservas opcionales</h2>
          <p class="mt-1 max-w-2xl text-sm text-on-surface-variant">
            Tu negocio puede mostrar productos y servicios sin ofrecer reservas. Activa las citas cuando completes la
            configuración.
          </p>
        </div>
        <span
          class="badge"
          [class.badge-success]="business?.reservationsEnabled"
          [class.badge-secondary]="!business?.reservationsEnabled"
        >
          {{ business?.reservationsEnabled ? 'Reservas activas' : 'Desactivadas' }}
        </span>
      </div>

      <div class="grid gap-3 sm:grid-cols-3">
        <div class="rounded-xl border border-outline-variant p-3">
          <p class="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">1. Servicios</p>
          <p class="mt-1 font-medium">{{ hasService ? 'Configurado' : 'Agrega un servicio' }}</p>
          <button
            type="button"
            class="mt-2 text-sm font-medium text-primary hover:underline"
            (click)="navigateTo.emit('servicios')"
          >
            Gestionar servicios
          </button>
        </div>
        <div class="rounded-xl border border-outline-variant p-3">
          <p class="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">2. Horario</p>
          <p class="mt-1 font-medium">{{ hasSchedule ? 'Configurado' : 'Define tu horario' }}</p>
          <button
            type="button"
            class="mt-2 text-sm font-medium text-primary hover:underline"
            (click)="navigateTo.emit('perfil')"
          >
            Editar perfil
          </button>
        </div>
        <div class="rounded-xl border border-outline-variant p-3">
          <p class="text-xs font-semibold uppercase tracking-wide text-on-surface-variant">3. Disponibilidad</p>
          <p class="mt-1 font-medium">
            {{ availableSlotCount > 0 ? availableSlotCount + ' horarios disponibles' : 'Sin horarios sincronizados' }}
          </p>
          <button
            type="button"
            class="mt-2 text-sm font-medium text-primary hover:underline"
            (click)="navigateTo.emit('google')"
          >
            Configurar horarios
          </button>
        </div>
      </div>

      <label class="flex items-start gap-3 rounded-xl border border-outline-variant p-4">
        <input
          type="checkbox"
          class="mt-1 h-4 w-4 accent-primary"
          [checked]="paymentRequired()"
          (change)="paymentRequired.set($any($event.target).checked)"
          [disabled]="saving()"
        />
        <span>
          <span class="block font-medium">Requerir pago para las reservas</span>
          <span class="mt-1 block text-sm text-on-surface-variant">
            Desactivado por defecto. Si lo activas, todos los servicios deben tener un precio mayor que cero.
          </span>
        </span>
      </label>

      @if (paymentRequired() && !allServicesPriced) {
        <p class="text-sm text-error" role="status">
          Asigna un precio mayor que cero a cada servicio antes de exigir el pago.
        </p>
      }

      @if (business?.reservationsEnabled && !readyToEnable) {
        <p class="text-sm text-error" role="status">
          Falta completar la configuración. Las reservas existentes se mantienen activas hasta que las desactives.
        </p>
      }

      <div class="flex flex-col gap-3 sm:flex-row sm:justify-end">
        @if (business?.reservationsEnabled) {
          <button type="button" class="btn-secondary min-h-[44px]" [disabled]="saving()" (click)="save(false)">
            Desactivar reservas
          </button>
          <button
            type="button"
            class="btn-primary min-h-[44px]"
            [disabled]="saving() || !readyToEnable"
            (click)="save(true)"
          >
            {{ saving() ? 'Guardando…' : 'Guardar configuración' }}
          </button>
        } @else {
          <button
            type="button"
            class="btn-primary min-h-[44px]"
            [disabled]="saving() || !readyToEnable"
            (click)="save(true)"
          >
            {{ saving() ? 'Activando…' : 'Activar reservas' }}
          </button>
        }
      </div>
    </section>
  `,
})
export class BusinessReservationSettingsComponent {
  @Input() business: Business | null = null;
  @Input() services: { nombre: string; precio: number | null; variaciones: string }[] = [];
  @Input() availableSlotCount = 0;
  @Input() businessId = '';
  @Input() token = '';
  @Output() saved = new EventEmitter<void>();
  @Output() navigateTo = new EventEmitter<SetupTab>();

  private readonly businessAdmin = inject(BusinessAdminService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);
  readonly saving = signal(false);
  readonly paymentRequired = signal(false);

  ngOnChanges(): void {
    this.paymentRequired.set(this.business?.reservationPaymentRequired === true);
  }

  get hasSchedule(): boolean {
    return !!this.business?.schedule?.trim();
  }

  get hasService(): boolean {
    return this.services.length > 0;
  }

  get allServicesPriced(): boolean {
    return this.hasService && this.services.every(service => service.precio != null && service.precio > 0);
  }

  get readyToEnable(): boolean {
    return (
      this.hasSchedule &&
      this.hasService &&
      this.availableSlotCount > 0 &&
      (!this.paymentRequired() || this.allServicesPriced)
    );
  }

  save(enabled: boolean): void {
    this.saving.set(true);
    this.businessAdmin
      .updateReservationSettings(this.businessId, enabled, this.paymentRequired(), this.token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.toast.success(enabled ? 'Configuración de reservas guardada.' : 'Reservas desactivadas.');
          this.saving.set(false);
          this.saved.emit();
        },
        error: error => {
          this.toast.error(error?.error?.message ?? 'No se pudo guardar la configuración de reservas.');
          this.saving.set(false);
        },
      });
  }
}
