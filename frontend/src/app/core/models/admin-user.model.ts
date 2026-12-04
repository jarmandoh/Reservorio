export type AdminUserRole = 'owner' | 'customer';

export interface AdminUser {
  id: string;
  name: string;
  email: string;
  phone: string;
  role: AdminUserRole;
  isActive: boolean;
}

export interface AdminUserUpdate {
  name: string;
  email: string;
  phone: string;
}
