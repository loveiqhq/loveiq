using '../main.bicep'

param stack = 'shared'
// Set LOVEIQ_OPS_EMAIL (CI: repo variable OPS_EMAIL). Empty makes the deployment fail loudly.
param opsEmail = readEnvironmentVariable('LOVEIQ_OPS_EMAIL', '')
// First deploy only, by an Owner on a laptop: LOVEIQ_BOOTSTRAP=true
param bootstrap = readEnvironmentVariable('LOVEIQ_BOOTSTRAP', 'false') == 'true'

param dnsZones = [
  'loveiq.org'
  'loveiq.de'
  'myloveiq.org'
  'tryloveiq.com'
  'loveiqreport.com'
  'appliedpsychometrics.org'
  'novutalent.com'
  'adriatecharena.com'
]

param wwwHost = 'www.loveiq.org'
param prodOriginHost = 'origin.loveiq.org'
param stagingOriginHost = 'origin-staging.loveiq.org'

// Secrets, 24+ characters, one per stage: each goes into that stage's `app-env` Key Vault secret
// as ORIGIN_VERIFY_SECRET.
param originVerifySecretProd = readEnvironmentVariable('LOVEIQ_ORIGIN_VERIFY_SECRET_PROD', '')
param originVerifySecretStaging = readEnvironmentVariable('LOVEIQ_ORIGIN_VERIFY_SECRET_STAGING', '')

// Detection for the first week, then Prevention.
param wafMode = 'Detection'

param frontDoorDomains = [
  { name: 'www-loveiq-org', hostName: 'www.loveiq.org', zone: 'loveiq.org', role: 'prod' }
  { name: 'staging-loveiq-org', hostName: 'staging.loveiq.org', zone: 'loveiq.org', role: 'staging' }
  { name: 'apex-loveiq-org', hostName: 'loveiq.org', zone: 'loveiq.org', role: 'alias' }
  { name: 'apex-loveiq-de', hostName: 'loveiq.de', zone: 'loveiq.de', role: 'alias' }
  { name: 'apex-myloveiq-org', hostName: 'myloveiq.org', zone: 'myloveiq.org', role: 'alias' }
  { name: 'apex-tryloveiq-com', hostName: 'tryloveiq.com', zone: 'tryloveiq.com', role: 'alias' }
  { name: 'apex-loveiqreport-com', hostName: 'loveiqreport.com', zone: 'loveiqreport.com', role: 'alias' }
]
