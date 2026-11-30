// Everything shared between stages: registry, ops/static/backup storage, DNS zones, Front Door,
// monitoring, and the GitHub identities with their roles. Subscription scope: it also grants
// id-gh-infra its subscription-level rights (bootstrap run only).
targetScope = 'subscription'

import { resourceGroups, roles, roleDefinitionId, storageName } from '../common/common.bicep'

param location string
param opsEmail string
param githubRepo string
param dnsZones array
param domains array
param wwwHost string
param prodOriginHost string
param stagingOriginHost string
param wafMode string
@secure()
param originVerifySecretProd string
@secure()
param originVerifySecretStaging string
param backupImmutabilityState string
// True only for the first deploy from a laptop (an Owner): creates the custom role and the
// subscription-level assignments of id-gh-infra, which it must not be able to change itself.
param bootstrap bool

var shared = resourceGroup(resourceGroups.shared)
var infraIdentity = 'id-gh-infra'

module registry 'registry.bicep' = {
  scope: shared
  name: 'registry'
  params: { location: location }
}

module opsStorage 'storage-ops.bicep' = {
  scope: shared
  name: 'storage-ops'
  params: { location: location }
}

module staticStorage 'storage-static.bicep' = {
  scope: shared
  name: 'storage-static'
  params: { location: location }
}

module backupStorage 'storage-backup.bicep' = {
  scope: resourceGroup(resourceGroups.backup)
  name: 'storage-backup'
  params: {
    location: location
    immutabilityState: backupImmutabilityState
  }
}

module zones 'dns-zones.bicep' = {
  scope: shared
  name: 'dns-zones'
  params: { zones: dnsZones }
}

module actionGroup 'action-group.bicep' = {
  scope: shared
  name: 'action-group'
  params: { opsEmail: opsEmail }
}

module frontDoor 'frontdoor.bicep' = {
  scope: shared
  name: 'frontdoor'
  dependsOn: [zones]
  params: {
    domains: domains
    wwwHost: wwwHost
    prodOriginHost: prodOriginHost
    stagingOriginHost: stagingOriginHost
    staticOriginHost: staticStorage.outputs.blobHost
    wafMode: wafMode
    originVerifySecretProd: originVerifySecretProd
    originVerifySecretStaging: originVerifySecretStaging
  }
}

module frontDoorAlerts 'metric-alerts.bicep' = {
  scope: shared
  name: 'alerts-front-door'
  params: {
    scopeId: frontDoor.outputs.profileId
    actionGroupId: actionGroup.outputs.id
    alerts: [
      {
        name: 'alert-afd-5xx'
        description: 'More than 5% of Front Door responses are 5xx.'
        metricName: 'Percentage5XX'
        metricNamespace: 'Microsoft.Cdn/profiles'
        operator: 'GreaterThan'
        threshold: 5
        severity: 1
      }
    ]
  }
}

module deployProd 'gh-deploy-identity.bicep' = {
  scope: shared
  name: 'gh-deploy-prod'
  dependsOn: [registry, opsStorage, staticStorage]
  params: {
    stage: 'prod'
    environment: 'azure-production'
    repo: githubRepo
    location: location
  }
}

module deployStaging 'gh-deploy-identity.bicep' = {
  scope: shared
  name: 'gh-deploy-staging'
  dependsOn: [registry, opsStorage, staticStorage]
  params: {
    stage: 'staging'
    environment: 'azure-staging'
    repo: githubRepo
    location: location
  }
}

module infra 'gh-infra-identity.bicep' = {
  scope: shared
  name: 'gh-infra'
  dependsOn: [opsStorage]
  params: {
    environment: 'azure-infra'
    repo: githubRepo
    location: location
  }
}

module backupIdentity 'gh-backup-identity.bicep' = {
  scope: resourceGroup(resourceGroups.backup)
  name: 'gh-backup'
  dependsOn: [backupStorage]
  params: {
    environment: 'azure-production'
    repo: githubRepo
    location: location
  }
}

// ---- id-gh-infra at subscription scope (bootstrap only) -------------------------------------

// Locks and policy assignments are not part of Contributor. Write but never delete: this identity
// can create the guardrails, not remove them.
resource governanceRole 'Microsoft.Authorization/roleDefinitions@2022-04-01' = if (bootstrap) {
  name: guid(subscription().id, 'loveiq-infra-governance')
  properties: {
    roleName: 'LoveIQ Infra Governance'
    description: 'Create and update resource locks and policy assignments (no delete). For id-gh-infra.'
    type: 'CustomRole'
    permissions: [
      {
        actions: [
          'Microsoft.Authorization/locks/read'
          'Microsoft.Authorization/locks/write'
          'Microsoft.Authorization/policyAssignments/read'
          'Microsoft.Authorization/policyAssignments/write'
        ]
      }
    ]
    assignableScopes: [subscription().id]
  }
}

// Roles infra-deploy may hand out, nothing else (no Owner, Contributor, User Access Administrator).
var delegableRoles = [
  roles.acrPull
  roles.acrPush
  roles.keyVaultSecretsUser
  roles.storageBlobDataReader
  roles.storageBlobDataContributor
  roles.queueMessageProcessor
  roles.queueMessageSender
  roles.dnsZoneContributor
]
var delegableList = join(delegableRoles, ', ')
var delegationCondition = '((!(ActionMatches{\'Microsoft.Authorization/roleAssignments/write\'})) OR (@Request[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${delegableList}})) AND ((!(ActionMatches{\'Microsoft.Authorization/roleAssignments/delete\'})) OR (@Resource[Microsoft.Authorization/roleAssignments:RoleDefinitionId] ForAnyOfAnyValues:GuidEquals {${delegableList}}))'

resource infraContributor 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (bootstrap) {
  name: guid(subscription().id, infraIdentity, roles.contributor)
  properties: {
    principalId: infra.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.contributor)
  }
}

resource infraRbac 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (bootstrap) {
  name: guid(subscription().id, infraIdentity, roles.rbacAdministrator)
  properties: {
    principalId: infra.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(roles.rbacAdministrator)
    condition: delegationCondition
    conditionVersion: '2.0'
  }
}

resource infraGovernance 'Microsoft.Authorization/roleAssignments@2022-04-01' = if (bootstrap) {
  name: guid(subscription().id, infraIdentity, 'loveiq-infra-governance')
  properties: {
    principalId: infra.outputs.principalId
    principalType: 'ServicePrincipal'
    roleDefinitionId: roleDefinitionId(guid(subscription().id, 'loveiq-infra-governance'))
  }
  dependsOn: [governanceRole]
}

output frontDoorId string = frontDoor.outputs.frontDoorId
output frontDoorEndpoint string = frontDoor.outputs.endpointHostName
output opsStorageAccount string = storageName('ops')
output deployProdClientId string = deployProd.outputs.clientId
output deployStagingClientId string = deployStaging.outputs.clientId
output infraClientId string = infra.outputs.clientId
output backupClientId string = backupIdentity.outputs.clientId
