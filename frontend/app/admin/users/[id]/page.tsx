"use client";

import Link from "next/link";
import { useParams } from "next/navigation";
import { useQuery } from "@tanstack/react-query";
import { Mono } from "@/components/admin/toolbar";
import { Card, CardHeader, DetailList } from "@/components/ui/card";
import { PageHeader } from "@/components/ui/page-header";
import { Stamp } from "@/components/ui/stamp";
import { QueryState } from "@/components/ui/states";
import { formatDateTime, humanize } from "@/lib/format";
import { usersApi } from "@/services/admin";

export default function AdminUserPage() {
  const { id } = useParams<{ id: string }>();
  const query = useQuery({
    queryKey: ["admin", "users", "one", id],
    queryFn: () => usersApi.get(id),
  });

  return (
    <QueryState query={query}>
      {(user) => (
        <>
          <PageHeader kicker="People" title={user.name}>
            <Link href="/admin/users" className="underline underline-offset-4">
              ← The register of names
            </Link>
          </PageHeader>
          <Card className="max-w-2xl">
            <CardHeader title="Account">
              <Stamp status={user.status} />
            </CardHeader>
            <div className="px-5 py-3">
              <DetailList
                items={[
                  ["Email", user.email],
                  ["Email confirmed", user.emailVerified ? "Yes" : "No"],
                  ["Role", humanize(user.role)],
                  ["Joined", formatDateTime(user.createdAt)],
                  ["User id", <Mono key="u">{user.id}</Mono>],
                ]}
              />
              <p className="text-ink-soft mt-3 text-xs">
                Change the role or suspend the account from the register.
              </p>
            </div>
          </Card>
        </>
      )}
    </QueryState>
  );
}
