"use client";

import { useMutation, useQueryClient, type QueryKey } from "@tanstack/react-query";
import { useToast } from "@/hooks/use-toast";
import { errorMessage } from "@/lib/api-client";

/**
 * A button-sized mutation: runs the call, shows a toast, and refetches the
 * listed queries so the page shows what the server now says.
 */
export const useAction = <TArgs, TResult>(
  fn: (args: TArgs) => Promise<TResult>,
  options: {
    success?: string | ((result: TResult) => string);
    invalidate?: readonly QueryKey[];
    onSuccess?: (result: TResult) => void;
  } = {},
) => {
  const toast = useToast();
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: async (result) => {
      if (options.success) {
        toast(typeof options.success === "function" ? options.success(result) : options.success);
      }
      await Promise.all(
        (options.invalidate ?? []).map((queryKey) => queryClient.invalidateQueries({ queryKey })),
      );
      options.onSuccess?.(result);
    },
    onError: (error) => toast(errorMessage(error), "error"),
  });
};
