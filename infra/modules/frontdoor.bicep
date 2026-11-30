// Front Door STANDARD profile for every LoveIQ site. Runs in rg-loveiq-shared.
// Standard has custom WAF rules and rate limiting, no managed rule sets, no Private Link: origins
// are reached over the public internet and locked down by NSG (service tag) plus an X-Azure-FDID
// check in Caddy.
import { tags } from '../common/common.bicep'

type domainDef = {
  // Resource name of the custom domain (letters, digits, hyphens).
  name: string
  hostName: string
  // Azure DNS zone (in this resource group) that holds hostName.
  zone: string
  // prod: served by the prod app. staging: served by the staging app. alias: redirected to wwwHost.
  role: 'prod' | 'staging' | 'alias'
}

param domains domainDef[]
param wwwHost string
param prodOriginHost string
param stagingOriginHost string
param staticOriginHost string
@allowed(['Detection', 'Prevention'])
param wafMode string = 'Detection'
param rateLimitPerMinute int = 1000
// Second origin check next to X-Azure-FDID: Caddy requires this header too. Each value is also the
// ORIGIN_VERIFY_SECRET in that stage's `app-env` Key Vault secret on the host side.
@secure()
@minLength(24)
param originVerifySecretProd string
@secure()
@minLength(24)
param originVerifySecretStaging string

var profileName = 'afd-loveiq'
var methods = ['GET', 'HEAD', 'POST', 'OPTIONS', 'PUT', 'PATCH', 'DELETE']

// Slow server-side work (the 75 s Mira calls) needs more than the 30 s default.
resource profile 'Microsoft.Cdn/profiles@2025-06-01' = {
  name: profileName
  location: 'global'
  tags: tags
  sku: { name: 'Standard_AzureFrontDoor' }
  properties: {
    originResponseTimeoutSeconds: 120
  }
}

resource endpoint 'Microsoft.Cdn/profiles/afdEndpoints@2025-06-01' = {
  parent: profile
  name: 'loveiq'
  location: 'global'
  tags: tags
  properties: { enabledState: 'Enabled' }
}

// ---- origin groups ---------------------------------------------------------------------------

// Every group has exactly one origin, so health probes are off: a probe has nothing to fail over
// to, and Caddy refuses requests without our FDID and allowed host (it would 403 the probe).
var groups = [
  { name: 'app-prod', host: prodOriginHost }
  { name: 'app-staging', host: stagingOriginHost }
  { name: 'static', host: staticOriginHost }
  { name: 'posthog', host: 'eu.i.posthog.com' }
  { name: 'posthog-assets', host: 'eu-assets.i.posthog.com' }
]

resource group 'Microsoft.Cdn/profiles/originGroups@2025-06-01' = [
  for g in groups: {
    parent: profile
    name: g.name
    properties: {
      loadBalancingSettings: {
        sampleSize: 4
        successfulSamplesRequired: 3
        additionalLatencyInMilliseconds: 50
      }
      sessionAffinityState: 'Disabled'
    }
  }
]

resource origin 'Microsoft.Cdn/profiles/originGroups/origins@2025-06-01' = [
  for (g, i) in groups: {
    parent: group[i]
    name: g.name
    properties: {
      hostName: g.host
      originHostHeader: g.host
      httpPort: 80
      httpsPort: 443
      priority: 1
      weight: 1000
      enabledState: 'Enabled'
      enforceCertificateNameCheck: true
    }
  }
]

// ---- custom domains --------------------------------------------------------------------------

resource customDomain 'Microsoft.Cdn/profiles/customDomains@2025-06-01' = [
  for d in domains: {
    parent: profile
    name: d.name
    properties: {
      hostName: d.hostName
      azureDnsZone: { id: resourceId('Microsoft.Network/dnsZones', d.zone) }
      tlsSettings: {
        certificateType: 'ManagedCertificate'
        minimumTlsVersion: 'TLS12'
      }
    }
  }
]

// Domain ownership proof, so validation completes as soon as the zone is delegated here.
resource validationTxt 'Microsoft.Network/dnsZones/TXT@2018-05-01' = [
  for (d, i) in domains: {
    name: d.hostName == d.zone
      ? '${d.zone}/_dnsauth'
      : '${d.zone}/_dnsauth.${substring(d.hostName, 0, length(d.hostName) - length(d.zone) - 1)}'
    properties: {
      TTL: 3600
      TXTRecords: [{ value: [customDomain[i].properties.validationProperties.validationToken] }]
    }
  }
]

// ---- rule sets -------------------------------------------------------------------------------

// The app trusts x-viewer-country, Caddy trusts X-Origin-Verify. Overwrite (not append) so a
// client-sent value never survives. One secret per stage, so a leak in staging never opens prod.
resource rsProd 'Microsoft.Cdn/profiles/ruleSets@2025-06-01' = {
  parent: profile
  name: 'ProdHeaders'
}

