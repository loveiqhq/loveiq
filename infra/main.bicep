// LoveIQ on Azure (West Europe). One template, three stacks, deployed in this order:
//   shared (resource groups, policy, budget, Front Door, DNS, storage, identities)
//   staging, prod (network, host VM, database, key vault, alerts)
// Pick the stack with the matching params/<stack>.bicepparam. See infra/README.md.
targetScope = 'subscription'

import { location, resourceGroups, tags } from 'common/common.bicep'

@allowed(['shared', 'staging', 'prod'])
param stack string

@description('Receives budget and alert emails.')
param opsEmail string
param githubRepo string = 'loveiqhq/loveiq'

// ---- budget and policy (shared stack) ----
param budgetAmount int = 250
@description('First day of a month, ISO date.')
param budgetStartDate string = '2026-12-01'
param allowedLocations array = ['westeurope', 'global']

// ---- shared stack ----
param dnsZones array = []
param frontDoorDomains array = []
param wwwHost string = 'www.loveiq.org'
param prodOriginHost string = 'origin.loveiq.org'
param stagingOriginHost string = 'origin-staging.loveiq.org'
@allowed(['Detection', 'Prevention'])
param wafMode string = 'Detection'
@secure()
param originVerifySecretProd string = ''
@secure()
param originVerifySecretStaging string = ''
@allowed(['Locked', 'Unlocked'])
param backupImmutabilityState string = 'Locked'
param bootstrap bool = false

// ---- stage stacks (prod, staging) ----
param vmSize string = 'Standard_B2pls_v2'
param adminSshPublicKey string = ''
param pgSkuName string = 'Standard_B1ms'
param pgSkuTier string = 'Burstable'
param pgBackupRetentionDays int = 7
@secure()
param pgAdminPassword string = ''
param maxConnectionsAlert int = 40
param originZone string = 'loveiq.org'
param originLabel string = 'origin'
// Comma-separated public hosts Caddy accepts from X-Forwarded-Host (host.env ALLOWED_HOSTS).
param allowedHosts string = 'www.loveiq.org'

resource rgShared 'Microsoft.Resources/resourceGroups@2025-04-01' = {
  name: resourceGroups.shared
  location: location
  tags: tags
}

resource rgProd 'Microsoft.Resources/resourceGroups@2025-04-01' = {
  name: resourceGroups.prod
  location: location
  tags: tags
}

resource rgStaging 'Microsoft.Resources/resourceGroups@2025-04-01' = {
  name: resourceGroups.staging
  location: location
  tags: tags
}

resource rgBackup 'Microsoft.Resources/resourceGroups@2025-04-01' = {
  name: resourceGroups.backup
  location: location
  tags: tags
}

// Built-in "Allowed locations" (e56962a6-4747-49cd-b67b-bf8b01975c4c).
resource allowedLocationsPolicy 'Microsoft.Authorization/policyAssignments@2025-03-01' = if (stack == 'shared') {
  name: 'loveiq-allowed-locations'
  properties: {
    displayName: 'LoveIQ: allowed locations (West Europe and global)'
    policyDefinitionId: tenantResourceId(
      'Microsoft.Authorization/policyDefinitions',
      'e56962a6-4747-49cd-b67b-bf8b01975c4c'
    )
    enforcementMode: 'Default'
    parameters: {
      listOfAllowedLocations: { value: allowedLocations }
    }
  }
}

resource budget 'Microsoft.Consumption/budgets@2026-06-01' = if (stack == 'shared') {
  name: 'budget-loveiq-monthly'
  properties: {
    category: 'Cost'
    amount: budgetAmount
    timeGrain: 'Monthly'
    timePeriod: { startDate: '${budgetStartDate}T00:00:00Z' }
    notifications: {
      actual50: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 50
        thresholdType: 'Actual'
        contactEmails: [opsEmail]
      }
      actual80: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 80
        thresholdType: 'Actual'
        contactEmails: [opsEmail]
      }
      actual100: {
        enabled: true
        operator: 'GreaterThanOrEqualTo'
        threshold: 100
        thresholdType: 'Actual'
        contactEmails: [opsEmail]
      }
    }
  }
}

module shared 'modules/shared.bicep' = if (stack == 'shared') {
  name: 'loveiq-shared'
  dependsOn: [rgShared, rgBackup]
  params: {
    location: location
    opsEmail: opsEmail
    githubRepo: githubRepo
    dnsZones: dnsZones
    domains: frontDoorDomains
    wwwHost: wwwHost
    prodOriginHost: prodOriginHost
    stagingOriginHost: stagingOriginHost
    wafMode: wafMode
    originVerifySecretProd: originVerifySecretProd
    originVerifySecretStaging: originVerifySecretStaging
    backupImmutabilityState: backupImmutabilityState
    bootstrap: bootstrap
  }
}

module stage 'modules/stage.bicep' = if (stack != 'shared') {
  name: 'loveiq-${stack}'
  dependsOn: [rgProd, rgStaging]
  params: {
    stage: stack
    location: location
    vmSize: vmSize
    adminSshPublicKey: adminSshPublicKey
    pgSkuName: pgSkuName
    pgSkuTier: pgSkuTier
    pgBackupRetentionDays: pgBackupRetentionDays
    pgAdminPassword: pgAdminPassword
    maxConnectionsAlert: maxConnectionsAlert
    originZone: originZone
    originLabel: originLabel
    allowedHosts: allowedHosts
  }
}

output frontDoorId string = stack == 'shared' ? shared.?outputs.frontDoorId ?? '' : ''
output frontDoorEndpoint string = stack == 'shared' ? shared.?outputs.frontDoorEndpoint ?? '' : ''
output hostPublicIp string = stack != 'shared' ? stage.?outputs.hostPublicIp ?? '' : ''
