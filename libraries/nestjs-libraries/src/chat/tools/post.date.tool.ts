import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { Injectable } from '@nestjs/common';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import type { SocialPlatform } from '@gitroom/nestjs-libraries/integrations/integration.manager';

@Injectable()
export class PostDateTool implements AgentToolInterface {
  constructor(private _postsService: PostsService) {}
  name = 'postDateTool';
  perPlatform = true;
  optionalOnSelfHosted = true;

  run(platform?: SocialPlatform) {
    return createTool({
      id: 'postDateTool',
      mcp: {
        annotations: {
          title: 'Update Post Date',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: false,
          openWorldHint: false,
        },
      },
      description: platform
        ? `Moves an existing ${platform.name} post (scheduled or draft) that was not published yet to a new publish date, by the "id" of the post.
Only the date changes - the content, the settings, the attachments and the state stay exactly as they are: a scheduled post is published at the new date, a draft stays a draft.
It moves the post on one channel, with its comments. A post created for several channels has a separate id on each channel.
A repeating post is listed once per repetition with the same id - moving it moves the start of the series, and all the repetitions follow the new date.
The new date must be in the future.
If validation fails, the result contains output.errors describing what is wrong.`
        : `
Move an existing post (scheduled or draft) that was NOT published yet to a new publish date.
Only the date changes - the content, the settings, the attachments and the state stay exactly as they are: a scheduled post is published at the new date, a draft stays a draft.
Find the post first (list your posts) and pass its "id" here.
It moves the post on that one channel (with its comments) - when the same post was created for several channels, call it once per post id.
A repeating post is listed once per repetition with the same id - moving it moves the start of the series, and all the repetitions follow the new date.
The new date must be in the future.
If validation fails, the result contains output.errors describing what to fix; the call can be retried with corrected parameters.
`,
      inputSchema: z.object({
        id: z.string().describe('The "id" of the post to move'),
        date: z
          .string()
          .describe(
            'The new date of the post, the local time in "timezone", or UTC time when no timezone is passed'
          ),
        timezone: z
          .string()
          .optional()
          .describe(
            platform
              ? 'IANA timezone name the date is in, like America/New_York. UTC when it is left out. With a timezone the date has no offset (no Z or +hh:mm)'
              : 'IANA timezone name the date is in, like America/New_York. Leave it out for UTC. When you pass it, pass the date without an offset (no Z or +hh:mm)'
          ),
      }),
      outputSchema: z.object({
        output: z
          .object({
            postId: z.string(),
            publishDate: z.string(),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        if (
          platform &&
          !(await this._postsService.isPostOfProviders(
            organizationId,
            inputData.id,
            platform.providers
          ))
        ) {
          return { output: { errors: 'Post not found' } };
        }

        try {
          const output = await this._postsService.updatePostDate(
            organizationId,
            inputData.id,
            inputData.date,
            inputData.timezone
          );

          return { output };
        } catch (err: any) {
          return {
            output: {
              errors: err?.message || 'Failed to update the post date',
            },
          };
        }
      },
    });
  }
}
