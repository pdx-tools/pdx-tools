# Infra

All infra tasks live in the `infra` mise environment, so run them with
`mise --env infra run ...` (or `MISE_ENV=infra`). This is deliberate: the
environment loads `state.local.env` / `cf.local.env`, and gating it keeps those
credentials out of unrelated commands like `mise run release:build`. You can
instead opt in persistently via `.config/miserc.toml` (`env = ["infra"]`), but
then the infra credentials apply to every mise invocation — including releases,
where `CLOUDFLARE_API_TOKEN` will interfere — so prefer the per-command form.

## What tofu owns (and doesn't)

tofu owns resources the app's deploys don't manage: bucket existence, the
CORP transform rule, DNS, Worker hostname mappings, Hyperdrive, Email Routing.

## Setup

Provide Cloudflare credentials and IDs (the shared state keys above are also
required):

```sh
cp cloudflare/cf.local.env.example cloudflare/cf.local.env   # fill in the token, account and zone IDs
cp cloudflare/terraform.tfvars.example cloudflare/terraform.tfvars   # fill in IDs + secrets
mise --env infra run infra:cf:init
```

## Making a change

```sh
mise --env infra run infra:cf:change   # fmt check + validate + plan
mise --env infra run infra:cf:apply    # backs up state first, then applies
```

## Disaster recovery

Resources already exist in the cloud — `tofu apply` recreates them only on a
clean account. To rebuild:

1. `mise --env infra exec -- cf r2 buckets create --name pdx-tofu-state`, restore the latest `backups/`
   snapshot, then `mise --env infra run infra:cf:init`.
2. `mise --env infra run infra:cf:apply` to recreate buckets/rules (drop `prevent_destroy`
   only if you really mean to recreate prod buckets).
3. Re-attach the media domain: `mise --env infra run infra:cf:media-domain:attach`.

## GCP (`gcp/`)

tofu owns the Artifact Registry `docker` repo, the Cloud Run `api` service
config (resources, startup probe), and the `worker-invoker` service account with
`run.invoker` on it. The Cloudflare Worker calls `PARSE_API_ENDPOINT` with a
Google ID token minted from that account's key (`PARSE_API_SA_KEY` Worker
secret); see `gcp/terraform.tfvars.example` for how to create and rotate the
key. Without the secret the Worker calls the api unauthenticated, which only
works for a local api or when `invoker_members` includes `allUsers`.

### Setup (one-time, maintainer)

GCP needs only the shared `state.local.env` (above) for the backend; provider
auth comes from Application Default Credentials, not an env file:

```sh
gcloud auth application-default login   # provider auth (ADC)
mise --env infra run infra:gcp:init
```

### Making a change

```sh
mise --env infra run infra:gcp:change   # fmt check + validate + plan
mise --env infra run infra:gcp:apply    # backs up state first, then applies
```
