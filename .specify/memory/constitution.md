<!--
Sync Impact Report:
Version: 2.0.0 → 2.1.0 (MINOR - Principle IX: Operator UI pickers; no raw DB/Auth IDs in operator-facing forms)
Prior: 1.2.0 → 2.0.0 (MAJOR - Principle VII / Security: Authentik removed; Supabase Auth is the sole portal/API user auth)
Prior: 1.1.0 → 1.2.0 (MINOR - Principle VII / Security: Supabase public-schema RLS lockdown + auto-enable for new tables)
Prior: 1.0.0 → 1.1.0 (MINOR - Principle VII / Security: scoped Supabase Auth for customer self-service)
Prior: 0.0.0 → 1.0.0 (MAJOR - Initial constitution creation)
Modified Principles: N/A (titles unchanged)
Added Sections: IX. Operator-Facing Selection UI (NON-NEGOTIABLE)
Removed Sections: N/A
Templates Requiring Updates:
  ✅ plan-template.md - Constitution Check remains compatible
  ✅ spec-template.md - Compatible; new features should reflect picker UX in UI/FR text
  ✅ tasks-template.md - Compatible
Follow-up TODOs: Align agent Cursor rule `.cursor/rules/operator-ui-pickers.mdc` with this principle (same amendment)
-->

# MicroBima Constitution

## Project Purpose

MicroBima is a modern API-first micro-insurance platform designed for flexible products, fast onboarding, and robust partner integrations in the African market.

## Core Principles

### I. API-First Architecture

All functionality MUST be accessible via REST APIs. The Internal API (NestJS) serves as the single source of truth. Public APIs are exposed through Kong Gateway. Agent Registration portal (Next.js) and other frontend applications consume internal APIs. This ensures consistent data access patterns and enables multiple client applications to share the same backend services.

### II. Database Standards (NON-NEGOTIABLE)

**NEVER** use `npx prisma db push` for tracked databases (development, staging, production). **ALWAYS** use proper migrations: `npx prisma migrate dev --name descriptive_name` for development (creates and applies migration) or `npx prisma migrate deploy` for production (applies pending migrations only). Only use `db push` for throwaway/prototype databases that don't need migration tracking. All dates/times MUST be stored in UTC. Use UTC methods (`setUTCHours`, `Date.UTC()`) for all date operations to prevent timezone conversion bugs.

### III. Error Handling Standards

Use standardized error response format with `status` field (NOT `statusCode`). Use `ValidationException` for validation errors. Check `ErrorCodes` enum before creating new error codes. Collect ALL validation errors before throwing (pre-save validation pattern). Include correlation IDs in all error responses. This ensures consistent error handling across all endpoints and enables better debugging and monitoring.

### IV. Code Quality

Use nullish coalescing (`??`) instead of logical OR (`||`) for default values to prevent bugs where falsy values (0, '', false) are incorrectly replaced with defaults. Follow TypeScript strict mode. Run `pnpm lint` after every TypeScript/JavaScript modification. Person entities MUST use: `firstName`, `middleName`, `lastName` (in that order). These standards prevent common bugs and ensure code consistency.

### V. Development Workflow

Monorepo structure with Turbo. Feature branches from `development`. PRs to `staging` (auto-deploys to Fly.io). PRs to `production` for releases. Run tests automatically before committing. This workflow ensures code quality and enables safe, incremental deployments.

### VI. Technology Constraints

Node.js >= 18.0.0, pnpm >= 8.0.0, PostgreSQL database, NestJS 11.x for backend, Prisma 6.x for ORM, TypeScript 5.3.x. These constraints ensure compatibility and maintainability across the project.

### VII. Security

**Supabase Auth** is the sole user authentication mechanism for portal and staff/partner-facing web contexts (JWT validated by the Internal API). Customer self-service at `/self/customer` in the Agent Registration app uses the same Supabase Auth path, including **six-digit chosen PINs** after first-time setup (Supabase minimum password length). API key authentication for partner APIs. Role-based access control. Encrypted data at rest and in transit. These security measures protect sensitive customer and business data.

**Supabase / Postgres Row Level Security (NON-NEGOTIABLE):** All tables in the `public` schema MUST have RLS enabled. Application data access is via NestJS + Prisma (privileged DB role) and server-side `service_role` clients, which bypass RLS. The Supabase Data API roles (`anon`, `authenticated`) MUST NOT receive open table access. Do **not** add permissive `USING (true)` policies for those roles unless a table is intentionally exposed through PostgREST. Do **not** use `FORCE ROW LEVEL SECURITY` on application tables (it would break Prisma). New `public` tables MUST inherit RLS via the database event trigger installed by migration `enable_rls_on_public_tables` (`ensure_rls_on_public_tables` / `public.rls_auto_enable()`); agents and humans MUST NOT disable that trigger.

