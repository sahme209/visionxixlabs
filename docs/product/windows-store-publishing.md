# Windows: trusted install for free (Microsoft Store)

Last reviewed: 2026-12-03 (Store submission of 0.1.33 verified)

## What people see on Windows

| How they install | What Windows shows | Cost to us |
|---|---|---|
| **Microsoft Store** (V19 Studio, ID `9NT5CQGD24GL`) | No warning. Microsoft signs the MSIX after certification and the Store updates it. | Free |
| Intune / Configuration Manager push of the MSI | No SmartScreen prompt (managed install). | Free |
| Direct MSI/EXE opened by hand | "Windows protected your PC", publisher "Unknown". User chooses **More info → Run anyway**. | Free |

The website download page makes the Store the main Windows button and says plainly what the direct installer shows.

## Why there is no free way to sign the direct MSI

- There is no legitimate way to skip SmartScreen for an unsigned file, and hiding it from users would only move the warning to their screen.
- **Azure Artifact Signing** (was Trusted Signing): about $9.99/month (Basic, 5,000 signatures), billing starts when the account is created, no free tier. Individuals: USA and Canada only. New files can still warn until they build reputation.
- **SignPath Foundation**: free only for OSI-licensed open-source projects with no proprietary parts, and the certificate names SignPath Foundation. V19 is commercial, so it does not qualify.
- **OV/EV certificates**: paid ($150+/year). Since 2024 even EV no longer removes the warning instantly.
- **Self-signed**: worse warning; useless for the public.

So the free route is the Store, which we already have. Sources: [code signing options](https://learn.microsoft.com/en-us/windows/apps/package-and-deploy/code-signing-options), [Artifact Signing pricing](https://azure.microsoft.com/pricing/details/artifact-signing/), [SignPath terms](https://signpath.org/terms).

## Keeping the Store version current automatically

`.github/workflows/desktop-msix.yml` builds and install-tests the MSIX for a tag. With `publish_to_store` on (default) and four repository secrets present, its second job submits the tested package to Partner Center with the Microsoft Store Developer CLI (`msstore publish`). Microsoft certifies and signs it (usually hours to a few days) and the Store updates installs. Without the secrets the job says what is missing and the MSIX stays downloadable from the run for a manual upload. Microsoft's guide: [Publish from GitHub Actions](https://learn.microsoft.com/en-us/windows/apps/publish/msstore-dev-cli/github-actions).

Run it after each desktop release: Actions → **Desktop Microsoft Store package** → Run workflow → ref `desktop-vX.Y.Z`.

### One-time setup (Samir, about 10 minutes, free)

Do all of this in the Partner Center account that owns V19 Studio (**VisionXIXLabs**, Seller ID 97672300). The same directory also has a **Vision XIX Labs** account holding only the old Axiom Agent draft; switch between them from the profile menu. An Entra app can belong to only one of them, and the Store CLI answers 403 "Could not retrieve your application" if it is in the wrong one.

1. **Partner Center → Account settings → Organization profile → Tenants**: associate a Microsoft Entra tenant (the existing Azure tenant `2e995f35-a47d-49bf-beed-19f4343f4612` works). Copy the **Tenant ID**.
2. **Partner Center → Account settings → User management → Microsoft Entra applications → Add Microsoft Entra application**: create one (name "V19 Store publishing") and give it the **Manager** role. Copy its **Client ID**, then **Add new key** and copy the **key value** (shown once). If Partner Center fails to add a key, make one in Microsoft Entra instead: App registrations → V19 Store publishing → Certificates & secrets → New client secret, and copy its **Value** (not the Secret ID).
3. **Partner Center → Account settings → Legal info**: copy the **Seller ID** shown there.
4. **GitHub → sahme209/visionxixlabs → Settings → Secrets and variables → Actions → New repository secret**, add:
   `MSSTORE_TENANT_ID`, `MSSTORE_CLIENT_ID`, `MSSTORE_CLIENT_SECRET`, `MSSTORE_SELLER_ID`.

The key expires (24 months at most); renew it in the same Partner Center page and update `MSSTORE_CLIENT_SECRET`.

Limits: GitHub Actions updates work for free Store products only, and the app must already be live (it is).
