"use client";

import { useQuery } from "@tanstack/react-query";
import { BareSelect } from "@/components/ui/field";
import { myStoresApi } from "@/services/seller";

export const MY_STORES_KEY = ["seller", "stores"] as const;

export const useMyStores = () => useQuery({ queryKey: MY_STORES_KEY, queryFn: myStoresApi.list });

// "all stores" or one of mine. hidden when there is only one store.
export function StoreFilter({
  value,
  onChange,
}: {
  value: string;
  onChange: (storeId: string) => void;
}) {
  const stores = useMyStores();
  if (!stores.data || stores.data.length < 2) return null;
  return (
    <BareSelect
      aria-label="Store"
      value={value}
      onChange={(event) => onChange(event.target.value)}
      options={[
        { value: "", label: "All stores" },
        ...stores.data.map((store) => ({ value: store.id, label: store.name })),
      ]}
    />
  );
}

// store name by id, for tables
export const useStoreName = () => {
  const stores = useMyStores();
  return (storeId: string | null) =>
    stores.data?.find((store) => store.id === storeId)?.name ?? "—";
};
