import { Injectable, signal } from '@angular/core';
import { StorageService } from './storage.service';

export type AuthCookieValue = string | null;

@Injectable({ providedIn: 'root' })
export class CookieAuthService {
  private readonly SESSION_KEY = 'reservorio_unlocked';
  private readonly ADMIN_COOKIE_KEY = 'reservorio_admin_jwt';
  private readonly OWNER_COOKIE_KEY = 'reservorio_owner_jwt';
  private readonly CUSTOMER_COOKIE_KEY = 'reservorio_customer_jwt';

  constructor(private storage: StorageService) { }

  async getAdminCookie(): Promise<AuthCookieValue> {
    try {
      const cookies = document.cookie.split(';');
      return cookies.find(c => c.trim().startsWith(`${this.ADMIN_COOKIE_KEY}=`))?.split('=')[1];
    } catch (error) {
      console.error('Error leyendo cookie admin:', error);
      return null;
    }
  }

  async getOwnerCookie(): Promise<AuthCookieValue> {
    try {
      const cookies = document.cookie.split(';');
      return cookies.find(c => c.trim().startsWith(`${this.OWNER_COOKIE_KEY}=`))?.split('=')[1];
    } catch (error) {
      console.error('Error leyendo cookie owner:', error);
      return null;
    }
  }

  async getCustomerCookie(): Promise<AuthCookieValue> {
    try {
      const cookies = document.cookie.split(';');
      return cookies.find(c => c.trim().startsWith(`${this.CUSTOMER_COOKIE_KEY}=`))?.split('=')[1];
    } catch (error) {
      console.error('Error leyendo cookie customer:', error);
      return null;
    }
  }

  async setCookie(key: string, value: string): Promise<void> {
    try {
      document.cookie = `${key}=${encodeURIComponent(value)};Path=/;Secure;HttpOnly;SameSite=Lax`;
    } catch (error) {
      console.error('Error escribiendo cookie:', error);
      throw error;
    }
  }

  async removeCookie(key: string): Promise<void> {
    try {
      document.cookie = `${key}=;Path=/;Expires=Thu, 01 Jan 1970 00:00:00 GMT`;
    } catch (error) {
      console.error('Error borrando cookie:', error);
    }
  }

  isUnlocked(): boolean {
    const unlocked = this.storage.getItem(this.SESSION_KEY) === '1';
    return unlocked || !!this.getAdminCookie() || !!this.getOwnerCookie() || !!this.getCustomerCookie();
  }

  async clearAllCookies(): Promise<void> {
    await Promise.all([
      this.removeCookie(this.ADMIN_COOKIE_KEY),
      this.removeCookie(this.OWNER_COOKIE_KEY),
      this.removeCookie(this.CUSTOMER_COOKIE_KEY),
    ]);
  }

  hasActiveSession(): boolean {
    return this.isUnlocked() || !!this.getAdminCookie() || !!this.getOwnerCookie() || !!this.getCustomerCookie();
  }
}
