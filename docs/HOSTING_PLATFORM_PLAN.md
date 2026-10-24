# Royalman Cloud — Domain, Hosting & Billing Platform: Implementation Plan

Status: **plan only — no code written yet.** Waiting on the decisions in §9.
Source: the "Master Build Prompt" (sections 1–14; the pasted text ended mid-section 14, so anything after "Support ticket updates" is not covered yet).

## 1. What exists today (inspected)
| Piece | State |
|---|---|
| `dashboard/api` | Fastify 5 + Postgres. argon2id + TOTP, sessions in Postgres, RBAC on every route, audit log, age-encrypted secrets, Control Center (approvals + automation policy), deploy engine, **Paystack webhook (HMAC-SHA512, idempotent, server-side price)**, VPS provider adapters (Proxmox/Hetzner/DO). 20 passing tests. |
| `dashboard/web` | Next.js 15 admin UI, VPN-only, dark theme. |
| `infra/` | Caddy, Postgres, Redis, MinIO, Prometheus/Alertmanager, backups. No server provisioned yet. |
| Existing products | Royal-VPN already uses Paystack (`server/index.js`) — keep it; reuse its pattern. |

Nothing below replaces any of this. The new platform is **added beside it**.

## 2. Architecture
```
Internet ──► Caddy ──► portal-web  (Next.js: public site + customer panel, light/dark)   royalman domain
                   └─► portal-api  (Fastify: customer auth, cart, orders, billing, webhooks)
VPN only ─► Caddy ──► dashboard-web/api (existing) + new Admin screens: Domains, Pricing, Orders, Finance, Customers, Tickets
                         │
          Postgres DB "billing" ── role portal_api (row-scoped to customer) / role dashboard (admin)
          Redis ── job queue (BullMQ): provisioning, renewals, reminders, reconciliation
          Adapters ── RegistrarAdapter (ResellerClub / Nigerian registrar / …) · PaymentAdapter (Paystack) · HostingAdapter · Mailer
```
Why a separate `portal-api`: the admin API holds Docker and provider powers and is VPN-only; the customer API is public. Separate service + separate DB role = least privilege. Both share the billing tables.

## 3. Adapters (swap providers without rewrites)
- **RegistrarAdapter**: `listTlds()`, `check(names[])`, `prices(tld)`, `register(order, idemKey)`, `renew`, `transferIn`, `authCode`, `contacts.*`, `nameservers.set`, `dns.*`, `lock/unlock`, `status(domain)`. Every call is logged to `provider_transactions` with request/response hash.
- **PaymentAdapter** (Paystack first): `initialize(invoice)`, `verify(reference)`, `verifyWebhook(raw, sig)`, `refund`. Reuses the HMAC + dedupe code already in `dashboard/api/src/routes/vps.js`.
- **HostingAdapter**: `capacity()`, `provision(service)`, `suspend`, `unsuspend`, `terminate`, `usage`, `health`. Implementation depends on decision §9.2.
- **Mailer**: transactional email (Resend/SMTP — already in the integrations registry).

## 4. Order → provisioning state machine (the core safety rule)
```
cart → order(pending_payment) → payment verified (webhook + server-side verify, never the redirect)
     → provisioning_job (idempotency key = order_item id) → registrar/hosting call
     → success: domain ACTIVE / hosting ACTIVE (only after provider confirms + health check)
     → timeout/unknown: status UNCERTAIN → reconciliation job asks provider status before any retry
     → failure: FAILED → refund workflow (needs admin approval in the Control Center)
```
Explicit transitions are enforced in code and the DB (`CHECK` + transition table). No state is shown as Active until the provider confirms it.