resource ruleProd 'Microsoft.Cdn/profiles/ruleSets/rules@2025-06-01' = {
  parent: rsProd
  name: 'OverwriteProdHeaders'
  properties: {
    order: 1
    actions: [
      {
        name: 'ModifyRequestHeader'
        parameters: {
          typeName: 'DeliveryRuleHeaderActionParameters'
          headerAction: 'Overwrite'
          headerName: 'x-viewer-country'
          value: '{geo_country}'
        }
      }
      {
        name: 'ModifyRequestHeader'
        parameters: {
          typeName: 'DeliveryRuleHeaderActionParameters'
          headerAction: 'Overwrite'
          headerName: 'X-Origin-Verify'
          value: originVerifySecretProd
        }
      }
    ]
  }
}

resource rsStaging 'Microsoft.Cdn/profiles/ruleSets@2025-06-01' = {
  parent: profile
  name: 'StagingHeaders'
}

resource ruleStaging 'Microsoft.Cdn/profiles/ruleSets/rules@2025-06-01' = {
  parent: rsStaging
  name: 'OverwriteStagingHeaders'
  properties: {
    order: 1
    actions: [
      {
        name: 'ModifyRequestHeader'
        parameters: {
          typeName: 'DeliveryRuleHeaderActionParameters'
          headerAction: 'Overwrite'
          headerName: 'x-viewer-country'
          value: '{geo_country}'
        }
      }
      {
        name: 'ModifyRequestHeader'
        parameters: {
          typeName: 'DeliveryRuleHeaderActionParameters'
          headerAction: 'Overwrite'
          headerName: 'X-Origin-Verify'
          value: originVerifySecretStaging
        }
      }
    ]
  }
}

resource rsAlias 'Microsoft.Cdn/profiles/ruleSets@2025-06-01' = {
  parent: profile
  name: 'AliasRedirects'
}

// 308 keeps the method; path and query are kept because no custom path or query is set.
resource ruleAlias 'Microsoft.Cdn/profiles/ruleSets/rules@2025-06-01' = {
  parent: rsAlias
  name: 'RedirectAliasesToWww'
  properties: {
    order: 1
    matchProcessingBehavior: 'Stop'
    conditions: [
      {
        name: 'HostName'
        parameters: {
          typeName: 'DeliveryRuleHostNameConditionParameters'
          operator: 'Equal'
          negateCondition: false
          matchValues: map(filter(domains, d => d.role == 'alias'), d => d.hostName)
          transforms: ['Lowercase']
        }
      }
    ]
    actions: [
      {
        name: 'UrlRedirect'
        parameters: {
          typeName: 'DeliveryRuleUrlRedirectActionParameters'
          redirectType: 'PermanentRedirect'
          destinationProtocol: 'Https'
          customHostname: wwwHost
        }
      }
    ]
  }
}

resource rsRelay 'Microsoft.Cdn/profiles/ruleSets@2025-06-01' = {
  parent: profile
  name: 'PostHogRelay'
}

// /relay/x -> /x at PostHog, and the visitor's cookies never leave our domain.
resource ruleRelay 'Microsoft.Cdn/profiles/ruleSets/rules@2025-06-01' = {
  parent: rsRelay
  name: 'StripRelayPrefixAndCookie'
  properties: {
    order: 1
    actions: [
      {
        name: 'UrlRewrite'
        parameters: {
          typeName: 'DeliveryRuleUrlRewriteActionParameters'
          sourcePattern: '/relay/'
          destination: '/'
          preserveUnmatchedPath: true
        }
      }
      {
        name: 'ModifyRequestHeader'
        parameters: {
          typeName: 'DeliveryRuleHeaderActionParameters'
          headerAction: 'Delete'
          headerName: 'Cookie'
        }
      }
    ]
  }
}

resource rsStatic 'Microsoft.Cdn/profiles/ruleSets@2025-06-01' = {
  parent: profile
  name: 'StaticCache'
}

// Next.js build output is content-hashed: cache for a year at the edge.
resource ruleStatic 'Microsoft.Cdn/profiles/ruleSets/rules@2025-06-01' = {
  parent: rsStatic
  name: 'CacheStaticForAYear'
  properties: {
    order: 1
    actions: [
      {
        name: 'RouteConfigurationOverride'
        parameters: {
          typeName: 'DeliveryRuleRouteConfigurationOverrideActionParameters'
          cacheConfiguration: {
            queryStringCachingBehavior: 'IgnoreQueryString'
            isCompressionEnabled: 'Enabled'
            cacheBehavior: 'OverrideAlways'
            cacheDuration: '365.00:00:00'
          }
        }
      }
    ]
  }
}

// ---- routes ----------------------------------------------------------------------------------

var allDomainRefs = [
  for d in domains: {
    id: resourceId('Microsoft.Cdn/profiles/customDomains', profileName, d.name)
  }
]

resource routeStatic 'Microsoft.Cdn/profiles/afdEndpoints/routes@2025-06-01' = {
  parent: endpoint
  name: 'route-static'
  dependsOn: [origin, ruleStatic, customDomain]
  properties: {
    customDomains: allDomainRefs
    originGroup: { id: group[2].id }
    originPath: '/static'
    ruleSets: [{ id: rsStatic.id }]
    supportedProtocols: ['Http', 'Https']
    patternsToMatch: ['/_next/static/*']
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Disabled'
    httpsRedirect: 'Enabled'
    enabledState: 'Enabled'
    cacheConfiguration: {
      queryStringCachingBehavior: 'IgnoreQueryString'
      compressionSettings: {
        isCompressionEnabled: true
        contentTypesToCompress: ['text/css', 'text/javascript', 'application/javascript', 'application/json', 'image/svg+xml']
      }
    }
  }
}

