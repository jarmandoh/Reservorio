import { CommonModule } from '@angular/common';
import { Component, DestroyRef, Input, OnChanges, SimpleChanges, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { forkJoin, finalize } from 'rxjs';
import { formatCurrency } from '../../core/config/currency';
import { ApiService } from '../../core/services/api.service';
import { ToastService } from '../../core/services/toast.service';
import {
  AdminSubscription,
  BusinessRegistrationSettings,
  SubscriptionOwner,
  SubscriptionPaymentReview,
  SubscriptionPlan,
  SubscriptionPlanId,
} from '../../core/models/subscription.model';

@Component({
  selector: 'app-admin-subscriptions',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule],
  template: `
    <div class="mx-auto flex w-full max-w-6xl flex-col gap-5 p-4 sm:p-6">
      <header class="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 class="font-display text-2xl font-semibold">Suscripciones de negocios</h2>
          <p class="mt-1 text-sm text-on-surface-variant">
            Configura precios, periodo gratuito, revisa transferencias y avisa a los propietarios.
          </p>
        </div>
        <button type="button" class="btn-secondary btn-sm" (click)="load()" [disabled]="loading()">Actualizar</button>
      </header>

      @if (error()) {
        <div class="rounded-xl bg-error-container p-4 text-sm text-error-on-container" role="alert">{{ error() }}</div>
      }
      @if (loading()) {
        <p class="text-sm text-on-surface-variant" role="status">Cargando suscripciones...</p>
      }

      <section class="card space-y-4" aria-labelledby="plans-heading">
        <div>
          <h3 id="plans-heading" class="font-semibold text-lg">Planes y precios mensuales</h3>
          <p class="text-sm text-on-surface-variant">
            El precio ingresado es la tarifa base. El descuento se aplica en el servidor; un plan sin precio no se puede
            comprar.
          </p>
        </div>
        <div class="grid gap-4 lg:grid-cols-3">
          @for (plan of plans(); track plan.id) {
            <article class="rounded-xl border border-outline-variant/50 p-4">
              <div class="flex items-start justify-between gap-2">
                <div>
                  <h4 class="font-semibold">{{ plan.name }} · {{ plan.commitmentMonths }} meses</h4>
                  <p class="text-xs font-semibold text-primary">Descuento: {{ plan.discountPercent }}%</p>
                </div>
                <label class="inline-flex items-center gap-2 text-xs">
                  <input
                    type="checkbox"
                    [checked]="plan.enabled"
                    [disabled]="plan.baseMonthlyPrice == null"
                    (change)="updateDraft(plan.id, 'enabled', readChecked($event))"
                  />
                  Habilitado
                </label>
              </div>
              <label class="form-label mt-3" [for]="'price-' + plan.id">Precio base mensual (COP)</label>
              <input
                class="form-input"
                type="number"
                min="1"
                max="1000000000"
                step="1"
                [id]="'price-' + plan.id"
                [value]="plan.baseMonthlyPrice ?? ''"
                (input)="updateDraft(plan.id, 'baseMonthlyPrice', readNumber($event))"
              />
              <p class="mt-1 text-xs text-on-surface-variant">
                Precio con descuento:
                {{ plan.monthlyPrice == null ? '—' : formatCurrency(plan.monthlyPrice, plan.currency) }} / mes
              </p>
              <label class="form-label mt-3" [for]="'benefits-' + plan.id">Ventajas (una por línea)</label>
              <textarea
                class="form-textarea"
                rows="3"
                maxlength="1600"
                [id]="'benefits-' + plan.id"
                [value]="plan.benefits.join('\\n')"
                (input)="updateDraft(plan.id, 'benefits', readLines($event))"
              ></textarea>
              <button
                type="button"
                class="btn-primary btn-sm mt-3 w-full"
                [disabled]="savingPlan() === plan.id"
                (click)="savePlan(plan)"
              >
                {{ savingPlan() === plan.id ? 'Guardando...' : 'Guardar plan' }}
              </button>
            </article>
          }
        </div>
      </section>

      <section class="card space-y-4" aria-labelledby="free-window-heading">
        <div>
          <h3 id="free-window-heading" class="font-semibold text-lg">Periodo de publicación gratuita</h3>
          <p class="text-sm text-on-surface-variant">
            Los negocios creados dentro del rango reciben un mes gratis desde su registro. Sus cuentas de propietario y
            de cliente son gratuitas.
          </p>
          @if (freeSettings()?.currentlyFree) {
            <p class="mt-2 text-sm font-semibold text-primary" role="status">La promoción está activa ahora.</p>
          }
        </div>
        <form [formGroup]="freeForm" (ngSubmit)="saveFreeWindow()" class="grid gap-4 sm:grid-cols-2">
          <label class="flex items-center gap-2 text-sm sm:col-span-2">
            <input type="checkbox" formControlName="enabled" />
            Habilitar registro con un mes de publicación gratuita en estas fechas
          </label>
          <div>
            <label class="form-label" for="free-start">Inicio</label>
            <input id="free-start" class="form-input" type="datetime-local" formControlName="startsAt" required />
          </div>
          <div>
            <label class="form-label" for="free-end">Fin (no incluido)</label>
            <input id="free-end" class="form-input" type="datetime-local" formControlName="endsAt" required />
          </div>
          <div class="sm:col-span-2">
            <button type="submit" class="btn-primary btn-sm" [disabled]="freeForm.invalid || savingWindow()">
              {{ savingWindow() ? 'Guardando...' : 'Guardar periodo gratuito' }}
            </button>
          </div>
        </form>
      </section>

      <section class="card space-y-4" aria-labelledby="notify-owners-heading">
        <div>
          <h3 id="notify-owners-heading" class="font-semibold text-lg">Enviar aviso a propietarios</h3>
          <p class="text-sm text-on-surface-variant">Los avisos se muestran en el panel de cada propietario.</p>
        </div>
        <form [formGroup]="noticeForm" (ngSubmit)="sendNotice()" class="grid gap-3">
          <label class="form-label" for="notice-recipient">Destinatario</label>
          <select id="notice-recipient" class="form-select" formControlName="ownerId">
            <option value="all">Todos los propietarios</option>
            @for (owner of owners(); track owner.id) {
              <option [value]="owner.id">{{ owner.name }} · {{ owner.email }}</option>
            }
          </select>
          <label class="form-label" for="notice-title">Título</label>
          <input id="notice-title" class="form-input" formControlName="title" maxlength="120" required />
          <label class="form-label" for="notice-message">Mensaje</label>
          <textarea
            id="notice-message"
            class="form-textarea"
            rows="3"
            formControlName="message"
            maxlength="2000"
            required
          ></textarea>
          <button
            type="submit"
            class="btn-primary btn-sm justify-self-start"
            [disabled]="noticeForm.invalid || sendingNotice()"
          >
            {{ sendingNotice() ? 'Enviando...' : 'Enviar aviso' }}
          </button>
        </form>
      </section>

      <section class="card space-y-4" aria-labelledby="payments-heading">
        <div class="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 id="payments-heading" class="font-semibold text-lg">Transferencias de suscripción</h3>
            <p class="text-sm text-on-surface-variant">
              Aprobar activa un mes; rechazar permite al propietario volver a enviar la referencia.
            </p>
          </div>
          <span class="rounded-full bg-amber-100 px-3 py-1 text-xs font-semibold text-amber-800">
            {{ pendingPayments().length }} pendientes
          </span>
        </div>
        @if (!payments().length) {
          <p class="text-sm text-on-surface-variant">No hay transferencias registradas.</p>
        } @else {
          <ul class="space-y-3">
            @for (payment of payments(); track payment.id) {
              <li class="rounded-xl border border-outline-variant/50 p-4">
                <div class="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <p class="font-semibold">
                      {{ payment.businessName }} · {{ payment.ownerName || payment.ownerEmail || 'Sin propietario' }}
                    </p>
                    <p class="text-sm text-on-surface-variant">
                      {{ payment.commitmentMonths }} meses · {{ formatCurrency(payment.amount, payment.currency) }} ·
                      ref. {{ payment.transferReference }}
                    </p>
                    <time class="text-xs text-on-surface-variant" [attr.datetime]="payment.createdAt">
                      {{ formatDate(payment.createdAt) }}
                    </time>
                  </div>
                  <span
                    class="rounded-full px-3 py-1 text-xs font-semibold"
                    [class.bg-amber-100]="payment.status === 'pending'"
                    [class.text-amber-800]="payment.status === 'pending'"
                    [class.bg-primary/10]="payment.status === 'approved'"
                    [class.text-primary]="payment.status === 'approved'"
                    [class.bg-error-container]="payment.status === 'rejected'"
                    [class.text-error-on-container]="payment.status === 'rejected'"
                  >
                    {{
                      payment.status === 'pending'
                        ? 'Pendiente'
                        : payment.status === 'approved'
                          ? 'Aprobado'
                          : 'Rechazado'
                    }}
                  </span>
                </div>
                @if (payment.status === 'pending') {
                  <label class="form-label mt-3" [for]="'review-note-' + payment.id"
                    >Nota para el propietario (opcional)</label
                  >
                  <input
                    class="form-input"
                    [id]="'review-note-' + payment.id"
                    maxlength="500"
                    [value]="reviewNotes()[payment.id] ?? ''"
                    (input)="setReviewNote(payment.id, readValue($event))"
                  />
                  <div class="mt-3 flex gap-2">
                    <button
                      class="btn-primary btn-sm"
                      type="button"
                      [disabled]="reviewingPayment() === payment.id"
                      (click)="reviewPayment(payment, 'approved')"
                    >
                      Confirmar pago
                    </button>
                    <button
                      class="btn-secondary btn-sm"
                      type="button"
                      [disabled]="reviewingPayment() === payment.id"
                      (click)="reviewPayment(payment, 'rejected')"
                    >
                      Rechazar
                    </button>
                  </div>
                } @else if (payment.adminNote) {
                  <p class="mt-2 text-sm text-on-surface-variant">Nota: {{ payment.adminNote }}</p>
                }
              </li>
            }
          </ul>
        }
      </section>

      <section class="card space-y-3" aria-labelledby="active-subs-heading">
        <h3 id="active-subs-heading" class="font-semibold text-lg">Suscripciones y renovaciones</h3>
        @if (!subscriptions().length) {
          <p class="text-sm text-on-surface-variant">No hay suscripciones registradas.</p>
        } @else {
          <ul class="divide-y divide-outline-variant/30">
            @for (subscription of subscriptions(); track subscription.id) {
              <li class="flex flex-wrap justify-between gap-2 py-3 text-sm">
                <span class="font-medium"
                  >{{ subscription.businessName }} ·
                  {{ subscription.ownerName || subscription.ownerEmail || 'Sin propietario' }}</span
                >
                <span>
                  {{ subscription.planName }} · {{ formatCurrency(subscription.monthlyAmount) }}/mes ·
                  {{ subscription.currentPeriodEnd ? formatDate(subscription.currentPeriodEnd) : 'Pendiente' }} ·
                  {{
                    subscription.status === 'active'
                      ? 'Activa'
                      : subscription.status === 'pending'
                        ? 'Pendiente'
                        : subscription.status === 'expired'
                          ? 'Vencida'
                          : 'Cancelada'
                  }}
                </span>
              </li>
            }
          </ul>
        }
      </section>
    </div>
  `,
})
export class AdminSubscriptionsComponent implements OnChanges {
  @Input() token: string | null = null;

  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly fb = inject(FormBuilder);
  private readonly destroyRef = inject(DestroyRef);

