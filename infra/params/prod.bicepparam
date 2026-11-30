using '../main.bicep'

param stack = 'prod'
param opsEmail = readEnvironmentVariable('LOVEIQ_OPS_EMAIL', '')

param vmSize = 'Standard_B2pls_v2'
// Public key only (not a secret). Required by Azure while password login is off.
param adminSshPublicKey = readEnvironmentVariable('LOVEIQ_ADMIN_SSH_PUBLIC_KEY', '')

param pgSkuName = 'Standard_B2s'
param pgSkuTier = 'Burstable'
param pgBackupRetentionDays = 14
// Secret: from the GitHub environment secret PG_ADMIN_PASSWORD_PROD (or your shell on a laptop).
param pgAdminPassword = readEnvironmentVariable('LOVEIQ_PG_ADMIN_PASSWORD_PROD', '')
param maxConnectionsAlert = 300

param originZone = 'loveiq.org'
param originLabel = 'origin'
param allowedHosts = 'www.loveiq.org'
