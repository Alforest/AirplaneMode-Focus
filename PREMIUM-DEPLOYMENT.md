# FocusFlight Premium deployment

The existing GitHub Pages build omits Premium by default. The hosted Premium build serves the site and its APIs from the same HTTPS origin. Run one always-on Node.js 22+ instance with a single worker. Featured departures and shared rooms are synchronized within that process. A server restart ends current shared rooms, so avoid restarting during an active preview flight. Billing and recorded tracks live in Supabase and survive restarts.

## Set up a private test deployment

1. Provision a separate staging Supabase project. Apply the existing app migrations and the Premium recording cache and billing migrations. Add the staging origin to Supabase Auth redirect URLs and enable the Google provider for that project.
2. Create Stripe sandbox monthly prices for USD and EUR at 199 minor units with inclusive tax. One multi-currency price can serve both. Configure Stripe Tax for the sandbox and enable cancellation and payment method updates in the Stripe customer portal.
3. Configure an access-protected HTTPS Node host with the environment below. Run `npm ci --include=dev && npm run build` at build time and `npm run start:premium` at runtime. The host must retain `tsx` and its dependencies at runtime.
4. In Stripe sandbox, register `https://<preview-host>/__preview/checkout/webhook` as a snapshot event endpoint. Use its signing secret for the server. Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, `customer.subscription.created`, `customer.subscription.updated`, `customer.subscription.deleted`, `invoice.paid`, and `invoice.payment_failed`. Leave the webhook path reachable by Stripe if the preview host itself requires sign-in.
5. Use a signed-in tester account to complete sandbox checkout. If testing with the owner account, set `VITE_PRIVATE_PREVIEW_OWNER_ACCESS=false` on the server to see the upgrade flow. Confirm the webhook reports success, Premium appears after verification, and Stripe's portal can cancel the subscription. Verify cancellation removes access when it takes effect and that an unrelated account sees no Premium entry points.

### Environment variables

| Name | Purpose |
| --- | --- |
| `VITE_PREMIUM_HOSTED=true` | Set in both the build and server environments. |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_PUBLISHABLE_KEY` | Staging project, in both environments. |
| `VITE_MAPBOX_ACCESS_TOKEN` | Browser token authorized for the staging hostname. |
| `VITE_PRIVATE_PREVIEW_EMAIL` | Owner's verified Google email, set on the server. |
| `PREMIUM_TESTER_IDS` | Optional comma-separated Supabase user IDs allowed to test checkout. |
| `PREMIUM_SITE_URL` | HTTPS origin used as the return destination from the Stripe portal. |
| `STRIPE_PREVIEW_MODE` | Defaults to test. Set to `live` when using the live Stripe configuration. |
| `STRIPE_TEST_SECRET_KEY`, `STRIPE_TEST_WEBHOOK_SECRET`, `STRIPE_TEST_PRICE_USD`, `STRIPE_TEST_PRICE_EUR`, `VITE_STRIPE_TEST_PUBLISHABLE_KEY` | Server-side Stripe sandbox configuration. For live mode, use the corresponding `LIVE` names. |
| `SUPABASE_PREMIUM_BILLING_SECRET_KEY` | Server-only Supabase secret key or legacy service-role key with access to the billing migration. |
| `FLYITALYADSB_API_KEY`, `SUPABASE_PREMIUM_CACHE_SECRET_KEY` | Server-only aviation feed and recording cache credentials. Use a dedicated provider key for each concurrently running environment so they each stay within their request budget. |
| `VITE_POSTHOG_PREVIEW_KEY`, `VITE_POSTHOG_PREVIEW_HOST` | Optional preview analytics project and region. Set at build time. |

## Before opening paid subscriptions

- Replace any live credentials previously shared in chat and confirm the live Prices, managed payments or tax settings, webhook endpoint, and customer portal in the live Stripe account.
- In the intended Supabase project, apply both Premium migrations. If a live subscription was previously purchased through the localhost prototype, confirm it has been reconciled with the hosted database before enabling checkout for that user.
- Test private staging on desktop and mobile. Verify both currencies, renewals and failed renewals, access after sign-out and sign-in, cancellation, map and recorded routes, and two-test-account boarding into the same featured live flight.
- Verify the subscription disclosures and privacy notice for the public launch.
- Public offers require `PREMIUM_ACCESS=public` at runtime, `VITE_PREMIUM_PUBLIC=true` at build and runtime, and live API credentials. Set `VITE_PREMIUM_ANALYTICS_ENV=production` and configure the production PostHog key to collect production analytics. Move the public origin only after the private verification passes.

Stripe setup references: [subscription webhooks](https://docs.stripe.com/billing/subscriptions/webhooks), [customer portal](https://docs.stripe.com/customer-management).