resource routeRelayStatic 'Microsoft.Cdn/profiles/afdEndpoints/routes@2025-06-01' = {
  parent: endpoint
  name: 'route-relay-static'
  dependsOn: [origin, ruleRelay, customDomain]
  properties: {
    customDomains: allDomainRefs
    originGroup: { id: group[4].id }
    ruleSets: [{ id: rsRelay.id }]
    supportedProtocols: ['Https']
    patternsToMatch: ['/relay/static/*']
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Disabled'
    httpsRedirect: 'Disabled'
    enabledState: 'Enabled'
  }
}

resource routeRelay 'Microsoft.Cdn/profiles/afdEndpoints/routes@2025-06-01' = {
  parent: endpoint
  name: 'route-relay'
  dependsOn: [origin, ruleRelay, customDomain]
  properties: {
    customDomains: allDomainRefs
    originGroup: { id: group[3].id }
    ruleSets: [{ id: rsRelay.id }]
    supportedProtocols: ['Https']
    patternsToMatch: ['/relay/*']
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Disabled'
    httpsRedirect: 'Disabled'
    enabledState: 'Enabled'
  }
}

// Default routes: no cacheConfiguration = nothing is cached; the app decides everything.
resource routeProd 'Microsoft.Cdn/profiles/afdEndpoints/routes@2025-06-01' = {
  parent: endpoint
  name: 'route-app-prod'
  dependsOn: [origin, ruleProd, ruleAlias, customDomain]
  properties: {
    customDomains: [
      for d in filter(domains, d => d.role != 'staging'): {
        id: resourceId('Microsoft.Cdn/profiles/customDomains', profileName, d.name)
      }
    ]
    originGroup: { id: group[0].id }
    ruleSets: [{ id: rsAlias.id }, { id: rsProd.id }]
    supportedProtocols: ['Http', 'Https']
    patternsToMatch: ['/*']
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Disabled'
    httpsRedirect: 'Enabled'
    enabledState: 'Enabled'
  }
}

resource routeStaging 'Microsoft.Cdn/profiles/afdEndpoints/routes@2025-06-01' = {
  parent: endpoint
  name: 'route-app-staging'
  dependsOn: [origin, ruleStaging, customDomain]
  properties: {
    customDomains: [
      for d in filter(domains, d => d.role == 'staging'): {
        id: resourceId('Microsoft.Cdn/profiles/customDomains', profileName, d.name)
      }
    ]
    originGroup: { id: group[1].id }
    ruleSets: [{ id: rsStaging.id }]
    supportedProtocols: ['Http', 'Https']
    patternsToMatch: ['/*']
    forwardingProtocol: 'HttpsOnly'
    linkToDefaultDomain: 'Disabled'
    httpsRedirect: 'Enabled'
    enabledState: 'Enabled'
  }
}

// ---- WAF (Standard tier: custom rules only) --------------------------------------------------

resource waf 'Microsoft.Network/FrontDoorWebApplicationFirewallPolicies@2025-03-01' = {
  name: 'wafloveiq'
  location: 'global'
  tags: tags
  sku: { name: 'Standard_AzureFrontDoor' }
  properties: {
    policySettings: {
      enabledState: 'Enabled'
      mode: wafMode
    }
    customRules: {
      rules: [
        {
          name: 'AllowedMethodsOnly'
          priority: 100
          enabledState: 'Enabled'
          ruleType: 'MatchRule'
          action: 'Block'
          matchConditions: [
            {
              matchVariable: 'RequestMethod'
              operator: 'Equal'
              negateCondition: true
              matchValue: methods
            }
          ]
        }
        {
          name: 'RateLimitPerIp'
          priority: 200
          enabledState: 'Enabled'
          ruleType: 'RateLimitRule'
          action: 'Block'
          rateLimitDurationInMinutes: 1
          rateLimitThreshold: rateLimitPerMinute
          groupBy: [{ variableName: 'SocketAddr' }]
          matchConditions: [
            {
              // Every request has a URI: this matches all of them.
              matchVariable: 'RequestUri'
              operator: 'Contains'
              negateCondition: false
              matchValue: ['/']
            }
          ]
        }
      ]
    }
  }
}

resource securityPolicy 'Microsoft.Cdn/profiles/securityPolicies@2025-06-01' = {
  parent: profile
  name: 'waf-all-domains'
  properties: {
    parameters: {
      type: 'WebApplicationFirewall'
      wafPolicy: { id: waf.id }
      associations: [
        {
          domains: [for (d, i) in domains: { id: customDomain[i].id }]
          patternsToMatch: ['/*']
        }
      ]
    }
  }
}

output frontDoorId string = profile.properties.frontDoorId
output endpointHostName string = endpoint.properties.hostName
output profileId string = profile.id
