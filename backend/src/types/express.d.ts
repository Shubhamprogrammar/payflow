// adds requestId to res.locals so typescript knows about it
declare global {
  namespace Express {
    interface Locals {
      requestId: string;
    }
  }
}

export {};
