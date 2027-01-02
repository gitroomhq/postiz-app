import { HttpException, Injectable } from '@nestjs/common';
import { Organization } from '@prisma/client';
import { ApplicationFailure, TypedSearchAttributes } from '@temporalio/common';
import { TemporalService } from 'nestjs-temporal-core';
import { ClippingRepository } from '@gitroom/nestjs-libraries/database/prisma/clipping/clipping.repository';
import { ClippingDto } from '@gitroom/nestjs-libraries/dtos/clipping/clipping.dto';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';
import {
  ClippingTranscript,
  ClippingWord,
  ProcessorFailure,
} from '@gitroom/nestjs-libraries/upload/clipping.processor.interface';
import { SubscriptionService } from '@gitroom/nestjs-libraries/database/prisma/subscriptions/subscription.service';
import { OrganizationService } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { OpenaiService } from '@gitroom/nestjs-libraries/openai/openai.service';
import { DeepgramService } from '@gitroom/nestjs-libraries/deepgram/deepgram.service';
import { organizationId } from '@gitroom/nestjs-libraries/temporal/temporal.search.attribute';
import { truncateForTemporal } from '@gitroom/nestjs-libraries/integrations/social.abstract';
import { makeId } from '@gitroom/nestjs-libraries/services/make.is';
import { randomBytes } from 'crypto';
import { ioRedis } from '@gitroom/nestjs-libraries/redis/redis.service';
import { timer } from '@gitroom/helpers/utils/timer';
import dayjs from 'dayjs';
import {
  AuthorizationActions,
  Sections,
  SubscriptionException,
} from '@gitroom/backend/services/auth/permissions/permission.exception.class';

// A reason retrying can't change (private video, no minutes left, no speech):
// the workflow stops and the message is what the customer reads
export class ClippingStop extends ApplicationFailure {
  constructor(message: string) {
    super(truncateForTemporal(message, 2000), 'clipping_stop', true);
  }
}

// Answer of a job poll. "retry" is a failure the media service marked as
// retryable (or a crashed job), so the workflow submits the job again
export type ClippingJobState = 'pending' | 'retry' | 'done' | 'failed';

const CREDITS_TYPE = 'clipping_minutes';
const MIN_CLIP_SECONDS = 10;
const MAX_CLIP_SECONDS = 90;
// Longer than this no plan pays for, and the transcript stops fitting one prompt
const MAX_SOURCE_MINUTES = 180;
// Every clipping costs real money before its minutes are charged, so an
// organization runs one at a time and only so many a day
const MAX_RUNNING = 1;
const MAX_STARTS_PER_DAY = 20;
// A workflow that died (terminated, a database outage outliving its retries)
// leaves its record running forever; after this long it is closed and refunded
const STALE_HOURS = 4;
const ONLY_LIBRARY_VIDEOS =
  'Only videos from your media library can be clipped, upload the video first and use the url of the uploaded file';
// What the customer reads when the real reason is not theirs to fix. The reason
// itself (a provider's answer, a stack) is only logged
const SOMETHING_WENT_WRONG =
  'Something went wrong while clipping this video, the clipping minutes were given back.';

@Injectable()
export class ClippingService {
  private storage = UploadFactory.createStorage();
  private ingest = UploadFactory.createIngestProcessor();
  private clipper = UploadFactory.createClipProcessor();

  constructor(
    private _clippingRepository: ClippingRepository,
    private _subscriptionService: SubscriptionService,
    private _organizationService: OrganizationService,
    private _integrationService: IntegrationService,
    private _postsService: PostsService,
    private _mediaService: MediaService,
    private _openAi: OpenaiService,
    private _deepgram: DeepgramService,
    private _temporalService: TemporalService
  ) {}

  // Every intermediate file is a flat key, because removeFile only keeps the
  // last part of a path
  private keys(clippingId: string) {
    return {
      transcript: `clipping-${clippingId}-transcript.json`,
      audio: `clipping-${clippingId}-audio.ogg`,
    };
  }

  private clipKeys(clipId: string) {
    return {
      source: `clip-${clipId}-source.mp4`,
      words: `clip-${clipId}-words.json`,
      output: `clip-${clipId}.mp4`,
      thumbnail: `clip-${clipId}.jpg`,
    };
  }

