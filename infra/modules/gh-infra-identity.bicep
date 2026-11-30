// Runs in rg-loveiq-shared. The identity infra-deploy.yml uses. Its subscription-level rights are
// granted in main.bicep (bootstrap only); here it gets just the host-bundle upload right.
import { roles, roleDefinitionId, storageName, tags, githubSubject, githubIssuer, githubAudience } from '../common/common.bicep'

param environment string
param repo string
param location string

var identityName = 'id-gh-infra'

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: identityName
  location: location
  tags: tags
}

resource federation 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2024-11-30' = {
  parent: identity
  name: 'github-${environment}-infra'
  properties: {
    issuer: githubIssuer
    audiences: [githubAudience]
    subject: githubSubject(repo, environment, 'infra-deploy.yml')
  }
}

resource ops 'Microsoft.Storage/storageAccounts@2025-01-01' existing = {
  name: storageName('ops')
}

resource opsBlob 'Microsoft.Storage/storageAccounts/blobServices@2025-01-01' existing = {
  parent: ops
  name: 'default'
}

resource hostBundle 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-01-01' existing = {
  parent: opsBlob
  name: 'host-bundle'
}

resource bundleWriter 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: hostBundle
  name: guid(hostBundle.id, identityName, roles.storageBlobDataContributor)
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.storageBlobDataContributor)
  }
}

output principalId string = identity.properties.principalId
output clientId string = identity.properties.clientId
