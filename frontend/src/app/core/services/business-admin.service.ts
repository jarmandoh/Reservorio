import { Injectable, inject } from '@angular/core';
import { Observable, throwError } from 'rxjs';
import {
  ApiResponse,
  BookingRecord,
  Customer,
  NotificationItem,
  Payment,
  PaymentRequest,
  Reservation,
  UpdatePayload,
  CheckoutSession,
} from '../models/reservation.model';
import { Business } from '../models/business.model';
import { CatalogProduct, CloudinaryUploadSignature, CloudinaryUploadedImage } from '../models/catalog.model';
import { AuthService } from './auth.service';
import { ApiService } from './api.service';

export interface BusinessAdminProfileValues {
  name: string | null;
  category: string | null;
  description: string | null;
  location: string | null;
  schedule: string | null;
  phone: string | null;
  phoneContactEnabled: boolean | null;
  whatsapp: string | null;
  whatsappContactEnabled: boolean | null;
  storeCoverImage: string | null;
  cancellationPolicy?: string | null;
}

@Injectable({ providedIn: 'root' })
export class BusinessAdminService {
  private readonly api = inject(ApiService);
  private readonly auth = inject(AuthService);

  loadBusiness(negocioId: string, token: string): Observable<Business> {
    return this.api.getBusinessById(negocioId, token);
  }

  loadProducts(negocioId: string, token: string): Observable<CatalogProduct[]> {
    return this.api.getCatalogProducts(negocioId, true, token);
  }

  getCatalogImageSignature(
    negocioId: string,
    assetType: 'product' | 'cover',
    token: string
  ): Observable<CloudinaryUploadSignature> {
    return this.api.getCatalogImageSignature(negocioId, assetType, token);
  }

  uploadCatalogImage(signature: CloudinaryUploadSignature, file: File): Observable<CloudinaryUploadedImage> {
    return this.api.uploadCatalogImage(signature, file);
  }

  createProduct(
    negocioId: string,
    product: Omit<CatalogProduct, 'id' | 'businessId' | 'active'> & { active?: boolean },
    token: string
  ): Observable<CatalogProduct> {
    return this.api.createCatalogProduct(negocioId, product, token);
  }

  updateProduct(negocioId: string, product: CatalogProduct, token: string): Observable<CatalogProduct> {
    return this.api.updateCatalogProduct(negocioId, product, token);
  }

  deleteProduct(negocioId: string, productId: string, token: string): Observable<void> {
    return this.api.deleteCatalogProduct(negocioId, productId, token);
  }

  loadReservations(negocioId: string, token: string): Observable<Reservation[]> {
    return this.api.getBusinessReservations(negocioId, token);
  }

  loadMarketplaceBookings(token: string): Observable<BookingRecord[]> {
    return this.api.getBookings(token);
  }

  loadCustomers(token: string): Observable<Customer[]> {
    return this.api.getCustomers(token);
  }

  loadPayments(token: string): Observable<Payment[]> {
    return this.api.getPayments(token);
  }

  loadNotifications(businessId: string, token: string, bookingId?: string): Observable<NotificationItem[]> {
    return this.api.getNotifications(businessId, token, bookingId);
  }

  createNotification(payload: {
    businessId: string;
    customerId?: string;
    bookingId?: string;
    type?: string;
    channel?: string;
    title: string;
    message: string;
    status?: string;
  }): Observable<ApiResponse<any>> {
    return this.api.createNotification(payload);
  }

  createPayment(payload: PaymentRequest, idempotencyKey: string): Observable<ApiResponse<Payment>> {
    return this.api.createPayment(payload, idempotencyKey);
  }

  createCheckoutSession(
    payload: PaymentRequest & { successUrl?: string; cancelUrl?: string },
    idempotencyKey: string,
    token: string
  ): Observable<ApiResponse<CheckoutSession>> {
    return this.api.createCheckoutSession(payload, idempotencyKey, token);
  }

  loadServices(negocioId: string): Observable<{ nombre: string; precio: number | null; variaciones: string }[]> {
    return this.api.getBusinessServices(negocioId);
  }

  addService(
    negocioId: string,
    nombre: string,
    token: string,
    precio?: number | null,
    variaciones?: string
  ): Observable<ApiResponse> {
    return this.api.createBusinessService(negocioId, nombre, token, precio, variaciones);
  }

  removeService(negocioId: string, nombre: string, token: string): Observable<ApiResponse> {
    return this.api.deleteBusinessService(negocioId, nombre, token);
  }

  saveProfile(negocioId: string, values: BusinessAdminProfileValues, token: string): Observable<ApiResponse> {
    return this.api.updateBusiness(
      negocioId,
      {
        name: String(values.name ?? '').trim(),
        category: String(values.category ?? '').trim(),
        description: String(values.description ?? '').trim(),
        location: String(values.location ?? '').trim(),
        schedule: String(values.schedule ?? '').trim(),
        phone: String(values.phone ?? '').trim(),
        phoneContactEnabled: values.phoneContactEnabled === true && !!String(values.phone ?? '').trim(),
        whatsapp: String(values.whatsapp ?? '').trim(),
        whatsappContactEnabled: values.whatsappContactEnabled === true && !!String(values.whatsapp ?? '').trim(),
        storeCoverImage: String(values.storeCoverImage ?? '').trim(),
        cancellationPolicy: String(values.cancellationPolicy ?? '').trim(),
      },
      token
    );
  }

  updateReservationSettings(
    negocioId: string,
    reservationsEnabled: boolean,
    paymentRequired: boolean,
    token: string
  ): Observable<ApiResponse<Business>> {
    return this.api.updateBusinessReservationSettings(negocioId, reservationsEnabled, paymentRequired, token);
  }

  updatePin(negocioId: string, pin: string, token: string): Observable<ApiResponse> {
    return this.api.updateBusiness(negocioId, { pin } as any, token);
  }

  updateReservationStatus(negocioId: string, payload: UpdatePayload, token: string): Observable<ApiResponse> {
    return this.api.updateBusinessReservation(negocioId, payload, token);
  }

  getGoogleStatus(negocioId: string, token: string): Observable<any> {
    return this.api.getGoogleStatus(negocioId, token);
  }

  getGoogleAuthUrl(negocioId: string, token: string): Observable<string> {
    return this.api.getGoogleAuthUrl(negocioId, token);
  }

  syncGoogleSheet(negocioId: string, token: string): Observable<ApiResponse> {
    return this.api.syncGoogleSheet(negocioId, token);
  }

  createGoogleSheet(negocioId: string, token: string): Observable<ApiResponse & { sheetId?: string }> {
    return this.api.createGoogleSheet(negocioId, token);
  }

  linkGoogleSheet(negocioId: string, sheetId: string, token: string): Observable<ApiResponse> {
    return this.api.linkGoogleSheet(negocioId, sheetId, token);
  }

  disconnectGoogle(negocioId: string, token: string): Observable<ApiResponse> {
    return this.api.disconnectGoogle(negocioId, token);
  }

  resolveToken(negocioId: string): string | null {
    return this.auth.getBusinessToken(negocioId) ?? this.auth.getOwnerToken();
  }

  requireToken(negocioId: string): Observable<string> {
    const token = this.resolveToken(negocioId);
    if (!token) {
      return throwError(() => new Error('No hay token disponible para este negocio'));
    }
    return new Observable(observer => {
      observer.next(token);
      observer.complete();
    });
  }
}
