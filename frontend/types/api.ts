/**
 * Shapes of PayFlow API responses, as documented in the backend's
 * docs/api-specification.md. Kept in sync with the API contract by hand.
 */

export type ApiErrorCode =
  | "VALIDATION_ERROR"
  | "BAD_REQUEST"
  | "UNAUTHORIZED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "CONFLICT"
  | "IDEMPOTENCY_CONFLICT"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "RATE_LIMITED"
  | "INTERNAL_ERROR"
  | "SERVICE_UNAVAILABLE";

export interface ApiSuccess<TData> {
  readonly success: true;
  readonly data: TData;
  readonly meta?: unknown;
}

export interface ApiErrorBody {
  readonly code: ApiErrorCode;
  readonly message: string;
  readonly requestId: string;
  readonly details?: readonly { readonly path: string; readonly message: string }[];
}

export interface ApiFailure {
  readonly success: false;
  readonly error: ApiErrorBody;
}

export type ApiResponse<TData> = ApiSuccess<TData> | ApiFailure;

export interface DependencyHealth {
  readonly status: "up" | "down";
  readonly latencyMs: number;
  readonly error?: string;
}

export interface ReadinessReport {
  readonly status: "ready" | "not_ready";
  readonly checks: Readonly<Record<string, DependencyHealth>>;
  readonly timestamp: string;
}

// ---------- auth, users, sellers (Phase 2) ----------

export type UserRole = "CUSTOMER" | "SELLER" | "ADMIN" | "SUPER_ADMIN";
export type UserStatus = "ACTIVE" | "SUSPENDED";
export type SellerStatus = "PENDING" | "APPROVED" | "REJECTED" | "SUSPENDED";
export type SellerBusinessType = "INDIVIDUAL" | "PARTNERSHIP" | "COMPANY";

export interface User {
  readonly id: string;
  readonly email: string;
  readonly name: string;
  readonly role: UserRole;
  readonly status: UserStatus;
  readonly emailVerified: boolean;
  readonly createdAt: string;
}

// register, login, refresh and change-password. the refresh token is only in
// the httpOnly cookie, never in this body. keep accessToken in memory.
export interface AuthSession {
  readonly user: User;
  readonly accessToken: string;
  readonly accessTokenExpiresIn: number;
}

export interface Seller {
  readonly id: string;
  readonly userId: string;
  readonly businessName: string;
  readonly businessType: SellerBusinessType;
  readonly phone: string;
  readonly country: string;
  readonly description: string | null;
  readonly status: SellerStatus;
  readonly rejectionReason: string | null;
  readonly reviewedAt: string | null;
  readonly createdAt: string;
}

export interface PaginationMeta {
  readonly page: number;
  readonly limit: number;
  readonly total: number;
  readonly totalPages: number;
}

export interface AuditLogEntry {
  readonly id: string;
  readonly actorId: string | null;
  readonly action: string;
  readonly targetType: string;
  readonly targetId: string | null;
  readonly metadata: Readonly<Record<string, unknown>>;
  readonly ip: string | null;
  readonly requestId: string | null;
  readonly createdAt: string;
}

// ---------- marketplace (Phase 3) ----------
// money is always integer paise. never compute a price to charge in the
// browser: the cart endpoints return the server's totals.

export type StoreStatus = "ACTIVE" | "INACTIVE" | "SUSPENDED";
export type ProductType = "PHYSICAL" | "DIGITAL" | "SERVICE";
export type ProductStatus = "DRAFT" | "PUBLISHED" | "ARCHIVED" | "BLOCKED";
export type ServiceLocation = "ONLINE" | "IN_PERSON";
export type CartIssue = "UNAVAILABLE" | "INSUFFICIENT_STOCK" | "SLOT_UNAVAILABLE";

export interface PublicStore {
  readonly id: string;
  readonly name: string;
  readonly slug: string;
  readonly description: string | null;
  readonly logoUrl: string | null;
  readonly supportEmail: string;
  readonly city: string;
  readonly country: string;
  readonly createdAt: string;
}

// what the owner and admins see
export interface Store extends PublicStore {
  readonly sellerId: string;
  readonly status: StoreStatus;
  readonly suspendedReason: string | null;
  readonly address: {
    readonly line1: string;
    readonly line2: string | null;
    readonly city: string;
    readonly state: string;
    readonly postalCode: string;
    readonly country: string;
  };
  readonly updatedAt: string;
}

