# Resend DNS proposal

This [archived plan](README.md#import-recall-and-operations) recorded the proposed values before approval. The [email setup guide](../Email-Sign-In.md#delivery-configuration) describes the verified deployment and how to obtain records for a new domain.

Sending domain: `auth.kiwiapps.dev`.
Resend domain ID: `168a9601-1824-4a0e-a480-6ae6bfea1d73`.
Region: Ireland (`eu-west-1`). Receiving is disabled.

The following records came from the domain’s Resend dashboard. Names are relative to the Cloudflare `kiwiapps.dev` zone. The plan called for automatic TTL, DNS-only CNAME records and checking for conflicts before making changes.

| Type | Name | Value |
| --- | --- | --- |
| TXT | `resend._domainkey.auth` | `p=MIGfMA0GCSqGSIb3DQEBAQUAA4GNADCBiQKBgQDg4vk7BRiHP6pv/aNszAZDQg2bVyCT88tBYvO+dyy0bta+O+d9gfX6bgeKD2e+wzGRj9yb/ZTPfxeglLk105W/zXmPEQTQSoBg0tb0aVhgig8U+mICzYLbQ+6rzo0fsLBVKtqLrMAmpPSc4lcQy+WNUwXaQwyqzuD0zuzqiG64lQIDAQAB` |
| CNAME | `rsend.auth` | `rsend-euw1.forge.rmta.net` |
| CNAME | `send.auth` | `send.forge.rmta.net` |
| TXT | `_dmarc.auth` | `v=DMARC1; p=none;` |

The DKIM value is a public verification key, not an API credential. The scoped DMARC policy starts in monitoring mode. Neither root nor authentication-subdomain DMARC records were returned by the DNS lookup during preparation.

The API hostname `knowledge.kiwiapps.dev`, existing Shrimp records, nameservers, and root-domain mail routing are outside this change.

The [setup guide](https://resend.com/setup.md) called for approval before changing DNS. No records had been applied when this proposal was written.
