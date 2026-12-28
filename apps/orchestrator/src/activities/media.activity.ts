import { Injectable } from '@nestjs/common';
import { Activity, ActivityMethod } from 'nestjs-temporal-core';
import { MediaService } from '@gitroom/nestjs-libraries/database/prisma/media/media.service';

@Injectable()
@Activity()
export class MediaActivity {
  constructor(private _mediaService: MediaService) {}

  // Returns the processor job id, or null when there is nothing to process
  @ActivityMethod()
  async submitMediaProcessing(mediaId: string) {
    return this._mediaService.submitProcessing(mediaId);
  }

  // Returns true once the media record is final (ready or failed)
  @ActivityMethod()
  async checkMediaProcessing(mediaId: string, jobId: string) {
    return this._mediaService.checkProcessing(mediaId, jobId);
  }

  @ActivityMethod()
  async failMediaProcessing(mediaId: string, error: string) {
    return this._mediaService.failProcessing(mediaId, error);
  }

  @ActivityMethod()
  async deleteOrganizationMedia(organizationId: string, cursor?: string) {
    return this._mediaService.deleteOrganizationMediaPage(
      organizationId,
      cursor
    );
  }

  @ActivityMethod()
  async deleteOrganizationPostFiles(organizationId: string, cursor?: string) {
    return this._mediaService.deleteOrganizationPostFilesPage(
      organizationId,
      cursor
    );
  }

  @ActivityMethod()
  async reportMediaDeletionIncomplete(organizationId: string, reason: string) {
    return this._mediaService.reportMediaDeletionIncomplete(
      organizationId,
      reason
    );
  }
}
