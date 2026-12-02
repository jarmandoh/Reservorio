export type SubscriptionPlanId = 'monthly' | 'semester' | 'annual';
export type SubscriptionStatus = 'pending' | 'active' | 'expired' | 'cancelled';
export type SubscriptionPaymentStatus = 'pending' | 'approved' | 'rejected';

export interface SubscriptionPlan {
  id: SubscriptionPlanId;
  name: string;
  commitmentMonths: number;
  baseMonthlyPrice: number | null;
  monthlyPrice: number | null;
  discountPercent: number;
  benefits: string[];
  currency: string;
  enabled: boolean;
  available: boolean;
}

export interface BusinessSubscription {
  id: string;
  businessId: string;
  planId: SubscriptionPlanId;
  planName: string;
  commitmentMonths: number;
  monthlyAmount: number;
  discountPercent: number;
  status: SubscriptionStatus;
  accessSource: 'paid' | 'free_registration';
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  commitmentEndsAt: string | null;
  daysRemaining: number;
  latestPayment: {
    id: string;
    amount: number;
    transferReference: string;
    status: SubscriptionPaymentStatus;
    adminNote: string;
    createdAt: string;
  } | null;
}

export interface OwnerNotification {
  id: string;
  title: string;
  message: string;
  createdAt: string;
  readAt: string | null;
}

export interface BusinessRegistrationSettings {
  enabled: boolean;
  startsAt: string | null;
  endsAt: string | null;
  updatedAt: string;
  currentlyFree: boolean;
}

export interface TransferInformation {
  configured: boolean;
  bank: string;
  beneficiary: string;
  account: string;
  currency: string;
}

export interface SubscriptionPaymentReview {
  id: string;
  amount: number;
  currency: string;
  transferReference: string;
  status: SubscriptionPaymentStatus;
  adminNote: string;
  createdAt: string;
  subscriptionId: string;
  planId: SubscriptionPlanId;
  commitmentMonths: number;
  businessId: string;
  businessName: string;
  ownerId: string | null;
  ownerName: string | null;
  ownerEmail: string | null;
}

export interface AdminSubscription {
  id: string;
  businessId: string;
  businessName: string;
  ownerName: string | null;
  ownerEmail: string | null;
  planId: SubscriptionPlanId;
  planName: string;
  commitmentMonths: number;
  monthlyAmount: number;
  discountPercent: number;
  status: SubscriptionStatus;
  accessSource: BusinessSubscription['accessSource'];
  currentPeriodStart: string | null;
  currentPeriodEnd: string | null;
  commitmentEndsAt: string | null;
  createdAt: string;
}

export interface SubscriptionOwner {
  id: string;
  name: string;
  email: string;
}
