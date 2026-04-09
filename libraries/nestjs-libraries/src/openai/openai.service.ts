import { Injectable } from '@nestjs/common';
import OpenAI from 'openai';
import { shuffle } from 'lodash';
import { zodResponseFormat } from 'openai/helpers/zod';
import { z } from 'zod';

const openai = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY || 'sk-proj-',
});

const PicturePrompt = z.object({
  prompt: z.string(),
});

const VoicePrompt = z.object({
  voice: z.string(),
});

@Injectable()
export class OpenaiService {
  async generateImage(prompt: string, isUrl: boolean, isVertical = false) {
    const generate = (
      await openai.images.generate({
        prompt,
        response_format: isUrl ? 'url' : 'b64_json',
        model: 'dall-e-3',
        ...(isVertical ? { size: '1024x1792' } : {}),
      })
    ).data[0];

    return isUrl ? generate.url : generate.b64_json;
  }

  async generateSlideshowImage(
    prompt: string,
    size: '1024x1024' | '1536x1024' | '1024x1536' = '1024x1024'
  ): Promise<Buffer> {
    const generate = (
      await openai.images.generate({
        prompt,
        quality: 'medium',
        // @ts-ignore — gpt-image-1.5 returns base64 by default
        model: 'gpt-image-1.5',
        size,
        output_format: 'jpeg',
        output_compression: 100,
        n: 1,
      })
    ).data[0];

    const b64 = (generate as any).b64_json;
    if (b64) {
      return Buffer.from(b64, 'base64');
    }

    const url = (generate as any).url;
    if (!url) {
      throw new Error('gpt-image-1.5 did not return an image');
    }

    const response = await fetch(url);
    return Buffer.from(await response.arrayBuffer());
  }

  async generateSlideshowImageFromReference(
    prompt: string,
    referenceImage: Buffer,
    size: '1024x1024' | '1536x1024' | '1024x1536' = '1024x1024'
  ): Promise<Buffer> {
    // Wrap the buffer as a File-like object so the SDK can upload it.
    const file = await OpenAI.toFile(referenceImage, 'reference.png', {
      type: 'image/png',
    });

    const generate = (
      await openai.images.edit({
        // @ts-ignore — gpt-image-1.5 supports image-to-image via /images/edits
        model: 'gpt-image-1.5',
        image: file,
        prompt,
        size,
        n: 1,
      })
    ).data[0];

    const b64 = (generate as any).b64_json;
    if (b64) {
      return Buffer.from(b64, 'base64');
    }

    const url = (generate as any).url;
    if (!url) {
      throw new Error('gpt-image-1.5 did not return an image');
    }

    const response = await fetch(url);
    return Buffer.from(await response.arrayBuffer());
  }

  async generateCharacterDescription(prompt: string): Promise<string> {
    const CharacterSchema = z.object({
      description: z
        .string()
        .describe(
          'A long, vivid visual description of the main character: gender, age, ethnicity, hair, eyes, clothing, distinguishing features, art style. No story, just the character look so it can be reproduced consistently.'
        ),
    });

    const message = `You are an assistant that, given a story prompt, designs a single main character that will appear across every slide of a visual story. Output only a long, vivid VISUAL description of the character (look, age, hair, eyes, outfit, art style). Do not include the story or scene — only the character look, so an image generator can render the same character repeatedly.`;

    return (
      (
        await openai.chat.completions.parse({
          model: 'gpt-5.2',
          messages: [
            { role: 'system', content: message },
            { role: 'user', content: prompt },
          ],
          response_format: zodResponseFormat(CharacterSchema, 'character'),
        })
      ).choices[0].message.parsed?.description || ''
    );
  }

  async generateSlideshowStory(
    prompt: string,
    numSlides: number
  ): Promise<{ imagePrompt: string; text: string }[]> {
    const SlideshowSchema = z.object({
      slides: z
        .array(
          z.object({
            imagePrompt: z
              .string()
              .describe(
                'A long, vivid, descriptive prompt to feed into an image generator. Should describe the visual scene only, no on-image text.'
              ),
            text: z
              .string()
              .describe(
                'A short caption (max ~12 words) that will be rendered as a text overlay on top of the generated image.'
              ),
          })
        )
        .length(numSlides),
    });

    const message = `You are an assistant that takes a single user prompt and turns it into a coherent visual story split into exactly ${numSlides} slides. Each slide must advance the story (beginning, middle, end). For each slide produce: (1) a long, descriptive imagePrompt for an image generator that captures the visual scene without any text inside the image, and (2) a short caption text (max ~12 words) that will be rendered on top of the image as overlay. Keep the story consistent across slides (same characters, same setting where appropriate).`;

    for (let i = 0; i < 3; i++) {
      try {
        const parsed =
          (
            await openai.chat.completions.parse({
              model: 'gpt-5.2',
              messages: [
                { role: 'system', content: message },
                { role: 'user', content: prompt },
              ],
              response_format: zodResponseFormat(SlideshowSchema, 'slideshow'),
            })
          ).choices[0].message.parsed?.slides || [];

        const cleaned = parsed
          .filter((s) => s && s.imagePrompt && s.text)
          .map((s) => ({
            imagePrompt: s.imagePrompt as string,
            text: s.text as string,
          }));

        if (cleaned.length === numSlides) {
          return cleaned;
        }
      } catch (err) {
        console.log(err);
      }
    }

    return [];
  }

