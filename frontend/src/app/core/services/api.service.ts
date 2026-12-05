import { Injectable, inject } from '@angular/core';
import { HttpClient, HttpErrorResponse, HttpHeaders, HttpParams } from '@angular/common/http';
import { Observable, of, throwError } from 'rxjs';
import { catchError, map } from 'rxjs/operators';
import { Review, RatingStats } from '../models/reviews.model';
import { environment } from '../../../environments/environment';
import {
  ApiResponse,
  BookingPayload,
  BookingRecord,
  BookingRequest,
  CheckoutSession,
  Customer,
  CustomerPayload,
  CustomerHistory,
  CustomerExport,
  AdminStats,
  AdminReview,
  AdminServiceRecord,
  GoogleStatus,
  NotificationItem,
  Payment,
  PaymentRequest,
  PaymentStatus,
  Reservation,
  UpdatePayload,
} from '../models/reservation.model';
import { Categoria } from '../models/categorias.model';
import { Business, NewBusinessPayload } from '../models/business.model';
import { CatalogProduct, CloudinaryUploadedImage, CloudinaryUploadSignature } from '../models/catalog.model';
import { Owner, OwnerAuthPayload } from '../models/owner.model';
import { AdminUser, AdminUserRole, AdminUserUpdate } from '../models/admin-user.model';
import {
  AdminSubscription,
  BusinessRegistrationSettings,
  BusinessSubscription,
  OwnerNotification,
  SubscriptionOwner,
  SubscriptionPaymentReview,
  SubscriptionPlan,
  SubscriptionPlanId,
  TransferInformation,
} from '../models/subscription.model';
import { OfflineService } from './offline.service';

export interface BusinessQuery {
  q?: string;
  category?: string;
  categoryId?: number;
  professionCategoryId?: number;
  tags?: string;
  location?: string;
  interest?: string;
  verified?: boolean;
  minRating?: number;
  sortBy?: 'rating' | 'name';
  page?: number;
  pageSize?: number;
}

export interface BusinessPage {
  businesses: Business[];
  total: number;
  page: number;
  pageSize: number;
}

export interface AuthContext {
  contextKey: string;
  role: 'admin' | 'owner' | 'business-admin' | 'customer';
  ownerId?: string;
  businessId?: string;
  customerId?: string;
  expiresAt?: string;
}

export interface AuthSessionData {
  context: AuthContext;
  contexts: AuthContext[];
}

@Injectable({ providedIn: 'root' })
export class ApiService {
  private readonly http = inject(HttpClient);
  private readonly offline = inject(OfflineService);
  private readonly base = environment.apiUrl;

  private authHeader(contextKey: string): { headers: HttpHeaders } {
    return { headers: new HttpHeaders({ 'X-Auth-Context': contextKey }) };
  }

  private cachedGet<T>(key: string, request$: Observable<T>): Observable<T> {
    const cached = this.offline.read<T>(key);
    if (!this.offline.online() && cached !== null) {
      return of(cached);
    }

    return request$.pipe(
      map(value => {
        this.offline.write(key, value);
        return value;
      }),
      catchError(err => (!this.offline.online() && cached !== null ? of(cached) : throwError(() => err)))
    );
  }

  // ── Legacy / single-business ──────────────────────────────────────────

  getReservations(): Observable<Reservation[]> {
    return this.http.get<ApiResponse<Reservation[]>>(`${this.base}/reservations`).pipe(
      map(r => (r.data ?? []).map(row => ({ ...row, _rowIndex: Number(row.id) }))),
      catchError(this.handleError)
    );
  }

