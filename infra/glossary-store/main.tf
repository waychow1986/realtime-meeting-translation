# Dependency "glossary-store": Azure Storage account with one private blob container that holds
# the team glossary as a single JSON document (blob "glossary.json", written by the app with
# ETag conditions). Feature 010 (team glossary), plan TD-1001.
#
# Platform rules (execution/cloud.md, form "terraform"):
# - Only adds resources to the platform-injected resource group (var.resource_group_name).
# - var.resource_group_name, var.location, var.aidh_tags and var.aidh_suffix are declared and
#   valued by the platform; they are only referenced here, never declared.
# - Only create actions; platform tags come from var.aidh_tags; the provider block carries no
#   sign-in or scope settings (the platform supplies them).
# - The container is created through the management plane (storage_account_id), so applying
#   needs no data-plane access to the account.
terraform {
  required_providers {
    azurerm = {
      source  = "hashicorp/azurerm"
      version = ">= 4.9.0, < 5.0.0"
    }
    random = {
      source = "hashicorp/random"
    }
  }
}

provider "azurerm" {
  features {}
  resource_provider_registrations = "none"
}

# var.aidh_suffix is fixed per request; the random part keeps a retried apply from colliding
# with an account name left by an earlier attempt (account names are globally unique).
resource "random_string" "name" {
  length  = 4
  lower   = true
  upper   = false
  numeric = true
  special = false
}

locals {
  # 3-24 lowercase letters and digits.
  account_name   = lower("rtmtgls${var.aidh_suffix}${random_string.name.result}")
  container_name = "glossary"
}

resource "azurerm_storage_account" "glossary" {
  name                            = local.account_name
  resource_group_name             = var.resource_group_name
  location                        = var.location
  account_kind                    = "StorageV2"
  account_tier                    = "Standard"
  account_replication_type        = "LRS"
  min_tls_version                 = "TLS1_2"
  https_traffic_only_enabled      = true
  allow_nested_items_to_be_public = false
  public_network_access_enabled   = true
  # Key auth stays enabled so that the "credential" auth mode remains selectable.
  shared_access_key_enabled = true

  tags = var.aidh_tags
}

resource "azurerm_storage_container" "glossary" {
  name                  = local.container_name
  storage_account_id    = azurerm_storage_account.glossary.id
  container_access_type = "private"
}

output "resourceId" {
  value = azurerm_storage_account.glossary.id
}

output "blobHost" {
  value = "${azurerm_storage_account.glossary.primary_blob_host}:443"
}

output "accountName" {
  value = azurerm_storage_account.glossary.name
}

output "containerName" {
  value = azurerm_storage_container.glossary.name
}

output "key" {
  value     = azurerm_storage_account.glossary.primary_access_key
  sensitive = true
}
