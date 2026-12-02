import { CommonModule } from '@angular/common';
import { Component, DestroyRef, Input, OnChanges, SimpleChanges, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { finalize } from 'rxjs';
import { ApiService } from '../../core/services/api.service';
import { ToastService } from '../../core/services/toast.service';
import { idempotencyAttempt, IdempotencyAttempt } from '../../core/config/idempotency-key';
import { formatCurrency } from '../../core/config/currency';
import { OwnerNotificationsComponent } from '../owner-dashboard/owner-notifications.component';
import {
  BusinessSubscription,
  SubscriptionPlan,
  SubscriptionPlanId,
  TransferInformation,
} from '../../core/models/subscription.model';

@Component({
  selector: 'app-business-subscription',
  standalone: true,
  imports: [CommonModule, OwnerNotificationsComponent],
  template: `
    <section class="card space-y-5" aria-labelledby="subscription-heading">
      <div class="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="subscription-heading" class="font-display font-semibold text-xl">Publicación y suscripción</h2>
          <p class="mt-1 text-sm text-on-surface-variant">
            Renueva mensualmente por transferencia. El administrador confirma cada pago.
          </p>
        </div>
        <button type="button" class="btn-tertiary btn-sm" (click)="load()" [disabled]="loading()">Actualizar</button>
      </div>

      @if (loadError()) {
        <div class="rounded-xl bg-error-container p-3 text-sm text-error-on-container" role="alert">
          {{ loadError() }}
        </div>
      } @else if (loading()) {
        <p class="text-sm text-on-surface-variant" role="status">Cargando suscripción...</p>
      } @else {
        @if (subscription(); as current) {
          <div class="rounded-xl border border-outline-variant/50 bg-surface-low p-4">
            <div class="flex flex-wrap items-center justify-between gap-3">
              <div>
                <p class="font-semibold">
                  @if (current.status === 'active') {
                    Publicado · {{ current.planName }}
                  } @else if (current.status === 'pending') {
                    Suscripción pendiente de pago · {{ current.planName }}
                  } @else if (current.status === 'cancelled') {
                    Solicitud anterior cancelada · {{ current.planName }}
                  } @else {
                    Suscripción vencida · {{ current.planName }}
                  }
                </p>
                @if (current.status === 'active' && current.currentPeriodEnd) {
                  <p class="mt-1 text-sm text-on-surface-variant">
                    @if (current.accessSource !== 'paid') {
                      Periodo gratuito ·
                    }
                    @if (current.daysRemaining > 0) {
                      Quedan {{ current.daysRemaining }} {{ current.daysRemaining === 1 ? 'día' : 'días' }}
                    } @else {
                      Vence hoy
                    }
                    ({{ formatDate(current.currentPeriodEnd) }})
                  </p>
                }
                @if (current.latestPayment?.status === 'pending') {
                  <p class="mt-1 text-sm text-amber-700" role="status">
                    Referencia {{ current.latestPayment.transferReference }} en revisión.
                  </p>
                }
                @if (current.latestPayment?.status === 'rejected') {
                  <p class="mt-1 text-sm text-error" role="alert">
                    Pago rechazado.
                    {{ current.latestPayment.adminNote || 'Verifica la referencia e inténtalo de nuevo.' }}
                  </p>
                }
              </div>
              @if (current.latestPayment?.status === 'approved') {
                <span class="rounded-full bg-primary/10 px-3 py-1 text-xs font-semibold text-primary"
                  >Pago confirmado</span
                >
              }
            </div>
          </div>
        } @else {
          <p class="rounded-xl border border-outline-variant/50 bg-surface-low p-4 text-sm">
            El negocio aún no está publicado. Elige un plan y envía la referencia de tu transferencia para revisión.
          </p>
        }

        @if (plans().length) {
          <div class="grid gap-3 md:grid-cols-3">
            @for (plan of availablePlans(); track plan.id) {
              <button
                type="button"
                class="rounded-xl border p-4 text-left transition"
                [class.border-primary]="selectedPlan() === plan.id"
                [class.bg-primary/5]="selectedPlan() === plan.id"
                [class.border-outline-variant]="selectedPlan() !== plan.id"
                [disabled]="!plan.available || hasPendingPayment()"
                (click)="selectedPlan.set(plan.id)"
              >
                <span class="font-semibold">{{ plan.name }} · {{ plan.commitmentMonths }} meses</span>
                <span class="mt-1 block text-sm text-on-surface-variant">
                  @if (plan.monthlyPrice != null) {
                    @if (subscription()?.status === 'active' && subscription()?.accessSource === 'paid') {
                      {{ formatCurrency(subscription()?.monthlyAmount ?? plan.monthlyPrice, plan.currency) }} / mes
                    } @else {
                      {{ formatCurrency(plan.monthlyPrice, plan.currency) }} / mes
                    }
                  } @else {
                    Precio por configurar
                  }
                </span>
                @if (plan.discountPercent > 0) {
                  <span class="mt-1 block text-xs font-semibold text-primary">Ahorra {{ plan.discountPercent }}%</span>
                }
                <ul class="mt-2 space-y-1 text-xs text-on-surface-variant">
                  @for (benefit of plan.benefits; track benefit) {
                    <li>• {{ benefit }}</li>
                  }
                </ul>
              </button>
            }
          </div>
        }

        @if (selectedPlanDetails(); as selected) {
          @if (!selected.available) {
            <p class="text-sm text-on-surface-variant">
              Este plan estará disponible cuando el administrador configure su precio.
            </p>
          } @else if (!transferInfo()?.configured) {
            <p class="rounded-lg bg-amber-50 p-3 text-sm text-amber-800" role="status">
              Los datos bancarios aún no están configurados. Contacta al administrador para habilitar los pagos.
            </p>
          } @else {
            <div class="rounded-xl bg-surface-low p-4">
              <p class="font-semibold">Datos para la transferencia</p>
              <dl class="mt-2 grid gap-1 text-sm sm:grid-cols-2">
                <div>
                  <dt class="inline text-on-surface-variant">Banco:</dt>
                  <dd class="inline">{{ transferInfo()?.bank }}</dd>
                </div>
                <div>
                  <dt class="inline text-on-surface-variant">Titular:</dt>
                  <dd class="inline">{{ transferInfo()?.beneficiary }}</dd>
                </div>
                <div class="sm:col-span-2">
                  <dt class="inline text-on-surface-variant">Cuenta:</dt>
                  <dd class="inline">{{ transferInfo()?.account }}</dd>
                </div>
              </dl>
              <p class="mt-2 text-sm text-on-surface-variant">
                Transfiere {{ formatCurrency(selected.monthlyPrice ?? 0, selected.currency) }} por el mes actual. Los
                planes semestral y anual requieren renovación manual mensual y conservan el descuento durante el
                compromiso.
              </p>
              <label class="form-label mt-4" for="subscription-transfer-reference">Referencia de transferencia</label>
              <input
                id="subscription-transfer-reference"
                class="form-input"
                maxlength="120"
                [value]="transferReference()"
                (input)="transferReference.set(readValue($event))"
                placeholder="Número de operación o comprobante"
                [disabled]="hasPendingPayment()"
              />
              <div class="mt-3 flex flex-wrap items-center justify-between gap-3">
                <p class="text-xs text-on-surface-variant">Tu negocio se publicará al confirmarse el pago.</p>
                <button type="button" class="btn-primary btn-sm" [disabled]="!canSubmit()" (click)="submitPayment()">
                  {{ submitting() ? 'Enviando...' : 'Enviar pago para revisión' }}
                </button>
              </div>
            </div>
          }
        }
      }
    </section>
    <app-owner-notifications [token]="ownerToken" />
  `,
})
export class BusinessSubscriptionComponent implements OnChanges {
  @Input() businessId = '';
  @Input() token = '';

  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(false);
  readonly submitting = signal(false);
  readonly loadError = signal('');
  readonly plans = signal<SubscriptionPlan[]>([]);
  readonly subscription = signal<BusinessSubscription | null>(null);
  readonly transferInfo = signal<TransferInformation | null>(null);
  readonly selectedPlan = signal<SubscriptionPlanId>('monthly');
  readonly transferReference = signal('');
  readonly formatCurrency = formatCurrency;
  private paymentAttempt: IdempotencyAttempt | null = null;

  get ownerToken(): string {
    return this.token;
  }

  readonly availablePlans = computed(() => {
    const active = this.subscription();
    return this.plans().filter(plan => !active || active.status !== 'active' || plan.id === active.planId);
  });
  readonly selectedPlanDetails = computed(
    () => this.availablePlans().find(plan => plan.id === this.selectedPlan()) ?? this.availablePlans()[0] ?? null
  );
  readonly hasPendingPayment = computed(
    () => this.subscription()?.status === 'pending' || this.subscription()?.latestPayment?.status === 'pending'
  );

  ngOnChanges(changes: SimpleChanges): void {
    if ((changes['businessId'] || changes['token']) && this.businessId && this.token) this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set('');
    this.api
      .getBusinessSubscription(this.businessId, this.token)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false))
      )
      .subscribe({
        next: current => {
          this.subscription.set(current);
          if (current) this.selectedPlan.set(current.planId);
        },
        error: error => this.loadError.set(error.message ?? 'No se pudo cargar la suscripción.'),
      });

    this.api
      .getSubscriptionPlans()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: plans => this.plans.set(plans),
        error: error => this.loadError.set(error.message ?? 'No se pudieron cargar los planes.'),
      });
    this.api
      .getSubscriptionTransferInformation(this.token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: info => this.transferInfo.set(info),
        error: error => this.loadError.set(error.message ?? 'No se pudieron cargar los datos de transferencia.'),
      });
  }

  canSubmit(): boolean {
    return (
      !this.submitting() &&
      !this.hasPendingPayment() &&
      Boolean(this.selectedPlanDetails()?.available) &&
      Boolean(this.transferInfo()?.configured) &&
      this.transferReference().trim().length >= 3
    );
  }

  formatDate(value: string): string {
    return new Date(value).toLocaleDateString('es-CO', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }

  submitPayment(): void {
    const plan = this.selectedPlanDetails();
    const reference = this.transferReference().trim();
    if (!plan || !this.canSubmit()) return;

    const payload = { planId: plan.id, transferReference: reference };
    const attempt = (this.paymentAttempt = idempotencyAttempt(
      `subscription:${this.businessId}`,
      this.paymentAttempt,
      payload
    ));
    this.submitting.set(true);
    this.api
      .requestSubscriptionPayment(this.businessId, { ...payload, idempotencyKey: attempt.key }, this.token)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.submitting.set(false))
      )
      .subscribe({
        next: () => {
          this.toast.success('Pago enviado. Se publicará el negocio cuando el administrador lo confirme.');
          this.transferReference.set('');
          this.load();
        },
        error: error => this.toast.error(error.message ?? 'No se pudo enviar el pago.'),
      });
  }

  readValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }
}