  readonly loading = signal(false);
  readonly error = signal('');
  readonly plans = signal<SubscriptionPlan[]>([]);
  readonly freeSettings = signal<BusinessRegistrationSettings | null>(null);
  readonly payments = signal<SubscriptionPaymentReview[]>([]);
  readonly subscriptions = signal<AdminSubscription[]>([]);
  readonly owners = signal<SubscriptionOwner[]>([]);
  readonly savingPlan = signal<SubscriptionPlanId | null>(null);
  readonly savingWindow = signal(false);
  readonly sendingNotice = signal(false);
  readonly reviewingPayment = signal<string | null>(null);
  readonly reviewNotes = signal<Record<string, string>>({});
  readonly formatCurrency = formatCurrency;
  readonly pendingPayments = () => this.payments().filter(payment => payment.status === 'pending');

  readonly freeForm = this.fb.group({
    enabled: [false],
    startsAt: ['', Validators.required],
    endsAt: ['', Validators.required],
  });
  readonly noticeForm = this.fb.group({
    ownerId: ['all'],
    title: ['', [Validators.required, Validators.maxLength(120)]],
    message: ['', [Validators.required, Validators.maxLength(2000)]],
  });

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['token'] && this.token) this.load();
  }

  load(): void {
    const token = this.token;
    if (!token) return;
    this.loading.set(true);
    this.error.set('');
    forkJoin({
      plans: this.api.getAdminSubscriptionPlans(token),
      settings: this.api.getFreeRegistrationSettings(token),
      payments: this.api.getAdminSubscriptionPayments(token),
      subscriptions: this.api.getAdminSubscriptions(token),
      owners: this.api.getSubscriptionOwners(token),
    })
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.loading.set(false))
      )
      .subscribe({
        next: result => {
          this.plans.set(result.plans);
          this.freeSettings.set(result.settings);
          this.payments.set(result.payments);
          this.subscriptions.set(result.subscriptions);
          this.owners.set(result.owners);
          this.freeForm.patchValue({
            enabled: result.settings.enabled,
            startsAt: this.toLocalDateTime(result.settings.startsAt),
            endsAt: this.toLocalDateTime(result.settings.endsAt),
          });
        },
        error: error => this.error.set(error.message ?? 'No se pudieron cargar los datos de suscripción.'),
      });
  }

  updateDraft(
    id: SubscriptionPlanId,
    field: 'baseMonthlyPrice' | 'benefits' | 'enabled',
    value: number | string[] | boolean | null
  ): void {
    this.plans.update(plans =>
      plans.map(plan => {
        if (plan.id !== id) return plan;
        const updated = { ...plan, [field]: value };
        if (field === 'baseMonthlyPrice') {
          const price = value == null ? null : Number(value);
          updated.baseMonthlyPrice = price;
          updated.monthlyPrice =
            price == null ? null : Math.round(price * (1 - plan.discountPercent / 100) * 100) / 100;
          if (price == null) updated.enabled = false;
        }
        if (field === 'enabled')
          updated.available = Boolean(value) && plan.monthlyPrice != null && plan.monthlyPrice > 0;
        return updated;
      })
    );
  }

  savePlan(plan: SubscriptionPlan): void {
    if (!this.token) return;
    this.savingPlan.set(plan.id);
    this.api
      .updateAdminSubscriptionPlan(
        plan.id,
        {
          baseMonthlyPrice: plan.baseMonthlyPrice,
          benefits: plan.benefits,
          enabled: plan.enabled,
        },
        this.token
      )
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.savingPlan.set(null))
      )
      .subscribe({
        next: () => {
          this.toast.success(`Plan ${plan.name} actualizado.`);
          this.load();
        },
        error: error => this.toast.error(error.message ?? 'No se pudo guardar el plan.'),
      });
  }

  saveFreeWindow(): void {
    if (!this.token || this.freeForm.invalid) return;
    const value = this.freeForm.getRawValue();
    const startsAt = new Date(value.startsAt!).toISOString();
    const endsAt = new Date(value.endsAt!).toISOString();
    if (new Date(endsAt) <= new Date(startsAt)) {
      this.toast.error('La fecha de fin debe ser posterior al inicio.');
      return;
    }
    this.savingWindow.set(true);
    this.api
      .updateFreeRegistrationSettings({ enabled: value.enabled ?? false, startsAt, endsAt }, this.token)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.savingWindow.set(false))
      )
      .subscribe({
        next: () => {
          this.toast.success('Periodo gratuito actualizado.');
          this.load();
        },
        error: error => this.toast.error(error.message ?? 'No se pudo guardar el periodo gratuito.'),
      });
  }

  sendNotice(): void {
    if (!this.token || this.noticeForm.invalid) return;
    const value = this.noticeForm.getRawValue();
    this.sendingNotice.set(true);
    this.api
      .sendOwnerNotification(
        {
          ownerId: value.ownerId === 'all' ? undefined : (value.ownerId ?? undefined),
          title: value.title ?? '',
          message: value.message ?? '',
        },
        this.token
      )
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.sendingNotice.set(false))
      )
      .subscribe({
        next: response => {
          this.toast.success(`Aviso enviado a ${response.data?.sent ?? 0} propietario(s).`);
          this.noticeForm.patchValue({ title: '', message: '' });
        },
        error: error => this.toast.error(error.message ?? 'No se pudo enviar el aviso.'),
      });
  }

  reviewPayment(payment: SubscriptionPaymentReview, status: 'approved' | 'rejected'): void {
    if (!this.token) return;
    this.reviewingPayment.set(payment.id);
    this.api
      .reviewSubscriptionPayment(payment.id, { status, adminNote: this.reviewNotes()[payment.id] ?? '' }, this.token)
      .pipe(
        takeUntilDestroyed(this.destroyRef),
        finalize(() => this.reviewingPayment.set(null))
      )
      .subscribe({
        next: () => {
          this.toast.success(status === 'approved' ? 'Pago confirmado y publicación activada.' : 'Pago rechazado.');
          this.load();
        },
        error: error => this.toast.error(error.message ?? 'No se pudo revisar el pago.'),
      });
  }

  setReviewNote(id: string, value: string): void {
    this.reviewNotes.update(notes => ({ ...notes, [id]: value }));
  }

  readNumber(event: Event): number | null {
    const value = (event.target as HTMLInputElement).value;
    return value === '' ? null : Number(value);
  }

  readChecked(event: Event): boolean {
    return (event.target as HTMLInputElement).checked;
  }

  readLines(event: Event): string[] {
    return (event.target as HTMLTextAreaElement).value
      .split('\n')
      .map(value => value.trim())
      .filter(Boolean);
  }

  readValue(event: Event): string {
    return (event.target as HTMLInputElement).value;
  }

  formatDate(value: string): string {
    return new Date(value).toLocaleDateString('es-CO', { year: 'numeric', month: 'short', day: 'numeric' });
  }

  private toLocalDateTime(value: string | null): string {
    if (!value) return '';
    const date = new Date(value);
    return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  }
}
