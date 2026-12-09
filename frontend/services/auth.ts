import type {
  AuthSession,
  NotificationPreferences,
  Seller,
  SellerBusinessType,
  User,
} from "@/types/api";
import { http } from "@/lib/http";

export const authApi = {
  register: (body: { email: string; password: string; name: string }) =>
    http.post<AuthSession>("/auth/register", body),
  login: (body: { email: string; password: string }) => http.post<AuthSession>("/auth/login", body),
  logout: () =>
    http.raw<{ loggedOut: true }>("POST", "/auth/logout", { headers: { "X-PayFlow-CSRF": "1" } }),
  logoutAll: () => http.post<{ loggedOut: true }>("/auth/logout-all"),
  me: () => http.get<User>("/auth/me"),
  verifyEmail: (token: string) => http.post<User>("/auth/verify-email", { token }),
  resendVerification: () => http.post<{ sent: true }>("/auth/resend-verification"),
  forgotPassword: (email: string) =>
    http.post<{ message: string }>("/auth/forgot-password", { email }),
  resetPassword: (body: { token: string; password: string }) =>
    http.post<{ passwordReset: true }>("/auth/reset-password", body),
  changePassword: (body: { currentPassword: string; newPassword: string }) =>
    http.post<AuthSession>("/auth/change-password", body),
};

export const sellerProfileApi = {
  apply: (body: {
    businessName: string;
    businessType: SellerBusinessType;
    phone: string;
    country: string;
    description?: string;
  }) => http.post<Seller>("/sellers/apply", body),
  mine: () => http.get<Seller>("/sellers/me"),
};

export const preferencesApi = {
  get: () => http.get<NotificationPreferences>("/notifications/preferences"),
  set: (body: NotificationPreferences) =>
    http.put<NotificationPreferences>("/notifications/preferences", body),
};
