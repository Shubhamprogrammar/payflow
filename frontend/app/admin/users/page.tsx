"use client";

import type { User, UserRole, UserStatus } from "@/types/api";
import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { ReasonDialog } from "@/components/admin/reason-dialog";
import { Toolbar, ToolbarLabel } from "@/components/admin/toolbar";
import { Button } from "@/components/ui/button";
import { DataTable } from "@/components/ui/data-table";
import { BareInput, BareSelect, SelectField } from "@/components/ui/field";
import { Modal } from "@/components/ui/modal";
import { PageHeader } from "@/components/ui/page-header";
import { Pagination } from "@/components/ui/pagination";
import { Stamp } from "@/components/ui/stamp";
import { EmptyState, QueryState } from "@/components/ui/states";
import { useAction } from "@/hooks/use-action";
import { useAuth } from "@/hooks/use-auth";
import { formatDate, humanize } from "@/lib/format";
import { usersApi } from "@/services/admin";

const ROLES: UserRole[] = ["CUSTOMER", "SELLER", "ADMIN", "SUPER_ADMIN"];
// SELLER is only granted by approving an application
const ASSIGNABLE: UserRole[] = ["CUSTOMER", "ADMIN", "SUPER_ADMIN"];

export default function AdminUsersPage() {
  const { user: me } = useAuth();
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState("");
  const [typed, setTyped] = useState("");
  const [role, setRole] = useState<UserRole | "">("");
  const [status, setStatus] = useState<UserStatus | "">("");
  const [roleFor, setRoleFor] = useState<User | null>(null);
  const [newRole, setNewRole] = useState<UserRole>("CUSTOMER");
  const [suspendFor, setSuspendFor] = useState<User | null>(null);

  const query = useQuery({
    queryKey: ["admin", "users", page, search, role, status],
    queryFn: () =>
      usersApi.list({
        page,
        search: search || undefined,
        role: role || undefined,
        status: status || undefined,
      }),
  });
  const invalidate = [["admin", "users"]] as const;
  const changeRole = useAction(
    ({ id, role }: { id: string; role: UserRole }) => usersApi.setRole(id, role),
    { success: "Role changed", invalidate, onSuccess: () => setRoleFor(null) },
  );
  const suspend = useAction(
    ({ id, reason }: { id: string; reason: string }) => usersApi.suspend(id, reason),
    { success: "Account suspended", invalidate, onSuccess: () => setSuspendFor(null) },
  );
  const reactivate = useAction(usersApi.reactivate, { success: "Account reactivated", invalidate });

  return (
    <>
      <PageHeader kicker="People" title="The register of names">
        Everyone with a pass. Only a super admin may change, suspend or create admin accounts; the
        server refuses anything else and its reason is shown here.
      </PageHeader>

      <Toolbar>
        <form
          className="flex flex-1 items-end gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            setSearch(typed.trim());
            setPage(1);
          }}
        >
          <ToolbarLabel label="Name or email">
            <BareInput
              type="search"
              value={typed}
              onChange={(event) => setTyped(event.target.value)}
              placeholder="asha@…"
              className="min-w-56"
            />
          </ToolbarLabel>
          <Button type="submit" tone="ink" size="sm">
            Search
          </Button>
        </form>
        <ToolbarLabel label="Role">
          <BareSelect
            value={role}
            onChange={(event) => {
              setRole(event.target.value as UserRole | "");
              setPage(1);
            }}
            options={[
              { value: "", label: "Any role" },
              ...ROLES.map((r) => ({ value: r, label: humanize(r) })),
            ]}
          />
        </ToolbarLabel>
        <ToolbarLabel label="Status">
          <BareSelect
            value={status}
            onChange={(event) => {
              setStatus(event.target.value as UserStatus | "");
              setPage(1);
            }}
            options={[
              { value: "", label: "Any status" },
              { value: "ACTIVE", label: "Active" },
              { value: "SUSPENDED", label: "Suspended" },
            ]}
          />
        </ToolbarLabel>
      </Toolbar>

      <QueryState query={query}>
        {(data) => (
          <>
            <DataTable
              rows={data.items}
              rowKey={(u) => u.id}
              empty={
                <EmptyState title="Nobody matches">Try a different name or filter.</EmptyState>
              }
              columns={[
                {
                  header: "Person",
                  cell: (u) => (
                    <div>
                      <p className="font-bold">
                        <Link href={`/admin/users/${u.id}`} className="hover:underline">
                          {u.name}
                        </Link>
                        {u.id === me?.id && <span className="text-rose ml-1 text-xs">(you)</span>}
                      </p>
                      <p className="text-ink-soft text-xs">{u.email}</p>
                    </div>
                  ),
                },
                { header: "Role", cell: (u) => <Stamp status="plain" label={humanize(u.role)} /> },
                {
                  header: "Status",
                  cell: (u) => (
                    <div className="flex flex-wrap gap-1">
                      <Stamp status={u.status} />
                      {!u.emailVerified && <Stamp status="PENDING" label="Unverified" />}
                    </div>
                  ),
                },
                { header: "Joined", cell: (u) => formatDate(u.createdAt) },
                {
                  header: "Actions",
                  align: "right",
                  cell: (u) =>
                    u.id === me?.id ? (
                      <span className="text-ink-faint text-xs">—</span>
                    ) : (
                      <div className="flex justify-end gap-1.5">
                        {u.role !== "SELLER" && (
                          <Button
                            size="sm"
                            tone="paper"
                            onClick={() => {
                              setNewRole(u.role);
                              setRoleFor(u);
                            }}
                          >
                            Role
                          </Button>
                        )}
                        {u.status === "ACTIVE" ? (
                          <Button size="sm" tone="danger" onClick={() => setSuspendFor(u)}>
                            Suspend
                          </Button>
                        ) : (
                          <Button
                            size="sm"
                            tone="mint"
                            busy={reactivate.isPending && reactivate.variables === u.id}
                            onClick={() => reactivate.mutate(u.id)}
                          >
                            Reactivate
                          </Button>
                        )}
                      </div>
                    ),
                },
              ]}
            />
            <Pagination meta={data.meta} onPage={setPage} />
          </>
        )}
      </QueryState>

      <Modal
        open={Boolean(roleFor)}
        onClose={() => setRoleFor(null)}
        title={`Role for ${roleFor?.name ?? ""}`}
      >
        <form
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            if (roleFor) changeRole.mutate({ id: roleFor.id, role: newRole });
          }}
        >
          <SelectField
            label="New role"
            value={newRole}
            onChange={(event) => setNewRole(event.target.value as UserRole)}
            options={ASSIGNABLE.map((r) => ({ value: r, label: humanize(r) }))}
            hint="The seller role comes only from approving a seller application."
          />
          <div className="flex justify-end">
            <Button type="submit" tone="ink" busy={changeRole.isPending}>
              Change role
            </Button>
          </div>
        </form>
      </Modal>

      <ReasonDialog
        open={Boolean(suspendFor)}
        title={`Suspend ${suspendFor?.name ?? ""}`}
        hint="They are signed out everywhere at once. 3–500 characters."
        confirm="Suspend"
        busy={suspend.isPending}
        onClose={() => setSuspendFor(null)}
        onSubmit={(reason) => suspendFor && suspend.mutate({ id: suspendFor.id, reason })}
      />
    </>
  );
}
