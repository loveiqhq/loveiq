import { tags } from '../common/common.bicep'

param stage string
param location string
param vmSize string = 'Standard_B2pls_v2'
param subnetId string
param identityName string
param opsStorageName string
// The rest is written to /etc/loveiq/host.env (keys: infra/host/README.md).
param acrName string
param keyVaultName string
param frontDoorId string
param originHostname string
param allowedHosts string
param dnsResourceGroup string
param adminUsername string = 'loveiqadmin'
// Public key only. Not a secret. The NSG allows no SSH; this exists because Azure requires a key
// when password authentication is disabled.
param adminSshPublicKey string
// sha256 of https://packages.microsoft.com/keys/microsoft.asc, computed 30 Nov 2026.
param microsoftKeySha256 string = '2fa9c05d591a1582a9aba276272478c262e95ad00acf60eaee1644d93941e3c6'
param azureCliVersion string = '2.89.1'

resource identity 'Microsoft.ManagedIdentity/userAssignedIdentities@2024-11-30' = {
  name: identityName
  location: location
  tags: tags
}

resource publicIp 'Microsoft.Network/publicIPAddresses@2025-01-01' = {
  name: 'pip-loveiq-${stage}-host'
  location: location
  tags: tags
  sku: { name: 'Standard', tier: 'Regional' }
  properties: {
    publicIPAllocationMethod: 'Static'
    publicIPAddressVersion: 'IPv4'
  }
}

resource nic 'Microsoft.Network/networkInterfaces@2025-01-01' = {
  name: 'nic-loveiq-${stage}-host'
  location: location
  tags: tags
  properties: {
    ipConfigurations: [
      {
        name: 'primary'
        properties: {
          privateIPAllocationMethod: 'Dynamic'
          subnet: { id: subnetId }
          publicIPAddress: { id: publicIp.id }
        }
      }
    ]
  }
}

// Placeholder -> value for cloud-init.yaml. Values only hold characters host.env allows.
var substitutions = [
  { key: '__MS_KEY_SHA256__', value: microsoftKeySha256 }
  { key: '__AZ_CLI_VERSION__', value: azureCliVersion }
  { key: '__HOST_CLIENT_ID__', value: identity.properties.clientId }
  { key: '__OPS_STORAGE__', value: opsStorageName }
  { key: '__STAGE__', value: stage }
  { key: '__ACR_NAME__', value: acrName }
  { key: '__KEY_VAULT_NAME__', value: keyVaultName }
  { key: '__FRONT_DOOR_ID__', value: frontDoorId }
  { key: '__ORIGIN_HOSTNAME__', value: originHostname }
  { key: '__ALLOWED_HOSTS__', value: allowedHosts }
  { key: '__SUBSCRIPTION_ID__', value: subscription().subscriptionId }
  { key: '__DNS_RESOURCE_GROUP__', value: dnsResourceGroup }
]
var cloudInit = reduce(
  substitutions,
  loadTextContent('cloud-init.yaml'),
  (text, s) => replace(text, s.key, s.value)
)

resource vm 'Microsoft.Compute/virtualMachines@2025-04-01' = {
  name: 'vm-loveiq-${stage}'
  location: location
  tags: tags
  // Exactly one identity, user-assigned, never system-assigned: caddy-dns/azure and the IMDS calls
  // use the default identity.
  identity: {
    type: 'UserAssigned'
    userAssignedIdentities: { '${identity.id}': {} }
  }
  properties: {
    hardwareProfile: { vmSize: vmSize }
    storageProfile: {
      imageReference: {
        publisher: 'Canonical'
        offer: 'ubuntu-24_04-lts'
        sku: 'server-arm64'
        version: 'latest'
      }
      osDisk: {
        name: 'osdisk-loveiq-${stage}-host'
        createOption: 'FromImage'
        diskSizeGB: 32
        managedDisk: { storageAccountType: 'Premium_LRS' }
        deleteOption: 'Detach'
      }
    }
    osProfile: {
      computerName: 'loveiq-${stage}'
      adminUsername: adminUsername
      customData: base64(cloudInit)
      linuxConfiguration: {
        disablePasswordAuthentication: true
        provisionVMAgent: true
        ssh: {
          publicKeys: [
            {
              path: '/home/${adminUsername}/.ssh/authorized_keys'
              keyData: adminSshPublicKey
            }
          ]
        }
      }
    }
    networkProfile: {
      networkInterfaces: [{ id: nic.id, properties: { deleteOption: 'Delete' } }]
    }
    diagnosticsProfile: { bootDiagnostics: { enabled: true } }
  }
}

output vmId string = vm.id
output vmName string = vm.name
output publicIp string = publicIp.properties.ipAddress
output identityId string = identity.id
output identityPrincipalId string = identity.properties.principalId
output identityClientId string = identity.properties.clientId
