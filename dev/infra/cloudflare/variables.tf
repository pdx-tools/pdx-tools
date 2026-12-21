variable "cf_account_id" {
  description = "Cloudflare account ID that owns the R2 buckets and zone (set in terraform.tfvars)."
  type        = string
}

variable "cf_preview_account_id" {
  description = "Cloudflare account ID for pull request previews, which holds no production resources (set in terraform.tfvars)."
  type        = string
}

variable "cf_zone_id" {
  description = "Cloudflare zone ID for pdx.tools, hosts the CORP transform rule (set in terraform.tfvars)."
  type        = string
}

variable "vps_origin_ip" {
  description = "Origin server IP for the app/db DNS records (set in terraform.tfvars)."
  type        = string
}

variable "hyperdrive_password" {
  description = "Password of the app_user role (TF_VAR_hyperdrive_password in cf.local.env)."
  type        = string
  sensitive   = true
}

variable "hyperdrive_preview_password" {
  description = "Password of the app_preview role (TF_VAR_hyperdrive_preview_password in cf.local.env)."
  type        = string
  sensitive   = true
}

variable "email_forward_to" {
  description = "Destination email that routing rules forward to (set in terraform.tfvars)."
  type        = string
  sensitive   = true
}
