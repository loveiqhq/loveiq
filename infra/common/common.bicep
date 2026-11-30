// Names and built-in role IDs shared by every module. Role GUIDs checked against
// learn.microsoft.com/azure/role-based-access-control/built-in-roles (30 Nov 2026).

@export()
var location = 'westeurope'

@export()
var resourceGroups = {
  shared: 'rg-loveiq-shared'
  prod: 'rg-loveiq-prod'
  staging: 'rg-loveiq-staging'
  backup: 'rg-loveiq-backup'
}

@export()
var tags = {
  project: 'loveiq'
  managedBy: 'bicep'
}

@export()
var roles = {
  acrPull: '7f951dda-4ed3-4680-a7ca-43fe172d538d'
  acrPush: '8311e382-0749-4cb8-b61a-304f252e45ec'
  keyVaultSecretsUser: '4633458b-17de-408a-b874-0445c86b69e6'
  storageBlobDataReader: '2a2b9908-6ea1-4ae2-8e65-a410df84e7d1'
  storageBlobDataContributor: 'ba92f5b4-2d11-453d-a403-e96b0029c9fe'
  queueMessageProcessor: '8a0f0c08-91a1-4084-bc3d-661d67233fed'
  queueMessageSender: 'c6a89b2d-59bc-44d0-9896-0f6e12d7b80a'
  dnsZoneContributor: 'befefa01-2a29-4197-83a8-272ff33ce314'
  contributor: 'b24988ac-6180-42a0-ab88-20f7382dd24c'
  rbacAdministrator: 'f58310d9-a9f6-439a-9e8d-f62e7b41a168'
}

// Storage and ACR names are global: a stable per-subscription suffix keeps them unique and
// lets every deployment find the others' resources by name alone.
@export()
func storageName(kind string) string =>
  'stloveiq${kind}${substring(uniqueString(subscription().subscriptionId), 0, 8)}'

@export()
func registryName() string => 'acrloveiq${substring(uniqueString(subscription().subscriptionId), 0, 8)}'

@export()
func roleDefinitionId(roleGuid string) string =>
  subscriptionResourceId('Microsoft.Authorization/roleDefinitions', roleGuid)

// Federated credential subject. Needs the repo's OIDC subject template to include
// job_workflow_ref (README, one-time steps): then a token only matches when the job runs from
// this workflow file on main, in this GitHub environment.
@export()
func githubSubject(repo string, environment string, workflowFile string) string =>
  'repo:${repo}:environment:${environment}:job_workflow_ref:${repo}/.github/workflows/${workflowFile}@refs/heads/main'

@export()
var githubIssuer = 'https://token.actions.githubusercontent.com'

@export()
var githubAudience = 'api://AzureADTokenExchange'
