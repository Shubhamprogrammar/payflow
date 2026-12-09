"use client";

import type { Seller } from "@/types/api";
import { useQuery } from "@tanstack/react-query";
import { isApiClientError } from "@/lib/api-client";
import { sellerProfileApi } from "@/services/auth";

export const SELLER_PROFILE_KEY = ["seller-profile", "mine"] as const;

// the person's seller application, or null when they never applied (404)
export const useSellerProfile = () =>
  useQuery({
    queryKey: SELLER_PROFILE_KEY,
    queryFn: async (): Promise<Seller | null> => {
      try {
        return await sellerProfileApi.mine();
      } catch (error) {
        if (isApiClientError(error) && error.status === 404) return null;
        throw error;
      }
    },
  });
