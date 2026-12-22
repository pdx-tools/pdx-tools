# Previews run pull request code, so they deploy to a separate account that
# holds no production resources. Their only path to production is the database,
# through a tunnel of their own, as a role whose grants allow only reads.
# See src/app/migrations/0009_preview_grants.sql.

# cloudflared-preview in dev/infra/vps/docker-compose.yml runs this tunnel. It
# can reach the server's shared network, so only tofu may add services to it:
# the preview deploy token gets Workers permissions alone.
resource "cloudflare_zero_trust_tunnel_cloudflared" "pdx_db_preview" {
  account_id = var.cf_preview_account_id
  name       = "pdx-db-preview"
  config_src = "cloudflare"
}

resource "cloudflare_connectivity_directory_service" "pdx_db_preview" {
  account_id   = var.cf_preview_account_id
  name         = "pdx-db-preview"
  type         = "tcp"
  tcp_port     = 5432
  app_protocol = "postgresql"

  host = {
    hostname = "db.pdx.tools"
    resolver_network = {
      tunnel_id = cloudflare_zero_trust_tunnel_cloudflared.pdx_db_preview.id
    }
  }
}

resource "cloudflare_hyperdrive_config" "pdx_db_preview" {
  account_id              = var.cf_preview_account_id
  name                    = "pdx-db-preview"
  origin_connection_limit = 5

  origin = {
    service_id = cloudflare_connectivity_directory_service.pdx_db_preview.service_id
    database   = "postgres"
    user       = "app_preview"
    scheme     = "postgresql"
    password   = var.hyperdrive_preview_password
  }

  caching = {
    # Read current database values in previews.
    disabled = true
  }
}

output "pdx_db_preview_hyperdrive_id" {
  description = "Hyperdrive ID for the preview PDX_DB binding in src/app/cloudflare.config.ts."
  value       = cloudflare_hyperdrive_config.pdx_db_preview.id
}