export interface ProductImage {
  // pass as ?imageId= to delete the image
  readonly id: string;
  readonly url: string;
  readonly width: number;
  readonly height: number;
}

export interface VariantOption {
  readonly name: string;
  readonly value: string;
}

export interface ServiceDetails {
  readonly pricePaise: number;
  readonly compareAtPricePaise: number | null;
  readonly location: ServiceLocation;
  readonly timezone: string;
  // day: 0 = Sunday. start/end: "HH:MM" in the service's time zone
  readonly weekly: readonly {
    readonly day: number;
    readonly start: string;
    readonly end: string;
  }[];
  readonly durationMinutes: number;
  readonly bufferMinutes: number;
  readonly capacity: number;
  readonly bookingWindowDays: number;
  readonly minNoticeMinutes: number;
  readonly blockedDates: readonly string[];
}

interface ProductBase {
  readonly id: string;
  readonly storeId: string;
  readonly type: ProductType;
  readonly title: string;
  readonly slug: string;
  readonly description: string;
  readonly category: string;
  readonly tags: readonly string[];
  readonly images: readonly ProductImage[];
  readonly currency: string;
  // the lowest price (cheapest variant for physical products)
  readonly pricePaise: number;
  readonly createdAt: string;
  readonly service: ServiceDetails | null;
}

export interface Product extends ProductBase {
  readonly physical: {
    readonly variants: readonly {
      readonly sku: string;
      readonly title: string;
      readonly options: readonly VariantOption[];
      readonly pricePaise: number;
      readonly compareAtPricePaise: number | null;
      readonly available: number;
    }[];
    readonly shipping: { readonly processingDays: number; readonly chargePaise: number };
  } | null;
  readonly digital: {
    readonly pricePaise: number;
    readonly compareAtPricePaise: number | null;
    readonly fileName: string | null;
    readonly fileType: string | null;
    readonly fileBytes: number | null;
    readonly downloadLimit: number | null;
    readonly accessDays: number | null;
  } | null;
}

// the seller's own view (GET /products/mine, every seller write)
export interface OwnerProduct extends ProductBase {
  readonly status: ProductStatus;
  readonly blockedReason: string | null;
  readonly publishedAt: string | null;
  readonly storeVisible: boolean;
  readonly physical: {
    readonly variants: readonly {
      readonly sku: string;
      readonly title: string;
      readonly options: readonly VariantOption[];
      readonly pricePaise: number;
      readonly compareAtPricePaise: number | null;
      readonly onHand: number;
      readonly reserved: number;
      readonly available: number;
      readonly weightGrams: number | null;
    }[];
    readonly shipping: {
      readonly weightGrams: number | null;
      readonly lengthCm: number | null;
      readonly widthCm: number | null;
      readonly heightCm: number | null;
      readonly processingDays: number;
      readonly chargePaise: number;
    };
  } | null;
  readonly digital: {
    readonly pricePaise: number;
    readonly compareAtPricePaise: number | null;
    readonly file: {
      readonly fileName: string;
      readonly mimeType: string;
      readonly bytes: number;
      readonly sha256: string;
      readonly uploadedAt: string;
    } | null;
    readonly downloadLimit: number | null;
    readonly accessDays: number | null;
  } | null;
  readonly updatedAt: string;
}

export interface ServiceSlot {
  readonly start: string;
  readonly end: string;
  readonly capacity: number;
  readonly remaining: number;
}

export interface ServiceSlots {
  readonly timezone: string;
  readonly durationMinutes: number;
  readonly slots: readonly ServiceSlot[];
}

export interface DownloadLink {
  readonly url: string;
  readonly fileName: string;
  readonly expiresAt: string;
}

export interface CartItem {
  readonly id: string;
  readonly productId: string;
  readonly type: ProductType | null;
  readonly title: string;
  readonly storeId: string | null;
  readonly imageUrl: string | null;
  readonly sku: string | null;
  readonly variantTitle: string | null;
  readonly slotStart: string | null;
  readonly slotEnd: string | null;
  readonly quantity: number;
  readonly maxQuantity: number;
  readonly unitPricePaise: number;
  readonly lineTotalPaise: number;
  // lines with an issue are shown but not counted in subtotalPaise
  readonly issue: CartIssue | null;
}

export interface Cart {
  readonly currency: string | null;
  readonly items: readonly CartItem[];
  readonly itemCount: number;
  readonly subtotalPaise: number;
  readonly hasIssues: boolean;
}
