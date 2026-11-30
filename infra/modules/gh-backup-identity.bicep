// Runs in rg-loveiq-backup. db-backup.yml writes dumps to the `db-backups` container and can do
// nothing else. Immutability means it cannot overwrite or delete them within 28 days either.
import { roles, roleDefinitionId, storageName, tags, githubSubject, githubIssuer, githubAudience } from '../common/common.bicep'

param environment string
param repo string
param location string

var identityName = 'id-gh-backup'

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: identityName
  location: location
  tags: tags
}

resource federation 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2024-11-30' = {
  parent: identity
  name: 'github-${environment}-backup'
  properties: {
    issuer: githubIssuer
    audiences: [githubAudience]
    subject: githubSubject(repo, environment, 'db-backup.yml')
  }
}

resource account 'Microsoft.Storage/storageAccounts@2025-01-01' existing = {
  name: storageName('backup')
}

resource blob 'Microsoft.Storage/storageAccounts/blobServices@2025-01-01' existing = {
  parent: account
  name: 'default'
}

resource container 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-01-01' existing = {
  parent: blob
  name: 'db-backups'
}

resource writer 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: container
  name: guid(container.id, identityName, roles.storageBlobDataContributor)
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.storageBlobDataContributor)
  }
}

output clientId string = identity.properties.clientId
