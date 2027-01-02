// Ads are hidden until the ad platforms approve the permissions they need.
// ADS_ENABLED turns them on for the instance; any value but empty, "false"
// or "0" keeps them on, like AUTOMATIONS_WEBHOOKS_ONLY.
export const adsEnabled = () => {
  const value = (process.env.ADS_ENABLED || '').trim().toLowerCase();
  return !!value && value !== 'false' && value !== '0';
};

// ADS_ORGANIZATIONS (comma separated organization ids) limits ads to those
// organizations only: the platforms' reviewers and our own accounts can use
// them on production before the permissions are approved for everyone.
// Empty means every organization.
export const adsOrganizations = () => {
  return (process.env.ADS_ORGANIZATIONS || '')
    .split(',')
    .map((id) => id.trim())
    .filter((id) => id);
};

export const adsEnabledForOrganization = (organizationId: string) => {
  if (!adsEnabled()) {
    return false;
  }

  const organizations = adsOrganizations();
  return !organizations.length || organizations.includes(organizationId);
};

// ADS_PROVIDERS (comma separated ad network identifiers, like "meta,x") limits
// ads to those networks: one whose keys are set for its channels (X,
// Pinterest) stays hidden until its ads are ready. Empty means every
// configured network.
export const adsProviders = () => {
  return (process.env.ADS_PROVIDERS || '')
    .split(',')
    .map((id) => id.trim().toLowerCase())
    .filter((id) => id);
};