  getServices(): Observable<string[]> {
    return this.http.get<ApiResponse<string[]>>(`${this.base}/services`).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  createReservation(payload: BookingPayload): Observable<ApiResponse> {
    return this.http.post<ApiResponse>(`${this.base}/reservations`, payload).pipe(catchError(this.handleError));
  }

  updateReservation(payload: UpdatePayload): Observable<ApiResponse> {
    return this.http
      .put<ApiResponse>(`${this.base}/reservations/${payload.rowIndex}`, payload)
      .pipe(catchError(this.handleError));
  }

  createService(nombre: string): Observable<ApiResponse> {
    return this.http.post<ApiResponse>(`${this.base}/services`, { nombre }).pipe(catchError(this.handleError));
  }

  deleteService(nombre: string): Observable<ApiResponse> {
    return this.http
      .delete<ApiResponse>(`${this.base}/services/${encodeURIComponent(nombre)}`)
      .pipe(catchError(this.handleError));
  }

  // ── Auth ──────────────────────────────────────────────────────────────

  loginAdmin(pin: string): Observable<ApiResponse<AuthSessionData>> {
    return this.http
      .post<ApiResponse<AuthSessionData>>(`${this.base}/auth/admin`, { pin })
      .pipe(catchError(this.handleError));
  }

  loginBusiness(id: string, pin: string): Observable<ApiResponse<AuthSessionData & { business: Business }>> {
    return this.http
      .post<ApiResponse<AuthSessionData & { business: Business }>>(`${this.base}/businesses/${id}/auth`, { pin })
      .pipe(catchError(this.handleError));
  }

  loginOwner(email: string, password: string): Observable<ApiResponse<AuthSessionData & { owner?: Owner }>> {
    return this.http
      .post<ApiResponse<AuthSessionData & { owner?: Owner }>>(`${this.base}/auth/owner/login`, { email, password })
      .pipe(catchError(this.handleError));
  }

  requestCustomerOtp(email: string): Observable<ApiResponse<{ message?: string; debugCode?: string }>> {
    return this.http
      .post<ApiResponse<{ message?: string; debugCode?: string }>>(`${this.base}/auth/customer/otp/request`, { email })
      .pipe(catchError(this.handleError));
  }

  verifyCustomerOtp(email: string, code: string): Observable<ApiResponse<AuthSessionData & { customer: Customer }>> {
    return this.http
      .post<ApiResponse<AuthSessionData & { customer: Customer }>>(`${this.base}/auth/customer/otp/verify`, {
        email,
        code,
      })
      .pipe(catchError(this.handleError));
  }

  requestCustomerMagicLink(email: string): Observable<ApiResponse<{ message?: string; debugToken?: string }>> {
    return this.http
      .post<ApiResponse<{ message?: string; debugToken?: string }>>(`${this.base}/auth/customer/magic-link/request`, {
        email,
      })
      .pipe(catchError(this.handleError));
  }

  verifyCustomerMagicLink(token: string): Observable<ApiResponse<AuthSessionData & { customer: Customer }>> {
    return this.http
      .post<ApiResponse<AuthSessionData & { customer: Customer }>>(`${this.base}/auth/customer/magic-link/verify`, {
        token,
      })
      .pipe(catchError(this.handleError));
  }

  registerOwner(
    payload: OwnerAuthPayload
  ): Observable<ApiResponse<{ context?: AuthContext; contexts?: AuthContext[]; owner?: Owner }>> {
    return this.http
      .post<ApiResponse<{ context?: AuthContext; contexts?: AuthContext[]; owner?: Owner }>>(
        `${this.base}/auth/owner/register`,
        payload
      )
      .pipe(catchError(this.handleError));
  }

  refreshToken(contextKey: string): Observable<ApiResponse<{ contexts: AuthContext[] }>> {
    return this.http
      .post<ApiResponse<{ contexts: AuthContext[] }>>(`${this.base}/auth/refresh`, {}, this.authHeader(contextKey))
      .pipe(catchError(this.handleError));
  }

  exchangeSupabaseSession(
    token: string,
    role?: 'owner' | 'customer' | 'admin'
  ): Observable<ApiResponse<AuthSessionData>> {
    return this.http
      .post<ApiResponse<AuthSessionData>>(`${this.base}/auth/session`, role ? { role } : {}, {
        headers: new HttpHeaders({ Authorization: `Bearer ${token}` }),
      })
      .pipe(catchError(this.handleError));
  }

  getAuthMe(contextKey: string): Observable<ApiResponse<AuthContext>> {
    return this.http
      .get<ApiResponse<AuthContext>>(`${this.base}/auth/me`, this.authHeader(contextKey))
      .pipe(catchError(this.handleError));
  }

  getSessionContexts(): Observable<ApiResponse<{ contexts: AuthContext[] }>> {
    return this.http
      .get<ApiResponse<{ contexts: AuthContext[] }>>(`${this.base}/auth/contexts`)
      .pipe(catchError(this.handleError));
  }

  logoutSession(contextKey?: string): Observable<ApiResponse<{ contexts?: AuthContext[] }>> {
    const url = contextKey ? `${this.base}/auth/logout/context` : `${this.base}/auth/logout`;
    const options = contextKey ? this.authHeader(contextKey) : {};
    return this.http
      .post<ApiResponse<{ contexts?: AuthContext[] }>>(url, {}, options)
      .pipe(catchError(this.handleError));
  }

  // ── Multi-business (public) ───────────────────────────────────────────
  getBusinesses(params?: BusinessQuery): Observable<Business[]> {
    let httpParams = new HttpParams();
    if (params) {
      Object.entries(params).forEach(([key, value]) => {
        if (value != null && value !== '') {
          httpParams = httpParams.set(key, String(value));
        }
      });
    }

    const request$ = this.http.get<ApiResponse<Business[]>>(`${this.base}/businesses`, { params: httpParams }).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );

    return this.cachedGet(`businesses:${httpParams.toString()}`, request$);
  }

