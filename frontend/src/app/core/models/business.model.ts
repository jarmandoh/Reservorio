import type { Owner } from './owner.model';

export interface Business {
  id: string;
  name: string;
  category: string;
  categoryId?: number | null;
  professionCategoryId?: number | null;
  businessType: 'appointment' | 'onsite_service' | 'no_appointments';
  profession?: string;
  description: string;
  location: string;
  rating: number;
  reviews: number;
  tags: string[];
  available: number;
  total: number;
  routePath: string;
  gradient: string;
  icon: string;
  schedule?: string;
  logo?: string;
  storeCoverImage?: string;
  phone?: string;
  phoneContactEnabled?: boolean;
  facebook?: string;
  instagram?: string;
  tiktok?: string;
  whatsapp?: string;
  whatsappContactEnabled?: boolean;
  reservationsEnabled?: boolean;
  reservationPaymentRequired?: boolean;
  linkedin?: string;
  active?: boolean;
  sheetId?: string;
  appsScriptUrl?: string;
  verified?: boolean;
  cancellationPolicy?: string;
  businessOwner?: Owner;
  updatedAt?: string;
}

export interface NewBusinessPayload {
  name: string;
  category: string;
  categoryId?: number;
  professionCategoryId?: number | null;
  businessType?: 'appointment' | 'onsite_service' | 'no_appointments';
  profession?: string;
  description?: string;
  location?: string;
  gradient?: string;
  icon?: string;
  schedule?: string;
  logo?: string;
  storeCoverImage?: string;
  phone?: string;
  phoneContactEnabled?: boolean;
  facebook?: string;
  instagram?: string;
  tiktok?: string;
  whatsapp?: string;
  whatsappContactEnabled?: boolean;
  linkedin?: string;
  tags?: string[] | string;
  pin: string;
  verified?: boolean;
  cancellationPolicy?: string;
}
