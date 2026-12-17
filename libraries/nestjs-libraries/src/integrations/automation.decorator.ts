import 'reflect-metadata';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';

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
