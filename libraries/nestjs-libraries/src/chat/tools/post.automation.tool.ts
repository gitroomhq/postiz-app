import { AgentToolInterface } from '@gitroom/nestjs-libraries/chat/agent.tool.interface';
import { createTool } from '@mastra/core/tools';
import { z } from 'zod';
import { HttpException, Injectable } from '@nestjs/common';
import { checkAuth } from '@gitroom/nestjs-libraries/chat/auth.context';
import { automationsEnabled } from '@gitroom/helpers/utils/automations.enabled';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';

@Injectable()
export class PostAutomationTool implements AgentToolInterface {
  constructor(private _postsService: PostsService) {}
  name = 'postAutomationTool';

  available() {
    return automationsEnabled();
  }

  run() {
    return createTool({
      id: 'postAutomationTool',
      mcp: {
        annotations: {
          title: 'Set Post Automation',
          readOnlyHint: false,
          destructiveHint: true,
          idempotentHint: true,
          openWorldHint: true,
        },
      },
      description: `
Use this when the user wants a comment automation to answer the comments of one post, to change which automation a post uses, or to remove it from a post.
It works on a scheduled post, a draft and a post that was already published. Only the automation of the post changes - the content, the settings, the attachments and the date stay exactly as they are.
The automation must be of the same platform as the channel of the post. A post has one automation at a time.
A post created for several channels has a separate id on each channel.
If it can not be changed, the result contains output.errors explaining why.
`,
      inputSchema: z.object({
        id: z.string().describe('The "id" of the post'),
        automationId: z
          .string()
          .describe(
            'The "id" of the automation the post uses, an empty string removes the automation of the post'
          ),
      }),
      outputSchema: z.object({
        output: z
          .object({
            postId: z.string(),
            automationId: z.string().nullable(),
          })
          .or(z.object({ errors: z.string() })),
      }),
      execute: async (inputData, context) => {
        checkAuth(inputData, context);
        const organizationId = JSON.parse(
          (context?.requestContext as any)?.get('organization') as string
        ).id;

        try {
          return {
            output: await this._postsService.updatePostAutomation(
              organizationId,
              inputData.id,
              inputData.automationId
            ),
          };
        } catch (err) {
          return {
            output: {
              errors:
                err instanceof HttpException
                  ? err.message
                  : 'Failed to update the post automation',
            },
          };
        }
      },
    });
  }
}
