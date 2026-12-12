# V19 Helm chart

V19 on your own Kubernetes. Full guide: `docs/product/self-hosted.md` (upgrades, backups, air-gapped,
what is tested).

```sh
kubectl create secret generic v19 \
  --from-literal=DATABASE_URL='postgresql://v19:...@db.internal:5432/v19?sslmode=verify-full' \
  --from-literal=NEXTAUTH_SECRET="$(openssl rand -base64 48)" \
  --from-literal=CRON_SECRET="$(openssl rand -hex 32)"
helm install v19 ./deploy/helm/v19 \
  --set secrets.existingSecret=v19 \
  --set app.publicUrl=https://v19.corp.example \
  --set image.tag=<commit> \
  --set ingress.enabled=true --set ingress.host=v19.corp.example --set ingress.tlsSecretName=v19-tls
```

- Your database CA (RDS, Cloud SQL, a private CA): add it with `app.extraEnv`
  (`NODE_EXTRA_CA_CERTS` and `V19_DATABASE_CA_FILE` pointing at a mounted file) — not yet tested on a
  managed database.
- Air-gapped: `deploy/self-hosted/airgap/bundle.sh`, then `load.sh --registry reg:5000` and
  `--set global.imageRegistry=reg:5000 --set egress.locked=true --set networkPolicy.enabled=true`.
- A migration that would break the running version is refused in `upgrade.mode=rolling`. Run that release
  with `--set app.replicas=0 --set upgrade.mode=maintenance`, then upgrade again with your usual replicas.
- Trials only: `--set postgresql.enabled=true --set postgresql.password=...` (one pod, verified TLS).
