import type { AuthUser } from "../services/auth.service.js";

// adds our own fields to res.locals so typescript knows about them
declare global {
  namespace Express {
    interface Locals {
      requestId: string;
      // set by requireAuth, missing on public routes
      auth?: AuthUser;
    }
  }
}

export {};
