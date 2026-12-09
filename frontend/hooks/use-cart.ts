"use client";

import type { UserRole } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { useAuth } from "@/hooks/use-auth";
import { cartApi } from "@/services/shop";

// buyers only. the api also lets SUPER_ADMIN shop, but staff accounts are kept
// apart from buying so an admin never reviews their own orders or refunds.
export const canShop = (role: UserRole | undefined) => role === "CUSTOMER" || role === "SELLER";

export const CART_KEY = ["cart"] as const;

export const useCart = () => {
  const { user } = useAuth();
  return useQuery({
    queryKey: CART_KEY,
    queryFn: cartApi.get,
    enabled: canShop(user?.role),
  });
};
