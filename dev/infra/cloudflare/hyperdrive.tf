# Hyperdrive reaches the database through this tunnel, which cloudflared in
# dev/infra/vps/docker-compose.yml runs.
resource "cloudflare_zero_trust_tunnel_cloudflared" "pdx_db" {
  account_id = var.cf_account_id
  name       = "pdx-db"
  config_src = "cloudflare"
}

# cloudflared resolves the host on the server, where Traefik answers to it and
# terminates TLS.
resource "cloudflare_connectivity_directory_service" "pdx_db" {
  account_id   = var.cf_account_id
  name         = "pdx-db"
  type         = "tcp"
  tcp_port     = 5432
  app_protocol = "postgresql"

  host = {
    hostname = "db.pdx.tools"
    resolver_network = {
      tunnel_id = cloudflare_zero_trust_tunnel_cloudflared.pdx_db.id
    }
  }
}

resource "cloudflare_hyperdrive_config" "pdx_db" {
  account_id              = var.cf_account_id
  name                    = "pdx-db"
  origin_connection_limit = 60

  origin = {
    service_id = cloudflare_connectivity_directory_service.pdx_db.service_id
    database   = "postgres"
    user       = "app_user"
    scheme     = "postgresql"
    password   = var.hyperdrive_password
  }

  caching = {
    disabled = false
  }

  mtls = {}

  lifecycle {
    ignore_changes = [origin.password]
  }
}

# Database grants restrict app_preview to reads.
# See src/app/migrations/0009_preview_grants.sql.
resource "cloudflare_hyperdrive_config" "pdx_db_preview" {
  account_id              = var.cf_account_id
  name                    = "pdx-db-preview"
  origin_connection_limit = 5

  origin = {
    service_id = cloudflare_connectivity_directory_service.pdx_db.service_id
    database   = "postgres"
    user       = "app_preview"
    scheme     = "postgresql"
    password   = var.hyperdrive_preview_password
  }

  caching = {
    # Read current database values in previews.
    disabled = true
  }

  mtls = {}

  lifecycle {
    ignore_changes = [origin.password]
  }
}

output "pdx_db_preview_hyperdrive_id" {
  description = "Hyperdrive ID for previews.hyperdrive in src/app/wrangler.toml."
  value       = cloudflare_hyperdrive_config.pdx_db_preview.id
}
