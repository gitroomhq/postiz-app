// The platforms' webhooks are answered once the token they send back when
// they are subscribed is set
export const automationWebhooksEnabled = () => {
  return !!process.env.AUTOMATIONS_VERIFY_TOKEN;
};

// With AUTOMATIONS_WEBHOOKS_ONLY only the webhooks are answered (so they can
// be set up in the platform's dashboard before the permissions are approved).
// Any value but empty, "false" or "0" keeps it on: a typo never makes every
// connect ask for permissions that are not approved yet.
const automationWebhooksOnly = () => {
  const value = (process.env.AUTOMATIONS_WEBHOOKS_ONLY || '')
    .trim()
    .toLowerCase();
  return !!value && value !== 'false' && value !== '0';
};

// Automations are turned on for the whole instance by the token: nobody can
// create or run them and no connect asks for their permissions otherwise
export const automationsEnabled = () => {
  return automationWebhooksEnabled() && !automationWebhooksOnly();
};
