import 'reflect-metadata';

export type AutomationActionType = 'reply' | 'dm';

export interface AutomationActionParams {
  // reply: a public reply to the comment, dm: a private message to the commenter
  type: AutomationActionType;
  title: string;
  description: string;
  // the permissions the channel must have granted for this action to run
  scopes: string[];
  maxLength: number;
  // false when the platform shows links in this message as plain text
  linksClickable: boolean;
}

// The platforms' webhooks are answered once the token they send back when
// they are subscribed is set
export const automationWebhooksEnabled = () =>
  !!process.env.AUTOMATIONS_VERIFY_TOKEN;

// Automations are turned on for the whole instance by that token. With
// AUTOMATIONS_WEBHOOKS_ONLY only the webhooks are answered (so they can be set
// up in the platform's dashboard before the permissions are approved): nobody
// can create or run automations and no connect asks for their permissions.
export const automationsEnabled = () =>
  automationWebhooksEnabled() &&
  process.env.AUTOMATIONS_WEBHOOKS_ONLY !== 'true';

// The scopes to ask for at connect: the optional ones are only asked for when
// automations are on, and a connect never fails because they were not granted
export const requestedScopes = (provider: {
  scopes: string[];
  optionalScopes?: string[];
}) => [
  ...provider.scopes,
  ...(automationsEnabled() ? provider.optionalScopes || [] : []),
];

// Marks a provider method as an automation action. The automation engine
// calls it as (integration, comment, message) and expects { id } back.
export function AutomationAction(params: AutomationActionParams) {
  return function (target: any, propertyKey: string | symbol) {
    // Retrieve existing metadata or initialize an empty array
    const existingMetadata =
      Reflect.getMetadata('custom:automation', target) || [];

    // Add the metadata information for this method
    existingMetadata.push({ methodName: propertyKey, ...params });

    // Define metadata on the class prototype (so it can be retrieved from the class)
    Reflect.defineMetadata('custom:automation', existingMetadata, target);
  };
}
