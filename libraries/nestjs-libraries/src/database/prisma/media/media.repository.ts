import { PrismaRepository } from '@gitroom/nestjs-libraries/database/prisma/prisma.service';
import { Injectable } from '@nestjs/common';
import { SaveMediaInformationDto } from '@gitroom/nestjs-libraries/dtos/media/save.media.information.dto';
import { DELETED_DATE } from '@gitroom/nestjs-libraries/services/make.is';

@Injectable()
export class MediaRepository {
  constructor(
    private _media: PrismaRepository<'media'>,
    private _posts: PrismaRepository<'post'>,
    private _integration: PrismaRepository<'integration'>
  ) {}

  saveFile(org: string, fileName: string, filePath: string, originalName?: string) {
    return this._media.model.media.create({
      data: {
        organization: {
          connect: {
            id: org,
          },
        },
        name: fileName,
        path: filePath,
        originalName: originalName || null,
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        path: true,
        thumbnail: true,
        alt: true,
        status: true,
      },
    });
  }

  // A stored file that never shows in the media library (a thumbnail, a channel
  // picture): the row, deleted from the start, only says whose file it is, so it
  // is removed with the account. Never throws, the file itself is already in use
  async saveHiddenFile(org: string, filePath: string) {
    try {
      await this._media.model.media.create({
        data: {
          organization: { connect: { id: org } },
          name: filePath.split('/').pop()!,
          path: filePath,
          deletedAt: new Date(),
        },
        select: { id: true },
      });
    } catch (err) {
      console.error(`Could not save the owner of ${filePath}:`, err);
    }
  }

  // The files of a deleted organization are removed once, one that is written
  // later has to be removed by whoever wrote it
  async isAccountDeleted(id: string) {
    return !!(await this._media.model.media.findFirst({
      where: { id, organization: { deletedAt: { not: null } } },
      select: { id: true },
    }));
  }

  startProcessing(org: string, id: string) {
    return this._media.model.media.update({
      where: { id, organizationId: org },
      data: { status: 'processing', processingError: null },
      select: { id: true, status: true },
    });
  }

  finishProcessing(
    org: string,
    id: string,
    data: { name?: string; path?: string; fileSize?: number; error?: string }
  ) {
    return this._media.model.media.update({
      where: { id, organizationId: org },
      data: {
        ...(data.name ? { name: data.name } : {}),
        ...(data.path ? { path: data.path } : {}),
        ...(data.fileSize ? { fileSize: data.fileSize } : {}),
        status: data.error ? 'failed' : 'ready',
        processingError: data.error || null,
      },
      select: { id: true, status: true },
    });
  }

  getMediaStatus(org: string, id: string) {
    return this._media.model.media.findFirst({
      where: {
        id,
        organizationId: org,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        path: true,
        thumbnail: true,
        alt: true,
        status: true,
        processingError: true,
      },
    });
  }

  getMediaByPath(org: string, path: string) {
    return this._media.model.media.findFirst({
      where: {
        organizationId: org,
        path,
        deletedAt: null,
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        path: true,
        thumbnail: true,
        status: true,
      },
    });
  }

  getMediaById(id: string) {
    return this._media.model.media.findUnique({
      where: {
        id,
      },
    });
  }

  deleteMedia(org: string, id: string) {
    return this._media.model.media.update({
      where: {
        id,
        organizationId: org,
      },
      data: {
        deletedAt: new Date(),
      },
    });
  }

  // Only for an organization that was deleted, files removed from the library
  // included: their files are still in the storage
  getDeletedOrganizationMedia(org: string, cursor?: string) {
    return this._media.model.media.findMany({
      where: {
        organizationId: org,
        organization: { deletedAt: { not: null } },
        // the overwritten ones have no file anymore
        createdAt: { gt: DELETED_DATE },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: 500,
      select: { id: true, path: true, thumbnail: true },
    });
  }

  getDeletedOrganizationPostImages(org: string, cursor?: string) {
    return this._posts.model.post.findMany({
      where: {
        organizationId: org,
        organization: { deletedAt: { not: null } },
        image: { contains: 'http' },
        ...(cursor ? { id: { gt: cursor } } : {}),
      },
      orderBy: { id: 'asc' },
      take: 1000,
      select: { id: true, image: true },
    });
  }

  getOrganizationMediaPaths(org: string, ids: string[]) {
    return this._media.model.media.findMany({
      where: { id: { in: ids }, organizationId: org },
      select: { id: true, path: true },
    });
  }

  getOrganizationMediaByPaths(org: string, paths: string[]) {
    return this._media.model.media.findMany({
      where: { organizationId: org, path: { in: paths } },
      select: { path: true },
    });
  }

  // Which of these files another organization uses. There is no index on the
  // paths, so this reads the whole table: only for background work
  async getPathsOfOthers(org: string, paths: string[]) {
    const media = await this._media.model.media.findMany({
      where: {
        organizationId: { not: org },
        OR: [{ path: { in: paths } }, { thumbnail: { in: paths } }],
      },
      select: { path: true, thumbnail: true },
    });
    const integrations = await this._integration.model.integration.findMany({
      where: { organizationId: { not: org }, picture: { in: paths } },
      select: { picture: true },
    });

    return [
      ...media.flatMap((m) => [m.path, m.thumbnail]),
      ...integrations.map((i) => i.picture),
    ];
  }

  markMediaDeleted(org: string, ids: string[]) {
    return this._media.model.media.updateMany({
      where: { id: { in: ids }, organizationId: org, deletedAt: null },
      data: { deletedAt: new Date() },
    });
  }

  saveMediaInformation(org: string, data: SaveMediaInformationDto) {
    return this._media.model.media.update({
      where: {
        id: data.id,
        organizationId: org,
      },
      data: {
        alt: data.alt,
        thumbnail: data.thumbnail,
        thumbnailTimestamp: data.thumbnailTimestamp,
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        alt: true,
        thumbnail: true,
        path: true,
        thumbnailTimestamp: true,
      },
    });
  }

  async getMedia(org: string, page: number, search?: string) {
    const pageNum = (page || 1) - 1;
    const trimmedSearch = search?.trim();
    const searchFilter = trimmedSearch
      ? {
          originalName: {
            contains: trimmedSearch,
            mode: 'insensitive' as const,
          },
        }
      : {};
    const query = {
      where: {
        organization: {
          id: org,
        },
        deletedAt: null,
        status: { not: 'processing' },
        ...searchFilter,
      },
    };
    const pages = Math.ceil((await this._media.model.media.count(query)) / 18);
    const results = await this._media.model.media.findMany({
      where: {
        organizationId: org,
        deletedAt: null,
        // still being normalized: it shows up once the workflow releases it
        status: { not: 'processing' },
        ...searchFilter,
      },
      orderBy: {
        createdAt: 'desc',
      },
      select: {
        id: true,
        name: true,
        originalName: true,
        path: true,
        thumbnail: true,
        alt: true,
        thumbnailTimestamp: true,
        createdAt: true,
      },
      skip: pageNum * 18,
      take: 18,
    });

    return {
      pages,
      results,
    };
  }
}
