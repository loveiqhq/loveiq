// Runs in rg-loveiq-shared. The identity deploy.yml uses for one stage. CI can push the image,
// upload static files and talk to the deploy queues. It cannot run code on the host, read secrets,
// or touch anything else.
import { roles, roleDefinitionId, storageName, registryName, tags, githubSubject, githubIssuer, githubAudience } from '../common/common.bicep'

param stage string
param environment string
param repo string
param location string

var identityName = 'id-gh-deploy-${stage}'

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: identityName
  location: location
  tags: tags
}

resource federation 'Microsoft.ManagedIdentity/userAssignedIdentities/federatedIdentityCredentials@2024-11-30' = {
  parent: identity
  name: 'github-${environment}-deploy'
  properties: {
    issuer: githubIssuer
    audiences: [githubAudience]
    subject: githubSubject(repo, environment, 'deploy.yml')
  }
}

resource acr 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = {
  name: registryName()
}

resource acrPush 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, identityName, roles.acrPush)
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.acrPush)
  }
}

resource staticAccount 'Microsoft.Storage/storageAccounts@2025-01-01' existing = {
  name: storageName('static')
}

resource staticBlob 'Microsoft.Storage/storageAccounts/blobServices@2025-01-01' existing = {
  parent: staticAccount
  name: 'default'
}

resource staticContainer 'Microsoft.Storage/storageAccounts/blobServices/containers@2025-01-01' existing = {
  parent: staticBlob
  name: 'static'
}

resource staticWriter 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: staticContainer
  name: guid(staticContainer.id, identityName, roles.storageBlobDataContributor)
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.storageBlobDataContributor)
  }
}

resource ops 'Microsoft.Storage/storageAccounts@2025-01-01' existing = {
  name: storageName('ops')
}

resource opsQueues 'Microsoft.Storage/storageAccounts/queueServices@2025-01-01' existing = {
  parent: ops
  name: 'default'
}

resource deployQueue 'Microsoft.Storage/storageAccounts/queueServices/queues@2025-01-01' existing = {
  parent: opsQueues
  name: 'deploy-${stage}'
}

resource resultsQueue 'Microsoft.Storage/storageAccounts/queueServices/queues@2025-01-01' existing = {
  parent: opsQueues
  name: 'deploy-${stage}-results'
}

resource deploySender 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: deployQueue
  name: guid(deployQueue.id, identityName, roles.queueMessageSender)
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.queueMessageSender)
  }
}

// Read results and delete them once handled (Processor = peek, receive, delete).
resource resultsProcessor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: resultsQueue
  name: guid(resultsQueue.id, identityName, roles.queueMessageProcessor)
  properties: {
    principalId: identity.properties.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.queueMessageProcessor)
  }
}

output clientId string = identity.properties.clientId
