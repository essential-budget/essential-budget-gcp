// The user side of the support ticket contract. Staff-only shapes live in
// `@my-eb-app/admin-shared`, a package the product apps never depend on
// (scripts/security/app-dependency-direction.test.ts enforces the split).
export * from './enums';
export * from './context.schema';
export * from './ticket.schema';
