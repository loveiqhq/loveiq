// Runs in rg-loveiq-shared. Everything a stage's host identity needs from the shared resources,
// plus the stage's origin DNS records. Least privilege: each role sits on the narrowest scope that
// works (a single queue, a single container, a single DNS record set).
import { roles, roleDefinitionId, storageName, registryName } from '../common/common.bicep'

param stage string
param zoneName string
// Relative record name inside the zone, e.g. 'origin' or 'origin-staging'.
param originLabel string
param publicIp string
param hostIdentityName string
param hostPrincipalId string

var seed = '${stage}-${hostIdentityName}'

resource zone 'Microsoft.Network/dnsZones@2018-05-01' existing = {
  name: zoneName
}

resource originA 'Microsoft.Network/dnsZones/A@2018-05-01' = {
  parent: zone
  name: originLabel
  properties: {
    TTL: 300
    ARecords: [{ ipv4Address: publicIp }]
  }
}

// Empty on purpose: Caddy fills it during DNS-01 and empties it again. It exists so Azure RBAC can
// be scoped to this one record set (https://learn.microsoft.com/azure/dns/dns-protect-zones-recordsets).
resource acmeTxt 'Microsoft.Network/dnsZones/TXT@2018-05-01' = {
  parent: zone
  name: '_acme-challenge.${originLabel}'
  properties: {
    TTL: 60
    TXTRecords: []
  }
}

resource txtRole 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acmeTxt
  name: guid(acmeTxt.id, seed, roles.dnsZoneContributor)
  properties: {
    principalId: hostPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.dnsZoneContributor)
  }
}

resource acr 'Microsoft.ContainerRegistry/registries@2025-04-01' existing = {
  name: registryName()
}

resource acrPull 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: acr
  name: guid(acr.id, seed, roles.acrPull)
  properties: {
    principalId: hostPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.acrPull)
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

resource bundleReader 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: hostBundle
  name: guid(hostBundle.id, seed, roles.storageBlobDataReader)
  properties: {
    principalId: hostPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.storageBlobDataReader)
  }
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

// The host reads and deletes deploy requests...
resource deployProcessor 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: deployQueue
  name: guid(deployQueue.id, seed, roles.queueMessageProcessor)
  properties: {
    principalId: hostPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.queueMessageProcessor)
  }
}

// ...and posts results.
resource resultsSender 'Microsoft.Authorization/roleAssignments@2022-04-01' = {
  scope: resultsQueue
  name: guid(resultsQueue.id, seed, roles.queueMessageSender)
  properties: {
    principalId: hostPrincipalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.queueMessageSender)
  }
}