  getBusinessesPage(params: BusinessQuery): Observable<BusinessPage> {
    let httpParams = new HttpParams();
    Object.entries(params).forEach(([key, value]) => {
      if (value != null && value !== '') httpParams = httpParams.set(key, String(value));
    });

    return this.http
      .get<
        ApiResponse<Business[]> & {
          meta?: { total: number; page: number; pageSize: number };
        }
      >(`${this.base}/businesses`, { params: httpParams })
      .pipe(
        map(response => ({
          businesses: response.data ?? [],
          total: response.meta?.total ?? response.data?.length ?? 0,
          page: response.meta?.page ?? params.page ?? 1,
          pageSize: response.meta?.pageSize ?? params.pageSize ?? response.data?.length ?? 0,
        })),
        catchError(this.handleError)
      );
  }

  getOwnerBusinesses(token: string): Observable<Business[]> {
    return this.http.get<ApiResponse<Business[]>>(`${this.base}/businesses/owner`, this.authHeader(token)).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  getOwnerMe(token: string): Observable<Owner> {
    return this.http.get<ApiResponse<Owner>>(`${this.base}/auth/owner/me`, this.authHeader(token)).pipe(
      map(r => r.data!),
      catchError(this.handleError)
    );
  }

  getBusinessById(businessId: string, token: string): Observable<Business> {
    return this.http.get<ApiResponse<Business>>(`${this.base}/businesses/${businessId}`, this.authHeader(token)).pipe(
      map(r => r.data!),
      catchError(this.handleError)
    );
  }

  getPublicStorefront(businessId: string): Observable<Business> {
    return this.http
      .get<ApiResponse<Business>>(`${this.base}/businesses/${encodeURIComponent(businessId)}/storefront`)
      .pipe(
        map(response => {
          if (!response.data) throw new Error('La tienda no está disponible.');
          return response.data;
        }),
        catchError(this.handleError)
      );
  }

  getCatalogProducts(businessId: string, manage = false, token?: string): Observable<CatalogProduct[]> {
    const url = `${this.base}/businesses/${encodeURIComponent(businessId)}/products${manage ? '/manage' : ''}`;
    return this.http.get<ApiResponse<CatalogProduct[]>>(url, token ? this.authHeader(token) : {}).pipe(
      map(response => response.data ?? []),
      catchError(this.handleError)
    );
  }

  getCatalogImageSignature(
    businessId: string,
    assetType: 'product' | 'cover',
    token: string
  ): Observable<CloudinaryUploadSignature> {
    return this.http
      .post<ApiResponse<CloudinaryUploadSignature>>(
        `${this.base}/businesses/${encodeURIComponent(businessId)}/products/image-signature`,
        { assetType },
        this.authHeader(token)
      )
      .pipe(
        map(response => {
          if (!response.data) throw new Error('No se pudo preparar la carga de la imagen.');
          return response.data;
        }),
        catchError(this.handleError)
      );
  }

  uploadCatalogImage(signature: CloudinaryUploadSignature, file: File): Observable<CloudinaryUploadedImage> {
    const form = new FormData();
    form.append('file', file);
    form.append('api_key', signature.apiKey);
    form.append('timestamp', String(signature.timestamp));
    form.append('public_id', signature.publicId);
    form.append('signature', signature.signature);

    return this.http
      .post<CloudinaryUploadedImage>(
        `https://api.cloudinary.com/v1_1/${encodeURIComponent(signature.cloudName)}/image/upload`,
        form
      )
      .pipe(catchError(this.handleError));
  }

  createCatalogProduct(
    businessId: string,
    product: Omit<CatalogProduct, 'id' | 'businessId' | 'active'> & { active?: boolean },
    token: string
  ): Observable<CatalogProduct> {
    return this.http
      .post<ApiResponse<CatalogProduct>>(
        `${this.base}/businesses/${encodeURIComponent(businessId)}/products`,
        product,
        this.authHeader(token)
      )
      .pipe(
        map(response => {
          if (!response.data) throw new Error('No se pudo guardar el producto.');
          return response.data;
        }),
        catchError(this.handleError)
      );
  }

  updateCatalogProduct(businessId: string, product: CatalogProduct, token: string): Observable<CatalogProduct> {
    return this.http
      .put<ApiResponse<CatalogProduct>>(
        `${this.base}/businesses/${encodeURIComponent(businessId)}/products/${encodeURIComponent(product.id)}`,
        product,
        this.authHeader(token)
      )
      .pipe(
        map(response => {
          if (!response.data) throw new Error('No se pudo actualizar el producto.');
          return response.data;
        }),
        catchError(this.handleError)
      );
  }

  deleteCatalogProduct(businessId: string, productId: string, token: string): Observable<void> {
    return this.http
      .delete<ApiResponse<void>>(
        `${this.base}/businesses/${encodeURIComponent(businessId)}/products/${encodeURIComponent(productId)}`,
        this.authHeader(token)
      )
      .pipe(
        map(() => undefined),
        catchError(this.handleError)
      );
  }

  // ── Multi-business (admin) ────────────────────────────────────────────

  getAllBusinesses(token: string): Observable<Business[]> {
    return this.http.get<ApiResponse<Business[]>>(`${this.base}/businesses/all`, this.authHeader(token)).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  createBusiness(data: NewBusinessPayload, token: string): Observable<ApiResponse<Business>> {
    return this.http
      .post<ApiResponse<Business>>(`${this.base}/businesses`, data, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  updateBusiness(
    id: string,
    data: Partial<NewBusinessPayload> & { pin?: string },
    token: string
  ): Observable<ApiResponse> {
    return this.http
      .put<ApiResponse>(`${this.base}/businesses/${id}`, data, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  updateBusinessReservationSettings(
    id: string,
    reservationsEnabled: boolean,
    paymentRequired: boolean,
    token: string
  ): Observable<ApiResponse<Business>> {
    return this.http
      .patch<ApiResponse<Business>>(
        `${this.base}/businesses/${encodeURIComponent(id)}/reservation-settings`,
        { reservationsEnabled, paymentRequired },
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  toggleBusiness(id: string, token: string): Observable<ApiResponse> {
    return this.http
      .patch<ApiResponse>(`${this.base}/businesses/${id}/toggle`, {}, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  verifyBusiness(id: string, verified: boolean, token: string): Observable<ApiResponse> {
    return this.http
      .patch<ApiResponse>(`${this.base}/businesses/${id}/verify`, { verified }, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  deleteBusiness(id: string, token: string): Observable<ApiResponse> {
    return this.http
      .delete<ApiResponse>(`${this.base}/businesses/${id}`, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  // ── Per-business operations ───────────────────────────────────────────

  getBusinessReservations(negocioId: string, token?: string): Observable<Reservation[]> {
    const httpOptions = token ? this.authHeader(token) : {};
    return this.http
      .get<ApiResponse<Reservation[]>>(`${this.base}/businesses/${negocioId}/reservations`, httpOptions)
      .pipe(
        map(r => (r.data ?? []).map(row => ({ ...row, _rowIndex: Number(row.id) }))),
        catchError(this.handleError)
      );
  }

  getBusinessAvailability(negocioId: string): Observable<Reservation[]> {
    return this.http.get<ApiResponse<Reservation[]>>(`${this.base}/businesses/${negocioId}/availability`).pipe(
      map(r => (r.data ?? []).map(row => ({ ...row, _rowIndex: Number(row.id) }))),
      catchError(this.handleError)
    );
  }

  createBusinessReservation(negocioId: string, payload: BookingPayload): Observable<ApiResponse> {
    return this.http
      .post<ApiResponse>(`${this.base}/businesses/${negocioId}/reservations`, payload)
      .pipe(catchError(this.handleError));
  }

  createBusinessCheckout(
    negocioId: string,
    payload: BookingPayload & { email?: string; dataConsent?: boolean },
    idempotencyKey: string
  ): Observable<ApiResponse<{ bookingId: string; customerId: string; reservationId: number }>> {
    return this.http
      .post<ApiResponse<{ bookingId: string; customerId: string; reservationId: number }>>(
        `${this.base}/businesses/${negocioId}/checkout`,
        payload,
        { headers: { 'Idempotency-Key': idempotencyKey } }
      )
      .pipe(catchError(this.handleError));
  }

  updateBusinessReservation(negocioId: string, payload: UpdatePayload, token: string): Observable<ApiResponse> {
    return this.http
      .put<ApiResponse>(
        `${this.base}/businesses/${negocioId}/reservations/${payload.rowIndex}`,
        payload,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  getBusinessServices(negocioId: string): Observable<{ nombre: string; precio: number | null; variaciones: string }[]> {
    const request$ = this.http
      .get<ApiResponse<{ nombre: string; precio: number | null; variaciones: string }[]>>(
        `${this.base}/businesses/${negocioId}/services`
      )
      .pipe(
        map(r => r.data ?? []),
        catchError(this.handleError)
      );

    return this.cachedGet(`services:${negocioId}`, request$);
  }

  createBusinessService(
    negocioId: string,
    nombre: string,
    token: string,
    precio?: number | null,
    variaciones?: string
  ): Observable<ApiResponse> {
    return this.http
      .post<ApiResponse>(
        `${this.base}/businesses/${negocioId}/services`,
        { nombre, precio: precio ?? null, variaciones: variaciones ?? '' },
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  deleteBusinessService(negocioId: string, nombre: string, token: string): Observable<ApiResponse> {
    return this.http
      .delete<ApiResponse>(
        `${this.base}/businesses/${negocioId}/services/${encodeURIComponent(nombre)}`,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  // ── Marketplace real flow ─────────────────────────────────────────────

  getCustomers(token?: string): Observable<Customer[]> {
    return this.http.get<ApiResponse<Customer[]>>(`${this.base}/customers`, token ? this.authHeader(token) : {}).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  getAdminUsers(token: string): Observable<AdminUser[]> {
    return this.http.get<ApiResponse<AdminUser[]>>(`${this.base}/admin/users`, this.authHeader(token)).pipe(
      map(response => response.data ?? []),
      catchError(this.handleError)
    );
  }

  updateAdminUser(
    role: AdminUserRole,
    id: string,
    payload: AdminUserUpdate,
    token: string
  ): Observable<ApiResponse<AdminUser>> {
    return this.http
      .put<ApiResponse<AdminUser>>(
        `${this.base}/admin/users/${role}/${encodeURIComponent(id)}`,
        payload,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  setAdminUserActive(
    role: AdminUserRole,
    id: string,
    isActive: boolean,
    token: string
  ): Observable<ApiResponse<AdminUser>> {
    return this.http
      .patch<ApiResponse<AdminUser>>(
        `${this.base}/admin/users/${role}/${encodeURIComponent(id)}/status`,
        { isActive },
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  createCustomer(payload: CustomerPayload): Observable<ApiResponse<Customer>> {
    return this.http.post<ApiResponse<Customer>>(`${this.base}/customers`, payload).pipe(catchError(this.handleError));
  }

  getBookings(token?: string): Observable<BookingRecord[]> {
    return this.http
      .get<ApiResponse<BookingRecord[]>>(`${this.base}/bookings`, token ? this.authHeader(token) : {})
      .pipe(
        map(r => r.data ?? []),
        catchError(this.handleError)
      );
  }

  createBooking(payload: BookingRequest): Observable<ApiResponse<BookingRecord>> {
    return this.http
      .post<ApiResponse<BookingRecord>>(`${this.base}/bookings`, payload)
      .pipe(catchError(this.handleError));
  }

  getPayments(token?: string): Observable<Payment[]> {
    return this.http.get<ApiResponse<Payment[]>>(`${this.base}/payments`, token ? this.authHeader(token) : {}).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  getNotifications(businessId: string, token?: string, bookingId?: string): Observable<NotificationItem[]> {
    let httpParams = new HttpParams().set('businessId', businessId);
    if (bookingId) {
      httpParams = httpParams.set('bookingId', bookingId);
    }

    return this.http
      .get<ApiResponse<NotificationItem[]>>(`${this.base}/notifications`, {
        params: httpParams,
        ...(token ? this.authHeader(token) : {}),
      })
      .pipe(
        map(r => r.data ?? []),
        catchError(this.handleError)
      );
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
    return this.http.post<ApiResponse<any>>(`${this.base}/notifications`, payload).pipe(catchError(this.handleError));
  }

  getReviews(businessId: string): Observable<Review[]> {
    const request$ = this.http.get<ApiResponse<Review[]>>(`${this.base}/ratings/${businessId}`).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );

    return this.cachedGet(`reviews:${businessId}`, request$);
  }

  getAverageRating(businessId: string): Observable<RatingStats> {
    const request$ = this.http.get<ApiResponse<RatingStats>>(`${this.base}/ratings/${businessId}/average`).pipe(
      map(r => r.data ?? { businessId, averageRating: 0, reviewCount: 0 }),
      catchError(() => of({ businessId, averageRating: 0, reviewCount: 0 }))
    );

    return this.cachedGet(`rating:${businessId}`, request$);
  }

  createReview(businessId: string, payload: { rating: number; review?: string }): Observable<ApiResponse<Review>> {
    return this.http
      .post<ApiResponse<Review>>(`${this.base}/ratings/${businessId}`, payload)
      .pipe(catchError(this.handleError));
  }

  createPayment(payload: PaymentRequest, idempotencyKey: string): Observable<ApiResponse<Payment>> {
    return this.http
      .post<ApiResponse<Payment>>(`${this.base}/payments`, payload, { headers: { 'Idempotency-Key': idempotencyKey } })
      .pipe(catchError(this.handleError));
  }

  createCheckoutSession(
    payload: PaymentRequest & { successUrl?: string; cancelUrl?: string },
    idempotencyKey: string,
    token?: string
  ): Observable<ApiResponse<CheckoutSession>> {
    return this.http
      .post<ApiResponse<CheckoutSession>>(`${this.base}/payments/checkout`, payload, {
        headers: { 'Idempotency-Key': idempotencyKey, ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      })
      .pipe(catchError(this.handleError));
  }

  markPaymentStatus(paymentId: string, status: PaymentStatus, token: string): Observable<ApiResponse<Payment>> {
    return this.http
      .patch<ApiResponse<Payment>>(`${this.base}/payments/${paymentId}`, { status }, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  getSubscriptionPlans(): Observable<SubscriptionPlan[]> {
    return this.http.get<ApiResponse<SubscriptionPlan[]>>(`${this.base}/subscriptions/plans`).pipe(
      map(response => response.data ?? []),
      catchError(this.handleError)
    );
  }

  getSubscriptionTransferInformation(token: string): Observable<TransferInformation> {
    return this.http
      .get<ApiResponse<TransferInformation>>(`${this.base}/subscriptions/transfer-info`, this.authHeader(token))
      .pipe(
        map(response => response.data!),
        catchError(this.handleError)
      );
  }

  getBusinessSubscription(businessId: string, token: string): Observable<BusinessSubscription | null> {
    return this.http
      .get<ApiResponse<BusinessSubscription | null>>(
        `${this.base}/subscriptions/${encodeURIComponent(businessId)}`,
        this.authHeader(token)
      )
      .pipe(
        map(response => response.data ?? null),
        catchError(this.handleError)
      );
  }

  requestSubscriptionPayment(
    businessId: string,
    payload: { planId: SubscriptionPlanId; transferReference: string; idempotencyKey: string },
    token: string
  ): Observable<ApiResponse> {
    return this.http
      .post<ApiResponse>(
        `${this.base}/subscriptions/${encodeURIComponent(businessId)}/payments`,
        payload,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  getOwnerNotifications(token: string): Observable<OwnerNotification[]> {
    return this.http
      .get<ApiResponse<OwnerNotification[]>>(`${this.base}/subscriptions/notifications`, this.authHeader(token))
      .pipe(
        map(response => response.data ?? []),
        catchError(this.handleError)
      );
  }

  markOwnerNotificationRead(id: string, token: string): Observable<ApiResponse> {
    return this.http
      .patch<ApiResponse>(
        `${this.base}/subscriptions/notifications/${encodeURIComponent(id)}/read`,
        {},
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  getAdminSubscriptionPlans(token: string): Observable<SubscriptionPlan[]> {
    return this.http
      .get<ApiResponse<SubscriptionPlan[]>>(`${this.base}/subscriptions/admin/plans`, this.authHeader(token))
      .pipe(
        map(response => response.data ?? []),
        catchError(this.handleError)
      );
  }

  updateAdminSubscriptionPlan(
    id: SubscriptionPlanId,
    payload: Pick<SubscriptionPlan, 'baseMonthlyPrice' | 'benefits' | 'enabled'>,
    token: string
  ): Observable<ApiResponse<SubscriptionPlan>> {
    return this.http
      .put<ApiResponse<SubscriptionPlan>>(
        `${this.base}/subscriptions/admin/plans/${id}`,
        payload,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  getFreeRegistrationSettings(token: string): Observable<BusinessRegistrationSettings> {
    return this.http
      .get<ApiResponse<BusinessRegistrationSettings>>(
        `${this.base}/subscriptions/admin/free-registration`,
        this.authHeader(token)
      )
      .pipe(
        map(response => response.data!),
        catchError(this.handleError)
      );
  }

  updateFreeRegistrationSettings(
    settings: Pick<BusinessRegistrationSettings, 'enabled' | 'startsAt' | 'endsAt'>,
    token: string
  ): Observable<ApiResponse<BusinessRegistrationSettings>> {
    return this.http
      .put<ApiResponse<BusinessRegistrationSettings>>(
        `${this.base}/subscriptions/admin/free-registration`,
        settings,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  getAdminSubscriptionPayments(token: string): Observable<SubscriptionPaymentReview[]> {
    return this.http
      .get<ApiResponse<SubscriptionPaymentReview[]>>(
        `${this.base}/subscriptions/admin/payments`,
        this.authHeader(token)
      )
      .pipe(
        map(response => response.data ?? []),
        catchError(this.handleError)
      );
  }

  reviewSubscriptionPayment(
    id: string,
    payload: { status: 'approved' | 'rejected'; adminNote: string },
    token: string
  ): Observable<ApiResponse> {
    return this.http
      .patch<ApiResponse>(
        `${this.base}/subscriptions/admin/payments/${encodeURIComponent(id)}`,
        payload,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  getAdminSubscriptions(token: string): Observable<AdminSubscription[]> {
    return this.http
      .get<ApiResponse<AdminSubscription[]>>(`${this.base}/subscriptions/admin/subscriptions`, this.authHeader(token))
      .pipe(
        map(response => response.data ?? []),
        catchError(this.handleError)
      );
  }

  getSubscriptionOwners(token: string): Observable<SubscriptionOwner[]> {
    return this.http
      .get<ApiResponse<SubscriptionOwner[]>>(`${this.base}/subscriptions/admin/owners`, this.authHeader(token))
      .pipe(
        map(response => response.data ?? []),
        catchError(this.handleError)
      );
  }

  sendOwnerNotification(
    payload: { ownerId?: string; title: string; message: string },
    token: string
  ): Observable<ApiResponse<{ sent: number }>> {
    return this.http
      .post<ApiResponse<{ sent: number }>>(
        `${this.base}/subscriptions/admin/notifications`,
        payload,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  getCustomerByEmail(email: string): Observable<Customer> {
    return this.http.get<ApiResponse<Customer>>(`${this.base}/customers/email/${encodeURIComponent(email)}`).pipe(
      map(r => r.data!),
      catchError(this.handleError)
    );
  }

  getCustomerMe(token: string): Observable<Customer> {
    return this.http
      .get<ApiResponse<Customer>>(`${this.base}/customers/me`, this.authHeader(token))
      .pipe(map(r => r.data!));
  }

  getCustomerHistory(customerId: string, token: string, page?: number, pageSize?: number): Observable<CustomerHistory> {
    let httpParams = new HttpParams();
    if (page != null) httpParams = httpParams.set('page', String(page));
    if (pageSize != null) httpParams = httpParams.set('pageSize', String(pageSize));

    return this.http
      .get<ApiResponse<CustomerHistory>>(`${this.base}/customers/${customerId}/history`, {
        params: httpParams,
        ...this.authHeader(token),
      })
      .pipe(map(r => r.data!));
  }

  // ── RGPD: export y borrado de datos del cliente ────────────────────────

  exportCustomerData(customerId: string, token: string): Observable<CustomerExport> {
    return this.http
      .get<ApiResponse<CustomerExport>>(`${this.base}/customers/${customerId}/export`, this.authHeader(token))
      .pipe(
        map(r => r.data!),
        catchError(this.handleError)
      );
  }

  deleteCustomer(customerId: string, token: string): Observable<ApiResponse<{ id: string; anonymized: boolean }>> {
    return this.http
      .delete<ApiResponse<{ id: string; anonymized: boolean }>>(
        `${this.base}/customers/${customerId}`,
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  // ── Analítica (embudo de conversión) ───────────────────────────────────

  trackBusinessView(businessId: string): Observable<void> {
    return this.http.post<ApiResponse>(`${this.base}/analytics/view`, { businessId }).pipe(
      map(() => undefined),
      catchError(() => of(undefined))
    );
  }

  // ── Admin panel (avanzado) ────────────────────────────────────────────

  getAdminStats(token: string): Observable<AdminStats> {
    return this.http.get<ApiResponse<AdminStats>>(`${this.base}/admin/stats`, this.authHeader(token)).pipe(
      map(r => r.data!),
      catchError(this.handleError)
    );
  }

  getAdminReviews(token: string): Observable<AdminReview[]> {
    return this.http.get<ApiResponse<AdminReview[]>>(`${this.base}/admin/reviews`, this.authHeader(token)).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  deleteAdminReview(id: number, token: string): Observable<ApiResponse> {
    return this.http
      .delete<ApiResponse>(`${this.base}/admin/reviews/${id}`, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  getAdminServices(token: string): Observable<AdminServiceRecord[]> {
    return this.http.get<ApiResponse<AdminServiceRecord[]>>(`${this.base}/admin/services`, this.authHeader(token)).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  deleteAdminService(id: number, token: string): Observable<ApiResponse> {
    return this.http
      .delete<ApiResponse>(`${this.base}/admin/services/${id}`, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  getAdminPayments(token: string, status?: PaymentStatus): Observable<Payment[]> {
    let httpParams = new HttpParams();
    if (status) {
      httpParams = httpParams.set('status', status);
    }
    return this.http
      .get<ApiResponse<Payment[]>>(`${this.base}/admin/payments`, { params: httpParams, ...this.authHeader(token) })
      .pipe(
        map(r => r.data ?? []),
        catchError(this.handleError)
      );
  }

  // ── Google OAuth ──────────────────────────────────────────────────────

  getGoogleAuthUrl(negocioId: string, token: string): Observable<string> {
    return this.http
      .get<ApiResponse<never> & { url: string }>(`${this.base}/google/start/${negocioId}`, this.authHeader(token))
      .pipe(
        map(r => r.url),
        catchError(this.handleError)
      );
  }

  getGoogleStatus(negocioId: string, token: string): Observable<GoogleStatus> {
    return this.http
      .get<ApiResponse<GoogleStatus>>(`${this.base}/google/status/${negocioId}`, this.authHeader(token))
      .pipe(
        map(r => r.data!),
        catchError(this.handleError)
      );
  }

  disconnectGoogle(negocioId: string, token: string): Observable<ApiResponse> {
    return this.http
      .post<ApiResponse>(`${this.base}/google/disconnect/${negocioId}`, {}, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  createGoogleSheet(negocioId: string, token: string): Observable<ApiResponse & { sheetId?: string }> {
    return this.http
      .post<ApiResponse & { sheetId?: string }>(
        `${this.base}/google/create-sheet/${negocioId}`,
        {},
        this.authHeader(token)
      )
      .pipe(catchError(this.handleError));
  }

  linkGoogleSheet(negocioId: string, sheetId: string, token: string): Observable<ApiResponse> {
    return this.http
      .post<ApiResponse>(`${this.base}/google/link-sheet/${negocioId}`, { sheetId }, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  syncGoogleSheet(negocioId: string, token: string): Observable<ApiResponse> {
    return this.http
      .post<ApiResponse>(`${this.base}/google/sync/${negocioId}`, {}, this.authHeader(token))
      .pipe(catchError(this.handleError));
  }

  private handleError(err: HttpErrorResponse | Error): Observable<never> {
    if (!(err instanceof HttpErrorResponse)) {
      return throwError(() => new Error(err.message || 'Error inesperado'));
    }

    const msg = err.error?.message ?? err.error?.errors?.join(', ') ?? `HTTP ${err.status}`;
    return throwError(() => new Error(msg));
  }

  getCategories(): Observable<Categoria[]> {
    return this.http.get<ApiResponse<Categoria[]>>(`${this.base}/categories/all`).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  getCategoryTree(): Observable<Categoria[]> {
    return this.http.get<ApiResponse<Categoria[]>>(`${this.base}/categories/tree`).pipe(
      map(r => r.data ?? []),
      catchError(this.handleError)
    );
  }

  getTags(): Observable<string[]> {
    return this.http.get<ApiResponse<{ id: number; name: string }[]>>(`${this.base}/tags/all`).pipe(
      map(r => (r.data ?? []).map(tag => tag.name)),
      catchError(this.handleError)
    );
  }
}