  private putJson(key: string, value: unknown) {
    return this.storage.writeFile!(
      key,
      JSON.stringify(value),
      'application/json'
    );
  }

  private async getJson<T>(key: string): Promise<T> {
    return JSON.parse(await this.storage.readFile!(key));
  }

  private async removeFiles(keys: string[]) {
    let failed = 0;
    for (const key of keys) {
      try {
        await this.storage.removeFile(key);
      } catch (err) {
        failed++;
        console.error(`Could not remove clipping file ${key}:`, err);
      }
    }

    return failed;
  }

  // The working files of a deleted organization that were left when removing
  // them failed, in the form of the pages of media: there is only one
  async deleteOrganizationFiles(org: string) {
    // this storage never had any
    if (!this.storage.writeFile) {
      return { cursor: null as string | null, failed: 0 };
    }

    let failed = 0;
    for (const { id, clips } of await this._clippingRepository.getDeletedOrganizationClippings(
      org
    )) {
      failed += await this.removeFiles([
        ...Object.values(this.keys(id)),
        ...clips.flatMap((clip) => Object.values(this.clipKeys(clip.id))),
      ]);
    }

    return { cursor: null as string | null, failed };
  }

  private failureMessage(failure?: ProcessorFailure | null) {
    switch (failure?.code) {
      case 'UNSUPPORTED_INPUT':
        return 'This file is not a video with sound, so it cannot be clipped.';
      default:
        // the message and the stderr tail can carry presigned urls, which are
        // as good as a key to the file for as long as they live
        console.error(
          'Clipping job failed:',
          JSON.stringify(failure)?.replace(/https?:\/\/[^\s"'\\]+/g, '[url]')
        );
        return `The video could not be processed (${
          failure?.code || 'FAILED'
        }).`;
    }
  }

  // The record says that the video is ours and whose it is, not the domain of its
  // url: files keep the public domain the bucket had when they were uploaded. The
  // type is checked here because anything else would cost a job to be told so
  private async getLibraryVideo(org: string, url: string) {
    return /\.(mp4|mov)$/i.test(url)
      ? this._mediaService.getMediaByPath(org, url)
      : null;
  }

  private signSource(url: string) {
    return this.storage.signDownloadUrl!(url.split('/').pop()!);
  }

  // Minutes the organization can still spend. An install without billing has no
  // plans to meter against, the same way image generation treats it
  private async balance(organizationId: string) {
    if (!process.env.STRIPE_PUBLISHABLE_KEY) {
      return MAX_SOURCE_MINUTES;
    }

    // loaded here and not taken from the caller: the MCP organization comes
    // without the subscription dates the billing window is computed from
    const org = await this._organizationService.getOrgByIdWithSubscription(
      organizationId
    );
    return (await this._subscriptionService.checkCredits(org!, CREDITS_TYPE))
      .credits;
  }

  private isStale(clipping: { status: string; createdAt: Date }) {
    return (
      !['completed', 'failed'].includes(clipping.status) &&
      dayjs(clipping.createdAt).isBefore(dayjs().subtract(STALE_HOURS, 'hour'))
    );
  }

  async startClipping(org: Organization, body: ClippingDto) {
    if (
      !this.ingest ||
      !this.clipper ||
      !this.storage.signDownloadUrl ||
      !this.storage.signUploadUrl
    ) {
      throw new HttpException('Clipping is not available', 503);
    }

    const media = await this.getLibraryVideo(org.id, body.url);
    if (!media) {
      throw new HttpException(ONLY_LIBRARY_VIDEOS, 400);
    }

    if (media.status === 'processing') {
      throw new HttpException(
        'This video is still being processed, try again when it is ready',
        400
      );
    }

    if (org.isTrailing) {
      throw new HttpException(
        `Clipping is not available in trial mode. To use it now, open ${process.env.FRONTEND_URL}/billing and click "End trial and pay now" (this charges the plan immediately). Only an admin or the super admin of the organization can end the trial and pay`,
        406
      );
    }

    if ((await this.balance(org.id)) <= 0) {
      throw new SubscriptionException({
        action: AuthorizationActions.Create,
        section: Sections.CLIPPING_MINUTES,
      });
    }

    const integrations = body.integrations || [];
    for (const integration of integrations) {
      if (
        !(await this._integrationService.getIntegrationById(
          org.id,
          integration
        ))
      ) {
        throw new HttpException(`Channel ${integration} not found`, 400);
      }
    }

    const client = this._temporalService.client.getRawClient();
    if (!client) {
      throw new HttpException('Clipping is not available', 503);
    }

    // two starts at the same moment would both see nothing running
    if (!(await ioRedis.set(`clippingStart:${org.id}`, '1', 'EX', 15, 'NX'))) {
      throw new HttpException('Another clipping is being started', 429);
    }

    try {
      return await this.createClipping(
        org.id,
        body,
        media,
        integrations,
        client
      );
    } finally {
      await ioRedis.del(`clippingStart:${org.id}`);
    }
  }

  private async createClipping(
    org: string,
    body: ClippingDto,
    media: {
      name: string;
      originalName: string | null;
      path: string;
      thumbnail: string | null;
    },
    integrations: string[],
    client: NonNullable<ReturnType<TemporalService['client']['getRawClient']>>
  ) {
    const running = await this._clippingRepository.getRunningClippings(org);
    for (const clipping of running.filter((p) => this.isStale(p))) {
      await this.failClipping(clipping.id, 'The clipping never finished', true);
    }

    if (running.filter((p) => !this.isStale(p)).length >= MAX_RUNNING) {
      throw new HttpException(
        'A clipping is already running, wait for it to finish',
        429
      );
    }

    if (
      (await this._clippingRepository.countClippingsSince(
        org,
        dayjs().subtract(1, 'day').toDate()
      )) >= MAX_STARTS_PER_DAY
    ) {
      throw new HttpException(
        'Too many clippings were started today, try again tomorrow',
        429
      );
    }

    const clipping = await this._clippingRepository.createClipping(
      org,
      media.path,
      media.originalName || media.name,
      media.thumbnail,
      body.clips || 5,
      body.fit || 'blur',
      integrations
    );

    try {
      await client.workflow.start('clippingWorkflowV2', {
        workflowId: `clipping_${clipping.id}`,
        taskQueue: 'main',
        args: [{ clippingId: clipping.id }],
        typedSearchAttributes: new TypedSearchAttributes([
          {
            key: organizationId,
            value: org,
          },
        ]),
      });
    } catch (err) {
      // no workflow means nothing will ever flip the status
      await this._clippingRepository.updateClipping(org, clipping.id, {
        status: 'failed',
        error: 'Could not start clipping',
      });
      throw new HttpException('Clipping is not available', 503);
    }

    return { id: clipping.id };
  }

  async getClipping(org: string, id: string) {
    const clipping = await this._clippingRepository.getClipping(org, id);
    if (!clipping) {
      throw new HttpException('Clipping not found', 404);
    }

    if (this.isStale(clipping)) {
      await this.failClipping(id, 'The clipping never finished', true);
      return (await this._clippingRepository.getClipping(org, id))!;
    }

    return clipping;
  }

  // A chat client can't wait between two status calls, so the waiting happens
  // here: the answer is held until something changed (the step, a finished
  // clip) or the time is up. It stays far below the 100 seconds a proxy in
  // front of the MCP allows a request
  async waitForClipping(org: string, id: string, seconds: number) {
    const progress = (clipping: Awaited<ReturnType<typeof this.getClipping>>) =>
      clipping.status +
      clipping.clips.filter((clip) => clip.status !== 'pending').length;

    const first = await this.getClipping(org, id);
    let current = first;
    for (
      let waited = 0;
      waited < seconds &&
      !['completed', 'failed'].includes(current.status) &&
      progress(current) === progress(first);
      waited += 3
    ) {
      await timer(3000);
      current = await this.getClipping(org, id);
    }

    return current;
  }

  // The MCP widget runs in the host's sandboxed iframe (a foreign origin without
  // our cookies), so it reads the status with a short-lived ticket that only
  // opens this one clipping
  async createWidgetTicket(org: string, id: string) {
    await this.getClipping(org, id);
    const ticket = randomBytes(32).toString('hex');
    await ioRedis.set(
      `clippingTicket:${ticket}`,
      JSON.stringify({ org, id }),
      'EX',
      600
    );
    return ticket;
  }

  // What the widget polls. Several widgets can watch one clipping (a reopened
  // conversation mounts a new one), and each would tell the conversation that
  // the clips are ready: "report" is true for exactly one of them, and only for
  // one that saw the clipping running
  async getWidgetProgress(org: string, id: string, sawRunning: boolean) {
    const clipping = await this._clippingRepository.getClippingProgress(
      org,
      id
    );
    if (!clipping) {
      throw new HttpException('Clipping not found', 404);
    }

    const report =
      sawRunning &&
      ['completed', 'failed'].includes(clipping.status) &&
      !!(await ioRedis.set(
        `clippingReported:${id}`,
        '1',
        'EX',
        24 * 3600,
        'NX'
      ));

    return { ...clipping, report };
  }

  async getWidgetTicket(ticket: string) {
    return JSON.parse(
      (await ioRedis.get(`clippingTicket:${ticket}`)) || 'null'
    ) as { org: string; id: string } | null;
  }

  getClippings(org: string, page: number) {
    return this._clippingRepository.getClippings(org, page);
  }

  // Only the audio is taken out of the video, for the transcriber. The remaining
  // minutes are the duration limit, so a video that does not fit is refused
  // before anything is paid for
  async submitAnalyse(clippingId: string) {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      throw new ClippingStop('Clipping not found');
    }

    if (!(await this.getLibraryVideo(clipping.organizationId, clipping.url))) {
      throw new ClippingStop(ONLY_LIBRARY_VIDEOS);
    }

    const minutes = Math.min(
      await this.balance(clipping.organizationId),
      MAX_SOURCE_MINUTES
    );
    if (minutes <= 0) {
      throw new ClippingStop(
        'No clipping minutes are left on this account for this month.'
      );
    }

    return this.ingest!.submit({
      version: 1,
      type: 'ingest',
      reference: clippingId,
      source: { url: await this.signSource(clipping.url), via: 'direct' },
      audio: {
        url: await this.storage.signUploadUrl!(
          this.keys(clippingId).audio,
          'audio/ogg'
        ),
      },
      limits: { max_duration_seconds: minutes * 60 },
    });
  }

  // A video that can't be analysed stops the whole clipping, so this throws
  // where the render poll answers "failed". The minutes are charged here, as soon
  // as the real duration is known and before anything else is paid for.
  // "transcribe" is only read by clippingWorkflow, the first version
  async checkAnalyse(
    clippingId: string,
    jobId: string
  ): Promise<{ state: ClippingJobState; transcribe?: boolean }> {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      throw new ClippingStop('Clipping not found');
    }

    const job = await this.ingest!.status(jobId);
    if (job.status === 'pending') {
      return { state: 'pending' };
    }

    if (job.status === 'failed') {
      return { state: 'retry' };
    }

    const { result } = job;
    if (result?.status === 'failed') {
      if (result.failure?.retryable) {
        return { state: 'retry' };
      }

      if (result.failure?.code === 'DURATION_TOO_LONG') {
        throw new ClippingStop(
          `This video is ${Math.ceil(
            (result.source?.duration_seconds || 0) / 60
          )} minutes long. It has to fit the clipping minutes left on this account for this month, and ${MAX_SOURCE_MINUTES} minutes at most.`
        );
      }

      throw new ClippingStop(this.failureMessage(result.failure));
    }

    const duration = result?.source?.duration_seconds;
    if (result?.status !== 'completed' || !duration) {
      console.error('Unexpected analyse result:', JSON.stringify(result));
      throw new ClippingStop(SOMETHING_WENT_WRONG);
    }

    if (!result.audio) {
      throw new ClippingStop('This video could not be read.');
    }

    // Charged first and checked after: the clipping id is the id of the charge,
    // so a retried poll charges once and reads the same balance, and two
    // clippings racing each other are both counted before either is let through
    const minutes = Math.ceil(duration / 60);
    const credits = (
      await this._subscriptionService.chargeCredits(
        clippingId,
        clipping.organizationId,
        CREDITS_TYPE,
        minutes
      )
    ).id;

    if ((await this.balance(clipping.organizationId)) < 0) {
      throw new ClippingStop(
        `This video is ${minutes} minutes long, more than the clipping minutes left on this account for this month.`
      );
    }

    await this._clippingRepository.updateClipping(
      clipping.organizationId,
      clippingId,
      {
        duration: Math.ceil(duration),
        creditsId: credits,
      }
    );

    return { state: 'done', transcribe: true };
  }

