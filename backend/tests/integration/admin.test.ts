import request from "supertest";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { AuditLog } from "../../src/models/audit-log.model.js";
import { Seller } from "../../src/models/seller.model.js";
import { User } from "../../src/models/user.model.js";
import {
  bearer,
  buildAuthTestApp,
  connectTestDb,
  createUserAndLogin,
  dropTestDb,
  registerViaApi,
} from "../helpers/auth.js";

const application = {
  businessName: "Asha Crafts",
  businessType: "INDIVIDUAL",
  phone: "+919876543210",
  country: "in",
};

describe("users, sellers and admin controls (integration)", () => {
  const { app } = buildAuthTestApp();

  beforeAll(connectTestDb);
  afterAll(dropTestDb);

  describe("role and permission checks", () => {
    it("blocks customers and sellers from admin routes", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER");
      const seller = await createUserAndLogin(app, "SELLER");
      for (const user of [customer, seller]) {
        expect((await request(app).get("/api/v1/users").set(bearer(user.accessToken))).status).toBe(
          403,
        );
        expect(
          (await request(app).get("/api/v1/sellers").set(bearer(user.accessToken))).status,
        ).toBe(403);
      }
    });

    it("requires a token on every admin route", async () => {
      expect((await request(app).get("/api/v1/users")).status).toBe(401);
      expect((await request(app).get("/api/v1/sellers")).status).toBe(401);
      expect((await request(app).get("/api/v1/admin/audit-logs")).status).toBe(401);
    });

    it("keeps audit logs for the super admin only", async () => {
      const admin = await createUserAndLogin(app, "ADMIN");
      const superAdmin = await createUserAndLogin(app, "SUPER_ADMIN");
      expect(
        (await request(app).get("/api/v1/admin/audit-logs").set(bearer(admin.accessToken))).status,
      ).toBe(403);
      const res = await request(app)
        .get("/api/v1/admin/audit-logs")
        .set(bearer(superAdmin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.meta).toMatchObject({ page: 1, limit: 20 });
    });

    it("applies a role change right away, without waiting for the token to expire", async () => {
      const superAdmin = await createUserAndLogin(app, "SUPER_ADMIN");
      const target = await createUserAndLogin(app, "ADMIN");
      expect((await request(app).get("/api/v1/users").set(bearer(target.accessToken))).status).toBe(
        200,
      );

      await request(app)
        .patch(`/api/v1/users/${target.userId}/role`)
        .set(bearer(superAdmin.accessToken))
        .send({ role: "CUSTOMER" });

      expect((await request(app).get("/api/v1/users").set(bearer(target.accessToken))).status).toBe(
        403,
      );
    });
  });

  describe("user management", () => {
    it("lists users with filters and pagination", async () => {
      const admin = await createUserAndLogin(app, "ADMIN");
      const { email } = await registerViaApi(app);

      const res = await request(app)
        .get("/api/v1/users")
        .query({ search: email.split("@")[0], limit: "5" })
        .set(bearer(admin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(1);
      expect(res.body.data[0].email).toBe(email);
      expect(res.body.data[0].passwordHash).toBeUndefined();
      expect(res.body.meta).toEqual({ page: 1, limit: 5, total: 1, totalPages: 1 });
    });

    it("treats regex characters in search as plain text", async () => {
      const admin = await createUserAndLogin(app, "ADMIN");
      const res = await request(app)
        .get("/api/v1/users")
        .query({ search: ".*" })
        .set(bearer(admin.accessToken));
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(0);
    });

    it("does not let an admin create or touch admins", async () => {
      const admin = await createUserAndLogin(app, "ADMIN");
      const customer = await registerViaApi(app);
      const otherAdmin = await createUserAndLogin(app, "ADMIN");

      const promote = await request(app)
        .patch(`/api/v1/users/${customer.userId}/role`)
        .set(bearer(admin.accessToken))
        .send({ role: "ADMIN" });
      expect(promote.status).toBe(403);

      const suspend = await request(app)
        .post(`/api/v1/users/${otherAdmin.userId}/suspend`)
        .set(bearer(admin.accessToken))
        .send({ reason: "testing" });
      expect(suspend.status).toBe(403);
    });

    it("lets a super admin promote a customer to admin, with an audit row", async () => {
      const superAdmin = await createUserAndLogin(app, "SUPER_ADMIN");
      const customer = await registerViaApi(app);
      const res = await request(app)
        .patch(`/api/v1/users/${customer.userId}/role`)
        .set(bearer(superAdmin.accessToken))
        .send({ role: "ADMIN" });
      expect(res.status).toBe(200);
      expect(res.body.data.role).toBe("ADMIN");

      const audit = await AuditLog.findOne({
        action: "user.role_changed",
        targetId: customer.userId,
      });
      expect(audit?.metadata).toEqual({ from: "CUSTOMER", to: "ADMIN" });
      expect(audit?.actorId?.toString()).toBe(superAdmin.userId);
    });

    it("blocks changing your own role and setting the seller role directly", async () => {
      const superAdmin = await createUserAndLogin(app, "SUPER_ADMIN");
      const customer = await registerViaApi(app);
      const self = await request(app)
        .patch(`/api/v1/users/${superAdmin.userId}/role`)
        .set(bearer(superAdmin.accessToken))
        .send({ role: "CUSTOMER" });
      expect(self.status).toBe(403);

      const seller = await request(app)
        .patch(`/api/v1/users/${customer.userId}/role`)
        .set(bearer(superAdmin.accessToken))
        .send({ role: "SELLER" });
      expect(seller.status).toBe(400);
    });

    it("suspends a user (killing their sessions) and reactivates them", async () => {
      const admin = await createUserAndLogin(app, "ADMIN");
      const customer = await registerViaApi(app);

      const suspend = await request(app)
        .post(`/api/v1/users/${customer.userId}/suspend`)
        .set(bearer(admin.accessToken))
        .send({ reason: "chargeback fraud" });
      expect(suspend.status).toBe(200);
      expect(suspend.body.data.status).toBe("SUSPENDED");

      expect(
        (await request(app).get("/api/v1/auth/me").set(bearer(customer.accessToken))).status,
      ).toBe(403);
      const refresh = await request(app)
        .post("/api/v1/auth/refresh")
        .set("x-payflow-csrf", "1")
        .set("Cookie", customer.cookie);
      expect(refresh.status).toBe(401);

      const twice = await request(app)
        .post(`/api/v1/users/${customer.userId}/suspend`)
        .set(bearer(admin.accessToken))
        .send({ reason: "again" });
      expect(twice.status).toBe(409);

      const reactivate = await request(app)
        .post(`/api/v1/users/${customer.userId}/reactivate`)
        .set(bearer(admin.accessToken));
      expect(reactivate.status).toBe(200);
      expect(reactivate.body.data.status).toBe("ACTIVE");
    });

    it("validates ids", async () => {
      const admin = await createUserAndLogin(app, "ADMIN");
      expect(
        (await request(app).get("/api/v1/users/not-an-id").set(bearer(admin.accessToken))).status,
      ).toBe(400);
      expect(
        (
          await request(app)
            .get("/api/v1/users/64b7f0c2a1b2c3d4e5f60718")
            .set(bearer(admin.accessToken))
        ).status,
      ).toBe(404);
    });
  });

  describe("seller onboarding", () => {
    it("requires a verified email to apply", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER", { verified: false });
      const res = await request(app)
        .post("/api/v1/sellers/apply")
        .set(bearer(customer.accessToken))
        .send(application);
      expect(res.status).toBe(403);
    });

    it("runs apply -> approve, turning the customer into a seller", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER");
      const admin = await createUserAndLogin(app, "ADMIN");

      const applied = await request(app)
        .post("/api/v1/sellers/apply")
        .set(bearer(customer.accessToken))
        .send(application);
      expect(applied.status).toBe(201);
      expect(applied.body.data).toMatchObject({ status: "PENDING", country: "IN" });
      const sellerId = applied.body.data.id as string;

      const duplicate = await request(app)
        .post("/api/v1/sellers/apply")
        .set(bearer(customer.accessToken))
        .send(application);
      expect(duplicate.status).toBe(409);

      const pending = await request(app)
        .get("/api/v1/sellers")
        .query({ status: "PENDING" })
        .set(bearer(admin.accessToken));
      expect(pending.body.data.map((s: { id: string }) => s.id)).toContain(sellerId);

      const approved = await request(app)
        .post(`/api/v1/sellers/${sellerId}/approve`)
        .set(bearer(admin.accessToken));
      expect(approved.status).toBe(200);
      expect(approved.body.data.status).toBe("APPROVED");

      // the same access token now carries the seller role (role is read from the db)
      const me = await request(app).get("/api/v1/auth/me").set(bearer(customer.accessToken));
      expect(me.body.data.role).toBe("SELLER");
      const mine = await request(app).get("/api/v1/sellers/me").set(bearer(customer.accessToken));
      expect(mine.body.data.status).toBe("APPROVED");

      // cannot approve twice
      const again = await request(app)
        .post(`/api/v1/sellers/${sellerId}/approve`)
        .set(bearer(admin.accessToken));
      expect(again.status).toBe(409);
      expect(await AuditLog.countDocuments({ action: "seller.approved", targetId: sellerId })).toBe(
        1,
      );
    });

    it("approves only once when two admins click at the same time", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER");
      const admin = await createUserAndLogin(app, "ADMIN");
      const applied = await request(app)
        .post("/api/v1/sellers/apply")
        .set(bearer(customer.accessToken))
        .send(application);
      const sellerId = applied.body.data.id as string;

      const approve = () =>
        request(app).post(`/api/v1/sellers/${sellerId}/approve`).set(bearer(admin.accessToken));
      const results = await Promise.all([approve(), approve(), approve()]);
      expect(results.filter((r) => r.status === 200)).toHaveLength(1);
      expect(await AuditLog.countDocuments({ action: "seller.approved", targetId: sellerId })).toBe(
        1,
      );
    });

    it("rolls back the approval when the applicant is suspended", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER");
      const admin = await createUserAndLogin(app, "ADMIN");
      const applied = await request(app)
        .post("/api/v1/sellers/apply")
        .set(bearer(customer.accessToken))
        .send(application);
      const sellerId = applied.body.data.id as string;
      await User.updateOne({ _id: customer.userId }, { $set: { status: "SUSPENDED" } });

      const res = await request(app)
        .post(`/api/v1/sellers/${sellerId}/approve`)
        .set(bearer(admin.accessToken));
      expect(res.status).toBe(409);
      // the seller profile change was rolled back with the transaction
      expect((await Seller.findById(sellerId))?.status).toBe("PENDING");
    });

    it("lets a rejected seller apply again", async () => {
      const customer = await createUserAndLogin(app, "CUSTOMER");
      const admin = await createUserAndLogin(app, "ADMIN");
      const applied = await request(app)
        .post("/api/v1/sellers/apply")
        .set(bearer(customer.accessToken))
        .send(application);
      const sellerId = applied.body.data.id as string;

      const rejected = await request(app)
        .post(`/api/v1/sellers/${sellerId}/reject`)
        .set(bearer(admin.accessToken))
        .send({ reason: "Phone number could not be verified" });
      expect(rejected.status).toBe(200);
      expect(rejected.body.data.rejectionReason).toBe("Phone number could not be verified");

      const reapply = await request(app)
        .post("/api/v1/sellers/apply")
        .set(bearer(customer.accessToken))
        .send({ ...application, phone: "+919876500000" });
      expect(reapply.status).toBe(201);
      expect(reapply.body.data).toMatchObject({
        id: sellerId,
        status: "PENDING",
        rejectionReason: null,
      });
    });

    it("does not let sellers or admins apply", async () => {
      const seller = await createUserAndLogin(app, "SELLER");
      const admin = await createUserAndLogin(app, "ADMIN");
      for (const user of [seller, admin]) {
        const res = await request(app)
          .post("/api/v1/sellers/apply")
          .set(bearer(user.accessToken))
          .send(application);
        expect(res.status).toBe(403);
      }
    });
  });
});
