import { CommonModule } from '@angular/common';
import { Component, DestroyRef, Input, OnChanges, SimpleChanges, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ApiService } from '../../core/services/api.service';
import { ToastService } from '../../core/services/toast.service';
import { OwnerNotification } from '../../core/models/subscription.model';

@Component({
  selector: 'app-owner-notifications',
  standalone: true,
  imports: [CommonModule],
  template: `
    @if (notifications().length || error()) {
      <section class="card space-y-3" aria-labelledby="owner-notifications-heading">
        <div class="flex items-center justify-between gap-2">
          <h2 id="owner-notifications-heading" class="font-semibold text-lg">Avisos del administrador</h2>
          <button type="button" class="btn-tertiary btn-sm" (click)="load()">Actualizar</button>
        </div>
        @if (error()) {
          <p class="text-sm text-error" role="alert">{{ error() }}</p>
        }
        <ul class="space-y-2">
          @for (notice of notifications(); track notice.id) {
            <li class="rounded-lg border border-outline-variant/40 p-3" [class.bg-surface-low]="!notice.readAt">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <p class="font-medium">{{ notice.title }}</p>
                  <p class="mt-1 whitespace-pre-line text-sm text-on-surface-variant">{{ notice.message }}</p>
                  <time class="mt-1 block text-xs text-on-surface-variant" [attr.datetime]="notice.createdAt">
                    {{ formatDate(notice.createdAt) }}
                  </time>
                </div>
                @if (!notice.readAt) {
                  <button type="button" class="btn-tertiary btn-sm shrink-0" (click)="markRead(notice)">
                    Marcar leído
                  </button>
                }
              </div>
            </li>
          }
        </ul>
      </section>
    }
  `,
})
export class OwnerNotificationsComponent implements OnChanges {
  @Input() token = '';

  private readonly api = inject(ApiService);
  private readonly toast = inject(ToastService);
  private readonly destroyRef = inject(DestroyRef);

  readonly notifications = signal<OwnerNotification[]>([]);
  readonly error = signal('');

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['token'] && this.token) this.load();
  }

  load(): void {
    if (!this.token) return;
    this.error.set('');
    this.api
      .getOwnerNotifications(this.token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: notices => this.notifications.set(notices),
        error: error => this.error.set(error.message ?? 'No se pudieron cargar los avisos.'),
      });
  }

  markRead(notice: OwnerNotification): void {
    this.api
      .markOwnerNotificationRead(notice.id, this.token)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () =>
          this.notifications.update(items =>
            items.map(item => (item.id === notice.id ? { ...item, readAt: new Date().toISOString() } : item))
          ),
        error: error => this.toast.error(error.message ?? 'No se pudo actualizar el aviso.'),
      });
  }

  formatDate(value: string): string {
    return new Date(value).toLocaleDateString('es-CO', {
      year: 'numeric',
      month: 'long',
      day: 'numeric',
    });
  }
}