  // The transcriber fetches the audio itself, and the answer is stored for the
  // picking and for the captions
  async transcribe(clippingId: string) {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      throw new ClippingStop('Clipping not found');
    }

    await this._clippingRepository.updateClipping(
      clipping.organizationId,
      clippingId,
      { status: 'transcribing' }
    );

    const keys = this.keys(clippingId);
    const transcript = await this._deepgram.transcribeUrl(
      await this.storage.signDownloadUrl!(keys.audio)
    );
    await this.putJson(keys.transcript, transcript);
  }

  // Returns the ids of the clips to render. A retry after the clips were
  // stored returns the same ones instead of asking the model again
  async pickClips(clippingId: string) {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      throw new ClippingStop('Clipping not found');
    }

    if (clipping.clips.length) {
      return clipping.clips.map((clip) => clip.id);
    }

    await this._clippingRepository.updateClipping(
      clipping.organizationId,
      clippingId,
      { status: 'picking' }
    );

    const { segments, language } = await this.getJson<ClippingTranscript>(
      this.keys(clippingId).transcript
    );
    if (!segments?.length) {
      throw new ClippingStop('No speech was found in this video.');
    }

    const picked = await this._openAi.pickClips(
      clipping.title || '',
      language,
      segments,
      clipping.maxClips
    );

    const clips = picked
      .filter(
        (clip) =>
          Number.isInteger(clip.from) &&
          Number.isInteger(clip.to) &&
          clip.from >= 0 &&
          clip.to < segments.length &&
          clip.from <= clip.to
      )
      // the model does not always keep to the length it was given: a clip that
      // runs over ends on the last line that still fits instead of being lost
      .map((clip) => {
        let to = clip.to;
        while (
          to > clip.from &&
          segments[to].end - segments[clip.from].start > MAX_CLIP_SECONDS
        ) {
          to--;
        }

        return {
          title: clip.title,
          content: clip.content,
          start: segments[clip.from].start,
          end: segments[to].end,
        };
      })
      .filter(
        (clip) =>
          clip.end - clip.start >= MIN_CLIP_SECONDS &&
          clip.end - clip.start <= MAX_CLIP_SECONDS
      )
      .reduce(
        (all, clip) =>
          all.some((p) => clip.start < p.end && p.start < clip.end)
            ? all
            : [...all, clip],
        [] as { title: string; content: string; start: number; end: number }[]
      )
      .slice(0, clipping.maxClips);

    if (!clips.length) {
      throw new ClippingStop('No part of this video works as a short clip.');
    }

    const created = await this._clippingRepository.createClips(
      clippingId,
      clips
    );
    await this._clippingRepository.updateClipping(
      clipping.organizationId,
      clippingId,
      { status: 'rendering' }
    );

    return created.map((clip) => clip.id);
  }

  // Only clippingWorkflow, the first version, asks for this: clips are cut out of
  // the file in the media library now, so one that is still running stops here
  // and is refunded
  async submitClipFetch(clipId: string): Promise<string> {
    throw new ClippingStop(ONLY_LIBRARY_VIDEOS);
  }

  // A clip that can't be fetched is recorded as failed and never throws, the
  // other clips of the video go on
  async checkClipFetch(
    clipId: string,
    jobId: string
  ): Promise<{ state: ClippingJobState }> {
    const clip = await this._clippingRepository.getClipById(clipId);
    if (!clip) {
      return { state: 'failed' };
    }

    const job = await this.ingest!.status(jobId);
    if (job.status === 'pending') {
      return { state: 'pending' };
    }

    if (job.status === 'failed') {
      return { state: 'retry' };
    }

    const { result } = job;
    if (result?.status === 'failed' && result.failure?.retryable) {
      return { state: 'retry' };
    }

    if (result?.status !== 'completed' || !result.video) {
      if (!result?.failure) {
        console.error('Unexpected fetch result:', JSON.stringify(result));
      }
      await this.failClip(
        clipId,
        result?.failure
          ? this.failureMessage(result.failure)
          : 'The clip could not be downloaded',
        true
      );
      return { state: 'failed' };
    }

    // every time of the fetched file is relative to the start of the window
    await this._clippingRepository.updateClip(clipId, {
      trimStart:
        result.source?.trim?.start_seconds ??
        Math.max(0, Math.floor(clip.start) - 2),
    });
    return { state: 'done' };
  }

  // The words of the captions on the timeline of the fetched window. Captions
  // that only time whole lines can't highlight words, so the short window is
  // transcribed instead
  async captionClip(clipId: string) {
    const clip = await this._clippingRepository.getClipById(clipId);
    if (!clip) {
      throw new ClippingStop('Clip not found');
    }

    const keys = this.clipKeys(clipId);
    const trimStart = clip.trimStart || 0;
    const transcript = await this.getJson<ClippingTranscript>(
      this.keys(clip.clippingId).transcript
    );

    const words: ClippingWord[] = transcript.word_level
      ? transcript.words
          .filter((word) => word.end > clip.start && word.start < clip.end)
          .map((word) => ({
            text: word.text,
            start: Math.max(0, word.start - trimStart),
            end: Math.max(0, word.end - trimStart),
          }))
      : (
          await this._deepgram.transcribeUrl(
            await this.storage.signDownloadUrl!(keys.source)
          )
        ).words;

    await this.putJson(keys.words, words);
  }

  async submitClipRender(clipId: string) {
    const clip = await this._clippingRepository.getClipById(clipId);
    if (!clip) {
      throw new ClippingStop('Clip not found');
    }

    const keys = this.clipKeys(clipId);
    const trimStart = clip.trimStart || 0;
    const words = await this.getJson<ClippingWord[]>(keys.words);

    return this.clipper!.submit({
      version: 1,
      type: 'clip',
      reference: clipId,
      source: { url: await this.storage.signDownloadUrl!(keys.source) },
      clips: [
        {
          reference: clipId,
          start_seconds: Math.max(0, clip.start - trimStart),
          end_seconds: clip.end - trimStart,
          output: {
            url: await this.storage.signUploadUrl!(keys.output, 'video/mp4'),
          },
          thumbnail: {
            url: await this.storage.signUploadUrl!(
              keys.thumbnail,
              'image/jpeg'
            ),
            timestamp_seconds: 0,
          },
        },
      ],
      // without face tracking a centre crop can cut the speaker out, the whole
      // picture over a blurred copy of itself never does, so blur is the default
      frame: {
        width: 1080,
        height: 1920,
        fit: clip.clipping.fit === 'crop' ? 'crop' : 'blur',
      },
      ...(words.length ? { captions: { words } } : {}),
    });
  }

  async checkClipRender(
    clipId: string,
    jobId: string
  ): Promise<{ state: ClippingJobState }> {
    const clip = await this._clippingRepository.getClipById(clipId);
    if (!clip) {
      return { state: 'failed' };
    }

    // a retried poll after the media was saved must not save it twice
    if (clip.status === 'completed') {
      return { state: 'done' };
    }

    const job = await this.clipper!.status(jobId);
    if (job.status === 'pending') {
      return { state: 'pending' };
    }

    if (job.status === 'failed') {
      return { state: 'retry' };
    }

    const rendered = job.result?.clips?.[0];
    const failure = rendered?.failure || job.result?.failure;
    if (rendered?.status !== 'completed' && failure?.retryable) {
      return { state: 'retry' };
    }

    if (rendered?.status !== 'completed') {
      if (!failure) {
        console.error('Unexpected render result:', JSON.stringify(job.result));
      }
      await this.failClip(
        clipId,
        failure
          ? this.failureMessage(failure)
          : 'The clip could not be rendered',
        true
      );
      return { state: 'failed' };
    }

    await this.saveClip(clip, !!rendered.thumbnail);
    return { state: 'done' };
  }

  // Every clip of the video in one job, so the file is downloaded once. A retry
  // only asks for the clips that did not make it the first time
  async submitRender(clippingId: string) {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      throw new ClippingStop('Clipping not found');
    }

    const clips = clipping.clips.filter((clip) => clip.status === 'pending');
    const transcript = await this.getJson<ClippingTranscript>(
      this.keys(clippingId).transcript
    );
    const words = transcript.words.filter((word) =>
      clips.some((clip) => word.end > clip.start && word.start < clip.end)
    );

    return this.clipper!.submit({
      version: 1,
      type: 'clip',
      reference: clippingId,
      source: { url: await this.signSource(clipping.url) },
      clips: await Promise.all(
        clips.map(async (clip) => ({
          reference: clip.id,
          start_seconds: clip.start,
          end_seconds: clip.end,
          output: {
            url: await this.storage.signUploadUrl!(
              this.clipKeys(clip.id).output,
              'video/mp4'
            ),
          },
          thumbnail: {
            url: await this.storage.signUploadUrl!(
              this.clipKeys(clip.id).thumbnail,
              'image/jpeg'
            ),
            timestamp_seconds: 0,
          },
        }))
      ),
      // without face tracking a centre crop can cut the speaker out, the whole
      // picture over a blurred copy of itself never does, so blur is the default
      frame: {
        width: 1080,
        height: 1920,
        fit: clipping.fit === 'crop' ? 'crop' : 'blur',
      },
      ...(words.length ? { captions: { words } } : {}),
    });
  }

  // A clip that can't be rendered is recorded as failed and never throws, the
  // other clips of the video go on
  async checkRender(
    clippingId: string,
    jobId: string
  ): Promise<{ state: ClippingJobState }> {
    const job = await this.clipper!.status(jobId);
    if (job.status === 'pending') {
      return { state: 'pending' };
    }

    if (job.status === 'failed') {
      return { state: 'retry' };
    }

    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      return { state: 'failed' };
    }

    let retry = false;
    // a retried poll skips the clips it already saved
    for (const clip of clipping.clips.filter((p) => p.status === 'pending')) {
      const rendered = job.result?.clips?.find((p) => p.reference === clip.id);
      if (rendered?.status === 'completed') {
        await this.saveClip({ ...clip, clipping }, !!rendered.thumbnail);
        continue;
      }

      const failure = rendered?.failure || job.result?.failure;
      if (failure?.retryable) {
        retry = true;
        continue;
      }

      if (!failure) {
        console.error('Unexpected render result:', JSON.stringify(job.result));
      }
      await this.failClip(
        clip.id,
        failure
          ? this.failureMessage(failure)
          : 'The clip could not be rendered',
        true
      );
    }

    return { state: retry ? 'retry' : 'done' };
  }

  private async saveClip(
    clip: NonNullable<Awaited<ReturnType<ClippingRepository['getClipById']>>>,
    hasThumbnail: boolean
  ) {
    const keys = this.clipKeys(clip.id);
    const org = clip.clipping.organizationId;
    const path = this.storage.publicUrl!(keys.output);
    const thumbnail = hasThumbnail
      ? this.storage.publicUrl!(keys.thumbnail)
      : undefined;

    // the media id is stored before anything else can fail, so a retried poll
    // finishes the same media instead of saving the file a second time
    const mediaId =
      clip.mediaId ||
      (
        await this._mediaService.saveFile(
          org,
          keys.output,
          path,
          `${clip.title}.mp4`
        )
      ).id;
    if (!clip.mediaId) {
      await this._clippingRepository.updateClip(clip.id, { mediaId });
    }

    if (thumbnail) {
      await this._mediaService.saveMediaInformation(org, {
        id: mediaId,
        alt: clip.title,
        thumbnail,
        thumbnailTimestamp: 0,
      });
    }

    await this._clippingRepository.updateClip(clip.id, {
      status: 'completed',
      error: null,
      path,
      ...(thumbnail ? { thumbnail } : {}),
    });

    await this.removeFiles([keys.source, keys.words]);
  }

  // "customer" says the reason was written for the customer; anything else (a
  // provider's answer, a timeout, a stack) is logged and replaced
  async failClip(clipId: string, error: string, customer = false) {
    const clip = await this._clippingRepository.getClipById(clipId);
    // the first reason is the specific one (what the media service answered)
    if (!clip || clip.status !== 'pending') {
      return;
    }

    if (!customer) {
      console.error(`Clip ${clipId} failed:`, error);
    }

    await this.removeFiles(Object.values(this.clipKeys(clipId)));
    return this._clippingRepository.updateClip(clipId, {
      status: 'failed',
      error: customer ? error.slice(0, 4000) : 'The clip could not be rendered',
    });
  }

  // A clip that did not make it can still have files behind it: its workflow
  // died before failClip, or the render uploaded and the media was never saved
  private async removeUnfinishedClipFiles(
    clips: { id: string; status: string }[]
  ) {
    for (const clip of clips.filter((p) => p.status !== 'completed')) {
      await this.removeFiles(Object.values(this.clipKeys(clip.id)));
    }
  }

  // Every rendered clip becomes a draft on the next free slots of the chosen
  // channels; nothing is scheduled without the customer looking at it
  async createDrafts(clippingId: string) {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      return;
    }

    const integrations = (
      await Promise.all(
        (JSON.parse(clipping.integrations) as string[]).map((id) =>
          this._integrationService.getIntegrationById(
            clipping.organizationId,
            id
          )
        )
      )
    ).filter((f) => f && !f.deletedAt && !f.disabled);

    if (!integrations.length) {
      return;
    }

    for (const clip of clipping.clips) {
      if (clip.status !== 'completed' || clip.draftedAt || !clip.path) {
        continue;
      }

      const nextTime = await this._postsService.findFreeDateTime(
        clipping.organizationId
      );

      // Claimed before any draft exists and never given back: a retry, or an
      // attempt that timed out and is still running, skips the clip. Giving the
      // claim back after a failure would draft again the channels that already
      // got theirs, and a missing draft costs less than a double one: the clip
      // is in the media library either way
      if (!(await this._clippingRepository.claimClipDraft(clip.id))) {
        continue;
      }

      // one channel at a time, so a channel that fails does not take the rest along
      for (const integration of integrations) {
        try {
          await this._postsService.createPost(
            clipping.organizationId,
            {
              date: nextTime + 'Z',
              order: makeId(10),
              shortLink: false,
              type: 'draft',
              tags: [],
              posts: [
                {
                  settings: {
                    __type: integration!.providerIdentifier as any,
                  },
                  group: makeId(10),
                  integration: { id: integration!.id },
                  value: [
                    {
                      id: makeId(10),
                      delay: 0,
                      content: clip.content,
                      image: [
                        {
                          id: clip.mediaId || makeId(10),
                          path: clip.path!,
                          ...(clip.thumbnail
                            ? { thumbnail: clip.thumbnail }
                            : {}),
                        },
                      ],
                    },
                  ],
                },
              ],
            },
            'UNKNOWN'
          );
        } catch (err) {
          console.error(
            `Could not draft clip ${clip.id} on channel ${integration!.id}:`,
            err
          );
        }
      }
    }
  }

  async finishClipping(clippingId: string) {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      return;
    }

    if (!clipping.clips.some((clip) => clip.status === 'completed')) {
      return this.failClipping(clippingId, 'No clip could be rendered', true);
    }

    await this._clippingRepository.failUnfinishedClips(
      clippingId,
      'The clip could not be rendered'
    );

    const keys = this.keys(clippingId);
    await this.removeFiles([keys.transcript, keys.audio]);
    await this.removeUnfinishedClipFiles(clipping.clips);
    return this._clippingRepository.updateClipping(
      clipping.organizationId,
      clippingId,
      { status: 'completed', error: null }
    );
  }

  // The minutes are given back only when the customer got nothing for them
  async failClipping(clippingId: string, error: string, customer = false) {
    const clipping = await this._clippingRepository.getClippingById(clippingId);
    if (!clipping) {
      return;
    }

    if (!customer) {
      console.error(`Clipping ${clippingId} failed:`, error);
    }

    const keys = this.keys(clippingId);
    await this.removeFiles([keys.transcript, keys.audio]);
    await this.removeUnfinishedClipFiles(clipping.clips);

    await this._clippingRepository.failUnfinishedClips(
      clippingId,
      'The clip could not be rendered'
    );

    const rendered = clipping.clips.some((clip) => clip.status === 'completed');
    // the charge carries the id of the clipping, so it is found even when the
    // poll that made it died before it could store creditsId
    if (!rendered) {
      await this._subscriptionService.refundCredits(
        clipping.organizationId,
        clippingId
      );
    }

    return this._clippingRepository.updateClipping(
      clipping.organizationId,
      clippingId,
      {
        status: rendered ? 'completed' : 'failed',
        error: customer
          ? error.slice(0, 4000)
          : rendered
          ? 'Something went wrong after the clips were made.'
          : SOMETHING_WENT_WRONG,
        ...(rendered ? {} : { creditsId: null }),
      }
    );
  }
}
