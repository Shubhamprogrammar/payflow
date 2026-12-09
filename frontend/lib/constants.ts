import type { ProductType, UserRole } from "@/types/api";

/** Version prefix of every PayFlow API route. */
export const API_PREFIX = "/api/v1";

export const CATEGORIES = [
  "electronics",
  "fashion",
  "home",
  "books",
  "beauty",
  "sports",
  "toys",
  "grocery",
  "health",
  "art",
  "music",
  "software",
  "courses",
  "templates",
  "consulting",
  "fitness",
  "repairs",
  "other",
] as const;

export const PRODUCT_TYPE_LABELS: Record<ProductType, string> = {
  PHYSICAL: "Goods",
  DIGITAL: "Downloads",
  SERVICE: "Services",
};

// where each role lands after signing in
export const HOME_FOR_ROLE: Record<UserRole, string> = {
  CUSTOMER: "/account",
  SELLER: "/seller",
  ADMIN: "/admin",
  SUPER_ADMIN: "/admin",
};

export const isAdminRole = (role: UserRole | undefined) =>
  role === "ADMIN" || role === "SUPER_ADMIN";
