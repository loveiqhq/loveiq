import { tags, roles, roleDefinitionId } from '../common/common.bicep'

param stage string
param location string
// The stage's host identity: reads secrets, nothing else.
param readerIdentityName string
param readerPrincipalId string

// RBAC mode, 90-day soft delete, purge protection. Secrets are written by people (portal/CLI),
// read by the host identity (Key Vault Secrets User, assigned in stage.bicep).
resource vault 'Microsoft.KeyVault/vaults@2025-05-01' = {
  name: 'kv-loveiq-${stage}'
  location: location
  tags: tags
  properties: {
    tenantId: tenant().tenantId
    sku: { family: 'A', name: 'standard' }
    enableRbacAuthorization: true
    enableSoftDelete: true
    softDeleteRetentionInDays: 90
    enablePurgeProtection: true
  }
}

resource secretsUser 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: vault
  name: guid(vault.id, readerIdentityName, roles.keyVaultSecretsUser)
  properties: {
    principalId: readerPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.keyVaultSecretsUser)
  }
}

output id string = vault.id
output name string = vault.name
