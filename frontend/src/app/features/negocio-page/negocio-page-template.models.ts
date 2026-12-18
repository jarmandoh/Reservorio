export interface BrandTheme {
  primary: string;   // Color principal (botones, encabezados destacados)
  secondary: string; // Color de apoyo (fondos sutiles, badges)
  accent: string;    // Color de contraste (llamados a la acción, detalles)
}

export interface ProductItem {
  id: string;
  name: string;
  description: string;
  price: string;
  imageUrl: string;
  badge?: string;
  ctaLabel?: string;
}

export interface ServiceItem {
  id: string;
  title: string;
  description: string;
  priceOrRate?: string;
  iconSvgPath: string; // Path de un ícono SVG (ej. Heroicons)
  features: string[];
}

export interface SocialLink {
  platform: 'instagram' | 'whatsapp' | 'linkedin' | 'tiktok' | 'facebook' | 'x' | 'web';
  url: string;
  handle?: string;
}

export interface EntrepreneurProfile {
  businessName: string;
  entrepreneurName: string;
  tagline: string;
  bio: string;
  heroImageUrl: string;
  email: string;
  phone: string;
  location?: string;
  whatsappNumber?: string; // Formato internacional sin '+', ej: '573001234567'
  products: ProductItem[];
  services: ServiceItem[];
  socials: SocialLink[];
}

// Paletas predefinidas según el tipo de emprendimiento
export const PRESET_THEMES: Record<string, BrandTheme> = {
  techSoftware: {
    primary: '#2563eb',   // Azul eléctrico
    secondary: '#1e293b', // Pizarra oscuro
    accent: '#f97316',    // Naranja vibrante
  },
  wellnessSpa: {
    primary: '#059669',   // Verde esmeralda
    secondary: '#d1fae5', // Menta suave
    accent: '#d97706',    // Ámbar cálido
  },
  gastronomy: {
    primary: '#dc2626',   // Rojo apetitoso
    secondary: '#fef2f2', // Crema rosado
    accent: '#f59e0b',    // Dorado
  },
  fashionBeauty: {
    primary: '#db2777',   // Magenta / Rosa intenso
    secondary: '#fce7f3', // Rosa pastel
    accent: '#8b5cf6',    // Violeta
  },
  consultingLegal: {
    primary: '#0f172a',   // Azul marino profundo
    secondary: '#e2e8f0', // Gris claro
    accent: '#0284c7',    // Azul corporativo
  },
};
