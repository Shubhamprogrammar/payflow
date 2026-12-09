import type { AppNotification } from "@/types/api";
import { toQuery } from "@/lib/api-client";
import { http } from "@/lib/http";

export const notificationsApi = {
  list: (query: { page?: number; limit?: number; unread?: boolean } = {}) =>
    http.page<AppNotification>(`/notifications/mine${toQuery(query)}`),
  unreadCount: () => http.get<{ unread: number }>("/notifications/mine/unread-count"),
  markRead: (id: string) => http.post<AppNotification>(`/notifications/mine/${id}/read`),
  markAllRead: () => http.post<{ marked: number }>("/notifications/mine/read-all"),
};
