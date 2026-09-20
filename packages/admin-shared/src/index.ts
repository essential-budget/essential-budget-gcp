// The staff side of the support ticket contract: the shapes the staff desk
// (`/api/admin/support`, apps/admin) reads and writes and the product apps
// never see. `@my-eb-app/shared` holds the user side; this package depends
// on it and nothing depends on this package from apps/mobile
// (scripts/security/app-dependency-direction.test.ts enforces the split).
export * from './schemas/support-admin.schema';
export * from './schemas/consultants-admin.schema';