  async generatePromptForPicture(prompt: string) {
    return (
      (
        await openai.chat.completions.parse({
          model: 'gpt-5.2',
          messages: [
            {
              role: 'system',
              content: `You are an assistant that take a description and style and generate a prompt that will be used later to generate images, make it a very long and descriptive explanation, and write a lot of things for the renderer like, if it${"'"}s realistic describe the camera`,
            },
            {
              role: 'user',
              content: `prompt: ${prompt}`,
            },
          ],
          response_format: zodResponseFormat(PicturePrompt, 'picturePrompt'),
        })
      ).choices[0].message.parsed?.prompt || ''
    );
  }

  async generateVoiceFromText(prompt: string) {
    return (
      (
        await openai.chat.completions.parse({
          model: 'gpt-5.2',
          messages: [
            {
              role: 'system',
              content: `You are an assistant that takes a social media post and convert it to a normal human voice, to be later added to a character, when a person talk they don\'t use "-", and sometimes they add pause with "..." to make it sounds more natural, make sure you use a lot of pauses and make it sound like a real person`,
            },
            {
              role: 'user',
              content: `prompt: ${prompt}`,
            },
          ],
          response_format: zodResponseFormat(VoicePrompt, 'voice'),
        })
      ).choices[0].message.parsed?.voice || ''
    );
  }

  async generatePosts(content: string) {
    const posts = (
      await Promise.all([
        openai.chat.completions.create({
          messages: [
            {
              role: 'assistant',
              content:
                'Generate a Twitter post from the content without emojis in the following JSON format: { "post": string } put it in an array with one element',
            },
            {
              role: 'user',
              content: content!,
            },
          ],
          n: 5,
          temperature: 1,
          model: 'gpt-5.2',
        }),
        openai.chat.completions.create({
          messages: [
            {
              role: 'assistant',
              content:
                'Generate a thread for social media in the following JSON format: Array<{ "post": string }> without emojis',
            },
            {
              role: 'user',
              content: content!,
            },
          ],
          n: 5,
          temperature: 1,
          model: 'gpt-5.2',
        }),
      ])
    ).flatMap((p) => p.choices);

    return shuffle(
      posts.map((choice) => {
        const { content } = choice.message;
        const start = content?.indexOf('[')!;
        const end = content?.lastIndexOf(']')!;
        try {
          return JSON.parse(
            '[' +
              content
                ?.slice(start + 1, end)
                .replace(/\n/g, ' ')
                .replace(/ {2,}/g, ' ') +
              ']'
          );
        } catch (e) {
          return [];
        }
      })
    );
  }
  async extractWebsiteText(content: string) {
    const websiteContent = await openai.chat.completions.create({
      messages: [
        {
          role: 'assistant',
          content:
            'You take a full website text, and extract only the article content',
        },
        {
          role: 'user',
          content,
        },
      ],
      model: 'gpt-5.2',
    });

    const { content: articleContent } = websiteContent.choices[0].message;

    return this.generatePosts(articleContent!);
  }

  async separatePosts(content: string, len: number) {
    const SeparatePostsPrompt = z.object({
      posts: z.array(z.string()),
    });

    const SeparatePostPrompt = z.object({
      post: z.string().max(len),
    });

    const posts =
      (
        await openai.chat.completions.parse({
          model: 'gpt-5.2',
          messages: [
            {
              role: 'system',
              content: `You are an assistant that take a social media post and break it to a thread, each post must be minimum ${
                len - 10
              } and maximum ${len} characters, keeping the exact wording and break lines, however make sure you split posts based on context`,
            },
            {
              role: 'user',
              content: content,
            },
          ],
          response_format: zodResponseFormat(
            SeparatePostsPrompt,
            'separatePosts'
          ),
        })
      ).choices[0].message.parsed?.posts || [];

    return {
      posts: await Promise.all(
        posts.map(async (post: any) => {
          if (post.length <= len) {
            return post;
          }

          let retries = 4;
          while (retries) {
            try {
              return (
                (
                  await openai.chat.completions.parse({
                    model: 'gpt-5.2',
                    messages: [
                      {
                        role: 'system',
                        content: `You are an assistant that take a social media post and shrink it to be maximum ${len} characters, keeping the exact wording and break lines`,
                      },
                      {
                        role: 'user',
                        content: post,
                      },
                    ],
                    response_format: zodResponseFormat(
                      SeparatePostPrompt,
                      'separatePost'
                    ),
                  })
                ).choices[0].message.parsed?.post || ''
              );
            } catch (e) {
              retries--;
            }
          }

          return post;
        })
      ),
    };
  }

  async generateSlidesFromText(text: string) {
    for (let i = 0; i < 3; i++) {
      try {
        const message = `You are an assistant that takes a text and break it into slides, each slide should have an image prompt and voice text to be later used to generate a video and voice, image prompt should capture the essence of the slide and also have a back dark gradient on top, image prompt should not contain text in the picture, generate between 3-5 slides maximum`;
        const parse =
          (
            await openai.chat.completions.parse({
              model: 'gpt-5.2',
              messages: [
                {
                  role: 'system',
                  content: message,
                },
                {
                  role: 'user',
                  content: text,
                },
              ],
              response_format: zodResponseFormat(
                z.object({
                  slides: z
                    .array(
                      z.object({
                        imagePrompt: z.string(),
                        voiceText: z.string(),
                      })
                    )
                    .describe('an array of slides'),
                }),
                'slides'
              ),
            })
          ).choices[0].message.parsed?.slides || [];

        return parse;
      } catch (err) {
        console.log(err);
      }
    }

    return [];
  }
}
