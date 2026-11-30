using '../main.bicep'

param stack = 'staging'
param opsEmail = readEnvironmentVariable('LOVEIQ_OPS_EMAIL', '')

// Same size as prod: the 1 GiB Standard_B2pts_v2 is too small.
param vmSize = 'Standard_B2pls_v2'
param adminSshPublicKey = readEnvironmentVariable('LOVEIQ_ADMIN_SSH_PUBLIC_KEY', '')

param pgSkuName = 'Standard_B1ms'
param pgSkuTier = 'Burstable'
param pgBackupRetentionDays = 7
param pgAdminPassword = readEnvironmentVariable('LOVEIQ_PG_ADMIN_PASSWORD_STAGING', '')
param maxConnectionsAlert = 40

param originZone = 'loveiq.org'
param originLabel = 'origin-staging'
param allowedHosts = 'staging.loveiq.org'