### VIII. Monitoring & Observability

Sentry for error tracking. Correlation IDs for request tracing. External instrumentation calls MUST be asynchronous (message queue preferred) to avoid impacting service performance. This enables effective debugging and performance monitoring without degrading user experience.

### IX. Operator-Facing Selection UI (NON-NEGOTIABLE)

Portal and admin screens used by operators (finance, CEO, staff, registration admins, and similar roles) MUST NOT require typing or pasting database primary keys, foreign keys, or Auth user UUIDs to select people, schemes, purposes, partners, or other domain entities.

**MUST:**
- Present labeled pickers (searchable select, combobox, or equivalent) that show human-readable labels (display name, scheme name, purpose name, etc.)
- Persist and transmit stable IDs only in API payloads and storage; IDs MUST NOT be the primary operator input affordance
- Provide candidate list APIs (or reuse existing list endpoints) that the signed-in operator role is authorized to call—do not depend on operators having database or Studio access
- Prefer resolving IDs to labels in read/detail/activity views where an operator is expected to understand who or what is referenced

**MUST NOT:**
- Ship free-text fields whose placeholder or label asks for a UUID, “user ID”, or other opaque key as the way to choose a related entity
- Treat “paste UUID from Studio/SQL” as an acceptable operator workflow for production features

Rationale: Operators do not have (and MUST NOT need) database access. Raw IDs are error-prone and block usable workflows (e.g. approval setup, named approvers). Specs, plans, and tasks MUST encode picker UX; implementation MUST not regress to UUID text inputs.

## Technology Constraints

- **Runtime**: Node.js >= 18.0.0
- **Package Manager**: pnpm >= 8.0.0
- **Database**: PostgreSQL
- **Backend Framework**: NestJS 11.x
- **ORM**: Prisma 6.x
- **Language**: TypeScript 5.3.x

## Security Requirements

- **Authentication**: Supabase Auth (JWT to the Internal API) for staff, partner, BA portal, and customer self-service contexts; customer self-service PIN policy is the chosen **six-digit** member PIN (Supabase minimum password length). Do **not** introduce Authentik or a second IdP for these flows.
- **API Security**: API key authentication for partner APIs
- **Authorization**: Role-based access control (RBAC)
- **Supabase RLS**: RLS enabled on all `public` tables; Data API lockdown (no open `anon`/`authenticated` policies); auto-enable via DB event trigger for new tables
- **Data Protection**: Encrypted at rest and in transit
- **Audit Logging**: Comprehensive activity tracking

## Development Workflow

- **Monorepo**: Turbo-based monorepo structure
- **Branching**: Feature branches from `development`
- **Staging**: PRs to `staging` branch (auto-deploys to Fly.io)
- **Production**: PRs to `production` branch for releases
- **Testing**: Run tests automatically before committing
- **Linting**: Run `pnpm lint` after every TypeScript/JavaScript modification

## Project Structure

- `apps/api/` - NestJS Internal API
- `apps/agent-registration/` - Next.js Agent Registration Portal
- `apps/web-admin/` - Admin Dashboard
- `apps/mobile/` - React Native Mobile App
- `packages/sdk/` - Generated TypeScript SDK
- `packages/common-config/` - Shared configuration
- `docs/` - Documentation
- `infra/fly/` - Fly.io deployment configs

## Key Business Rules

- Customers can have multiple dependants and beneficiaries
- Policies support flexible payment frequencies (daily, weekly, monthly, etc.)
- Partner API keys are SHA-256 hashed
- Agent registrations track brand ambassadors and payouts
- KYC verification required before policy activation
- Operator-facing selection of people and domain entities uses labeled pickers, not raw UUIDs/PKs (see Principle IX)

## Governance

This constitution supersedes all other development practices and coding standards. All PRs and code reviews MUST verify compliance with these principles. Amendments to this constitution require:

1. **Documentation**: Clear rationale for the change
2. **Approval**: Team consensus or designated authority approval
3. **Migration Plan**: If the change affects existing code, a migration plan must be provided
4. **Version Update**: Constitution version must be incremented according to semantic versioning:
   - **MAJOR**: Backward incompatible governance/principle removals or redefinitions
   - **MINOR**: New principle/section added or materially expanded guidance
   - **PATCH**: Clarifications, wording, typo fixes, non-semantic refinements

Complexity introduced that violates principles MUST be justified in code reviews with explicit reasoning for why simpler alternatives were rejected.

**Version**: 2.1.0 | **Ratified**: 2025-11-27 | **Last Amended**: 2026-12-10
