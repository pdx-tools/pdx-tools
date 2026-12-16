# The identity of the Release workflow (.github/workflows/release.yml). GitHub
# Actions exchanges its OIDC token for this account through workload identity
# federation, so no key exists. Only the release workflow on master, in the
# production environment, may use it.

resource "google_iam_workload_identity_pool" "github" {
  workload_identity_pool_id = "github"
  display_name              = "GitHub Actions"

  depends_on = [google_project_service.iam]
}

resource "google_iam_workload_identity_pool_provider" "github" {
  workload_identity_pool_id          = google_iam_workload_identity_pool.github.workload_identity_pool_id
  workload_identity_pool_provider_id = "github"

  attribute_mapping = {
    "google.subject"       = "assertion.sub"
    "attribute.repository" = "assertion.repository"
  }
  attribute_condition = <<-EOT
    assertion.repository == "pdx-tools/pdx-tools" &&
    assertion.environment == "production" &&
    assertion.workflow_ref == "pdx-tools/pdx-tools/.github/workflows/release.yml@refs/heads/master"
  EOT

  oidc {
    issuer_uri = "https://token.actions.githubusercontent.com"
  }
}

resource "google_service_account" "release" {
  account_id   = "release"
  display_name = "GitHub Actions Release workflow"
}

# Lets the federated workflow act as the account, including minting the ID
# token that calls the api revision under test.
resource "google_service_account_iam_member" "release_federation" {
  service_account_id = google_service_account.release.name
  role               = "roles/iam.workloadIdentityUser"
  member             = "principalSet://iam.googleapis.com/${google_iam_workload_identity_pool.github.name}/attribute.repository/pdx-tools/pdx-tools"
}

resource "google_artifact_registry_repository_iam_member" "release_push" {
  location   = google_artifact_registry_repository.docker.location
  repository = google_artifact_registry_repository.docker.name
  role       = "roles/artifactregistry.writer"
  member     = "serviceAccount:${google_service_account.release.email}"
}

# Deploy revisions and move traffic.
resource "google_cloud_run_v2_service_iam_member" "release_deploy" {
  name     = google_cloud_run_v2_service.api.name
  location = google_cloud_run_v2_service.api.location
  role     = "roles/run.developer"
  member   = "serviceAccount:${google_service_account.release.email}"
}

# Call the revision under test.
resource "google_cloud_run_v2_service_iam_member" "release_invoke" {
  name     = google_cloud_run_v2_service.api.name
  location = google_cloud_run_v2_service.api.location
  role     = "roles/run.invoker"
  member   = "serviceAccount:${google_service_account.release.email}"
}

# A deploy creates revisions that run as the api runtime account.
resource "google_service_account_iam_member" "release_act_as_api" {
  service_account_id = google_service_account.api.name
  role               = "roles/iam.serviceAccountUser"
  member             = "serviceAccount:${google_service_account.release.email}"
}

# Values for the production environment variables of the Release workflow.
output "release_workload_identity_provider" {
  value = google_iam_workload_identity_pool_provider.github.name
}

output "release_service_account" {
  value = google_service_account.release.email
}
