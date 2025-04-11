import { Injectable } from '@nestjs/common';
import {
  McpServer,
  ResourceTemplate,
} from '@modelcontextprotocol/sdk/server/mcp.js';
import { OrganizationRepository } from '@gitroom/nestjs-libraries/database/prisma/organizations/organization.repository';
import { JSONRPCMessage } from '@modelcontextprotocol/sdk/types';
import { fromEvent, Observable, of, map, startWith } from 'rxjs';
import { EventEmitter } from 'events';
import z from 'zod';
import { AuthService } from '@gitroom/helpers/auth/auth.service';
import dayjs from 'dayjs';
import { PostsService } from '@gitroom/nestjs-libraries/database/prisma/posts/posts.service';
import { IntegrationService } from '@gitroom/nestjs-libraries/database/prisma/integrations/integration.service';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';
import { UploadFactory } from '@gitroom/nestjs-libraries/upload/upload.factory';

interface Transport {
  // Start processing messages
  start(): Promise<void>;

  // Send a JSON-RPC message
  send(message: JSONRPCMessage): Promise<void>;

  // Close the connection
  close(): Promise<void>;

  // Callbacks
  onclose?: () => void;
  onerror?: (error: Error) => void;
  onmessage?: (message: JSONRPCMessage) => void;
}

export class NestTransport implements Transport {
  observer: Observable<any>;
  eventEmitter = new EventEmitter();
  constructor(private path: string) {
    this.observer = fromEvent(this.eventEmitter, 'event')
      .pipe(startWith({ data: 'initial' }))
      .pipe(
        map((data: any) => {
          if (typeof data === 'object' && data?.data === 'initial') {
            return new MessageEvent('endpoint', { data: this.path });
          }

          return new MessageEvent('message', { data: JSON.stringify(data) });
        })
      );
  }

  onmessage?: (message: JSONRPCMessage) => void;

  async start() {
    return;
  }

  async send(message: JSONRPCMessage) {
    this.eventEmitter.emit('event', message);
  }

  async transportRemove() {
    this.eventEmitter.removeAllListeners('event');
  }

  async close() {
    return;
  }

  async asIs() {
    return this.observer;
  }
}

enum TOOLS {
  SCHEDULE_POST = 'SCHEDULE_POST'
}

@Injectable()
export class MCPService {
  private storage = UploadFactory.createStorage();

  constructor(
    private _organizationRepository: OrganizationRepository,
    private _postsService: PostsService
  ) {}

  static transport: { [key: string]: NestTransport } = {};

  createServer(organizationId: string) {
    const _orgId = organizationId;

    const server = new McpServer({
      name: 'Postiz',
      version: '1.0.0',
    });

    server.tool(
      TOOLS.SCHEDULE_POST,
      {
        week: z.number().int().min(1).max(52).describe(`The week number to check, by default use the current week: ${dayjs().week()}`),
        day: z.number().int().min(0).max(6).describe(`The day number to check, by default use the current week: ${dayjs().isoWeekday()}`),
        month: z.number().int().min(1).max(12).describe(`The months number to check, by default use the current month: ${dayjs().month()}`),
        display: z.enum(['day', 'week', 'month']).describe(`The metric to show, by default show month`),
        year: z.number().int().min(2022).max(dayjs().add(10, 'year').year()),
        customer: z.string().optional().describe(`It is better to ask if we want a specific customer`),
      },
      // @ts-ignore
      async (params) => {
        // @ts-ignore
        const posts = await this._postsService.getPosts(_orgId, {...params});
        return {content: posts};
      }
    );

    return server;
  }

  async loadMessages(
    key: string,
    response: any
  ): Promise<Observable<JSONRPCMessage> | undefined> {
    const getOrg = await this._organizationRepository.getOrgByApiKey(key);
    if (!getOrg) {
      response.status(401).send('Invalid API key');
      return;
    }

    if (MCPService.transport[key]) {
      return MCPService.transport[key].asIs() as any;
    }

    MCPService.transport[key] = new NestTransport('/mcp/' + key + '/messages');
    console.log(MCPService.transport);
    const server = this.createServer(getOrg.id);
    await server.connect(MCPService.transport[key]);

    response.on('close', async () => {
      await MCPService.transport[key].transportRemove();
      await MCPService.transport[key].close();
      delete MCPService.transport[key];
    });

    return MCPService.transport[key].asIs() as any;
  }

  async handleMessages(key: string, body: any) {
    if (MCPService.transport[key]) {
      MCPService.transport[key]?.onmessage?.(body);
    }
  }
}
