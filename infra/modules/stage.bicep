// One stage (prod or staging): network, host VM and identity, database, key vault, alerts, and
// the shared-resource access the host needs. Subscription scope so it can place pieces in both the
// stage's resource group and rg-loveiq-shared.
targetScope = 'subscription'

import { resourceGroups, storageName, registryName } from '../common/common.bicep'

// 'prod' or 'staging' (resourceGroups[stage] fails for anything else).
param stage string
param location string
param vmSize string
param adminSshPublicKey string
param pgSkuName string
param pgSkuTier string
param pgBackupRetentionDays int
@secure()
param pgAdminPassword string
param maxConnectionsAlert int
// DNS zone and record label the host's origin name lives in (origin.loveiq.org).
param originZone string
param originLabel string
param allowedHosts string

var rg = resourceGroups[stage]

module network 'network.bicep' = {
  scope: resourceGroup(rg)
  name: 'network-${stage}'
  params: {
    stage: stage
    location: location
    addressSpace: stage == 'prod' ? '10.10.0.0/16' : '10.20.0.0/16'
    appSubnetPrefix: stage == 'prod' ? '10.10.1.0/24' : '10.20.1.0/24'
    dbSubnetPrefix: stage == 'prod' ? '10.10.2.0/28' : '10.20.2.0/28'
  }
}

module frontDoor 'frontdoor-id.bicep' = {
  scope: resourceGroup(resourceGroups.shared)
  name: 'frontdoor-id-${stage}'
}

module host 'host-vm.bicep' = {
  scope: resourceGroup(rg)
  name: 'host-${stage}'
  params: {
    stage: stage
    location: location
    vmSize: vmSize
    subnetId: network.outputs.appSubnetId
    identityName: 'id-loveiq-${stage}-host'
    opsStorageName: storageName('ops')
    acrName: registryName()
    keyVaultName: 'kv-loveiq-${stage}'
    frontDoorId: frontDoor.outputs.frontDoorId
    originHostname: '${originLabel}.${originZone}'
    allowedHosts: allowedHosts
    dnsResourceGroup: resourceGroups.shared
    adminSshPublicKey: adminSshPublicKey
  }
}

module vault 'keyvault.bicep' = {
  scope: resourceGroup(rg)
  name: 'keyvault-${stage}'
  params: {
    stage: stage
    location: location
    readerIdentityName: 'id-loveiq-${stage}-host'
    readerPrincipalId: host.outputs.identityPrincipalId
  }
}

module postgres 'postgres.bicep' = {
  scope: resourceGroup(rg)
  name: 'postgres-${stage}'
  params: {
    stage: stage
    location: location
    skuName: pgSkuName
    skuTier: pgSkuTier
    backupRetentionDays: pgBackupRetentionDays
    delegatedSubnetId: network.outputs.dbSubnetId
    privateDnsZoneId: network.outputs.privateDnsZoneId
    adminPassword: pgAdminPassword
  }
}

module alerts 'alerts-stage.bicep' = {
  scope: resourceGroup(rg)
  name: 'alerts-${stage}'
  params: {
    stage: stage
    vmId: host.outputs.vmId
    postgresId: postgres.outputs.id
    actionGroupId: resourceId(
      subscription().subscriptionId,
      resourceGroups.shared,
      'Microsoft.Insights/actionGroups',
      'ag-loveiq-ops'
    )
    maxConnectionsAlert: maxConnectionsAlert
  }
}

module sharedAccess 'host-shared-access.bicep' = {
  scope: resourceGroup(resourceGroups.shared)
  name: 'shared-access-${stage}'
  params: {
    stage: stage
    zoneName: originZone
    originLabel: originLabel
    publicIp: host.outputs.publicIp
    hostIdentityName: 'id-loveiq-${stage}-host'
    hostPrincipalId: host.outputs.identityPrincipalId
  }
}

output hostPublicIp string = host.outputs.publicIp