## 5. Schema (new migration, reversible)
users/roles/permissions (customers: separate `customer_accounts` table, so admin and customer auth never mix), customer_profiles, domain_providers, domain_extensions, domain_prices (wholesale+retail × register/renew/transfer, currency, valid_from, source=manual|sync), domains, domain_contacts, dns_zones, dns_records, hosting_plans (all limits editable, no "unlimited"), hosting_services, hosting_resources, orders, order_items, invoices, payments, payment_webhook_events (unique provider+event id), subscriptions (period_start/end, renew_at, status — separate from payment and provisioning status), renewal_jobs, provisioning_jobs (idempotency_key unique), refunds, provider_transactions, support_tickets, ticket_messages, notifications, audit_logs, system_settings.

## 6. Billing rules
- Registration and renewal prices always shown side by side; promos can't hide renewal price.
- Auto-debit only with a Paystack authorization the customer opted into; otherwise reminders at 30/14/7/1 days with a secure pay link.
- Hosting expiry: grace 7 days → suspend (automatic, notified) → data retained 30 days → terminate (**approval in Control Center**). All numbers configurable.
- Margin dashboard: *estimated* (current wholesale vs retail) kept separate from *realized* (paid invoices − provider transactions − refunds).
- PDF invoices server-side; CSV exports for orders, payments, refunds, liabilities.

## 7. Phases (each: tests → staging → your approval)
| # | Deliverable | Real-provider check |
|---|---|---|
| H0 | Provider comparison + choice (§9), sandbox accounts | — |
| H1 | Schema + portal-api skeleton, customer auth (argon2id, optional TOTP, email verify), RBAC tests | — |
| H2 | Public site (all pages in §3 of brief), light/dark, domain search wired to registrar **sandbox** | sandbox `check()` |
| H3 | Pricing engine + admin Pricing screen, price sync | sandbox prices |
| H4 | Cart → invoice → Paystack test mode → webhook → order paid | Paystack test keys |
| H5 | Domain register/renew/transfer jobs, reconciliation, failure/refund flow | sandbox register |
| H6 | Customer panel: domains, DNS, nameservers, invoices, tickets | sandbox |
| H7 | Hosting plans + provisioning per §9.2, suspension lifecycle | staging server |
| H8 | Emails, reminders, PDFs, CSV, Finance screens | real SMTP |
| H9 | Legal pages drafted **for lawyer review**, abuse reporting, security review, go-live with live keys (approval) | live, small test order |

Live registrar and Paystack keys are switched on only in H9 after sandbox passes and you approve.

## 8. Files to add / modify
Add: `portal/api/**`, `portal/web/**`, `dashboard/api/src/migrations/003_billing.sql`, `dashboard/api/src/routes/billing-admin.js`, `dashboard/web/app/(dash)/{domains-sales,pricing,orders,finance,customers,tickets}/`, `infra/apps/portal.compose.yml`, Caddy block for the public domain.
Modify: `dashboard/web/components/shell.tsx` (nav), `lib/automation.js` (new approval kinds: refund, terminate hosting, domain transfer-out, mass suspend, price change > threshold), `infra/docker-compose.yml` (no change to existing services).

## 9. Decisions needed from the owner
1. **Registrar.** `.ng`/`.com.ng` are run by NiRA and sold through NiRA-accredited registrars; international TLDs (.com/.net/.org) via a reseller such as ResellerClub. Whether one provider covers both — at what wholesale price, with which funding methods for a Nigerian business — must be **verified directly with the providers** (H0). Options: (a) one reseller covering both if verified, (b) ResellerClub for gTLDs + a NiRA-accredited registrar's reseller API for .ng, (c) become NiRA-accredited later.
2. **Hosting model.** (a) Docker-based hosting on our own servers using the existing deploy engine (best for apps/static/WordPress containers; no per-account license), or (b) a licensed control panel (cPanel/DirectAdmin) for classic shared PHP hosting with FTP/email, or (c) both.
3. **Business email.** Recommend reselling a provider (e.g. Zoho/Google/Migadu-type) rather than self-hosting mail at launch: deliverability and abuse handling are costly to run yourself.
4. **Public domain** for the storefront and customer panel.
5. **Currency**: NGN only at launch, or NGN + USD (only if both Paystack and the registrar support it for you).
